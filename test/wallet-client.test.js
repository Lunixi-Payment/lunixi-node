'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  LunixiClient,
  WalletClient,
  WALLET_ROUTES,
  WalletQrType,
  WalletFeeOperationType,
  WalletOperationType,
  WalletFeeResultKind,
  WalletFeeReason,
  WalletFeeRail,
  WalletFeeSpendRegion,
  WalletFeeCardEntryMode,
  WalletInitiationChannel,
  WalletFeeAllowancePeriod,
  WalletFeeErrorCode,
  isWalletFeeRequoteRequired,
  WalletCardFeeStatus,
  WALLET_BULK_INSUFFICIENT_FUNDS_DETAIL_FIELDS,
  walletFeeRefundMovement,
  WalletBasketUnit,
  WalletBasketErrorCode,
  WALLET_BASKET_ITEM_FIELDS,
  WalletPriceQuoteErrorCode,
  WalletCampaignCalculatorType,
  WalletCampaignApplyMode,
  WalletCouponRedemptionChannel,
  WalletPartnerCouponStatus,
  WalletFundingCardSetupStatus,
  WalletFundingCardFailureReason,
  WalletTopupFormMethod,
  WalletLoanTopupErrorCode,
  BasketItem,
  ConfigurationError,
  ApiError,
} = require('../src');
const { orderDetails } = require('./fixtures/order-details');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const ID = {
  program: '10000000-0000-4000-8000-000000000001',
  endUser: '20000000-0000-4000-8000-000000000002',
  wallet: '30000000-0000-4000-8000-000000000003',
  account: '40000000-0000-4000-8000-000000000004',
  operation: '50000000-0000-4000-8000-000000000005',
  corporate: '60000000-0000-4000-8000-000000000006',
  qr: '70000000-0000-4000-8000-000000000007',
  batch: '80000000-0000-4000-8000-000000000008',
  agent: '90000000-0000-4000-8000-000000000009',
  business: 'a0000000-0000-4000-8000-00000000000a',
  challenge: 'b0000000-0000-4000-8000-00000000000b',
  reward: 'c0000000-0000-4000-8000-00000000000c',
};
const HEX = 'a'.repeat(64);
const NONCE = 'b'.repeat(64);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(Object.entries(headers)),
    text: async () => JSON.stringify(body),
  };
}

function successEnvelope(data, extra = {}) {
  return { status: 'success', code: 'SUCCESS', message: 'OK', data, statusCode: 200, requestId: 'req-1', ...extra };
}

function binaryResponse(bytes, contentType) {
  return {
    ok: true,
    status: 200,
    headers: new Map([['content-type', contentType]]),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => bytes.toString('latin1'),
  };
}

/**
 * Verifies a request the way the gateway's SignatureGuard does
 * (nest-payment-gateway apps/api-gateway/src/auth/guards/signature.guard.ts):
 * the Digest is SHA-256 over JSON.stringify of the PARSED body and the
 * canonical string is METHOD, request target (path + query), X-Date, X-Nonce
 * and Digest when present.
 */
function signatureGuardVerdict(call, publicKey) {
  const h = call.headers;
  if (!h['X-Key-Id'] || !h['X-Date'] || !h['X-Nonce'] || !h['X-Signature']) return 'AUTH_HEADERS_MISSING';
  if (Math.abs(Date.now() - new Date(h['X-Date']).getTime()) > 300000) return 'INVALID_DATE';
  const body = call.body ? JSON.parse(call.body) : undefined;
  if (body && Object.keys(body).length > 0) {
    if (!h.Digest) return 'DIGEST_MISSING';
    const expected = 'SHA-256=' + crypto.createHash('sha256').update(JSON.stringify(body)).digest('base64');
    if (h.Digest !== expected) return 'INVALID_DIGEST';
  }
  const target = call.url.slice(BASE_URL.length);
  const lines = [call.method.toUpperCase(), target, `X-Date:${h['X-Date']}`, `X-Nonce:${h['X-Nonce']}`];
  if (h.Digest) lines.push(`Digest:${h.Digest}`);
  const ok = crypto.verify(null, Buffer.from(lines.join('\n')), publicKey, Buffer.from(h['X-Signature'], 'base64'));
  return ok ? 'OK' : 'INVALID_SIGNATURE';
}

function makeClient(responder = () => jsonResponse(200, successEnvelope({ items: [], nextCursor: null }))) {
  const keys = LunixiClient.generateKeyPair();
  const publicKey = crypto.createPublicKey(keys.publicKey);
  const calls = [];
  const fetch = async (url, options = {}) => {
    const call = { url: String(url), ...options };
    if (call.url === BASE_URL + TOKEN_PATH) {
      return jsonResponse(200, { access_token: 'at_test', expires_in: 1800 });
    }
    calls.push(call);
    return responder(call);
  };
  const client = new LunixiClient({ baseUrl: BASE_URL, keyId: 'mk_test_sk_kid_1', privateKey: keys.privateKey, fetch, maxRetries: 0 });
  return { client, calls, publicKey };
}

/** The route a request hit, by method and path template. */
function routeOf(call) {
  const path = new URL(call.url).pathname;
  const hits = Object.entries(WALLET_ROUTES).filter(([, route]) => {
    if (route.method !== call.method) return false;
    const pattern = new RegExp(`^${route.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
    return pattern.test(path);
  }).map(([name]) => name);
  // `/end-users/by-external/:x` also matches `/end-users/:id/...`-shaped templates only by length; take the most literal.
  hits.sort((a, b) => WALLET_ROUTES[b].path.replace(/:[A-Za-z]+/g, '').length - WALLET_ROUTES[a].path.replace(/:[A-Za-z]+/g, '').length);
  return hits[0];
}

const W2W = { endUserId: ID.endUser, sourceWalletAccountId: ID.account, destinationWalletNo: '1234567890', amount: '12550', currency: 'TRY' };
const IBAN = { endUserId: ID.endUser, sourceWalletAccountId: ID.account, beneficiaryName: 'Ayşe Yılmaz', iban: 'TR330006100519786457841326', amount: '50000', currency: 'TRY' };
const COMPLETE = { endUserId: ID.endUser, integrityHash: HEX, nonce: NONCE, otpCode: '123456' };
const SESSION_TARGET = { programId: ID.program, externalCustomerId: 'cust-1', clientInstanceId: 'wp-7f3c9a1e2b4d' };
/** A 49.90 basket: two coffees by unit price and a shipping line. */
const BASKET = [
  { id: 'KHV-250', name: 'Filtre Kahve 250 g', price: '3990', category1: 'Gıda', itemType: 'PHYSICAL', quantity: '2', unit: 'PIECE', unitPrice: '1995', vatRate: '1' },
  { id: 'KARGO', name: 'Kargo', price: '1000', category1: 'Kargo', itemType: 'VIRTUAL', unit: 'SERVICE' },
];

/** One valid call for every public method of every wallet sub-client. */
const INVOCATIONS = {
  'ping': (w) => w.ping(),
  'programs.listMine': (w) => w.programs.listMine(),
  'programs.setCollectionAnchor': (w) => w.programs.setCollectionAnchor(ID.program, { collectionEndUserId: ID.endUser, reason: 'collection wallet' }),
  'endUsers.create': (w) => w.endUsers.create({ programId: ID.program, accountType: 'PERSONAL', phone: '+905301234567', externalCustomerId: 'cust-1' }, 'eu-create-1'),
  'endUsers.list': (w) => w.endUsers.list({ programId: ID.program, limit: 20 }),
  'endUsers.iterate': async (w) => { for await (const item of w.endUsers.iterate({ limit: 1 })) void item; },
  'endUsers.get': (w) => w.endUsers.get(ID.endUser),
  'endUsers.getByExternalId': (w) => w.endUsers.getByExternalId('cust-1', ID.program),
  'endUsers.freeze': (w) => w.endUsers.freeze(ID.endUser, { reason: 'fraud review' }, 'eu-freeze-1'),
  'endUsers.close': (w) => w.endUsers.close(ID.endUser, { reason: 'customer request' }, 'eu-close-1'),
  'endUsers.reopen': (w) => w.endUsers.reopen(ID.endUser, { reason: 'returning customer', externalCustomerId: 'cust-2' }, 'eu-reopen-1'),
  'endUsers.getBalances': (w) => w.endUsers.getBalances(ID.endUser),
  'endUsers.getKycLevel': (w) => w.endUsers.getKycLevel(ID.endUser),
  'endUsers.updateKycLevel': (w) => w.endUsers.updateKycLevel(ID.endUser, { kycLevel: 'LOW', sourceRef: 'kyc-session-1' }, 'eu-kyc-1'),
  'endUsers.getLimits': (w) => w.endUsers.getLimits(ID.endUser, { operationType: 'W2W', currency: 'TRY' }),
  'endUsers.createWallet': (w) => w.endUsers.createWallet(ID.endUser, { name: 'Savings', currencies: ['TRY'] }, 'eu-wallet-1'),
  'endUsers.startFundingCardSetup': (w) => w.endUsers.startFundingCardSetup(ID.endUser, { ...orderDetails(), returnUrl: 'https://shop.example/cards/result' }, 'fc-setup-1'),
  'endUsers.getFundingCardSetup': (w) => w.endUsers.getFundingCardSetup(ID.endUser, ID.challenge),
  'endUsers.listFundingCards': (w) => w.endUsers.listFundingCards(ID.endUser),
  'endUsers.deleteFundingCard': (w) => w.endUsers.deleteFundingCard(ID.endUser, ID.reward),
  'wallets.createAccount': (w) => w.wallets.createAccount(ID.wallet, 'USD', 'wa-create-1'),
  'wallets.lookup': (w) => w.wallets.lookup({ walletNo: '1234567890' }),
  'deposits.listInstructions': (w) => w.deposits.listInstructions(ID.endUser),
  'deposits.createInstruction': (w) => w.deposits.createInstruction(ID.endUser, { walletAccountId: ID.account, currency: 'TRY' }),
  'deposits.simulateInboundCredit': (w) => w.deposits.simulateInboundCredit({ programId: ID.program, railId: 'TESTBANK', amount: '10000', currency: 'TRY', rawReference: 'LNX-8F3K2A' }),
  'corporate.create': (w) => w.corporate.create({ programId: ID.program, code: 'ACME', name: 'Acme Ltd', ownerEndUserId: ID.endUser }, 'corp-create-1'),
  'corporate.list': (w) => w.corporate.list({ status: 'ACTIVE' }),
  'corporate.iterate': async (w) => { for await (const item of w.corporate.iterate()) void item; },
  'corporate.importEmployees': (w) => w.corporate.importEmployees(ID.corporate, [{ phone: '+905301234568', displayName: 'Mehmet' }], 'corp-import-1'),
  'corporate.offboardEmployees': (w) => w.corporate.offboardEmployees(ID.corporate, [{ externalCustomerId: 'emp-7' }], { reason: 'left' }, 'corp-off-1'),
  'fees.quote': (w) => w.fees.quote({ programId: ID.program, operationType: 'W2W', currency: 'TRY', amount: '12550' }),
  'transfers.quoteW2W': (w) => w.transfers.quoteW2W(W2W),
  'transfers.initiateW2W': (w) => w.transfers.initiateW2W({ ...W2W, otpChannel: 'SMS' }, 'w2w-init-1'),
  'transfers.completeW2W': (w) => w.transfers.completeW2W(ID.operation, COMPLETE, 'w2w-complete-1'),
  'transfers.resendW2WOtp': (w) => w.transfers.resendW2WOtp(ID.operation, { endUserId: ID.endUser, locale: 'tr' }),
  'transfers.cancelW2W': (w) => w.transfers.cancelW2W(ID.operation, { endUserId: ID.endUser }),
  'transfers.quoteW2Iban': (w) => w.transfers.quoteW2Iban(IBAN),
  'transfers.initiateW2Iban': (w) => w.transfers.initiateW2Iban(IBAN, 'w2iban-init-1'),
  'transfers.completeW2Iban': (w) => w.transfers.completeW2Iban(ID.operation, COMPLETE, 'w2iban-complete-1'),
  'withdrawals.quote': (w) => w.withdrawals.quote(IBAN),
  'withdrawals.initiate': (w) => w.withdrawals.initiate(IBAN, 'wd-init-1'),
  'withdrawals.complete': (w) => w.withdrawals.complete(ID.operation, COMPLETE, 'wd-complete-1'),
  'withdrawals.get': (w) => w.withdrawals.get(ID.operation),
  'operations.list': (w) => w.operations.list({ endUserId: ID.endUser, limit: 50 }),
  'operations.iterate': async (w) => { for await (const item of w.operations.iterate({ endUserId: ID.endUser })) void item; },
  'operations.get': (w) => w.operations.get(ID.operation),
  'operations.getReceipt': (w) => w.operations.getReceipt(ID.operation),
  'topups.startCard': (w) => w.topups.startCard({ creditWalletAccountId: ID.account, amount: '25000', currency: 'TRY', returnUrl: 'https://merchant.example/return', ...orderDetails() }, 'topup-1'),
  'topups.get': (w) => w.topups.get(ID.operation),
  'topups.refund': (w) => w.topups.refund(ID.operation, { reason: 'customer request', requesterPrincipal: 'ops-1', approverPrincipal: 'ops-2' }),
  'topups.agent': (w) => w.topups.agent({ agentId: ID.agent, creditWalletAccountId: ID.account, amount: '10000', currency: 'TRY' }, 'agent-topup-1'),
  'topups.startMethod': (w) => w.topups.startMethod({ method: 'OPEN_BANKING', creditWalletAccountId: ID.account, amount: '25000', currency: 'TRY' }, 'startMethodTopup-1'),
  'topups.getMethods': (w) => w.topups.getMethods(ID.program),
  'topups.listMethodBanks': (w) => w.topups.listMethodBanks({ programId: ID.program, method: 'OPEN_BANKING' }),
  'topups.startLoanVerification': (w) => w.topups.startLoanVerification(ID.operation, { identityNumber: '00000000000', birthDate: '1990-01-01', phone: '+905301234567' }),
  'topups.resendLoanVerification': (w) => w.topups.resendLoanVerification(ID.operation),
  'topups.getLoanOffers': (w) => w.topups.getLoanOffers(ID.operation, { verificationId: 'ver-1', code: '123456' }),
  'topups.startLoan': (w) => w.topups.startLoan(ID.operation, { offerId: 'offer-1' }, 'startLoanTopupOffer-1'),
  'payments.request': (w) => w.payments.request({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', orderRef: 'ord-1', basketItems: BASKET, orderDescription: '2 items' }, 'pay-req-1'),
  'payments.platformBuy': (w) => w.payments.platformBuy({ businessExternalCustomerId: 'business-4821', buyerExternalCustomerId: 'user-1093', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', orderRef: 'ord-1', basketItems: BASKET, orderDescription: '2 items' }, 'pay-platform-1'),
  'payments.quote': (w) => w.payments.quote({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', couponCode: 'YAZ2027', pointsToUse: '500' }),
  'payments.priceBasket': (w) => w.payments.priceBasket({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', basketItems: BASKET, orderDescription: '2 items' }),
  'payments.approve': (w) => w.payments.approve(ID.operation, { buyerEndUserId: ID.endUser, integrityHash: HEX, nonce: NONCE }, 'pay-approve-1'),
  'payments.collect': (w) => w.payments.collect({ code: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET }, 'pay-collect-1'),
  'payments.get': (w) => w.payments.get(ID.operation),
  'payments.getCommission': (w) => w.payments.getCommission(ID.business),
  'payments.refund': (w) => w.payments.refund(ID.operation, { amount: '4990', currency: 'TRY', orderRef: 'ord-1', reason: 'customer request' }, 'pay-refund-1'),
  'qr.create': (w) => w.qr.create({ qrType: WalletQrType.MERCHANT_DYNAMIC, currency: 'TRY', amount: '4990', expiresInSeconds: 600, metadata: {}, basketItems: BASKET }, 'qr-create-1'),
  'qr.list': (w) => w.qr.list({ qrType: 'MERCHANT_STATIC' }),
  'qr.iterate': async (w) => { for await (const item of w.qr.iterate()) void item; },
  'qr.get': (w) => w.qr.get(ID.qr),
  'qr.image': (w) => w.qr.image(ID.qr, { format: 'svg', scale: 4 }),
  'qr.revoke': (w) => w.qr.revoke(ID.qr),
  'qr.parse': (w) => w.qr.parse('00020101021226...'),
  'bulkPayouts.create': (w) => w.bulkPayouts.create({ programId: ID.program, sourceWalletAccountId: ID.account, currency: 'TRY', items: [{ targetType: 'WALLET', targetRef: '1234567890', amount: '100000' }] }, 'bulk-create-1'),
  'bulkPayouts.list': (w) => w.bulkPayouts.list({ status: 'DRAFT' }),
  'bulkPayouts.get': (w) => w.bulkPayouts.get(ID.batch),
  'bulkPayouts.listItems': (w) => w.bulkPayouts.listItems(ID.batch, { limit: 500 }),
  'bulkPayouts.submit': (w) => w.bulkPayouts.submit(ID.batch),
  'bulkPayouts.approve': (w) => w.bulkPayouts.approve(ID.batch, { approve: true }),
  'bulkPayouts.reject': (w) => w.bulkPayouts.reject(ID.batch, { reason: 'wrong file' }),
  'bulkPayouts.process': (w) => w.bulkPayouts.process(ID.batch),
  'bulkPayouts.retryFailed': (w) => w.bulkPayouts.retryFailed(ID.batch),
  'rewards.listEventTypes': (w) => w.rewards.listEventTypes({ status: 'ACTIVE' }),
  'rewards.submitEvent': (w) => w.rewards.submitEvent({ programId: ID.program, eventTypeCode: 'PURCHASE', eventId: 'evt-1', endUserId: ID.endUser, occurredAt: '2026-12-17T10:00:00Z' }),
  'rewards.dryRunEvent': (w) => w.rewards.dryRunEvent({ programId: ID.program, eventTypeCode: 'PURCHASE', eventId: 'evt-1', endUserId: ID.endUser, occurredAt: '2026-12-17T10:00:00Z' }),
  'rewards.attestEvent': (w) => w.rewards.attestEvent(ID.reward, { attestation: 'sig-1' }),
  'rewards.listEvents': (w) => w.rewards.listEvents(),
  'rewards.getEvent': (w) => w.rewards.getEvent(ID.reward),
  'rewards.cancelEvent': (w) => w.rewards.cancelEvent(ID.reward),
  'rewards.listAwards': (w) => w.rewards.listAwards(),
  'rewards.listGrants': (w) => w.rewards.listGrants(),
  'rewards.exportGrants': (w) => w.rewards.exportGrants(),
  'rewards.getEarnOpportunities': (w) => w.rewards.getEarnOpportunities(ID.endUser, { programId: ID.program }),
  'rewards.listHistory': (w) => w.rewards.listHistory(ID.endUser, { language: 'tr', limit: 20, kinds: 'CASHBACK,REFERRAL' }),
  'rewards.exportLedger': (w) => w.rewards.exportLedger({ types: 'CASHBACK,BADGE' }),
  'segments.list': (w) => w.segments.list(),
  'segments.listMembers': (w) => w.segments.listMembers(ID.reward, { limit: 50 }),
  'segments.addMembers': (w) => w.segments.addMembers(ID.reward, { endUserIds: [ID.endUser], reason: 'store opening list' }, 'addSegmentMembers-1'),
  'segments.removeMembers': (w) => w.segments.removeMembers(ID.reward, { endUserIds: [ID.endUser], reason: 'store opening list' }, 'removeSegmentMembers-1'),
  'loyalty.getSummary': (w) => w.loyalty.getSummary(ID.endUser),
  'loyalty.listLedger': (w) => w.loyalty.listLedger(ID.endUser, { limit: 20 }),
  'loyalty.redeem': (w) => w.loyalty.redeem(ID.endUser, { loyaltyProgramId: ID.program, walletAccountId: ID.account, points: '500' }, 'redeemLoyaltyPoints-1'),
  'promoCredits.grant': (w) => w.promoCredits.grant({ programId: ID.program, campaignId: ID.reward, endUserId: ID.endUser, amountMinor: '5000', reasonCode: 'GOODWILL', externalRef: 'promo-1' }, 'grantPromoCredit-1'),
  'promoCredits.list': (w) => w.promoCredits.list(),
  'promoCredits.reverse': (w) => w.promoCredits.reverse(ID.reward),
  'referrals.getOrCreateCode': (w) => w.referrals.getOrCreateCode(ID.endUser),
  'referrals.setCustomCode': (w) => w.referrals.setCustomCode(ID.endUser, { referralCode: 'ADA2026' }),
  'referrals.getSummary': (w) => w.referrals.getSummary(ID.endUser),
  'referrals.createInvite': (w) => w.referrals.createInvite(ID.endUser, { phone: '+905301234567', sendSms: true, language: 'tr' }),
  'referrals.listInvites': (w) => w.referrals.listInvites(ID.endUser),
  'referrals.validateCode': (w) => w.referrals.validateCode('ADA2026', { programId: ID.program }),
  'referrals.attach': (w) => w.referrals.attach({ refereeEndUserId: ID.endUser }),
  'referrals.getFunnel': (w) => w.referrals.getFunnel(),
  'referrals.listTopReferrers': (w) => w.referrals.listTopReferrers({ programId: ID.program }),
  'referrals.list': (w) => w.referrals.list(),
  'referrals.get': (w) => w.referrals.get(ID.reward),
  'coupons.redeem': (w) => w.coupons.redeem({ programId: ID.program, endUserId: ID.endUser }, 'redeemCoupon-1'),
  'coupons.claimCode': (w) => w.coupons.claimCode(ID.reward, { programId: ID.program, endUserId: ID.endUser, requestRef: 'claim-1', language: 'tr' }),
  'coupons.verifyPartner': (w) => w.coupons.verifyPartner({ programId: ID.program, couponCode: 'PARTNER2027' }),
  'coupons.redeemPartner': (w) => w.coupons.redeemPartner({ programId: ID.program, couponCode: 'PARTNER2027', partnerReference: 'pos-1' }, 'partner-redeem-1'),
  'coupons.listForEndUser': (w) => w.coupons.listForEndUser(ID.endUser, { programId: ID.program }),
  'coupons.createCode': (w) => w.coupons.createCode(ID.reward, { code: '123456' }),
  'coupons.generateCodes': (w) => w.coupons.generateCodes(ID.reward, { count: 10 }, 'generateCouponCodes-1'),
  'coupons.listCodes': (w) => w.coupons.listCodes(ID.reward),
  'coupons.setCodeStatus': (w) => w.coupons.setCodeStatus(ID.reward, { status: 'ACTIVE' }),
  'coupons.getCodeQr': (w) => w.coupons.getCodeQr(ID.reward),
  'coupons.listRedemptions': (w) => w.coupons.listRedemptions(),
  'quests.listForEndUser': (w) => w.quests.listForEndUser(ID.endUser, { programId: ID.program }),
  'quests.listProgress': (w) => w.quests.listProgress(),
  'leaderboards.get': (w) => w.leaderboards.get(ID.reward),
  'leaderboards.listPeriods': (w) => w.leaderboards.listPeriods(ID.reward),
  'leaderboards.listStandings': (w) => w.leaderboards.listStandings(ID.reward),
  'campaigns.listTemplates': (w) => w.campaigns.listTemplates(),
  'campaigns.createFromTemplate': (w) => w.campaigns.createFromTemplate({ templateKey: 'REFERRAL_BASIC', programId: ID.program, name: 'Spring', asset: 'TRY', rewardQuantity: '1000' }),
  'campaigns.list': (w) => w.campaigns.list(),
  'campaigns.create': (w) => w.campaigns.create({ programId: ID.program, name: 'Spring', asset: 'TRY' }),
  'campaigns.get': (w) => w.campaigns.get(ID.reward),
  'campaigns.copy': (w) => w.campaigns.copy(ID.reward),
  'campaigns.createVersion': (w) => w.campaigns.createVersion(ID.reward),
  'campaigns.updateVersion': (w) => w.campaigns.updateVersion(ID.reward),
  'campaigns.submitVersion': (w) => w.campaigns.submitVersion(ID.reward),
  'campaigns.setStatus': (w) => w.campaigns.setStatus(ID.reward, { targetStatus: 'PAUSED' }),
  'campaigns.resume': (w) => w.campaigns.resume(ID.reward),
  'campaigns.updateDisplay': (w) => w.campaigns.updateDisplay(ID.reward, { displayMetadata: { title: 'Spring' } }),
  'campaigns.updateEngagementSettings': (w) => w.campaigns.updateEngagementSettings(ID.reward),
  'campaigns.updateCouponPaymentSettings': (w) => w.campaigns.updateCouponPaymentSettings(ID.reward, { usableAtPayment: true, minPaymentAmountMinor: '10000' }),
  'campaigns.requestSponsorActivation': (w) => w.campaigns.requestSponsorActivation(ID.reward),
  'campaigns.resendSponsorCode': (w) => w.campaigns.resendSponsorCode(ID.reward),
  'campaigns.confirmSponsorCode': (w) => w.campaigns.confirmSponsorCode(ID.reward, { code: '123456' }),
  'campaigns.cancelSponsorRequest': (w) => w.campaigns.cancelSponsorRequest(ID.reward),
  'campaigns.getSponsorBudget': (w) => w.campaigns.getSponsorBudget(ID.reward),
  'campaigns.increaseSponsorBudget': (w) => w.campaigns.increaseSponsorBudget(ID.reward, { newTotalBudgetMinor: '100000' }),
  'campaigns.decreaseSponsorBudget': (w) => w.campaigns.decreaseSponsorBudget(ID.reward, { newTotalBudgetMinor: '100000' }),
  'campaigns.getEngagementReport': (w) => w.campaigns.getEngagementReport(ID.reward),
  'campaigns.requestBudgetChange': (w) => w.campaigns.requestBudgetChange(ID.reward, { newBudgetMinor: '2500000', reason: 'holiday demand' }),
  'campaigns.listBudgetChanges': (w) => w.campaigns.listBudgetChanges(ID.reward, { status: 'PENDING', limit: 20 }),
  'campaigns.getAnnouncement': (w) => w.campaigns.getAnnouncement(ID.reward),
  'campaigns.setAnnouncement': (w) => w.campaigns.setAnnouncement(ID.reward, { channels: ['IN_APP', 'EMAIL'], audience: 'SEGMENT', segmentId: ID.reward, title: 'Weekend cashback', body: '10 percent back on weekend payments.', sendAt: '2027-03-06T10:00:00+03:00' }),
  'campaigns.removeAnnouncement': (w) => w.campaigns.removeAnnouncement(ID.reward),
  'campaigns.previewAnnouncement': (w) => w.campaigns.previewAnnouncement(ID.reward, { channels: ['SMS'], audience: 'CAMPAIGN_ELIGIBLE', title: 'Weekend cashback', body: '10 percent back.' }),
  'customerSessions.start': (w) => w.customerSessions.start({ ...SESSION_TARGET, clientLabel: 'Mağaza: example.com', locale: 'tr' }, 'cs-start-1', { endUserIp: '203.0.113.10' }),
  'customerSessions.resend': (w) => w.customerSessions.resend({ ...SESSION_TARGET, challengeId: ID.challenge }),
  'customerSessions.complete': (w) => w.customerSessions.complete({ ...SESSION_TARGET, challengeId: ID.challenge, code: '123456', newPassword: 'wallet-pass-2026' }),
  'customerSessions.refresh': (w) => w.customerSessions.refresh('at_custr_refresh_1'),
  'customerSessions.revoke': (w) => w.customerSessions.revoke({ ...SESSION_TARGET, reason: 'USER_DELETED' }),
};

/** Every public method of the wallet client and its sub-clients. */
function publicMethods(wallet) {
  const names = ['ping'];
  for (const [group, sub] of Object.entries(wallet)) {
    if (group === 'api') continue;
    for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(sub))) {
      if (name !== 'constructor' && typeof sub[name] === 'function') names.push(`${group}.${name}`);
    }
  }
  return names.sort();
}

function walletResponder(call) {
  if (call.url.includes('/image')) return binaryResponse(SVG, 'image/svg+xml');
  return jsonResponse(200, successEnvelope({ items: [], nextCursor: null }));
}

test('every wallet method is covered by this test (a new method fails until it is listed and signed)', () => {
  const { client } = makeClient();
  assert.ok(client.wallet instanceof WalletClient);
  assert.deepEqual(publicMethods(client.wallet), Object.keys(INVOCATIONS).sort());
});

test('every wallet call is signed the way SignatureGuard verifies it', async () => {
  const { client, calls, publicKey } = makeClient(walletResponder);
  for (const [name, invoke] of Object.entries(INVOCATIONS)) {
    const before = calls.length;
    await invoke(client.wallet);
    assert.ok(calls.length > before, `${name} sent no request`);
    for (const call of calls.slice(before)) {
      assert.equal(signatureGuardVerdict(call, publicKey), 'OK', `${name} → ${call.method} ${call.url}`);
    }
  }
});

test('the methods reach all 162 wallet routes, each with the gateway\'s Idempotency-Key rule', async () => {
  const { client, calls } = makeClient(walletResponder);
  for (const invoke of Object.values(INVOCATIONS)) await invoke(client.wallet);
  const hit = new Set();
  for (const call of calls) {
    const name = routeOf(call);
    assert.ok(name, `no route matches ${call.method} ${call.url}`);
    hit.add(name);
    const hasKey = Boolean(call.headers['Idempotency-Key']);
    assert.equal(hasKey, WALLET_ROUTES[name].idempotencyKey, `${name}: Idempotency-Key ${hasKey ? 'sent' : 'missing'}`);
  }
  assert.equal(Object.keys(WALLET_ROUTES).length, 162);
  assert.deepEqual([...hit].sort(), Object.keys(WALLET_ROUTES).sort());
});

test('bodies carry only the fields the gateway DTO accepts (forbidNonWhitelisted)', async () => {
  const { client, calls } = makeClient(walletResponder);
  for (const invoke of Object.values(INVOCATIONS)) await invoke(client.wallet);
  for (const call of calls) {
    const route = WALLET_ROUTES[routeOf(call)];
    if (!call.body) continue;
    const allowed = new Set([...(route.required || []), ...(route.optional || [])]);
    for (const key of Object.keys(JSON.parse(call.body))) assert.ok(allowed.has(key), `${route.path}: ${key}`);
  }
});

test('local validation fails before anything is sent', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  const cases = [
    [() => w.transfers.quoteW2W({ ...W2W, amount: 125.5 }), /minor units/],
    [() => w.transfers.quoteW2W({ ...W2W, amount: '125.50' }), /minor units/],
    [() => w.transfers.quoteW2W({ ...W2W, businessAccountId: ID.business }), /does not accept businessAccountId/],
    [() => w.transfers.quoteW2W({ sourceWalletAccountId: ID.account, amount: '1', currency: 'TRY' }), /requires endUserId/],
    [() => w.payments.approve(ID.operation, { integrityHash: HEX, nonce: NONCE }, 'k1'), /requires buyerEndUserId/],
    [() => w.topups.refund(ID.operation, { reason: 'customer request', requesterPrincipal: 'ops-1' }), /requires approverPrincipal/],
    [() => w.transfers.initiateW2W(W2W), /Idempotency-Key is required/],
    [() => w.transfers.initiateW2W(W2W, '   '), /Idempotency-Key is required/],
    [() => w.transfers.initiateW2W(W2W, 'k'.repeat(129)), /1-128/],
    [() => w.endUsers.get(''), /endUserId is required/],
    [() => w.endUsers.list({ phone: '+90' }), /does not accept the filter/],
    [() => w.bulkPayouts.create({ programId: ID.program, sourceWalletAccountId: ID.account, currency: 'TRY', items: [] }, 'k'), /non-empty array/],
    [() => w.bulkPayouts.create({ programId: ID.program, sourceWalletAccountId: ID.account, currency: 'TRY', items: [{ targetType: 'IBAN', targetRef: 'TR..', amount: 1.5 }] }, 'k'), /minor units/],
    [() => w.corporate.importEmployees(ID.corporate, [{ displayName: 'no phone' }], 'k'), /requires phone/],
    [() => w.endUsers.create({ programId: ID.program, accountType: 'PERSONAL', externalCustomerId: 'cust-1' }, 'k'), /requires phone for accountType PERSONAL/],
    [() => w.endUsers.create({ programId: ID.program, accountType: 'BUSINESS' }, 'k'), /requires externalCustomerId for a BUSINESS end user without phone/],
    [() => w.qr.image(ID.qr, { format: 'jpg' }), /format/],
    [() => w.transfers.completeW2W(ID.operation, { ...COMPLETE, operationId: ID.endUser }, 'k'), /must match/],
  ];
  for (const [run, message] of cases) {
    await assert.rejects(run, (error) => error instanceof ConfigurationError && message.test(error.message), String(message));
  }
  assert.equal(calls.length, 0);
});

test('an integer amount is sent as its digit string; complete bodies carry the operation id', async () => {
  const { client, calls } = makeClient();
  await client.wallet.transfers.quoteW2W({ ...W2W, amount: "12550" });
  await client.wallet.transfers.completeW2W(ID.operation, COMPLETE, 'k1');
  assert.equal(JSON.parse(calls[0].body).amount, '12550');
  assert.equal(JSON.parse(calls[1].body).operationId, ID.operation);
  assert.ok(calls[1].url.endsWith(`/transfers/w2w/${ID.operation}/complete`));
});

test('lists read both wallet list shapes and iterate follows the cursor', async () => {
  const pages = [
    successEnvelope({ operations: [{ id: 'op1' }], nextCursor: 'c2' }, { pageInfo: { hasMore: true, nextCursor: 'c2' } }),
    successEnvelope({ operations: [{ id: 'op2' }], nextCursor: null }),
  ];
  const { client, calls } = makeClient(() => jsonResponse(200, pages.shift()));
  const ids = [];
  for await (const op of client.wallet.operations.iterate({ endUserId: ID.endUser })) ids.push(op.id);
  assert.deepEqual(ids, ['op1', 'op2']);
  assert.ok(calls[1].url.includes('cursor=c2'));

  const { client: c2 } = makeClient(() => jsonResponse(200, successEnvelope({ items: [{ id: 'eu1' }], nextCursor: 'n' })));
  const page = await c2.wallet.endUsers.list();
  assert.deepEqual(page.items, [{ id: 'eu1' }]);
  assert.equal(page.nextCursor, 'n');
  assert.equal(page.hasMore, true);
});

test('QR image returns the bytes, not the envelope', async () => {
  const { client, calls } = makeClient(() => binaryResponse(SVG, 'image/svg+xml'));
  const image = await client.wallet.qr.image(ID.qr, { format: 'svg' });
  assert.equal(image.contentType, 'image/svg+xml');
  assert.ok(image.data.equals(SVG));
  assert.ok(calls[0].url.endsWith(`/qr/${ID.qr}/image?format=svg`));
});

test('gateway errors surface as ApiError with the wallet code', async () => {
  const { client } = makeClient(() => jsonResponse(403, { code: 'WALLET_INSUFFICIENT_SCOPE', message: 'missing scope' }, { 'x-request-id': 'r-9' }));
  await assert.rejects(
    () => client.wallet.transfers.initiateW2Iban(IBAN, 'k1'),
    (error) => error instanceof ApiError && error.statusCode === 403 && error.code === 'WALLET_INSUFFICIENT_SCOPE' && error.requestId === 'r-9',
  );
});

test('fee rules: the quote takes the customer and context, initiate takes the signed fee quote back', async () => {
  const quote = {
    feeAmount: '250', taxTotal: '0', totalCharge: '250', clamp: null,
    appliedRuleKey: 'r-1', appliedRuleName: 'First 3 transfers free', resultKind: 'ALLOWANCE', tariffFee: '250',
    feeQuoteToken: 'signed.quote', allowance: { unit: 'COUNT', period: 'MONTH', limit: '3', remaining: '2', partial: false },
  };
  const { client, calls } = makeClient(() => jsonResponse(200, successEnvelope(quote)));
  const answer = await client.wallet.fees.quote({
    programId: ID.program, operationType: WalletFeeOperationType.W2IBAN_WITHDRAW, currency: 'TRY', amount: '50000',
    endUserId: ID.endUser, rail: WalletFeeRail.FAST, recipientType: 'PERSONAL', merchantEndUserId: ID.business,
  });
  assert.deepEqual(answer, quote);
  await client.wallet.transfers.initiateW2Iban({ ...IBAN, feeQuoteToken: answer.feeQuoteToken }, 'w2iban-fee-1');
  await client.wallet.transfers.initiateW2W({ ...W2W, feeQuoteToken: 'signed.quote' }, 'w2w-fee-1');
  await client.wallet.withdrawals.initiate({ ...IBAN, feeQuoteToken: 'signed.quote' }, 'wd-fee-1');
  const bodies = calls.filter((call) => call.body).map((call) => JSON.parse(call.body));
  assert.equal(bodies[0].endUserId, ID.endUser);
  assert.equal(bodies[0].rail, 'FAST');
  for (const body of bodies.slice(1)) assert.equal(body.feeQuoteToken, 'signed.quote');
});

test('fee rules: a card spending quote carries the merchant code, spend region and card entry mode', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, successEnvelope({ feeAmount: '150', taxTotal: '0', totalCharge: '150' })));
  await client.wallet.fees.quote({
    programId: ID.program, operationType: WalletFeeOperationType.CARD_AUTH, currency: 'TRY', amount: '50000',
    merchantCode: '5411', spendRegion: WalletFeeSpendRegion.INTERNATIONAL, cardEntryMode: WalletFeeCardEntryMode.CONTACTLESS,
  });
  const body = JSON.parse(calls.filter((call) => call.body)[0].body);
  assert.equal(body.operationType, 'CARD_AUTH');
  assert.equal(body.merchantCode, '5411');
  assert.equal(body.spendRegion, 'INTERNATIONAL');
  assert.equal(body.cardEntryMode, 'CONTACTLESS');
  for (const field of ['merchantCode', 'spendRegion', 'cardEntryMode']) {
    assert.ok(WALLET_ROUTES.quoteFees.optional.includes(field), field);
  }
  assert.deepEqual(Object.values(WalletFeeSpendRegion), ['DOMESTIC', 'INTERNATIONAL']);
  assert.deepEqual(Object.values(WalletFeeCardEntryMode), ['CONTACTLESS', 'CHIP', 'ECOMMERCE', 'OTHER']);
});

test('fee rules: a card top-up quote flags an amount the fee would consume', async () => {
  const quote = { feeAmount: '500', taxTotal: '0', totalCharge: '500', amountTooLow: true };
  const { client } = makeClient(() => jsonResponse(200, successEnvelope(quote)));
  const answer = await client.wallet.fees.quote({
    programId: ID.program, operationType: WalletFeeOperationType.TOPUP_CARD, currency: 'TRY', amount: '300',
  });
  assert.equal(answer.amountTooLow, true);
  assert.equal(WalletFeeErrorCode.TOPUP_AMOUNT_TOO_LOW, 'WALLET_TOPUP_AMOUNT_TOO_LOW');
});

test('fee rules: values follow the gateway', () => {
  assert.equal(Object.keys(WalletFeeOperationType).length, 15);
  assert.equal(WalletFeeOperationType.CARD_AUTH, 'CARD_AUTH');
  for (const name of ['CASHOUT_ATM', 'CASHOUT_QR', 'TOPUP_TRANSFER', 'BULK_PAYOUT_WALLET', 'BULK_PAYOUT_IBAN', 'CRYPTO_SWAP', 'CRYPTO_TRANSFER']) {
    assert.equal(WalletFeeOperationType[name], name);
  }
  assert.equal(WalletOperationType.FEE_GOODWILL_CREDIT, 'FEE_GOODWILL_CREDIT');
  assert.deepEqual(Object.values(WalletFeeResultKind), ['NO_TARIFF', 'TARIFF', 'OWN_FEE', 'DISCOUNT', 'FREE', 'ALLOWANCE']);
  assert.deepEqual(Object.values(WalletFeeReason), ['NO_FEE', 'TARIFF', 'OWN_FEE', 'DISCOUNT', 'FREE', 'ALLOWANCE']);
  assert.equal(Object.keys(WalletInitiationChannel).length, 14);
  assert.deepEqual(Object.values(WalletFeeAllowancePeriod), ['DAY', 'WEEK', 'MONTH', 'YEAR', 'LIFETIME']);
  assert.equal(WalletFeeErrorCode.BULK_INSUFFICIENT_FUNDS, 'WALLET_BULK_INSUFFICIENT_FUNDS');
});

test('fee rules: a changed fee asks for a new quote, other refusals do not', async () => {
  for (const message of [
    'quote expired: fee changed since quote — re-quote required',
    'quote expired: fee quote is no longer valid — re-quote required',
    'quote expired: fee schedule version changed since quote — re-quote required',
  ]) assert.equal(isWalletFeeRequoteRequired('WALLET_VALIDATION', message), true, message);
  assert.equal(isWalletFeeRequoteRequired('WALLET_INTEGRITY_INVALID', 'fee quote token invalid'), true);
  assert.equal(isWalletFeeRequoteRequired('WALLET_VALIDATION', 'amount must be positive'), false);
  assert.equal(isWalletFeeRequoteRequired('WALLET_LIMIT_EXCEEDED', 'quote expired: re-quote required'), false);
  assert.equal(isWalletFeeRequoteRequired(undefined, undefined), false);

  const { client } = makeClient(() => jsonResponse(400, { code: 'WALLET_VALIDATION', message: 'quote expired: fee changed since quote — re-quote required' }));
  await assert.rejects(
    () => client.wallet.transfers.initiateW2Iban({ ...IBAN, feeQuoteToken: 'signed.quote' }, 'k-requote'),
    (error) => error instanceof ApiError && isWalletFeeRequoteRequired(error.code, error.message),
  );
});

test('fee rules: card fee status, bulk shortfall details and fee refund purpose', async () => {
  assert.deepEqual(Object.values(WalletCardFeeStatus), ['NONE', 'RESERVED', 'CHARGED', 'RETURNED']);
  assert.equal(walletFeeRefundMovement('FEE_REFUND:CASHOUT_ATM'), 'CASHOUT_ATM');
  assert.equal(walletFeeRefundMovement('FEE_REFUND:CARD_AUTH'), 'CARD_AUTH');
  for (const purpose of [null, undefined, '', 'ORDER', 'FEE_REFUND:', 'FEE_REFUND:x y']) {
    assert.equal(walletFeeRefundMovement(purpose), null, String(purpose));
  }
  const details = {
    requiredMinor: '150310', availableMinor: '150000', shortfallMinor: '310',
    amountMinor: '150000', feeTotalMinor: '300', taxTotalMinor: '10', currency: 'TRY',
  };
  assert.deepEqual([...WALLET_BULK_INSUFFICIENT_FUNDS_DETAIL_FIELDS], Object.keys(details));
  const { client } = makeClient(() => jsonResponse(422, { code: 'WALLET_BULK_INSUFFICIENT_FUNDS', message: 'source balance does not cover', details }));
  await assert.rejects(
    () => client.wallet.bulkPayouts.approve(ID.batch, { approve: true }),
    (error) => error instanceof ApiError && error.statusCode === 422 && error.code === 'WALLET_BULK_INSUFFICIENT_FUNDS'
      && error.response.details.shortfallMinor === '310',
  );
});

test('basket: payments, collect and a merchant dynamic QR send the items the gateway validates', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  const card = new BasketItem({ id: 'KUPA-01', name: 'Kupa', price: '4990', category1: 'Ev', itemType: BasketItem.TYPE_PHYSICAL });
  await w.payments.request({ buyerPhone: '+905301234567', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', basketItems: [card], orderDescription: 'Kupa' }, 'b-1');
  await w.payments.collect({ code: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET }, 'b-2');
  await w.qr.create({ qrType: WalletQrType.MERCHANT_DYNAMIC, currency: 'TRY', amount: '4990', basketItems: BASKET }, 'b-3');
  await w.qr.create({ qrType: WalletQrType.MERCHANT_STATIC, currency: 'TRY' }, 'b-4');
  const bodies = calls.map((call) => JSON.parse(call.body));
  assert.deepEqual(bodies[0].basketItems, [{ id: 'KUPA-01', name: 'Kupa', price: '4990', category1: 'Ev', itemType: 'PHYSICAL' }]);
  assert.equal(bodies[0].orderDescription, 'Kupa');
  assert.deepEqual(bodies[1].basketItems, BASKET);
  assert.deepEqual(bodies[2].basketItems, BASKET);
  assert.equal(bodies[3].basketItems, undefined);
});

test('coupon and points at payment: request, quote and collect send them; collect refuses points locally', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.payments.request({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', basketItems: BASKET, couponCode: 'YAZ2027', pointsToUse: '500' }, 'd-1');
  await w.payments.quote({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', couponCode: 'YAZ2027' });
  await w.payments.collect({ code: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET, couponCode: 'YAZ2027' }, 'd-2');
  const bodies = calls.map((call) => JSON.parse(call.body));
  assert.equal(bodies[0].couponCode, 'YAZ2027');
  assert.equal(bodies[0].pointsToUse, '500');
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/api\/v1\/wallet\/payments\/quote$/);
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
  assert.deepEqual(bodies[1], { buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', couponCode: 'YAZ2027' });
  assert.equal(bodies[2].couponCode, 'YAZ2027');
  const sent = calls.length;
  await assert.rejects(
    () => w.payments.collect({ code: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET, pointsToUse: '500' }, 'd-3'),
    /does not accept pointsToUse/,
  );
  await assert.rejects(() => w.payments.quote({ amount: '4990' }), /requires currency/);
  assert.equal(calls.length, sent);
});

test('close / reopen need the Idempotency-Key; coupon payment settings keep usableAtPayment false; invite SMS fields', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.endUsers.reopen(ID.endUser, { externalCustomerId: 'cust-2' }, 'eu-reopen-2');
  await w.campaigns.updateCouponPaymentSettings(ID.reward, { usableAtPayment: false });
  await w.referrals.createInvite(ID.endUser, { phone: '+905301234567', sendSms: true });
  await w.campaigns.resume(ID.reward);
  const bodies = calls.map((call) => (call.body ? JSON.parse(call.body) : undefined));
  assert.match(calls[0].url, /\/end-users\/[^/]+\/reopen$/);
  assert.equal(calls[0].headers['Idempotency-Key'], 'eu-reopen-2');
  assert.deepEqual(bodies[0], { externalCustomerId: 'cust-2' });
  assert.equal(calls[1].method, 'PUT');
  assert.deepEqual(bodies[1], { usableAtPayment: false });
  assert.deepEqual(bodies[2], { phone: '+905301234567', sendSms: true });
  assert.equal(calls[3].method, 'POST');
  assert.match(calls[3].url, /\/campaigns\/[^/]+\/resume$/);
  const sent = calls.length;
  await assert.rejects(() => w.endUsers.close(ID.endUser, { reason: 'x' }), /Idempotency-Key/);
  await assert.rejects(() => w.campaigns.updateCouponPaymentSettings(ID.reward, { minPaymentAmountMinor: '100' }), /requires usableAtPayment/);
  await assert.rejects(() => w.rewards.listHistory(ID.endUser, { types: 'CASHBACK' }), /does not accept the filter/);
  assert.equal(calls.length, sent);
});

test('business end user without phone, W2W cancel and operation lookup filters', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.endUsers.create({ programId: ID.program, accountType: 'BUSINESS', externalCustomerId: 'biz-1' }, 'eu-biz-1');
  await w.transfers.cancelW2W(ID.operation, { endUserId: ID.endUser });
  await w.operations.list({ createdFrom: '2026-12-22T00:00:00Z', createdTo: '2026-12-23T00:00:00Z', orderRefPrefix: 'TABLE-12-', idempotencyKey: 'ord-1' });
  assert.deepEqual(JSON.parse(calls[0].body), { programId: ID.program, accountType: 'BUSINESS', externalCustomerId: 'biz-1' });
  assert.match(calls[1].url, /\/transfers\/w2w\/[^/]+\/cancel$/);
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
  assert.deepEqual(JSON.parse(calls[1].body), { endUserId: ID.endUser });
  const query = new URL(calls[2].url, 'http://x').searchParams;
  assert.equal(query.get('createdFrom'), '2026-12-22T00:00:00Z');
  assert.equal(query.get('createdTo'), '2026-12-23T00:00:00Z');
  assert.equal(query.get('orderRefPrefix'), 'TABLE-12-');
  assert.equal(query.get('idempotencyKey'), 'ord-1');
});

test('basket: local checks fail before anything is sent', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  const pay = { buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER' };
  const item = BASKET[1];
  const cases = [
    [() => w.payments.request(pay, 'k'), /requires basketItems/],
    [() => w.payments.collect({ code: 'CPM123456', amount: '4990', currency: 'TRY' }, 'k'), /requires basketItems/],
    [() => w.payments.request({ ...pay, basketItems: [] }, 'k'), /non-empty array/],
    [() => w.payments.request({ ...pay, basketItems: Array.from({ length: 201 }, () => ({ ...item, price: '1' })) }, 'k'), /at most 200/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', insuranceCategory: 'TRAVEL' }] }, 'k'), /does not accept insuranceCategory/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', category1: '' }] }, 'k'), /requires category1/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: 4990 }] }, 'k'), /minor units/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', vatAmount: '1.5' }] }, 'k'), /minor units/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', itemType: 'SERVICE' }] }, 'k'), /itemType/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', unit: 'BOX' }] }, 'k'), /unit must be one of/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', quantity: '0' }] }, 'k'), /quantity/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', quantity: '1.2345' }] }, 'k'), /quantity/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4990', vatRate: '120' }] }, 'k'), /vatRate/],
    [() => w.payments.request({ ...pay, basketItems: BASKET, orderDescription: 'x'.repeat(141) }, 'k'), /orderDescription/],
    [() => w.payments.request({ ...pay, basketItems: [{ ...item, price: '4000' }] }, 'k'), /add up to 4000, not to amount 4990/],
    [() => w.qr.create({ qrType: WalletQrType.MERCHANT_DYNAMIC, currency: 'TRY', amount: '4990' }, 'k'), /requires basketItems/],
    [() => w.qr.create({ qrType: WalletQrType.P2P_DYNAMIC, currency: 'TRY', amount: '4990', basketItems: BASKET }, 'k'), /only with qrType MERCHANT_DYNAMIC/],
    [() => w.qr.create({ qrType: WalletQrType.MERCHANT_STATIC, currency: 'TRY', orderDescription: 'x' }, 'k'), /only with qrType MERCHANT_DYNAMIC/],
  ];
  for (const [run, message] of cases) {
    await assert.rejects(run, (error) => error instanceof ConfigurationError && message.test(error.message), String(message));
  }
  assert.equal(calls.length, 0);
});

test('basket: values follow the gateway', async () => {
  assert.deepEqual(Object.values(WalletBasketUnit), ['PIECE', 'KG', 'G', 'L', 'ML', 'M', 'HOUR', 'DAY', 'MONTH', 'SERVICE']);
  assert.deepEqual(Object.values(WalletBasketErrorCode), ['WALLET_BASKET_REQUIRED', 'WALLET_BASKET_INVALID', 'WALLET_BASKET_TOTAL_MISMATCH', 'WALLET_BASKET_TOO_LARGE']);
  assert.deepEqual([...WALLET_BASKET_ITEM_FIELDS.required], ['id', 'name', 'price', 'category1', 'itemType']);
  assert.ok(WALLET_ROUTES.requestPayment.required.includes('basketItems'));
  assert.ok(WALLET_ROUTES.collectByCode.required.includes('basketItems'));
  assert.ok(WALLET_ROUTES.createQr.optional.includes('basketItems'));
  const { client } = makeClient(() => jsonResponse(400, { code: 'WALLET_BASKET_TOTAL_MISMATCH', message: 'basketItems: sum of item prices must equal amount' }));
  await assert.rejects(
    () => client.wallet.payments.request({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', basketItems: BASKET }, 'k-basket'),
    (error) => error instanceof ApiError && error.code === WalletBasketErrorCode.TOTAL_MISMATCH,
  );
});

test('instant discount: priceBasket is sent without a key and the payments carry the quote', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.payments.priceBasket({ paymentCode: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET });
  await w.payments.request({ buyerWalletNo: '1234567890', amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', basketItems: BASKET, priceQuoteId: 'q-1' }, 'pq-1');
  await w.payments.collect({ code: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET, priceQuoteId: 'q-1' }, 'pq-2');
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/api\/v1\/wallet\/baskets\/price$/);
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
  assert.deepEqual(JSON.parse(calls[0].body), { paymentCode: 'CPM123456', amount: '4990', currency: 'TRY', basketItems: BASKET });
  assert.equal(JSON.parse(calls[1].body).priceQuoteId, 'q-1');
  assert.equal(JSON.parse(calls[2].body).priceQuoteId, 'q-1');
  const sent = calls.length;
  await assert.rejects(() => w.payments.priceBasket({ amount: '4990', currency: 'TRY', basketItems: BASKET, businessAccountId: ID.business }), /does not accept businessAccountId/);
  await assert.rejects(() => w.payments.priceBasket({ amount: '4990', currency: 'TRY' }), /basketItems/);
  assert.equal(calls.length, sent);
});

test('funding cards: setup with the key, read, list and delete', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.endUsers.startFundingCardSetup(ID.endUser, { ...orderDetails(), returnUrl: 'https://shop.example/cards/result' }, 'fc-setup-1');
  await w.endUsers.getFundingCardSetup(ID.endUser, ID.challenge);
  await w.endUsers.listFundingCards(ID.endUser);
  await w.endUsers.deleteFundingCard(ID.endUser, ID.reward);
  assert.match(calls[0].url, new RegExp(`/end-users/${ID.endUser}/funding-cards/setup$`));
  assert.equal(calls[0].headers['Idempotency-Key'], 'fc-setup-1');
  assert.equal(JSON.parse(calls[0].body).returnUrl, 'https://shop.example/cards/result');
  assert.match(calls[1].url, new RegExp(`/funding-cards/setups/${ID.challenge}$`));
  assert.equal(calls[2].method, 'GET');
  assert.match(calls[2].url, /\/funding-cards$/);
  assert.equal(calls[3].method, 'DELETE');
  assert.match(calls[3].url, new RegExp(`/funding-cards/${ID.reward}$`));
  const sent = calls.length;
  await assert.rejects(() => w.endUsers.startFundingCardSetup(ID.endUser, orderDetails()), /Idempotency-Key/);
  await assert.rejects(() => w.endUsers.startFundingCardSetup(ID.endUser, { returnUrl: 'https://shop.example/r' }, 'fc-setup-2'), /requires buyer, billingAddress/);
  assert.equal(calls.length, sent);
});

test('coupon codes: claim and partner verify without a key, partner redeem with one', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.coupons.claimCode(ID.reward, { programId: ID.program, endUserId: ID.endUser, requestRef: 'claim-1' });
  await w.coupons.verifyPartner({ programId: ID.program, couponCode: 'PARTNER2027' });
  await w.coupons.redeemPartner({ programId: ID.program, couponCode: 'PARTNER2027', partnerReference: 'pos-1' }, 'partner-redeem-1');
  await w.coupons.listRedemptions({ channel: 'PARTNER' });
  assert.match(calls[0].url, new RegExp(`/campaigns/${ID.reward}/claim-code$`));
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
  assert.match(calls[1].url, /\/coupons\/partner\/verify$/);
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
  assert.match(calls[2].url, /\/coupons\/partner\/redeem$/);
  assert.equal(calls[2].headers['Idempotency-Key'], 'partner-redeem-1');
  assert.deepEqual(JSON.parse(calls[2].body), { programId: ID.program, couponCode: 'PARTNER2027', partnerReference: 'pos-1' });
  assert.equal(new URL(calls[3].url).searchParams.get('channel'), 'PARTNER');
  const sent = calls.length;
  await assert.rejects(() => w.coupons.redeemPartner({ programId: ID.program, couponCode: 'PARTNER2027' }), /Idempotency-Key/);
  await assert.rejects(() => w.coupons.claimCode(ID.reward, { programId: ID.program }), /requires endUserId/);
  assert.equal(calls.length, sent);
});

test('top-up form methods and the new campaign fields are sent as given', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.topups.startCard({ creditWalletAccountId: ID.account, amount: '25000', currency: 'TRY', ...orderDetails(), paymentMethods: [WalletTopupFormMethod.CARD, WalletTopupFormMethod.BANK_TRANSFER] }, 'tc-1');
  await w.campaigns.create({ programId: ID.program, name: 'Till', asset: 'TRY', calculatorType: WalletCampaignCalculatorType.NTH_ITEM_DISCOUNT, calculatorParams: { nth: 2, bps: 5000 }, applyMode: WalletCampaignApplyMode.INSTANT, rewardSpendScope: { categories: ['GROCERY'] } });
  await w.campaigns.create({ programId: ID.program, name: 'Partner', asset: 'TRY', kind: 'COUPON', redemptionChannel: WalletCouponRedemptionChannel.PARTNER, partnerName: 'Cinema' });
  await w.campaigns.createFromTemplate({ templateKey: 'BUNDLE', programId: ID.program, name: 'Bundle', asset: 'TRY', rewardQuantity: '0', basketMatch: { anyOf: { sku: 'A-1' }, minQuantity: '2' }, rewardBasketMatch: { anyOf: { sku: 'B-1' } } });
  await w.campaigns.updateVersion(ID.reward, { rewardSpendScope: {}, applyMode: WalletCampaignApplyMode.CASHBACK });
  const bodies = calls.map((call) => JSON.parse(call.body));
  assert.deepEqual(bodies[0].paymentMethods, ['CARD', 'BANK_TRANSFER']);
  assert.equal(bodies[1].applyMode, 'INSTANT');
  assert.deepEqual(bodies[1].rewardSpendScope, { categories: ['GROCERY'] });
  assert.equal(bodies[1].calculatorType, 'nth_item_discount');
  assert.equal(bodies[2].redemptionChannel, 'PARTNER');
  assert.equal(bodies[2].partnerName, 'Cinema');
  assert.equal(bodies[3].rewardQuantity, '0');
  assert.deepEqual(bodies[3].rewardBasketMatch, { anyOf: { sku: 'B-1' } });
  assert.deepEqual(bodies[4], { rewardSpendScope: {}, applyMode: 'CASHBACK' });
});

test('instant discount, funding card, partner coupon and campaign values follow the gateway', () => {
  assert.deepEqual(Object.values(WalletPriceQuoteErrorCode), ['WALLET_PRICE_QUOTE_INVALID', 'WALLET_PRICE_QUOTE_EXPIRED', 'WALLET_PRICE_QUOTE_USED', 'WALLET_PRICE_QUOTE_MISMATCH', 'WALLET_PRICE_QUOTE_NOT_FOUND']);
  assert.deepEqual(Object.values(WalletCampaignCalculatorType), ['fixed_amount', 'percentage', 'tiered', 'multiplier', 'fee_based', 'progressive', 'nth_item_discount', 'fixed_price', 'bundle']);
  assert.deepEqual(Object.values(WalletCampaignApplyMode), ['CASHBACK', 'INSTANT']);
  assert.deepEqual(Object.values(WalletCouponRedemptionChannel), ['WALLET', 'PARTNER']);
  assert.deepEqual(Object.values(WalletPartnerCouponStatus), ['VALID', 'REDEEMED', 'EXPIRED', 'INACTIVE', 'NOT_CLAIMED']);
  assert.deepEqual(Object.values(WalletFundingCardSetupStatus), ['PENDING', 'COMPLETED', 'FAILED']);
  assert.deepEqual(Object.values(WalletFundingCardFailureReason), ['CARD_VERIFICATION_FAILED', 'EXPIRED', 'CARD_NOT_SAVED', 'CARD_STORAGE_DISABLED']);
  assert.deepEqual(Object.values(WalletTopupFormMethod), ['CARD', 'BANK_TRANSFER', 'OPEN_BANKING', 'SHOPPING_LOAN']);
});

test('top-up methods, method banks, loan code resend and consent', async () => {
  const { client, calls } = makeClient();
  const w = client.wallet;
  await w.topups.getMethods(ID.program);
  await w.topups.listMethodBanks({ programId: ID.program, method: 'OPEN_BANKING' });
  await w.topups.resendLoanVerification(ID.operation);
  const consent = { textId: 'loan-consent-tr', version: '2026-12-01', acceptedAt: '2026-12-27T10:15:00Z' };
  await w.topups.startLoan(ID.operation, { offerId: 'offer-1', consent }, 'loan-start-1');
  await w.topups.startCard({ creditWalletAccountId: ID.account, amount: '25000', currency: 'TRY', ...orderDetails(), fundingCardId: ID.reward, endUserId: ID.endUser, force3D: true }, 'tc-fc-1');
  assert.equal(calls[0].method, 'GET');
  assert.match(calls[0].url, new RegExp(`/api/v1/wallet/programs/${ID.program}/topup-methods$`));
  assert.equal(calls[1].method, 'GET');
  const banks = new URL(calls[1].url);
  assert.equal(banks.pathname, '/api/v1/wallet/topups/method/banks');
  assert.equal(banks.searchParams.get('programId'), ID.program);
  assert.equal(banks.searchParams.get('method'), 'OPEN_BANKING');
  assert.equal(calls[2].method, 'POST');
  assert.match(calls[2].url, new RegExp(`/topups/${ID.operation}/loan/verification/resend$`));
  assert.equal(calls[2].headers['Idempotency-Key'], undefined);
  assert.ok(!calls[2].body);
  assert.deepEqual(JSON.parse(calls[3].body), { offerId: 'offer-1', consent });
  assert.equal(calls[3].headers['Idempotency-Key'], 'loan-start-1');
  const card = JSON.parse(calls[4].body);
  assert.equal(card.fundingCardId, ID.reward);
  assert.equal(card.force3D, true);
  assert.equal(card.endUserId, ID.endUser);
  const sent = calls.length;
  await assert.rejects(() => w.topups.listMethodBanks({ programId: ID.program }), /method/);
  assert.equal(calls.length, sent);
});

test('loan top-up error codes follow the gateway', () => {
  assert.deepEqual(Object.values(WalletLoanTopupErrorCode), ['WALLET_LOAN_CODE_INVALID', 'WALLET_OTP_MAX_ATTEMPTS', 'WALLET_OTP_EXPIRED', 'WALLET_OTP_NOT_FOUND', 'WALLET_OTP_COOLDOWN', 'WALLET_OTP_RESEND_LIMIT', 'WALLET_LOAN_APPLICANT_INVALID', 'WALLET_LOAN_NOT_ELIGIBLE', 'WALLET_OPERATION_STATE_INVALID', 'WALLET_PAYMENT_UNAVAILABLE']);
});
