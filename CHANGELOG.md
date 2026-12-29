# Changelog

## 2.21.0 — 2026-12-29

- Wallet top-ups: new `topups.getMethods(programId)` lists the top-up methods of a program (`GET /api/v1/wallet/programs/{programId}/topup-methods`): `topupMethods` (the methods a method top-up opens: `OPEN_BANKING`, `REQUEST_TO_PAY`, `SHOPPING_LOAN`; empty when none) and `topupFormMethods` (the methods the card top-up form opens; `["CARD"]` without a setting). New `topups.listMethodBanks({ programId, method })` lists the banks the customer can choose for a method top-up (`GET /api/v1/wallet/topups/method/banks`; `programId` and `method` required): `items` of `bankCode` and `bankName`, empty when the program does not offer the method.
- Wallet card top-ups: `topups.startCard` takes `fundingCardId` (a saved funding card of the credited account's owner; the key also needs `wallet:enduser:manage`) and `endUserId` (that owner). A saved funding card cannot be sent with the saved-card fields (400); an unknown or removed card is 404 `WALLET_NOT_FOUND`. A new card always goes through 3-D Secure; a saved funding card may be 2D when the POS limits allow it. `force3D: true` forces 3-D Secure (`false`: 400). On the form path the answer also carries `checkoutToken` (the form session), `checkoutTokenExpiresAt` (ISO-8601; start a new top-up after it), `threeDsRequired` (true: send the card to `payments/form/3d`, false: `payments/form/2d`) and `cvcRequired` (ask for the CVC unless it is false).
- Wallet top-ups: `topups.get` carries `operation.declineCode` on a refused top-up: the bank's reason as a normalized key (for example `INSUFFICIENT_FUNDS`, `EXPIRED_CARD`, `THREE_DS_FAILED`), `null` otherwise. `failureCode` stays as it was.
- Wallet shopping-loan top-ups: new `topups.resendLoanVerification(operationId)` sends the verification code again (`POST /api/v1/wallet/topups/{operationId}/loan/verification/resend`, no body, no Idempotency-Key): `verificationId`, `maskedPhone`, `expiresAt`, `resendAvailableAt`. Within 60 seconds it is refused with 429 `WALLET_OTP_COOLDOWN` (`details.retryAfterSeconds`); after five codes with 429 `WALLET_OTP_RESEND_LIMIT`. `topups.startLoan` takes `consent` (`textId` at most 128, `version` at most 32, `acceptedAt` ISO-8601 with a time zone): the consent text the customer accepted.
- New wallet values: `WalletLoanTopupErrorCode`, the error codes of the shopping-loan steps: `WALLET_LOAN_CODE_INVALID` (`details.attemptsRemaining`), `WALLET_OTP_MAX_ATTEMPTS`, `WALLET_OTP_EXPIRED`, `WALLET_OTP_NOT_FOUND`, `WALLET_OTP_COOLDOWN`, `WALLET_OTP_RESEND_LIMIT`, `WALLET_LOAN_APPLICANT_INVALID` (`details.field`), `WALLET_LOAN_NOT_ELIGIBLE`, `WALLET_OPERATION_STATE_INVALID`, `WALLET_PAYMENT_UNAVAILABLE`.
- Payments: the `CheckoutIntent` type carries `tokenExpiresAt` (ISO-8601, when the gateway sends it).
- Types: `WalletCardTopupStart`, `WalletTopupOperation`, `WalletProgramTopupMethods`, `WalletMethodTopupBanks`, `WalletLoanTopupVerification`, `WalletLoanTopupConsent`; `WalletCardTopupRequest` takes `fundingCardId` and `endUserId`.

## 2.20.0 — 2026-12-27

- Payment methods: a method whose commission you pass on to the buyer now carries `pricing` when you list the methods with an amount and currency. Show `pricing.chargeAmount` and start the payment with `methodFeeQuoteToken` (direct payment and non-card split legs); `amount` stays the sale amount.

## 2.19.0 — 2026-12-27

- Wallet funding cards: new `endUsers.startFundingCardSetup(endUserId, request, idempotencyKey)` starts adding a card to the end user's wallet without a charge (`POST /api/v1/wallet/end-users/{endUserId}/funding-cards/setup`, Idempotency-Key required): `buyer` and `billingAddress` required (as for a card top-up), `returnUrl` (https, at most 2048, no fragment; `setupId` and `status` are added to it) and `shippingAddress` optional. Send the customer to `url` (valid 30 minutes). The answer carries `setupId`, `status` (`PENDING`, `COMPLETED`, `FAILED`), `url`, `expiresAt`, `cardId`, `card`, `alreadySaved` (the card was already in the wallet; its existing `cardId` is returned) and `failureReason`. New `endUsers.getFundingCardSetup(endUserId, setupId)` (`GET /api/v1/wallet/end-users/{endUserId}/funding-cards/setups/{setupId}`; the same shape, `url` only while `PENDING`), `endUsers.listFundingCards(endUserId)` (`GET /api/v1/wallet/end-users/{endUserId}/funding-cards`; masked cards only, with `cardStorageEnabled`) and `endUsers.deleteFundingCard(endUserId, cardId)` (`DELETE /api/v1/wallet/end-users/{endUserId}/funding-cards/{cardId}`). The result also comes as the new webhooks `wallet.funding_card.added` and `wallet.funding_card.failed`.
- Wallet top-ups: `topups.startCard` takes `paymentMethods` (`CARD`, `BANK_TRANSFER`, `OPEN_BANKING`, `SHOPPING_LOAN`; at most 16) to narrow the methods the payment form opens. It only narrows the program's top-up form setting; a method the form does not offer is refused (400).
- Wallet payments: new `payments.priceBasket(request)` gives the instant discount at the till before payment (`POST /api/v1/wallet/baskets/price`, no Idempotency-Key). Body: `amount`, `currency`, `basketItems` (checked as for a payment), the customer as `buyerWalletNo`, `buyerPhone` or `paymentCode` (only read, not used up), optional `orderDescription`. Answer: `quoteId`, `currency`, `amount`, `discountTotal`, `payableAmount`, `expiresAt` and `discounts` (`campaignId`, `amount`, `lines`). `quoteId` is `null` when no instant campaign applies; otherwise send it as `priceQuoteId` on `payments/buy`, `payments/platform/buy` or `collect` within 2 minutes, with the same customer, terminal, basket and amount (single use). Refusals: `WALLET_PRICE_QUOTE_INVALID` (422), `WALLET_PRICE_QUOTE_EXPIRED` (410), `WALLET_PRICE_QUOTE_USED` (409), `WALLET_PRICE_QUOTE_MISMATCH` (409; customer, terminal, basket or amount differs) and `WALLET_PRICE_QUOTE_NOT_FOUND` (404).
- Wallet customer portal: new `portal.priceQrPay(request)` prices a business dynamic QR before paying it (`POST /api/portal/v1/wallet/me/qr/pay/price`, no Idempotency-Key): `payload` and `sourceWalletAccountId` required; a static QR is refused. The answer has the shape of the till quote; pass its `quoteId` to `portal.payQr` as `priceQuoteId` within 2 minutes.
- Wallet coupons: new `coupons.claimCode(campaignId, request)` is "Get code" for a customer (`POST /api/v1/wallet/campaigns/{campaignId}/claim-code`, no Idempotency-Key, key permission `wallet:reward:event`): `programId`, `endUserId` required, `requestRef` (the same reference returns the same code) and `language` optional. Answer: `coupon` (`code`, `campaignId`, `title`, `description`, `imageUrl`, `validUntil`, `redemptionChannel`, `partnerName`) and `alreadyClaimed` (the customer was at the per-customer limit: the code they hold); no code left is 409 `WALLET_COUPON_OUT_OF_STOCK`. New webhook `wallet.coupon.claimed` (without the code). For the partner's key (permission `wallet:coupon:partner`): new `coupons.verifyPartner(request)` checks a partner coupon code without using it (`POST /api/v1/wallet/coupons/partner/verify`, no Idempotency-Key) and `coupons.redeemPartner(request, idempotencyKey)` marks it as used (`POST /api/v1/wallet/coupons/partner/redeem`, Idempotency-Key required). Body: `programId`, `couponCode`; `partnerReference` (your order or receipt number) optional on redeem. The coupon carries `couponCode`, `campaignId`, `campaignName`, `partnerName`, `status` (`VALID`, `REDEEMED`, `EXPIRED`, `INACTIVE`, `NOT_CLAIMED`), `validUntil`, `claimedAt`, `redemptionId`, `redeemedAt` and `partnerReference`; only the partner's own codes are visible. The same code with the same reference returns the same use with `replayed: true`; another reference is 409 `WALLET_COUPON_ALREADY_REDEEMED`. `coupons.listRedemptions(filters)` takes the `channel` filter (`APP`, `QR`, `API`, `PANEL`, `PAYMENT`, `PARTNER`).
- Wallet campaigns: new calculator types `nth_item_discount`, `fixed_price` and `bundle` work on the basket lines (cashback only). Campaigns take `applyMode` (`CASHBACK`, `INSTANT`; `INSTANT` discounts at the till through the basket quote), `rewardSpendScope` (spendable rewards only: `categories`, `merchants`, `storeCodes`), `redemptionChannel` (coupon campaigns only, fixed at creation: `WALLET`, `PARTNER`) and `partnerName` (required with `PARTNER`); reads carry `redemptionChannel` and `partnerName`. Templates take `basketMatch` (the campaign product) and `rewardBasketMatch` (the reward product of a bundle). Campaign versions take `rewardSpendScope` (not inherited from the previous version; on a change, leave it out to keep it, `{}` removes it) and `applyMode`.
- Wallet payment refunds: the `payments.refund` answer carries `customerRefundAmount` (`customerCashAmount` to the main balance, `customerRewardAmount` to the reward balance), `discountRefundAmount` (to the discount's payer) and `totalCustomerRefunded` (every refund summed); `refundedAmount` includes the coupon or points discount. They are `null` on an old refund whose split cannot be proven. `endUsers.getBalances` rows carry `rewardScopes` (`amountMinor`, `categories`, `merchantIds`, `storeCodes`, `earliestExpiresAt`): the part of `rewardSpendableMinor` spendable only there.
- New wallet values: `WalletPriceQuoteErrorCode`, `WalletCampaignCalculatorType`, `WalletCampaignApplyMode`, `WalletCouponRedemptionChannel`, `WalletPartnerCouponStatus`, `WalletFundingCardSetupStatus`, `WalletFundingCardFailureReason`, `WalletTopupFormMethod`; types `WalletFundingCardSetupRequest`, `WalletFundingCardSetup`, `WalletFundingCard`, `WalletFundingCardAddedEventData`, `WalletFundingCardFailedEventData`, `WalletPriceBasketRequest`, `WalletPriceQuote`, `WalletCouponClaimResult`, `WalletCouponClaimedEventData`, `WalletPartnerCoupon`, `WalletRewardScopeBalance`.

## 2.18.0 — 2026-12-22

- Wallet payments: new `payments.platformBuy(request, idempotencyKey)` starts a platform payment (`POST /api/v1/wallet/payments/platform/buy`, Idempotency-Key required, key permission `wallet:payment:platform`): the buyer pays any business wallet of the program, named by your own customer id of the business (`businessExternalCustomerId`, required, 1-128; a business wallet in the buyer's program). The buyer is `buyerExternalCustomerId` (at most 128), `buyerWalletNo` or `buyerPhone`. The rest of the body and the answer are those of `payments/buy`; `cashierRef` and `businessAccountId` are refused (400). Approve with the payment approve route (`wallet:operation:intervene`); with `wallet:payment:platform` the refund route works only on payments started this way.
- Wallet transfers: new `transfers.resendW2WOtp(operationId, request)` sends the code of a W2W transfer again (`POST /api/v1/wallet/transfers/w2w/{operationId}/otp/resend`, no Idempotency-Key): `endUserId` required, `otpDestination` (at most 255; the first send's) and `locale` (at most 16) optional. Only for transfers started with the merchant API that still wait for the code; the channel and the destination stay as on the first send, a send before the cooldown or after the most sends is refused, and the previous code stops working. Answer: `operationId`, `otpChannel`, `destinationMasked`, `expiresAt`, `resendAvailableAt`.
- Wallet transfers: new `transfers.cancelW2W(operationId, request)` cancels a W2W transfer the customer abandons (`POST /api/v1/wallet/transfers/w2w/{operationId}/cancel`, no Idempotency-Key, key permission `wallet:operation:intervene`): `endUserId` required. Only a transfer started with the merchant API that is not completed (`INITIALIZED`, `CHALLENGED`) can be cancelled; a completed or held one is refused with `WALLET_OPERATION_STATE_INVALID`. The transfer becomes `FAILED` with `failureCode` `WALLET_TRANSFER_CANCELLED`, the reserved limit is released at once and `wallet.transfer.failed` is sent; no money moves. A repeat returns the same answer (`operationId`, `status`, `failureCode`).
- Wallet operations: `operations.list(filters)` takes `createdFrom` (inclusive) and `createdTo` (exclusive), ISO 8601; `orderRefPrefix` (start of `orderRef`, case-sensitive, at most 128 characters); and `idempotencyKey` (the exact Idempotency-Key of the request that opened the operation, at most 128 characters) to find a request whose answer was lost. An empty list means no operation was opened with that key yet; the request may still be in progress.
- Wallet end users: `endUsers.create` accepts a `BUSINESS` end user without `phone`; then `externalCustomerId` is required, `phoneMasked` is `null` in the answer and the wallet cannot be found by phone. `PERSONAL` still requires `phone`. The route table lists `phone` as optional and the SDK checks this rule before sending.
- Wallet webhooks: `wallet.topup.completed` carries `feeTotal`, `taxTotal` and `netAmount` for card, payment method and agent top-ups too (bank transfer top-ups already had them). `netAmount` is the amount credited to the wallet: `amount` − `feeTotal` − `taxTotal`, and equal to `amount` for an agent top-up (the agent pays the fee). Typed on `WalletTopupCompletedFeeFields` (its doc no longer limits it to bank transfer top-ups).
- Wallet top-ups: the card top-up start answer carries `paymentPageUrl` (the ready hosted payment page URL, or `null`).
- Wallet webhooks: the money events (`wallet.topup.*`, `wallet.transfer.*`, `wallet.payment.*`, `wallet.refund.*`) carry `endUserId`, `externalCustomerId`, `sourceEndUserId`, `sourceExternalCustomerId`, `destinationEndUserId` and `destinationExternalCustomerId`. Types: `WalletPlatformPaymentRequest`, `WalletW2WResendOtpRequest`, `WalletW2WResendOtpResult`, `WalletMoneyWebhookPartyFields`.

## 2.17.0 — 2026-12-21

- Wallet: a business's own campaign — the `createCampaign` route takes optional `ownerMerchantId` (a business end user of the program). The campaign is bound to that business for good: cashback / quest / coupon / event only; rules and quest steps may name only that business; cash rewards are paid only from the business's own account (`payerType: SPONSOR`); its coupon is accepted only on payments to that business (409 `WALLET_COUPON_WRONG_MERCHANT`). Campaign reads carry `ownerMerchantId`. No new routes.
- Wallet: campaigns at a business — the `listCampaigns` and `getEarnOpportunities` routes take optional `merchantId` and then return only the campaigns valid at that business.
- Wallet quests: an `OPERATION` step in `rewardConfig.steps` takes optional `merchants` (1–100 business end-user ids); only payments to these businesses count (e.g. a café stamp card: 10 drinks → 1 free).

## 2.16.0 — 2026-12-21

- Wallet customer groups: `wallet.segments` (`list`, `listMembers`, `addMembers`, `removeMembers`) — list groups and members (cursor paged), add or remove up to 1000 customers per request on a manually managed group (required Idempotency-Key; row results `ADDED` / `ALREADY_MEMBER` / `NOT_FOUND`, `REMOVED` / `NOT_MEMBER`). Permissions `wallet:segment:read` / `wallet:segment:write`.
- Wallet loyalty: `wallet.loyalty` (`getSummary`, `listLedger`, `redeem`) — the end user's points balance with points about to expire, tier with distance to the next tier, badges; the points ledger (cursor paged); converting points into balance on the customer's own wallet account (required Idempotency-Key). Permissions `wallet:loyalty:read` / `wallet:loyalty:redeem`.
- Wallet unified reward ledger: `wallet.rewards.exportLedger` — every reward type (cashback, event, referral, promo credit, coupon, quest, leaderboard, badge) in one stream, amounts as minor-unit strings. Permission `wallet:report:read`.
- `WALLET_ROUTES`: 8 new merchant routes (128 → 136).
- Wallet coupons and points at payment: `wallet.payments` `request` takes optional `couponCode` and `pointsToUse` (positive integer string), `collect` takes optional `couponCode` (points are attached to the payment code by the customer; `pointsToUse` on collect is refused locally, the gateway answers 400 `WALLET_POINTS_NOT_ACCEPTED`). Both answers add `discountTotal`, `customerCharge` (taken from the buyer's balance) and `discounts` (`type` `COUPON` / `POINTS`, `code`, `points`, `amount`, `campaignId`, `status`, `refundedAmount`, `pointsRestored`); the business receives the full amount. New `quote` (`POST /payments/quote`): coupon discount, points value, remaining amount and the most points usable, nothing reserved. `get` and the operation read carry `discountAmount` and `discounts`; `wallet.payment.completed` carries `discountTotal` and `discounts` on a discounted payment, and `wallet.coupon.redeemed` for a coupon used at payment adds `channel: PAYMENT`, `operationId`, `discountAmount`, `currency`.
- Wallet campaign budget change: `wallet.campaigns` `requestBudgetChange`, `listBudgetChanges` — request a new total budget (`newBudgetMinor`, `reason`) for a live campaign you fund yourself; another person approves it in the panel. An applied change is sent as the new `wallet.campaign.budget_changed` webhook (`previousBudgetMinor`, `totalBudgetMinor`, `budgetSpentMinor`, `requestedBy`, `approvedBy`).
- Wallet campaign announcement: `wallet.campaigns` `getAnnouncement`, `setAnnouncement`, `removeAnnouncement`, `previewAnnouncement` — a message sent once when the campaign first goes live (`channels` `IN_APP` / `EMAIL` / `SMS`, `audience` `CAMPAIGN_ELIGIBLE` / `SEGMENT` with `segmentId`, `title`, `body`), changeable only before that, and the consenting audience estimate. Permission `wallet:campaign:api`. Types: `WalletPaymentDiscount`, `WalletPaymentDiscountQuote`, `WalletCampaignBudgetChange`, `WalletCampaignAnnouncementRequest`, webhook data `WalletPaymentWebhookDiscountFields`, `WalletCouponRedeemedEventData`, `WalletCampaignBudgetChangedEventData`.
- Wallet campaign announcement scheduling: `wallet.campaigns` `setAnnouncement` and `previewAnnouncement` accept an optional `sendAt` (ISO 8601 with a time zone). Without it the announcement is sent when the campaign first goes live, as before; with it, at the later of first go-live and `sendAt`. `sendAt` must be in the future, before the campaign end and at most 365 days after the campaign start; preview only checks its format. The announcement read carries `sendAt` (`null` = on go-live). No new routes. Type: `WalletCampaignAnnouncementRequest.sendAt`.
- `WALLET_ROUTES`: 7 new merchant routes (136 → 143).
- Wallet end user close / reopen: `wallet.endUsers` `close`, `reopen` — close an end user (every balance must be zero and nothing pending: 409 `WALLET_BALANCE_NOT_ZERO` / `WALLET_ENDUSER_PENDING_OPERATIONS`; pending rewards are taken back) and reopen a CLOSED one when the customer comes back, optionally linking a new `externalCustomerId`. Both require an Idempotency-Key. Permission `wallet:enduser:manage`.
- Wallet reward history: `wallet.rewards.listHistory` — the end user's reward movements (cashback, event, referral, promo credit, coupon, quest, leaderboard), newest first and cursor paged; filters `language`, `limit` (1-100), `cursor`, `kinds` (comma-separated). Permission `wallet:enduser:read`.
- Wallet campaigns: `wallet.campaigns` `resume` resumes a paused campaign on its approved version (409 `WALLET_CAMPAIGN_ENDS_AT_PASSED` / `WALLET_CAMPAIGN_BUDGET_EXHAUSTED`); `updateCouponPaymentSettings` turns payment-time use of a coupon campaign's coupons on or off (`usableAtPayment`, optional `minPaymentAmountMinor`), also on a live campaign. Permission `wallet:campaign:api`.
- Wallet reward event types: `wallet.rewards.listEventTypes` takes a `status` filter (`ACTIVE`, `DISABLED`, `ARCHIVED`; all when omitted). An event for an archived type is refused, 409 `WALLET_REWARD_EVENT_TYPE_ARCHIVED`.
- Wallet referral invite SMS: `wallet.referrals.createInvite` takes optional `sendSms` and `language`; with `sendSms` Lunixi sends the invite SMS through the SMS provider your business set up in the panel and the answer's `smsStatus` is `QUEUED` (`null` without it). Without a provider the invite is not recorded (422 `WALLET_REFERRAL_SMS_PROVIDER_NOT_CONFIGURED`); other refusals are `WALLET_REFERRAL_SMS_*`. `wallet.referrals.getSummary` answers `rewardAvailable` (the referral campaign is live and has budget left).
- 409 `WALLET_ENDUSER_EXISTS` (end user create and reopen): `error.response.details` (typed `WalletEndUserExistsDetails`) carries the `endUserId`, `status` and `matchedBy` of the end user that was found.
- New wallet webhooks `wallet.card.refunded`, `wallet.reward.released_to_balance`, `wallet.reward.held_balance_cap`, `wallet.reward.balance_cap_released`, `wallet.campaign.paused_budget_exhausted`, `wallet.campaign.resumed_budget_available`, `wallet.referral.invite_sms_sent`, `wallet.referral.invite_sms_failed`: verified with the existing webhook signature helper; no new constants.
- `WALLET_ROUTES`: 5 new merchant routes (143 → 148).

## 2.15.0 — 2026-12-20

- Wallet rewards: 62 new merchant routes in `WALLET_ROUTES` (66 → 128) and seven resources: `wallet.rewards`, `wallet.promoCredits`, `wallet.referrals`, `wallet.coupons`, `wallet.quests`, `wallet.leaderboards`, `wallet.campaigns`. Event rewards (report an event — the same `eventId` again answers `replayed: true` —, dry-run, attestation, cancel, event/award/grant lists and grant export), promo credit (grant with a required Idempotency-Key, list, reverse), referrals (the end user's code and invites, code check before sign-up, attach, funnel, top referrers, lists), coupons (redeem with a required Idempotency-Key, the end user's coupons, coupon codes, code QR, redemptions), quests, leaderboards and the end user's earn opportunities.
- Wallet campaigns through the API (permission `wallet:campaign:api`, no money movement): templates, create / copy / version / submit, status, display, engagement settings, business-funded budget (sponsor activation, one-time code confirm / resend / cancel, budget increase / decrease) and the engagement report. Approval stays in the panel.
- Wallet top-ups by open banking, request-to-pay or shopping loan: `wallet.topups.startMethod`, `startLoanVerification`, `getLoanOffers`, `startLoan` (method and loan start take a required Idempotency-Key).
- Wallet end users: `createEndUser` accepts `referralCode` (the code the customer signed up with) and `deviceRef` (your device reference for referral abuse checks).
- Reward webhooks (`wallet.reward.*`, `wallet.promo.*`, `wallet.referral.*`, `wallet.coupon.redeemed`, `wallet.quest.completed`, `wallet.leaderboard.closed`, `wallet.campaign.*`) are verified with the existing webhook signature helper; no new constants.

## 2.14.0 — 2026-12-17

- Wallet payments: `payments.refund` now refunds a wallet payment in full or in part. Without `amount` and `items` the remaining amount is refunded; `amount` refunds part of it, at most the unrefunded amount. Each call with a new idempotency key is a new refund; the same key returns the same refund (`replayed: true`).
- Wallet payments: optional `items` (`[{ lineNo, amount?, quantity? }]`, at most 200) names the returned basket lines of a payment made with a basket; without `amount`, the amount is their sum. A line's `amount` defaults to its price share of `quantity`, else to the line's unrefunded rest; a line or quantity beyond what is left is 400 `WALLET_VALIDATION`.
- Wallet payments: the payer's fee, tax and the commission go back in proportion to each refund. The payment stays `COMPLETED` until the last refund, which makes it `REVERSED` (and sends `wallet.payment.reversed` as before).
- Wallet payments: the refund answer now carries `refundId`, `totalRefunded`, `remainingAmount` and `items`; `refundedAmount` is this refund's amount. A partial amount is no longer refused with `WALLET_REFUND_PARTIAL_UNSUPPORTED`.
- Webhooks: new event `wallet.payment.refunded` for every refund (`refundId`, `amount`, `feeReversed`, `taxReversed`, `commissionReversed`, `totalRefunded`, `remainingAmount`, `fullyRefunded`, `items`, `orderRef`).
- Wallet operations: a wallet payment row carries `refundedAmount`, the total refunded so far.

## 2.13.0 — 2026-12-17

- Wallet payments: new `payments.refund(operationId, request, idempotencyKey)` refunds a completed wallet payment in full (`POST /api/v1/wallet/payments/{operationId}/refund`); the amount, the payer's fee and the commission go back and the payment becomes `REVERSED`. `amount` (must equal the paid amount; a smaller one is 422 `WALLET_REFUND_PARTIAL_UNSUPPORTED`), `currency` and `orderRef` are optional checks, `reason` is optional. The idempotency key is required and is the refund's identity: retry with the same key; a repeat returns `replayed: true`. Send it with the key of a terminal bound to the business account that received the payment; another business account's key gets 404.
- Wallet operations: operation rows (`GET /api/v1/wallet/operations`, the single operation read and the export) now carry `sourceNameMasked`, the sender's masked name in the same format as `destinationNameMasked`; it is set on `W2W_TRANSFER` and `PAYMENT_BUY`, carries the wallet program's trading name on `REFUND_CREDIT` and `FEE_GOODWILL_CREDIT`, and is `null` on top-ups and for users without a name. Rows are returned as JSON objects, so no code change is needed to read it.

## 2.12.0 — 2026-12-16

- Wallet operations: new list filter `participantWalletAccountId` on `GET /api/v1/wallet/operations` returns the operations whose source OR destination account is that account, both directions in one list, newest first, with one `nextCursor`; a transfer between the same account is returned once. Read the direction from each row's `sourceWalletAccountId` / `destinationWalletAccountId`.
- Wallet operations: `participantWalletAccountId` cannot be combined with `endUserId`, `walletAccountId` or `destinationWalletAccountId` (400 `WALLET_VALIDATION`); those filters keep their one-sided meaning.
- Wallet customer portal: `me/operations` (and its export) now lists the operations the customer received as well as sent; a received row appears once its money has moved (`COMPLETED`, `REVERSING`, `REVERSED`), carries `direction: "INCOMING"` and only `id`, `operationType`, `status`, `destinationWalletAccountId`, `asset`, `amount`, `paymentPurpose`, `createdAt`, `updatedAt`.

## 2.11.0 — 2026-12-16

- Breaking (wallet payments): `basketItems` is now required on wallet payment requests (`POST /api/v1/wallet/payments/buy`) and on collections by payment code (`POST /api/v1/wallet/collect`); a call without a basket is refused before it is sent, and the gateway answers it with 400 `payment.order.field_required` and books nothing.
- Wallet basket: 1 to 200 items whose `price` values (line totals, minor units) add up to `amount`; shipping is an item too. An item is the card basket item (`id`, `name`, `price`, `category1`, `itemType`, optional `category2`, `productCategory`) plus optional `quantity` (decimal string, at most 3 fraction digits), `unit` (`PIECE`, `KG`, `G`, `L`, `ML`, `M`, `HOUR`, `DAY`, `MONTH`, `SERVICE`), `unitPrice`, `discountAmount`, `vatRate`, `vatAmount`, `sku`, `barcode`, `description`, `imageUrl` and `productUrl` (https only); with `unitPrice`, `price` must equal `unitPrice` × `quantity` − `discountAmount`.
- Wallet basket: optional `orderDescription` (at most 140 characters, only with `basketItems`) is the order title on the buyer's approval screen, receipt and operation lists.
- Wallet QR: creating a `MERCHANT_DYNAMIC` QR requires `basketItems` (kept with the QR and copied to the payment); a basket on any other QR type is refused with 400 `WALLET_BASKET_INVALID`.
- Wallet answers: payment and operation details carry `basketItems` (each item with `lineNo`), `orderDescription`, `basketItemCount` and `basketDigest`, all `null` without a basket; operation lists carry `orderDescription` and `basketItemCount`.
- Wallet webhooks: `wallet.payment.completed`, `wallet.payment.failed` and `wallet.payment.reversed` carry the basket; a basket larger than 32 KB is sent as its summary (`orderDescription`, `basketItemCount`, `basketDigest`) with `basketTruncated: true`, and a refund carries the summary only.
- New wallet values: basket units, basket error codes (`WALLET_BASKET_REQUIRED`, `WALLET_BASKET_INVALID`, `WALLET_BASKET_TOTAL_MISMATCH`, `WALLET_BASKET_TOO_LARGE`) and the basket item field list.
- Wallet basket: the item fields, formats and the total are checked before the call is sent.

## 2.10.0 — 2026-12-14

- Wallet fee rules: the fee quote takes the customer and the context of the fee rules — optional `endUserId`, `rail` (`FAST`, `EFT`, `HAVALE`), `recipientType` (`PERSONAL`, `BUSINESS`) and `merchantEndUserId`. The answer adds why the fee applies: `appliedRuleKey`, `appliedRuleName` (the rule's name from the panel, fine to show the customer), `resultKind`, `tariffFee` (the default fee without the rule), `clamp` and the customer's remaining free allowance `allowance` (`unit`, `period`, `limit`, `remaining`, `partial`). The wallet-to-wallet, IBAN and bank withdrawal quotes carry the same fields.
- Wallet: the quote with `endUserId` returns a signed `feeQuoteToken` (valid 10 minutes); send it back as `feeQuoteToken` when starting a wallet-to-wallet transfer, an IBAN transfer or a bank withdrawal (and on the customer portal's wallet-to-wallet start). If the fee changed before the customer confirmed, the start is refused and no money moves: quote again, show the new fee and ask the customer again — never retry silently. `scheduleVersionId` keeps working for integrations that do not send the token.
- Wallet: operations carry `initiationChannel`, `feeRuleName` and `feeResultKind`; fees can be defined for 15 movements (new: ATM and QR cash withdrawal, bank transfer top-up, bulk payout to a wallet / to an IBAN, crypto swap and transfer, card spending `CARD_AUTH`); operation type `FEE_GOODWILL_CREDIT` is a fee refund. Bulk payouts carry `feeTotalMinor` / `taxTotalMinor` (batch) and `feeTotal`, `taxTotal`, `feeRuleName`, `feeResultKind` (item); a batch with fees whose balance does not cover amounts + fees + taxes is not approved (422 `WALLET_BULK_INSUFFICIENT_FUNDS`, `details`: `requiredMinor`, `availableMinor`, `shortfallMinor`, `amountMinor`, `feeTotalMinor`, `taxTotalMinor`, `currency`). The `wallet.topup.completed` event of a bank transfer top-up carries `feeTotal`, `taxTotal` and `netAmount`. The commission view adds `matrixSchema`, `rules`, `effectiveFrom`, the `SCHEDULED` status, `programId` and `scheduledVersion`.
- Wallet portal answers no longer carry internal fields: `failureReason` (use `failureCode`), `fraudDecision`, `fraudTraceId`, `commissionTotal`, `commissionScheduleVersionId`, `scheduleVersionId` and `ledgerTxnRef` of operations, `agentId`, `bankStatus`; `reason` / `actor` of the operation history; `ledgerTxnRef` / `programId` of receipts; `expenseAmount` of the fee quote. The portal quote adds `appliedRuleName`, `feeReason`, `feeQuoteToken` and `allowance`.
- New wallet values: `WalletFeeOperationType` (15 movements), `WalletOperationType`, `WalletFeeResultKind`, `WalletFeeReason`, `WalletFeeRail`, `WalletFeeRecipientType`, `WalletFeeClamp`, `WalletFeeAllowanceUnit`, `WalletFeeAllowancePeriod`, `WalletInitiationChannel`, `WalletFeeErrorCode`; types `WalletFeeQuote`, `WalletTransferQuote`, `WalletFeeDecision`, `WalletFeeAllowance`, `WalletOperationFeeFields`, `WalletBulkPayoutFeePreview`, `WalletTopupCompletedFeeFields`, `WalletPortalFeeDecision`; `isWalletFeeRequoteRequired(code, message)` tells a refused start whose fee changed from other refusals.
- Wallet card spending fee: a card spend's movement carries `feeTotal`, `taxTotal`, `totalCharge`, `feeStatus` (`NONE`, `RESERVED`, `CHARGED`, `RETURNED`), `appliedRuleName` and `resultKind` (customer portal card movements). A fee refund credit (`FEE_GOODWILL_CREDIT`) carries `paymentPurpose` `FEE_REFUND:<movement>` and `destinationRef` = the record the fee was taken on. Portal crypto answers no longer carry `providerCode` and add `grossToAmount`, `feeAsset`, `feeTotal`, `taxTotal`, `appliedRuleName`, `resultKind`; portal bill payments no longer carry `providerRef`.
- New: `WalletCardFeeStatus`, `WALLET_BULK_INSUFFICIENT_FUNDS_DETAIL_FIELDS` (read `error.response.details`), `walletFeeRefundMovement(paymentPurpose)`; types `WalletCardAuthorizationFeeFields`, `WalletBulkInsufficientFundsDetails`, `WalletPortalCryptoFeeFields`.
- Behaviour change (wallet card top-up): `totalCharge` of a card top-up operation (`TOPUP_CARD`) is now the amount charged to the card, equal to `amount`; the fee and its tax come out of the money added to the wallet (credited = `amount` − `feeTotal` − `taxTotal`). It used to be `amount` + `feeTotal` + `taxTotal`. Example: a 100.00 top-up with a 2.00 fee has `amount` `10000`, `feeTotal` `200`, `totalCharge` `10000`, and the wallet receives 98.00. Operations recorded before the change keep the old value. `totalCharge` of a fee quote (fee + tax) is unchanged. No SDK code changed.
- Wallet fee quote for card spending: the fee quote (`POST /fees/quote`) accepts the optional `merchantCode` (the merchant's 4-digit category code), `spendRegion` (`DOMESTIC`, `INTERNATIONAL`) and `cardEntryMode` (`CONTACTLESS`, `CHIP`, `ECOMMERCE`, `OTHER`) with `operationType` `CARD_AUTH`, so the quote is the fee a real card spend would be charged. A field left out counts as not provided with the spend (a fee rule that looks at it does not apply); with another `operationType` the gateway refuses these fields (400 `WALLET_VALIDATION`). The customer portal quote does not take them. New: `WalletFeeSpendRegion`, `WalletFeeCardEntryMode` (types `WalletFeeSpendRegionValue`, `WalletFeeCardEntryModeValue`; `WalletQuoteFeesRequest` carries the three fields).
- Wallet card top-up: a top-up whose fee + tax is not less than the amount is refused before the card is charged (422 `WALLET_TOPUP_AMOUNT_TOO_LOW`; the merchant API and the customer portal answer the same). The fee quote (`POST /fees/quote`, and the customer portal quote) carries `amountTooLow` (boolean): `true` only on a `TOPUP_CARD` quote that would be refused, `false` otherwise; absent on a gateway that does not send it yet (read it as `false`). New: `WalletFeeErrorCode.TOPUP_AMOUNT_TOO_LOW`; type `WalletFeeQuote` carries `amountTooLow?`.

## 2.9.0 — 2026-12-13

- `identity` analysis (`analyzeSync` / `analyze`) accepts `telemetry` (an object, forwarded as given). Put the interaction trace the Web SDK returns from `Lunixi.identity.agentSignals.snapshot()` in `telemetry.agentSignals` when your server requests the analysis, so the answer's `agent` block is filled for pages that do not call `analyze()` in the browser. `IDENTITY_ANALYZE_FIELDS` gains `telemetry`.

## 2.8.0 — 2026-12-09

- New `identity.agentMandates.search({ subjectRef, status?, issuerId?, limit?, cursor? })`: every mandate one customer granted (delegated mandates of the same customer included), newest first, in the same page shape as `agentMandates.list`. The customer reference travels in the request body (`POST /api/v1/identity/agent-mandates/search`), never in a URL. `subjectRef` is checked like `revokeAll`; other fields are refused before sending. New `IDENTITY_AGENT_MANDATE_SEARCH_FIELDS` and route `searchAgentMandates`. Backend not live yet.
- New `passkeyPublicKeyFromSpki(spki, coseAlgorithm)` (Node only, no new dependency): the `publicKey` (public JWK) and `algorithm` of `identity.agentConfirmationKeys.register` from the browser's `getPublicKey()` (SubjectPublicKeyInfo, base64url or bytes) and `getPublicKeyAlgorithm()`. COSE -7 → ES256 (EC P-256), -8 → EdDSA (Ed25519), -257 → RS256 (RSA, at least 2048 bits); other algorithms, mismatching keys, non-SPKI input and private key material throw `ConfigurationError` without key bytes. No CBOR attestation object is parsed.
- Agent guard (Node only): the handler's third argument (`guard`) also carries `reservationId` (the hold this call commits after the handler succeeded; null when nothing is held), `verificationId`, `mandateId` and `session` (`{ presented, status, binding }` with the `session` option, never the token; else null). Keep `reservationId` with your own record of the operation for `identity.agents.getReservationReceipt`. Handlers that take two arguments, the return value and the audit events are unchanged.
- Fix: `identity.analyzeSync` and `identity.analyze` accept `requestNonce` (1-200 characters) and generate a random one per call when none is given, so a default call is no longer refused with `identity.analysis.nonce_required`. Every attempt of the same call sends the same nonce (the server answers a repeat with the stored result); a nonce reused with a different body is refused (`identity.analysis.nonce_reuse`). `IDENTITY_ANALYZE_FIELDS` gains `requestNonce`.
- New `identity.agentMandates.revokeAll({ subjectRef | issuerId, reason? })`: revokes every mandate of one customer or of one agent publisher (at most 500 per call; repeat while `hasMore`). A single `revoke` now also releases the mandate's open holds (`releaseReason: 'mandate_revoked'`) and revokes its delegated mandates. New `IDENTITY_AGENT_REVOKE_ALL_FIELDS`, `IDENTITY_AGENT_REVOKE_ALL_SELECTORS`, `IDENTITY_AGENT_REVOKE_ALL_RESULT_FIELDS`, `IDENTITY_AGENT_REVOKE_ALL_BATCH_LIMIT`, `IDENTITY_AGENT_RESERVATION_RELEASE_REASONS`.
- New `identity.agents.getEmergencyStop()` / `setEmergencyStop({ suspended, reason? })` (`reason` required when turning it on). While on, no agent debit, hold, confirmation, commit, session open or refresh happens (`agent_operations_suspended`, added to the mandate reasons, hold outcomes, skip reasons and recommendation reason codes); verify still returns evidence.
- Delegation chain: `identity.agentMandates.create` accepts `delegation: { allowed, maxDepth }` (1-3); new `identity.agentMandates.createDelegation(mandateId, request)` (the delegating agent's `agentProof` and an `idempotencyKey` are required, `confirmation` is refused) and `identity.agentMandates.getChain(mandateId)`; `agentMandates.list` accepts `parentMandateId`. New mandate reasons and hold outcomes `issuer_inactive`, `parent_not_active`; `IdentityAgentErrorCode.MANDATE_DELEGATION_REFUSED` with `IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS`.
- No-money mandates: `limits` (or its money members) may be left out when `actions` lists only catalog actions; such a mandate refuses a use with an amount (`amount_not_allowed`) and reads its money limits back as null.
- `identity.agents.verify` accepts `include: ['trust', 'agentHistory']` (answer blocks `trust` and `agentHistory`); new `identity.agents.getIssuerHistory(issuerId, { keyId? })`.
- New `identity.agents.listEndpointDomains`, `addEndpointDomain({ domain })` (checked before sending with the server's rules), `removeEndpointDomain(domainId)`, and `identity.agents.listPublisherDirectory`, `enablePublisherDirectoryEntry(directoryId)`, `disablePublisherDirectoryEntry(directoryId)`. New `IdentityAgentErrorCode` members for the history, endpoint domain, publisher directory, policy and registry errors.
- Agent guard and agent MCP gate (Node only): a verify answer that says `agent_operations_suspended`, `issuer_inactive` or `parent_not_active` refuses the call before any policy with that exact reason (new `AgentGuardReasonCode` members; never failed open); the ready policies deny it too. New guard option `include` (`ctx.trust`, `ctx.agentHistory`; history counts in the decision event).
- `identity.agentMandates.create` (and `createConfirmationChallenge`) accept `integrity: { requireBodyBound }` and `actions[].requireBodyBound`: the mandate is then neither debited nor held for an agent call whose signature does not cover the request body (new mandate reason `body_not_bound`). New `IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS`, `IDENTITY_AGENT_MANDATE_ACTION_FIELDS`; `IDENTITY_AGENT_RECOMMENDATION_REASON_CODES` gains `body_not_bound` (policy `strict`).
- `identity.agents.commitReservation` accepts `currency`, `action`, `recipientRef` and `agentKeyId`; each one sent must match the hold (new outcomes `currency_mismatch`, `action_mismatch`, `recipient_mismatch`, `agent_key_mismatch`; the hold stays open).
- `identity.agents.createReservationConfirmationChallenge(reservationId, { recipientDisplay })`: a masked recipient (1-128 characters, at most 6 digits; refused before sending otherwise) that comes back in `statement.recipient`. The answer carries `serverNonce`, `contextDigest`, `context` and `statement`; show the statement verbatim before the passkey prompt. New helpers `verifyConfirmationChallenge`, `confirmationContextDigest`, `deriveConfirmationChallenge`; new constants `IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS`, `IDENTITY_AGENT_CONFIRMATION_CONTEXT_FIELDS`, `IDENTITY_AGENT_CONFIRMATION_STATEMENT_FIELDS`, `IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH`, `IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS`.
- New `identity.agents.getReservationReceipt(reservationId)`: the transaction receipt of a committed hold; `IdentityAgentErrorCode.RECEIPT_NOT_FOUND`.
- Agent guard (Node only): the `strict` preset denies a money movement or commitment by a verified agent whose signature does not cover the body (`body_not_bound`), as the server's strict table; `balanced` is unchanged, `observe` reports it. New options `requireBodyBound: true | false | 'auto'` and `confirmationChallenge: true | { recipientDisplay }` (the guard fetches and checks the challenge and passes `ctx.challenge` / `ctx.statement` to `onConfirmationRequired`); without them the guard behaves as before. With the raw body from the proof extractor and `bodyBound: true`, arguments that differ from the signed ones are refused (`arguments_body_mismatch`); the handle, policy context and decision event carry `argumentsBodyCheck`. `streamableHttpProofExtractor({ rawBody })` returns the body to the gate (never sent or logged). New reason codes `body_not_bound`, `arguments_body_mismatch`, `confirmation_challenge_mismatch`.
- Agent MCP gate (Node only): new `requireBodyBound` configuration; the log line carries `argumentsBodyCheck`.
- New agent sessions: `identity.agents.openSession` (the agent logs in with the customer's mandate; the answer carries `session: { opened: true, id, mandateId, token, tokenReturned, expiresAt, idleExpiresAt }` or `{ opened: false, reason }`; the token is returned once), `identity.agents.introspectSession`, `identity.agents.refreshSession`, `identity.agents.endSession` and `identity.agentMandates.listSessions`. A malformed session token is refused before sending, naming the field only.
- `identity.agents.verify` accepts `sessionToken`; the answer then carries `session: { status, binding }` and the mandate is debited or held only for an active session opened by the agent that signed the call (new skip reasons `session_not_active`, `session_binding_mismatch`; opening adds `session_limit`, `catalog_version_unsupported`). `identity.agents.listVerifications` accepts a `sessionId` filter and records carry `sessionId`.
- Action catalog version 2: `IDENTITY_AGENT_ACTION_CATALOG_VERSION` is 2, new family `auth` (`auth.login`, `auth.token_refresh`, `auth.logout`, `auth.signup`, `auth.password_reset`, `auth.session_list`) and nature `access`. New constants `IDENTITY_AGENT_SESSION_STATUSES`, `IDENTITY_AGENT_SESSION_LOOKUP_STATUSES`, `IDENTITY_AGENT_SESSION_END_REASONS`, `IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS`, `IDENTITY_AGENT_SESSION_BINDINGS` and the session field lists; `IDENTITY_AGENT_RECOMMENDATION_REASON_CODES` gains `session_not_active` and `session_binding_mismatch`; `IdentityAgentErrorCode` gains the `identity.agent_session.*` codes. Agent tool kinds (`AGENT_TOOL_KINDS`) stay the four kinds the ready policies cover.
- Agent guard (Node only): new `session: { token, required? }` option of `guardAgentTool` / `createAgentGate`. The token is sent in the same verify call; a call without a token (when required), with a session that is not active or opened by another agent is refused before the policy runs and nothing is held (`session_missing`, `session_not_active`, `session_binding_mismatch`). Without the option the guard is unchanged.
- Agent MCP gate (Node only): new `session: { header: 'lunixi-agent-session', required }` configuration. The token is read from that header, sent with the verification, never logged and never forwarded to the upstream.
- `identity.agentMandates.create` no longer accepts `agent.actorId`: a mandate is granted to the publisher's agent, and the server refuses the field. The SDK refuses it before sending (also in `agentMandates.createConfirmationChallenge`); `agent.actorId` may still be present on mandates created before this change.

## 2.7.0 — 2026-12-08

- New `identity.agentConfirmationKeys` (`register`, `list`, `revoke`): register the public key of a user's passkey so that the user's confirmation of an agent mandate or of a held amount can be verified.
- New `identity.agentMandates.createConfirmationChallenge` and `identity.agents.createReservationConfirmationChallenge`: a single-use challenge for the passkey prompt. `identity.agentMandates.create` and `identity.agents.commitReservation` accept `confirmation` (the passkey assertion). When a mandate asks for the user's confirmation, a commit without it answers `confirmation_required` and the hold stays open; a one-step debit is refused with `confirmation_required`.
- New `identity.agentMandates.listReservations`: the holds of a mandate with their state.
- New `identity.agents.confirmReservation`: verify the user's passkey confirmation of a held amount before your tool runs; the hold stays open and can still be released. Its answer is `confirmed` (an already confirmed hold answers `confirmed` with `applied: false`), `confirmation_invalid`, `reservation_expired`, `reservation_committed` or `reservation_released`; a confirmed hold commits without an assertion. Every step answer (commit, confirm, release) carries `userConfirmed`; `agent.mandate.userConfirmed` in the verification evidence is true for a mandate confirmed with a passkey. New `IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS`; `IDENTITY_AGENT_RESERVATION_OUTCOMES` gains `confirmed`.
- `identity.agents.verify` accepts `agentProof.httpSignature.contentDigest` and `bodyDigest` (the agent's signature can cover the request body) and answers `bodyBound`; a `contentDigest` helper builds the digest of the body you received.
- New `identity.agents.getPolicy`; when you chose an agent policy in the panel, `identity.agents.verify` answers `recommendation` (`allow`, `deny` or `require_confirmation` with reason codes). It is advice about the agent's call: your own rule still decides.
- New `identity.agents.listVerifications` and `identity.agents.getVerification`: the durable record of every agent verification.
- A mandate limited to one agent actor (`agent.actorId`) now refuses a call that does not present that actor (`agent_mismatch`).
- New values `IDENTITY_AGENT_RECOMMENDATION_DECISIONS`, `IDENTITY_AGENT_POLICY_PRESETS`, `IDENTITY_AGENT_RECOMMENDATION_REASON_CODES`, `IDENTITY_AGENT_CONFIRMATION_REASON_CODES`, `IDENTITY_AGENT_CONFIRMATION_ALGORITHMS`, `IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES`, `IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS`, `IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES`, `IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS`, `IDENTITY_AGENT_CONFIRMATION_FIELDS`, `IDENTITY_AGENT_CONFIRMATION_KEY_REGISTER_FIELDS`, `IDENTITY_AGENT_CONFIRMATION_KEY_PUBLIC_KEY_FIELDS`; `IDENTITY_AGENT_MANDATE_REASON_CODES` gains `confirmation_required`, `IDENTITY_AGENT_RESERVATION_OUTCOMES` gains `confirmation_required` and `confirmation_invalid`, `IdentityAgentErrorCode` gains the confirmation key, confirmation, verification record and policy codes. The `confirmation` field of `commitReservation` is the passkey assertion, checked for shape and size before sending.
- Agent guard (Node only): `onConfirmationRequired(ctx)` receives `ctx.reservationId`; return the user's passkey assertion and the guard sends it with `agents.confirmReservation` BEFORE your tool runs. The tool runs only when the answer is `confirmed`; the hold is then committed without an assertion, or released when the tool throws (the amount comes back). `confirmation_invalid` refuses the call with `require_confirmation`, a confirm that cannot be completed after the retries with `deny` / `confirmation_unsettled`; the hold is released in both cases. New audit events `confirmed` / `confirm_failed`, call key `agentGuardCallKeys().confirm`. Commit results report `confirmation_rejected` separately from `commit_failed`. Policies see the server `recommendation` in `ctx.recommendation` (read only; the ready policies keep their own tables). A verification that fails before reaching Lunixi with an error that is not an SDK error (for example a network failure of the token request) is treated as unavailable (`verify_unavailable`, `failOpenFor` unchanged) instead of being thrown. `streamableHttpProofExtractor({ rawBody })` forwards the request's `Content-Digest` header with the digest of the raw body.
- Agent MCP gate (Node only): forwards the agent's `Content-Digest` header and the digest of the body it received.

- `identity.agents.verify` accepts `reserve` (hold the amount or count instead of debiting it), `reserveTtlSeconds` (10–900, default 300), `action` (what the agent is about to do, e.g. `transfer.fast` or `custom:<name>`) and `argumentsDigest` (binds the hold to the exact tool arguments). The answer carries `mandateReservation` with the `reservationId` and its expiry.
- New `identity.agents.commitReservation` and `identity.agents.releaseReservation`: confirm the hold once your tool succeeded, give it back when it failed or your own rule refused. A hold that is neither confirmed nor released is given back when it expires.
- `identity.agentMandates.create` accepts `actions` (allowed action types, each with its own limits and a "user confirmation required" flag), `tools`, `audience`, `velocity` (limits per time window) and `confirmationAbove`. Mandates without these fields behave as before.
- `agents.verify` context accepts `accountRef`, `lookbackDays`, `instrumentRef` and `institutionRef` for actions limited by data scope or by an allow-list. `amount` is no longer required with `mandateId` when `action` is given (actions that move no money).
- New constants for the action types of catalog version 1 (accounts, transfers, payees, cards, payments, wallet, loans, investments, insurance, open banking, commercial, profile and security, support) and an `argumentsDigest` helper (SHA-256 over canonical JSON, RFC 8785; integers only — pass amounts and decimals as strings).
- Documentation fix: a mandate or reservation that is not found answers HTTP 404, not HTTP 200.
- Agent guard v2 (Node only): `guardAgentTool(handler, { identity, mapping, policy, requestId, ... })` verifies the agent and HOLDS the mandate amount (`reserve: true`) before your tool runs, then commits the hold when the tool succeeded and releases it when the call is refused or the tool throws. The reusable core `createAgentGate(options).begin(args, callContext)` returns a handle with `commit()` / `release()` for other frameworks.
- Tool mappings: `defineAgentToolMapping` / `extendAgentToolMapping` describe a tool (action code, kind stated by you, and where to read amount, currency, recipient, account, instrument, institution, lookback days, customer and mandate; dotted path or function). Decimal amounts are converted exactly with the currency's exponent (`toMinorAmount`). Ready mappings `paymentToolMapping`, `walletPaymentToolMapping`, `walletTransferToolMapping`, `walletIbanPayoutToolMapping`, `walletTopUpToolMapping`, `refundToolMapping`; templates `bankTransferToolTemplate`, `cardSettingToolTemplate`, `loanToolTemplate`, `investmentOrderToolTemplate`, `accountReadToolTemplate`.
- Ready policies `strict`, `balanced` and `observe` (`strictAgentPolicy`, `balancedAgentPolicy`, `observeAgentPolicy`, `agentGuardPolicies`); choosing one (or your own function) is required. `AgentGuardDecision.deny` / `requireConfirmation` accept a list of reason codes; decisions and `AgentGuardRejectedError` carry `reasonCodes`. New `AgentGuardReasonCode`.
- Failure handling: an unavailable verification fails closed (`failOpenFor: ['data_read']` is the only opt-in); a commit that fails after the tool succeeded is retried with the same key (`commitAttempts`, default 3) and reported, never re-running the tool; deterministic keys per call (`agentGuardCallKeys`). `onAudit(event)` receives `decision`, `committed`, `commit_failed`, `released` and `release_failed` events with ids, decisions, reason codes and timings only. `onConfirmationRequired(ctx)` handles the user's confirmation (see the passkey entry above).
- The mandate evidence type carries `confirmationRequired`.
- `withAgentGuard` (v1) is unchanged and deprecated in favour of `guardAgentTool`.
- Agent MCP gate (Node only): `lunixi-agent-gate --config <file>` (and `createAgentMcpGate(config)` with `listen()`, `close()`, `handleRequest(req, res)`) runs in front of an MCP server you did not write. Every `tools/call` goes through `createAgentGate` with the incoming request's signature headers and the configured `publicAuthority`; refused calls never reach the upstream; allowed calls are forwarded as received and committed on a successful result, released on a tool or JSON-RPC error, and left to expire when the outcome is unknown (timeout, broken connection, 5xx). Tools without a mapping are refused; `tools/list` is filtered (on by default). Everything else, SSE streams and session headers included, passes through. Upstream over Streamable HTTP (credentials from environment variables named in the configuration) or stdio (a child process with only the variables you name). `--check` validates a configuration and prints the effective tool table. MCP revision 2026-07-28; JSON-RPC batches are refused. One JSON log line per tool call on stdout, without values. No new dependency.
- Fraud: history import (`/api/v1/fraud/history-imports`): send up to 13 months of past events, outcome labels, block / trusted list entries and declared customer profiles before going live, so customer history, amount rules and outcome-based checks work from the first decision. Imported rows are not billed and raise no alerts. `fraud.historyImports.create({ rangeFrom, cutoverAt?, kinds?, label? }, { actorId })`, `get(jobId)`, `list({ limit, cursor, status })`, `listRejections(jobId, { limit, cursor })`, `recordEvents` / `recordLabels` / `recordListEntries` / `recordCustomerProfiles(jobId, batchSeq, rows, { actorId })`, `upload(jobId, kind, rows, { actorId, startBatchSeq })` (splits into batches of the allowed size and sends them in order), `seal`, `cancel`, `rollback`, `retryRebuild(jobId, { actorId })`. Writes need the `fraud:override` permission and send `actorId` as `X-Actor-Id`; reads need `fraud:view_decisions`. A batch is identified by kind + `batchSeq`; sending the same batch again returns the stored result (`replayed: true`). A bad row is rejected with a code (`rejections[]`), the rest of the batch is kept. Unknown fields, timestamps without an offset, numeric money amounts, a job id that is not a UUID and oversized batches are rejected before sending. New values `HISTORY_IMPORT_KINDS`, `HISTORY_IMPORT_STATUSES`, `HISTORY_IMPORT_LABEL_OUTCOMES`, `HISTORY_IMPORT_LIST_TYPES`, `HISTORY_IMPORT_CREATE_FIELDS`, `HISTORY_IMPORT_LABEL_FIELDS`, `HISTORY_IMPORT_LIST_ENTRY_FIELDS`, `HISTORY_IMPORT_CUSTOMER_PROFILE_FIELDS`, `HISTORY_IMPORT_TIMESTAMP_PATTERN`, `HISTORY_IMPORT_LIMITS`; types `HistoryImportJob`, `HistoryImportBatchResult`, `HistoryImportJobPage`, `HistoryImportRejectionPage`, `HistoryImportUploadSummary`.
- Fraud: decision `warnings`. `FraudDecision.warnings` (`FraudDecisionWarning`: `{ code: 'field_missing', field, affects }`) names request fields that were missing and the check family that is weaker without them. Informational only: a warning never changes the decision. New values `FRAUD_DECISION_WARNING_CODES`, `FRAUD_DECISION_WARNING_AFFECTS`. Types only for the response; no new evaluate parameters.
- Fraud: card-present (physical POS) transactions. The decision request accepts an optional `pointOfSale` object (terminal id and location, store, register, cashier, time zone, payment instrument, entry mode, cardholder verification, offline approval, fallback, card type, domestic card, terminal software version, and `original` for a refund, void or pre-authorization close) with channel `card_present` and the operation kinds `pos_sale`, `pos_preauth`, `pos_preauth_close`, `pos_void`, `pos_refund`, `pos_unmatched_refund`. Only the `pointOfSale` key set is checked locally: an unknown key fails before the request (no field exists for a card number, track data, PIN or CVV; identify the card with `payment.cardFingerprint`), while a value outside a dictionary is left to the service, which drops it without stopping the decision. New card-present value lists include the 11 event ingest types for terminal, cashier and end-of-day events (`settlement_reported`) and the flat card-present event fields. Values: `CARD_PRESENT_CHANNEL`, `POS_*`, `POINT_OF_SALE_*` exports and `fraud.CHANNELS.CARD_PRESENT` / `fraud.OPERATION_KINDS.POS_*`; types `FraudPointOfSale`, `FraudPosSettlement`.

## 2.6.1 — 2026-12-08

- 2.6.0 was tagged but not published: the npm release check for reviewed secret-shaped test values failed on the synthetic ES256 proof token in the identity agent test. The test now builds that value at run time; the published package is unchanged. Everything listed under 2.6.0 ships in 2.6.1.

## 2.6.0 — 2026-12-08

- Fraud: named lists (`/api/v1/fraud/named-lists`), referenced in rule values as `@list:<slug>`; changes reach decisions within seconds without republishing the flow. `fraud.namedLists.list({ includeArchived })`, `create(list, { actorId })`, `update(listId, changes, { actorId })`, `archive(listId, { actorId })`, `listItems(listId, { limit, offset, search })`, `addItems(listId, items, { actorId, dryRun })`, `removeItems(listId, { values, itemIds }, { actorId })`. Needs the `fraud:manage_lists` permission. Writes send `actorId` as `X-Actor-Id` (the person making the change, written to the audit log; 1-64 characters of letters, digits and `. _ @ + -`, checked before sending). `addItems` takes up to 5,000 values per call and returns a `verdict` per row (`new`, `already_listed`, `duplicate_in_request`, `invalid` with a `reason`); a dry run writes nothing. Unknown fields, a bad slug or value kind, a list id that is not a UUID and over-long texts are rejected before sending. New values `NAMED_LIST_VALUE_KINDS`, `NAMED_LIST_PERSONAL_DATA_KINDS`, `NAMED_LIST_ITEM_VERDICTS`, `NAMED_LIST_ITEM_REASONS`, `NAMED_LIST_SCOPES`, `NAMED_LIST_STATUSES`, `NAMED_LIST_CREATE_FIELDS`, `NAMED_LIST_UPDATE_FIELDS`, `NAMED_LIST_ITEM_FIELDS`, `NAMED_LIST_REMOVE_FIELDS`, `NAMED_LIST_REFERENCE_PREFIX`, `NAMED_LIST_SLUG_PATTERN`, `NAMED_LIST_LIMITS`; types `NamedList`, `NamedListItem`, `NamedListItemPage`, `NamedListAddResult`, `NamedListRemoveResult`.
- Identity: agent verification without a browser. `identity.agents.verify({ agentProof: { httpSignature }, surface, idempotencyKey, mandateId?, amount?, currency?, subjectRef?, context?, consume? })` (`POST /api/v1/identity/agents/verify`, API key only) forwards the agent's HTTP message signature exactly as it reached your server and returns evidence (`verificationId`, `snapshotId`, `agent`, `mandateConsumption`, `proof`, `replayed`), not a decision. An unverified agent is an answer (`verification_failed` / `none`), not an error. Only HTTP message signatures are accepted; `agentProof.botTrust` is refused before sending (`identity.agent_verify.proof_type_unsupported`). The idempotency key travels in the body; the same key returns the first answer and never debits a mandate twice. `proof.token` is returned only for an asymmetric signature (`proof.verifiable: true`).
- Identity: agent mandates. `identity.agentMandates.create({ subject, agent, limits, scope?, validFrom?, validUntil })`, `get(mandateId)`, `list({ limit, cursor, status })` (keyset, newest first), `iterate()`, `revoke(mandateId, { reason })` (`/api/v1/identity/agent-mandates`). Limits are minor-unit strings (`perTransactionMax` ≤ `totalMax`, compared exactly). A mandate that is not found (HTTP 404) throws `ApiError` `identity.agent_mandate.not_found`. `documentJws` is returned only when `documentVerifiable` is true. Fields are checked before sending. New values `IDENTITY_AGENT_VERIFY_FIELDS`, `IDENTITY_AGENT_MANDATE_CREATE_FIELDS`, `IDENTITY_AGENT_SURFACES`, `IDENTITY_AGENT_PRODUCT_CONTEXTS`, `IDENTITY_AGENT_CLASSIFICATIONS`, `IDENTITY_AGENT_MANDATE_EVIDENCE_STATUSES`, `IDENTITY_AGENT_MANDATE_STATUSES`, `IDENTITY_AGENT_MANDATE_REASON_CODES`, `IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS`, `IdentityAgentErrorCode`; `IDENTITY_ROUTES` gains `verifyAgent`, `createAgentMandate`, `getAgentMandate`, `listAgentMandates`, `revokeAgentMandate`.
- Agent guard for MCP tool handlers (Node only): `withAgentGuard(handler, { identity, extractProof, callId, policy, resolveMandate?, onVerifyError?, surface?, toolName?, productContext?, onReject? })` verifies the agent on every call and runs the handler only when your `policy` returns `AgentGuardDecision.allow()`; `deny(reason)` / `requireConfirmation(reason)` throw `AgentGuardRejectedError` (or return `onReject`'s value). There is no default policy. `onVerifyError` defaults to `'deny'`. Stable per-call idempotency key `agentGuardIdempotencyKey({ toolName, callId, args })`. Proof extractors `streamableHttpProofExtractor({ request?, authority? })` and `stdioProofExtractor()` (stdio carries no signature: the agent cannot be verified there). No MCP library dependency; nothing is logged.

## 2.5.0 — 2026-12-07

- Payments: mobile billing approved by SMS reply. An `APP_APPROVAL` action of `MOBILE_BILLING` carries `smsApproval` (`PaymentActionSmsApproval`: `maskedTarget`, `expiresAt`): the operator sent an approval message to the buyer's line and the buyer approves by replying to it. Nothing is confirmed; follow the result with `payments.get()` or the webhook. Type only; no new methods.
- `PaymentAction.handoff?: PaymentActionHandoff` (`{ url, expiresAt, status: 'WAITING' | 'HANDOFF_OPENED' }`): continue on phone (QR). On `REDIRECT` payments that support it, draw a QR from `handoff.url` on computers, tablets and devices; on a phone send the buyer to `redirect.url`. Types only.

## 2.4.0 — 2026-12-04

- Bank accounts: provider choice and feature states. `listBanks()` rows carry `providers[]` (`BankConnectProvider`: `providerCode`, `displayName`, `kind?`, `capabilities`, `onboardingMode?`, `recommended`; the recommended provider first, empty for a COMING_SOON bank); the bank's `capabilities` keeps its meaning (the recommended provider's). Connections carry `providerCode?`, `providerDisplayName?` and `capabilityStatus[]` (`BankConnectionCapabilityStatus`: `capability`, `status`, `reason?`, `since?`); `capabilities` now lists only the ENABLED features. New values `BankProviderKind` (`BANK_DIRECT`, `AGGREGATOR`, `SIMULATOR`), `BankOnboardingMode` (`MANUAL`, `API`), `BankCapabilityStatus` (`ENABLED`, `DISABLED`, `SETUP_REQUIRED`, `BANK_DENIED`, `UNAVAILABLE`) and `BankCapabilityStatusReason` (`merchant_disabled`, `credential_fields`, `signing_certificate`, `provider_denied`, `not_supported_by_provider`); unknown values pass through as sent. `POS_ACQUIRING` can now be turned off. New connection status reason `provider_migrated`. Choosing or changing the provider and turning features on or off happen in the Lunixi dashboard; there are no new methods.
- Bank accounts: webhook `bank_connection.provider_changed` (product BANK_CONNECT): `BankConnectionEvents.PROVIDER_CHANGED`, `BANK_CONNECTION_EVENT_PATTERN` (`bank_connection.*`), `BANK_CONNECTION_EVENT_TYPES`; `data` typed as `BankConnectionProviderChangedData` (`previousConnectionId`, `connectionId`, `bankEftCode`, `bankName`, `previousProviderCode`, `providerCode`, `providerDisplayName`, `status`, `accountLinks[]` `{ fromAccountId, toAccountId, matchedBy: IBAN | ACCOUNT_NUMBER }`, `changedAt`).
- Bank accounts: new error codes `409 bank_connect.capability.disabled` (`details.capability`; transfers, exchange and POS `requestSync` when the feature is turned off), `409 bank_connect.capability.in_use_by_collection` (`details.accountIds`) and `409 bank_connect.connection.provider_not_available`.

## 2.3.0 — 2026-12-03

- Payments: refund to wallet. `payments.refundToWallet(intentId, { amount?, reason?, programId?, customerId? }, idempotencyKey)` (`POST /api/v1/payments/{id}/refund-to-wallet`, permission `payment:refund-to-wallet`, signed, Idempotency-Key required; `amount` a positive minor-unit string, omitted = the remaining refundable amount; no wallet user found → the refund goes to the card; marketplace / split payments refused) and the read-only `payments.refundToWalletEligibility(intentId, { customerId?, programId? })` (`POST …/refund-to-wallet/eligibility`, no key) → `{ eligible, matchedBy, matchStrength, maskedTarget, defaultDestination, reason }`. Other fields are refused before sending. New values `REFUND_TO_WALLET_FIELDS`, `REFUND_TO_WALLET_ELIGIBILITY_FIELDS`, `RefundToWalletMatchStrength`, `RefundToWalletMatchedBy`, `RefundToWalletEligibilityReason`, `WALLET_PARTIAL_REFUND_UNSUPPORTED` (`payment.refund.wallet_partial_unsupported`: a payment paid with the wallet is refunded only in full); types `RefundToWalletRequest`, `RefundToWalletEligibilityRequest`, `RefundToWalletEligibility`.
- Wallet: merchant-vouched customer session. `wallet.endUsers.create()` takes `customerContact: { email }` (pins the address the session code goes to; requires `externalCustomerId` and `accountType: 'PERSONAL'`; the answer adds `customerContact` and `enrollment`). New `wallet.customerSessions` (permission `wallet:customer-session:create`): `start(request, idempotencyKey, { endUserIp })` (`POST /api/v1/wallet/customer-sessions`, key required), `resend(request, idempotencyKey?, options?)`, `complete(request, idempotencyKey?, options?)` (sent once, never retried), `refresh(refreshToken, options?)` (sent once) and `revoke({ programId, externalCustomerId, clientInstanceId, reason? }, options?)` (`DELETE` with the target in the query). Fields are checked before sending (`clientInstanceId` `WALLET_CLIENT_INSTANCE_ID_PATTERN`, `clientLabel` `WALLET_CLIENT_LABEL_PATTERN`, `code` 4-10 digits, `newPassword` 8-256, `locale`, uuids); no channel parameter exists (the platform picks EMAIL or SMS). `endUserIp` is sent as `X-Lunixi-End-User-Ip`.
- Wallet portal with that session: `wallet.portal({ customerKey, tokenStore, refreshSkewSeconds? })` returns a `WalletPortalClient` for `/api/portal/v1/wallet/me/*` — every call carries `Authorization: Bearer <accessToken>` and the Ed25519 signature of the same key. Methods: `saveSession`, `hasSession`, `forgetSession`, `getMe`, `getBalances`, `listWallets`, `getLimits`, `getKycLevel`, `listOperations` / `iterateOperations`, `getOperation`, `getOperationReceipt`, `startCardTopup`, `getTopup`, `quoteW2W`, `initiateW2W`, `completeW2W`, `startOperationStepUp` / `verifyOperationStepUp` (wallet password + a code bound to the operation → single-use `trustedActionToken`), `payQr`, `completeQrPay`, `mintPaymentCode`, `revokePaymentCode`, `listLoyaltyPrograms`, `getLoyaltyBalance`, `getLoyaltyHistory`, `redeemLoyaltyPoints`, `getCashback`, `getTier`, `startPhoneVerification({ locale }, idempotencyKey?)` / `completePhoneVerification({ challengeId, code })` (`/me/phone-verification/start|complete`, SMS). Route table `WALLET_PORTAL_ROUTES`.
- Token handling: pluggable `tokenStore` (`get` / `set` / `delete`, optional `withLock` for stores shared by several processes; you encrypt the records), `InMemoryWalletCustomerTokenStore` for tests and single processes. The access token is refreshed before it expires and after a 401 `AUTH_CUSTOMER_SESSION_INVALID`, one refresh at a time per customer; a refresh token is never sent twice (`AUTH_REFRESH_IN_PROGRESS` waits for the other refresh). New errors `WalletCustomerSessionError` (`sessionEnded`, `customerKey`), `WalletCustomerSessionBindingError` (`AUTH_SESSION_BINDING_MISMATCH` / `_REQUIRED`), `WalletCustomerRefreshReusedError` (`AUTH_REFRESH_REUSED`), `WalletCustomerSessionExpiredError`, `WalletCustomerSessionNotIssuedError` (503 `WALLET_CUSTOMER_SESSION_NOT_ISSUED`), `WalletCustomerRevokeIncompleteError` (503 `WALLET_CUSTOMER_REVOKE_INCOMPLETE`: `revoke()` is idempotent, send it again). `WalletCustomerSessionErrorCode` lists the codes the gateway returns (a missing key permission is 403 `auth.permission.forbidden`); `WALLET_CUSTOMER_PASSWORD_POLICY_CODES` the 422 password policy codes. New values `WalletCustomerSessionRevokeReason`, `WalletCustomerSessionDeliveryChannel`, `WalletCustomerSessionOtpPurpose`, `WalletCustomerEnrollmentStatus`, `WalletCustomerIdentityStatus`, `WalletCustomerAttachStatus`, `WalletCustomerSessionErrorCode`, `WALLET_CUSTOMER_CONTACT_FIELDS`.
- Wallet portal e-mail change (the address the customer's codes go to): `portal.startEmailChange({ newEmail, password, locale? }, idempotencyKey)` (`POST /api/portal/v1/wallet/auth/email-change`, wallet password, key required 16-64 `[A-Za-z0-9_-]`; a code goes to the current address, `phase: 'CURRENT'`), `verifyCurrentEmailChange(changeId, { code, locale? })` (`/current`; then a code to the new address, `phase: 'NEW'`), `completeEmailChange(changeId, { code, locale? })` (`/complete`; `reauthRequired: true` ends the customer's sessions and the stored tokens are deleted), `resendEmailChange(changeId, { locale? })`, `getEmailChange(changeId)`. `newEmail` (e-mail, at most 160), `password` (1-256), `code` (6-10 digits) and `locale` (at most 8) are checked before sending. Type `WalletPortalEmailChange`. `WALLET_PORTAL_ROUTES` has 32 routes.
- Wallet portal end-user IP: `wallet.portal({ ..., endUserIp })` (IPv4 or IPv6, checked when the portal client is created) sends `X-Lunixi-End-User-Ip` on every portal call — a signal only, outside the signature. `WalletPortalClient.endUserIp`.
- `ApiClient.request` options `bearer` (send that token instead of the merchant token; no 401 re-authentication), `reauth: false` and `endUserIp`. Money fields of the wallet portal routes are checked like the merchant wallet routes.

## 2.2.0 — 2026-12-03

- Bank transfers: route preview `bankConnect.transfers.preview({ accountId, amountMinor, receiverIban | recipientId | receiverAccountId, currency? })` (`POST /api/v1/bank-connect/transfers/preview`) → `BankTransferPreview` (`rail`, `arrival`, `receiverBank`, `receiverIbanMasked`, `ownAccount`, `fastStatus`, `notes`); stores nothing. `transfers.create()` takes exactly one receiver — `receiverIban`, `recipientId` (a saved recipient) or `receiverAccountId` (your own account on the same connection: internal transfer) —, `receiverName` is required only with `receiverIban`, and `saveRecipient: { nickname? }` saves the receiver once the bank accepts the transfer; checked before sending. `BankTransfer` gains `plannedRail`, `railFallbackFrom` (`FAST` when FAST was definitively rejected and the transfer was resent via EFT), `recipientId`, `receiverAccountId`. Saved recipients on `bankConnect.transferRecipients` (`BankTransferRecipientClient`): `list` / `iterate({ q?, limit?, cursor? })`, `create({ iban, name, nickname? })` (409 `bank_connect.transfer.recipient_exists`), `update(recipientId, { name?, nickname? })` (`nickname: ''` removes it), `delete(recipientId)`. New values `BankTransferArrival`, `BankFastStatus`, `BankTransferPreviewNote`; `BANK_TRANSFER_ROUTES` gains `previewTransfer`, `listTransferRecipients`, `createTransferRecipient`, `updateTransferRecipient`, `deleteTransferRecipient`.
- Bank accounts: POS accounts on `bankConnect.posAccounts` (`BankPosClient`) — the bank's merchant (POS) records on connections with the new capability `BankCapability.POS_ACQUIRING`: `listAccounts` / `iterateAccounts({ connectionId? })`, `getAccount`, `listTerminals` / `iterateTerminals`, `listTransactions` / `iterateTransactions(posAccountId, { terminalId, from, to, type, cardBrand, minAmountMinor, maxAmountMinor, provisional })` (`from`/`to` at most 92 days apart, checked before sending), `listStatement` / `iterateStatement` (value dates `YYYY-MM-DD`, both inclusive), `getDaySummary(posAccountId, businessDate)`, `requestSync`. Fields without a value are `null`. New values `BankPosTransactionType`, `BankPosChannel`, `BankPosTransactionSource`, `BankPosRecordStatus`, `BankPosDayStatus`, `BANK_POS_FILTERS`; webhook event `BankPosEvents.DAY_CLOSED` (`bank_pos.day_closed`, `BANK_POS_EVENT_PATTERN` `bank_pos.*`, `BankPosDayClosedData`); types `BankPosAccount`, `BankPosTerminal`, `BankPosTransaction`, `BankPosStatementLine`, `BankPosDaySummary`, `BankPosSyncRequest`.

## 2.1.0 — 2026-12-01

- Sanction: country risk and website screening. `screenName` takes `nationality`, `residenceCountry` (a person) and `registrationCountry` (an organization), ISO 3166-1 alpha-2, compared only with the country risk lists; the answer carries `jurisdictionRisk` (`ruleVersion`, `status`, `subjectCountries`, `matches`, `lists`, `effect`, `decisionRaised`). New `screenWebsite({ website, customerReference? })` (`POST /api/v1/sanction/screening/website`, `sanction:view_results`) with `SanctionScreenWebsiteResult` / `SanctionWebsitePublicationHit`. Bulk rows and column mapping take the same three fields (`SanctionBatchMappingField.NATIONALITY`, `RESIDENCE_COUNTRY`, `REGISTRATION_COUNTRY`). New values `SanctionJurisdictionListCode`, `SanctionJurisdictionRiskEffect`, `SanctionJurisdictionRiskStatus`, `SanctionWebsiteMatchType`, `SanctionCoverageReason`, `SanctionBatchReasonCode.REVIEW_HIGH_RISK_JURISDICTION`; webhook event `SanctionEvents.MONITORING_JURISDICTION_RISK_FOUND` (`sanction.monitoring.jurisdiction_risk_found`, `SanctionJurisdictionRiskFoundData`).
- Sanction: `screenName`, `screenWallet`, `screenWebsite`, `screenAccount`, `screenTransaction` and `screenPublicProcurementBan` take an optional second argument `{ idempotencyKey }` (`SanctionScreeningOptions`), sent as the `Idempotency-Key` header (8–120 printable ASCII characters, checked before sending; the gateway answers 400 `sanction.idempotency_key.invalid`); without it no header is sent. `SanctionBatchResultRow.jurisdictionRisk?` (`SanctionBatchJurisdictionMatch[]`: `field`, `country`, `listCode`, `listName`, `effect`, `listDate`) on a row read with `getBatchResultRow()`.
- Payments: routing pin. `withRouting({ providerCode?, credentialId?, mode? })` on `DirectMethodPaymentRequest`, `CreateIntentRequest`, `InstallmentOptionsRequest` and `CreatePaymentLinkRequest` (sent as `checkout.routing`; an update changes it with the whole `checkout`); `routing` option on `SplitPaymentRequest.addCardLeg()` / `addMethodLeg()`; `routing` on `subscriptions.create()` and on raw intent, marketplace and installment bodies and a link's `checkout`, checked before sending (at least one of `providerCode` / `credentialId`, `credentialId` a uuid, `mode` `PREFER` | `STRICT`; a non-card block's `providerCode` must equal `routing.providerCode`; no `routing` with `BANK_TRANSFER`). New `payments.connections.list({ paymentMethod? })` (`GET /api/v1/payments/connections`, signed). New `subscriptions.updateRouting(subscriptionId, routing | null, { reason })` (`POST /api/v1/subscriptions/subscriptions/{id}/routing`; `null` removes the pin). New values `RoutingPinMode`, `RoutingPinOutcome`, `RoutingPinReason`, `RoutingPinErrorCode` (with `PIN_VIOLATION`), `RoutingPinMismatch` (`details.mismatch` of `payment.routing.pin_mismatch`), `ROUTING_PIN_FIELDS`, `ROUTING_PIN_RESULT_FIELDS`, `PaymentConnectionStatus` (with `DELETED`, in the event only), `PaymentConnectionEnvironment`, `PAYMENT_CONNECTION_FIELDS`, `PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS`, `PAYMENT_LINK_CREATE_ONLY_FIELDS` (`environment`), `SUBSCRIPTION_ROUTING_FIELDS`, `SUBSCRIPTION_ROUTING_BLOCK_FIELDS`, `SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS`; webhook events `PaymentConnectionEvents.STATUS_CHANGED` (`payment.connection.status_changed`) and `SubscriptionEvents.ROUTING_PIN_BLOCKED` (`subscription.routing_pin_blocked`); types `RoutingPin`, `RoutingPinResult` (`MethodPayment.routing`, installment answer `data.routing`, `InstallmentOptionsData`), `RoutingPinMismatchDetails`, `PaymentConnection`, `PaymentConnectionStatusChangedData`, `SubscriptionRouting` (`Subscription.routing`), `SubscriptionRoutingPinBlockedData`.
- Sanction: bulk screening (`/api/v1/sanction/batches`) — `listCatalog`, `createBatch(request, { actorId, idempotencyKey })`, `appendBatchRows`, `createBatchUploadSession`, `completeBatchUpload`, `uploadBatchFile(batchId, { file, fileName?, contentType? }, { actorId })` (sha256, part PUTs to the signed storage URLs without credentials, completion), `setBatchColumnMapping`, `getBatchValidation`, `getBatchEstimate`, `submitBatch(batchId, { estimateAmountMinor }, { actorId })`, `cancelBatch`, `listBatches` / `iterateBatches`, `getBatch`, `listBatchResults` / `iterateBatchResults`, `getBatchResultRow`, `getBatchReportUrl(batchId, format, { lang })`, `eraseBatch`, `getBatchErasureCertificate`. Writes send `actorId` as `X-Actor-Id` (required with an API key) and are checked against `SANCTION_ROUTES` before sending. New values `SanctionBatchStatus`, `SanctionBatchDecision`, `SanctionBatchRowStatus`, `SanctionBatchTier`, `SanctionBatchReportFormat`, `SanctionBatchMappingField`, `SanctionBatchReasonCode`, `SanctionBatchFailureCode`, `SanctionBatchInvalidReason`, `SanctionBatchPricingSource`; `SanctionEvents` with the webhook events `sanction.batch_screening.completed`, `.failed`, `.erased`.
- Fraud: `fraud.ukClaims.open(claim, { actorId })` records a UK APP reimbursement claim (`POST /api/v1/fraud/uk-claims`). `actorId` is sent as `X-Actor-Id` (the analyst recording the claim, required with an API key); unknown fields, numeric amounts and non-GBP claims are rejected before sending. New values `UK_CLAIM_FIELDS`, `UK_CLAIM_PAYMENT_FIELDS`, `UK_CLAIM_ROLES`, `UK_CLAIM_PAYER_TYPES`, `UK_CLAIM_SCAM_TYPES`, `UK_CLAIM_SCHEMES`, `UK_CLAIM_DEADLINE_KINDS`; webhook event `FraudEvents.UK_CLAIM_DEADLINE` (`fraud.uk_claim.deadline`).
- Card rewards: signed option and balance reads, approved string-minor selections on existing direct and split card payments, and original-sale allocation reporting. Availability follows the connected payment programme.

## 2.0.1 — 2026-11-20

- The 2.0.0 release did not reach npm; this version carries the same changes. Test fixture for `customers.upsert` sends the required customer fields.

## 2.0.0 — 2026-11-20

- **Breaking — order details required.** Every payment endpoint requires the buyer, the billing address and at least one basket item; a `PHYSICAL` item also requires the shipping address (payment providers do not start a payment without them). `createIntent()`, `createMarketplaceIntent()`, `directMethodPayment()`, `createSplitPayment()` / `SplitPaymentRequest.toJSON()`, marketplace card charges and `storeCard()` (buyer and billing address only) throw `ConfigurationError` naming the missing paths before sending. New values `ORDER_DETAILS_REQUIRED_FIELDS`, `BUYER_REQUIRED_FIELDS`, `ADDRESS_REQUIRED_FIELDS`, `BASKET_ITEM_REQUIRED_FIELDS`, `OrderFieldErrorCode` (`payment.order.field_required`, `payment.order.field_invalid`), `OrderFieldReason`, helper `missingOrderDetails(body)`. Checkout intents (`createIntent()`, `createMarketplaceIntent()`) may leave out `buyer.ip`: the Lunixi form takes it from the buyer's browser (`CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS`, `missingOrderDetails(body, { checkoutIntent: true })`).
- **Breaking — payment link buyer fields.** The link page always asks all five buyer fields: `BuyerFieldRequirement` has only `REQUIRED` and `withBuyerFields()` refuses `HIDDEN` / `OPTIONAL` (the gateway answers them with 400).
- `SplitPaymentRequest`: `withBuyer()`, `withBillingAddress()`, `withShippingAddress()`, `withBasketItems()`; `SPLIT_PAYMENT_FIELDS` includes them. `StoreCardRequest`: `withBuyer()`, `withBillingAddress()`.
- Wallet card top-up (`wallet.topups.startCard`): `buyer` and `billingAddress` are required, `shippingAddress` optional; a missing field is 400 `payment.order.field_required` with the paths in `error.response.details.fields`.
- **Breaking — subscription customers.** `subscriptions.customers.upsert` requires `name`, `surname`, `email`, `gsmNumber`, `identityNumber`, `billingAddress`, `billingCity`, `billingCountry`, `billingZipCode` (renewals take the buyer from this record); `phone`, `locale` and `metadata` were never accepted by the gateway and are removed from the route. New constant `SubscriptionCustomerErrorCode`.

- Request to Pay (Ödeme İste) under open banking: in `listPaymentMethods()` the `OPEN_BANKING` row may carry a provider with no `bankCode` field and the inputs `iban` (new field type `MethodInputFieldType.IBAN`) and `fullName`; it is not in `banks`. `withMethodFields(PaymentMethod.OPEN_BANKING, providerCode, { iban, fullName })` sends it. The answer is `202` with an `APP_APPROVAL` action whose `appApproval` (`PaymentActionAppApproval`: `bankCode`, `bankName`, `maskedIban`, `expiresAt`) names the bank that received the request; no confirm is sent, the result comes from `payments.get()` or the webhook. No refund; not a split payment leg.

## 1.5.0 — 2026-11-15

- Subscriptions on `client.subscriptions` (`/api/v1/subscriptions/*`, bearer-only): `create` (required `Idempotency-Key`, also sent in the body), `get`, `list`, `cancel`, `pause`, `resume`, `changePlan`, `auditLogs`, and the sub-clients `plans`, `customers`, `cards`, `invoices`, `portal` (SDK session and hosted portal links), `products`, `features`, `addons`, `usage`. Constants `SubscriptionStatus`, `SubscriptionInvoiceStatus`, `SubscriptionCollectionMethod`, `SubscriptionBillingFrequency`, `SubscriptionCardVerificationMode`, `SubscriptionPlanChangeBehavior`, `SubscriptionPortalSdkMode`, `SubscriptionEvents`, the route table `SUBSCRIPTION_ROUTES`, helpers `isSubscriptionActive`, `isSubscriptionTerminal`, `subscriptionPortalUrl`. Amounts are minor-unit strings, checked in bodies, filters and answers.
- KYC on `client.kyc` (`/api/v1/kyc/*`, bearer-only): `createSession`, `getSession`, `listSessions` (only `limit` / `cursor`; `pageSize` / `pageToken` accepted as aliases, other filters refused), `setJurisdiction`, `setPrimaryDocument`, `uploadDocument`, `timeline`, `submit`, `manualReview`, `evidenceRequest`, `merchantPolicy`, `updateMerchantPolicy`, `rotateWebhookSecret`, `webhookOutbox`, `retryWebhookEvent`, `erasureRequests`. Constants `KycSessionType`, `KycSessionStatus`, `KycEvidencePurpose`, `KycAssuranceLevel`, `KycAssuranceDomain`, `KycEvents`, `KYC_ROUTES`; helpers `isKycSessionTerminal`, `kycAssuranceRank`, `kycAssuranceMeets`.
- Identity signals on `client.identity` (`/api/v1/identity/*`, bearer-only): `analyzeSync`, `analyze`, `accountLinks`, `getSession`, `relatedSessions`, `timeline`, `topSources`, `listSessions`; `IDENTITY_ROUTES`, helpers `isIdentityDeviceShared`, `identityLinkReasons`.
- Marketplace on `client.marketplace`: signed split charges `createCheckoutIntent`, `chargeMarketplaceCard`, `chargeMarketplaceCard2d`, `chargeMarketplaceCard3d` (seller legs checked and their total compared with `amount` before sending; card data never in an error message), and the bearer-only sub-dealer, commission, payout and audit-log routes (`createDealer`, `bulkCreateDealers`, `listDealers`, `getDealer`, `updateDealerStatus`, `onboardingToken`, `dealerApplication`, `submitDealerApplication`, `setDealerTerms`, `signDealerContract`, `activateDealer`, `recordDealerKycResult`, `payoutLedger`, `transactions`, `commissionRules`, `upsertCommissionRule`, `previewCommissionRule`, `resolveCommission`, `createPayout`, `markPayoutPaid`, `bulkMarkPayoutsPaid`, `auditLog`, `verifyAuditLog`). Constants `MarketplaceDealerStatus`, `MarketplaceDealerType`, `MarketplaceMultiSellerPolicy`, `MARKETPLACE_ROUTES`; helper `marketplaceOnboardingUrl`.
- All four are typed in `index.d.ts`; values and event names are the same codes as the PHP SDK.
- Para Transferi (`BANK_TRANSFER`, havale / EFT / FAST): `withMethodFields(PaymentMethod.BANK_TRANSFER, null, { bankCode })` sends the `bankTransfer` block (`bankCode` from the method row's `bankCode` options; `BANK_TRANSFER_OTHER_BANKS_CODE` `'9999'` = other banks). The block takes no `providerCode` (refused before sending, builder and raw bodies). The answer is `202` with a `DISPLAY` action whose `bankTransfer` is the transfer instruction (`PaymentActionBankTransfer`: bank, holder name, IBAN, amount, `paymentCode`, `expiresAt`, `otherBank`; also `display` typed for QR). Exceptions: `payments.listBankTransferExceptions({ environment, status, limit })`, `acceptBankTransferException(id)`, `markBankTransferExceptionRefunded(id)` (signed; decisions need `payment:refund`). Constants `PaymentBankTransferExceptionKind`, `PaymentBankTransferExceptionStatus`, `PaymentBankTransferEvents` (`payment.bank_transfer.partially_received | underpaid | overpaid | late_arrival`), named apart from Bank Connect's `BankTransferEvents`. Cannot be a split payment leg.
- Payment methods: open banking (`OPEN_BANKING`) and shopping loan (`SHOPPING_LOAN`) on `directMethodPayment()`: `withMethodFields(PaymentMethod.OPEN_BANKING | SHOPPING_LOAN, providerCode, { bankCode })` sends the `openBanking` / `shoppingLoan` block (`bankCode`: the buyer's bank from the provider's `bankCode` options). The response carries a `REDIRECT` action. A shopping loan needs `basketItems` (1 to 100 items, `SHOPPING_LOAN_MAX_BASKET_ITEMS`); the SDK refuses it before sending otherwise, for builder and raw bodies alike.
- Bank permissions: `listPaymentMethods()` rows of `OPEN_BANKING` and `SHOPPING_LOAN` carry `banks` (`PaymentMethodBank`: `bankCode`, `bankName`, `providerCode`), the banks open in your connections' agreement permissions (typed in `index.d.ts`). Send the chosen `bankCode`; `providerCode` may be `null` and the platform then picks a connected provider that offers the bank. `CheckoutFormErrorCode.BANK_NOT_ENABLED` (`payment.method.bank_not_enabled`, 422, API and form); `payment.provider.disabled_in_form` may carry `details.bankCode` in the form.
- Meal card (`MEAL_CARD`): the `mealCard` block is now accepted by `withMethodFields()` and in raw `directMethodPayment()` bodies.
- `METHOD_BLOCK_FIELDS` is exported (`mobileBilling`, `wallet`, `promissoryNote`, `mealCard`, `openBanking`, `shoppingLoan`); `DIRECT_METHOD_PAYMENT_FIELDS` includes the new blocks.
- Split payments: legs keep their own list, `SPLIT_LEG_BLOCK_FIELDS` (`mobileBilling`, `wallet`, `promissoryNote`); meal card, open banking and shopping loan are refused as a leg before sending.
- Redirect wallets (`WALLET` with `COMPAY_PAYCELL_WALLET`, `COMPAY_FASTPAY`, `COMPAY_PASSO_WALLET`) need no SDK change; README documents the flow, the `payment.provider_pending` webhook (do not deliver the order) and which methods can be refunded.

## 1.4.0 — 2026-11-12

- Basket items: optional `productCategory`, the Lunixi product category (`ProductCategory`, 40 codes, e.g. `MOBILE_PHONE`). Used by payment methods with legal installment limits (e.g. shopping loan) and other platform features. Accepted on every endpoint that takes `basketItems` (checkout intent, direct 2D/3D, marketplace); an unknown value is answered with 400, without it nothing changes. `BasketItem` already sends it as given; the field is typed in `index.d.ts`.
- Payment links: `PaymentLinkItem.withProductCategory(value)` sends `productCategory` on a link item.

## 1.3.0 — 2026-11-04

- Installment limits for one payment: `CreateIntentRequest.withEnabledInstallments(counts)` sends `enabledInstallments`, the installment counts the hosted form may offer (`[1]` = single payment only). It only narrows your panel settings, the card and the platform maximum; without it there is no restriction. A raw `createIntent()` body with `enabledInstallments` is checked the same way.
- `InstallmentOptionsRequest.withEnabledInstallments(counts)` limits the installment table (`POST /api/v1/bin/installments`) the same way; a raw `installmentOptions()` body is checked too.
- Payment links: `CreatePaymentLinkRequest.withCheckout()` accepts `enabledInstallments` (`checkout.enabledInstallments`; empty = no restriction).
- The list is checked before sending (integers 1–36, no duplicates, 1 included; `ConfigurationError` otherwise) and sent in ascending order. Type declarations updated.

## 1.2.0 — 2026-11-03

- Physical POS end-of-day on `client.physicalPos`: `startSettlement(deviceId, idempotencyKey?)` (`POST /devices/{deviceId}/settlement`, `physical_pos:payments`; empty body, `Idempotency-Key` sent — a new UUID when you pass `null`; 202 new / 200 replay with `{ run, replayed }`), `listSettlementRuns()` / `iterateSettlementRuns()` (`GET /settlement-runs`; filters `deviceId`, `source`, `runStatus`, `createdFrom`, `createdTo`, `includeTotal`) and `getSettlementRun(runId)`.
- Physical POS end-of-day policy on `client.physicalPosManagement`: `get…`, `set…` and `clear…SettlementPolicy()` for the account, a store and a device (`GET` / `PUT` / `DELETE …/settlement-policy`; `clear…` takes an optional `expectedRowVersion`, sent as a query parameter) and `getEffectiveSettlementPolicy(deviceId)`.
- Physical POS terminal payment-provider rows on `client.physicalPosManagement`: `listTerminalProviders()` / `iterateTerminalProviders()`, `addTerminalProvider()` (`Idempotency-Key`; 201 / 200) and `updateTerminalProvider()` (`PATCH /terminal-providers/{terminalProviderId}`).
- `createPayment()` accepts `interaction` (`INSTRUMENT_READ` | `CODE_DISPLAY`) and `terminalProviderId` for provider-collected cards such as `instrument: 'MEAL_CARD'`.
- Physical POS end-of-day webhooks: `PhysicalPosEvents.SETTLEMENT_COMPLETED`, `SETTLEMENT_FAILED`, `SETTLEMENT_OVERDUE` and `SETTLEMENT_SKIPPED` (`physical_pos.settlement.*`) are in `PHYSICAL_POS_EVENT_TYPES`; `parsePhysicalPosWebhookEvent()` reads them with `category: 'settlement'` (no `historySeq`; deduplicate by `id`). Payload types in `index.d.ts`.
- Physical POS payment webhooks: the optional `cashier { cashierId, cashierCode }` (only for a payment started from a device cashier session; the key is absent otherwise) is typed and exposed as `event.cashier` (`null` without a cashier).
- The physical POS parity fixture gained the new field, filter and event lists plus webhook cashier / category cases; the reviewed secret-fixture pin was updated.

## 1.1.1 — 2026-11-03

- Release tooling: the reviewed secret-fixture pin now covers the physical POS parity fixture extended in 1.1.0 (field names only). No SDK behaviour change.

## 1.1.0 — 2026-11-03

- Physical POS device identity on `client.physicalPosManagement`: `listDeviceKeys()` / `iterateDeviceKeys()` (`GET /devices/{deviceId}/keys`, `physical_pos:view`), `revokeDeviceKey()`, `revertDeviceEnrollment()` and `revokeActivationCode()` (`physical_pos:identity`; no `Idempotency-Key`). Key ids are `pdk_…`, not UUIDs. Activation codes are not issued with an API key (panel only).

## 1.0.0 — 2026-11-01

- Physical POS payment/item/filter/report money uses canonical signed64 strings; raw numeric/null amounts are rejected before HTTP, malformed monetary 2xx payment replies retain UNKNOWN semantics, and signed webhooks are checked after signature verification.

- Reject explicit null capture/refund amounts; full remaining operations use omission or the dedicated API described in MIGRATION-1.0.md.

- Breaking: public money request/response fields require canonical minor-unit strings; JSON numbers are rejected.
- Exact signed 64-bit fiat arithmetic and currency-aware decimal text conversion preserve values above JavaScript’s safe-integer limit.
- See [MIGRATION-1.0.md](MIGRATION-1.0.md) before upgrading.


All notable changes to `@lunixi/node-sdk`.

### Physical POS additions

Physical POS (card terminals) is included in the 1.0 string-money cut. Counts and rates remain numeric.

### Added

- `client.physicalPos` (`PhysicalPosClient`, `/api/v1/physical-pos`):
  `createPayment()` (SALE, PREAUTH_OPEN, REFUND_UNMATCHED on a device chosen by
  `deviceId`, `vendorCode` + `serialNumber` or `externalRef`; sale items with
  `taxGroupCode`), `createReversal()` (VOID, REFUND by amount or by item,
  PREAUTH_CLOSE, PREAUTH_CANCEL), `cancelPayment()`, `getPayment()`,
  `listPayments()` / `iteratePayments()`, `listTransactions()` /
  `iterateTransactions()`, `getTransaction()`, `listAmbiguousPayments()` /
  `iterateAmbiguousPayments()`, `getSalesSummary()`, `getTaxSummary()`,
  `listSettlements()` / `iterateSettlements()`.
- Payment writes return `{ payment, replayed, statusCode, idempotencyKey }`:
  202 for a new payment, 200 for a replay of the same key and body, and only
  when the answer carries a payment. `createPayment()` and `createReversal()`
  require the `Idempotency-Key` (`PhysicalPosClient.newIdempotencyKey()`;
  store it with your order first and call again with the same key after an
  unknown outcome); `cancelPayment()` creates one when omitted. A key is sent
  exactly as given (never trimmed). Payment writes run their own attempts with
  the same key and body; the core `ApiClient.request()` gains `retry: false`
  (default unchanged).
- `client.physicalPosManagement` (`PhysicalPosManagementClient`): overview,
  catalog (vendors, device models, acquirers), stores and registers (create,
  update, archive, restore, audit), logical terminals (create, update, close,
  bank rows, device link change / close, link history, audit) and devices
  (create, update, assignment, storage, lifecycle, retirement, assignment
  history, audit). Routes that require an `Idempotency-Key` get a UUID when you
  pass none. Lists return `{ items, hasMore, nextCursor, totalCount }`.
- Errors: `PhysicalPosCardDataRejectedError` (`field` path only; also thrown
  before sending when a request or filter has a card-data field such as `pan`,
  `cardNumber`, `cvv` or `expiry`, or a card number in `merchantReference`, an
  item name / tax group, or the `merchantReference` / `q` filters),
  `PhysicalPosRateLimitError` (`retryAfter` from `Retry-After` or
  `details.retryAfterSeconds`) and `PhysicalPosOutcomeUnknownError`: an attempt
  without an HTTP answer (also while reading the body), a 2xx without a
  payment, or a 5xx other than the `PHYSICAL_POS_NOT_STARTED_CODES`; once an
  attempt was ambiguous the whole call ends with it, whatever a later attempt
  answered (429 and 409 included). It carries the `idempotencyKey`, the last
  error as `cause` and `attempts`.
- Webhooks: `PhysicalPosEvents`, `PHYSICAL_POS_EVENT_TYPES`,
  `PHYSICAL_POS_EVENT_PATTERN` and `parsePhysicalPosWebhookEvent(rawBody,
  headers, secretOrVerifier)` / `PhysicalPosClient.parseWebhookEvent()`: the
  signature is verified inside with `WebhookVerifier`; a decoded envelope is
  never accepted (`data` or `payloadJson`; webhook amounts are strings).
- Request values: `null` is sent only to clear a nullable field; an empty
  optional value is not sent; path ids `.` and `..` are refused; a `Date` in
  `dateFrom` / `dateTo` is sent as its own calendar day (`YYYY-MM-DD`, not
  converted to Europe/Istanbul).
- Shared parity fixture `test/fixtures/physical-pos-parity.json` (card-data
  terms and cases, card-number values, request fields, filters, keys); the PHP,
  Java and Python SDKs read byte-identical copies.
- Values: `PhysicalPosPaymentOperation`, `PhysicalPosPaymentStatus`,
  `PhysicalPosReversalStatus`, `PHYSICAL_POS_REQUEST_FIELDS`,
  `PHYSICAL_POS_FILTERS`, `PHYSICAL_POS_NOT_STARTED_CODES`.
- Sales made directly on the device: `PhysicalPosEvents.PAYMENT_DEVICE_SALE`
  (`physical_pos.payment.device_sale`, in `PHYSICAL_POS_EVENT_TYPES`) with
  `PhysicalPosDeviceSaleWebhookData` (`origin: "DEVICE_DIRECT"`,
  `deviceOccurredAt`). The parsed webhook event gains `isDeviceSale` and
  `original` (`{ paymentId, origin }` of a reversal's original payment, `null`
  on a root); `PhysicalPosPaymentWebhookData.original` is typed.
- `PhysicalPosVoidAfterSettlementError` (409
  `physical_pos.payment.void_after_settlement`, `allowedOperation`): a payment
  in a device end-of-day can no longer be voided; refund it instead.
- Types: `PhysicalPosDevice.presence` (`PhysicalPosDevicePresence`: connection
  state, last seen, readiness for payment and `notReadyReason`; filled in on
  `getDevice()` only). `PhysicalPosSettlementLine` gains `settlementRef`,
  `acquirerRefRaw`, `acquirerName` and `deviceName`; `commandId` is `null` for
  an end-of-day started on the device. `PhysicalPosCatalogAcquirer` no longer
  lists `providerCode` (the gateway does not return it).

## 0.20.1

- Add typed checkout responses and CheckoutForm: safe merchant-site embedded page by default, official object/token/mount schema, nonce CSP, EN/TR copy and redacted capability logging.
- Optional hosted checkout validates and returns only backend paymentPageUrl; legacy missing URLs never reconstruct from the embedded token.
- Express/Nest checkout adapters require native auth, CSRF, owned server totals and committed durable attempts; uncertain/expired records stay held with the original request/key. Standalone direct API and other product examples remain separate.

## 0.20.0

Insurance data on a basket item. Additive: no export, method or field was
removed. The gateway and the Checkout Form that prefills and prices it are live.

### Added

- `BasketItemFields.insuranceData` with its type `BasketItemInsuranceData`:
  the root fields of the insurance type's quote body (`policyholder`,
  `insured`, one type object such as `tickets`, `device`, `vehicle`, `trip`,
  `property` or `health`). A list type object is one object for the item,
  without `basketItemId`. Partial data is allowed. `BasketItem` sends it as
  given; the gateway checks the shape (400 with the field path, never the
  value).
- `InsuranceProduct.prefill`, `providedFields` (`InsuranceProvidedField`:
  `path`, `masked`), `quoteReady` and `insuranceDataIssues`
  (`InsuranceDataIssue`: `basketItemId`, `field`, `reason`).
- Sample `samples/10-insurance/checkout-with-insurance-data.js`: a checkout
  intent with insurance data, the products of the payment and a quote with
  only `insuranceType`, `currency` and `paymentIntentId`.

### Changed

- First release on npm: `npm install @lunixi/node-sdk`. `package.json` names
  the public repository and publishes with public access.
- `BasketItemInsuranceContext` documentation: the keys a type uses now prefill
  that field (the buyer can change them); a key the type does not use is left
  out. `createQuote()` documents the merge with the recorded data.

## 0.19.0

Split payments (one payment funded by stored cards and non-card methods) and
payment options (provider order, a provider turned off only in the checkout
form). Requires the gateway release with split payment legs of other methods;
do not publish this version before it is live.

### Added

- `payments.createSplitPayment(request, idempotencyKey)` (`POST /payments/split`)
  with the `SplitPaymentRequest` builder: `addCardLeg(cardToken, amount,
  { force3D, installment, installmentQuoteToken })` and
  `addMethodLeg(paymentMethod, providerCode, amount, fields)` (the
  `direct/payment` block; `providerCode` required). Checked before sending:
  known fields only, 1–5 legs, integer amounts adding up to `totalAmount`, one
  leg per provider and per card, card fields only on card legs, `noteCount` (no
  schedule) on a promissory-note leg, `callbackUrl` with a 3D Secure leg, an
  installment quote from 2 installments, `Idempotency-Key` of at most 200
  characters.
- Continuing a split payment after a step is the same call with the same
  request and key. The answer carries `steps`, `pendingStep` and `expiresAt`.
  While the payment runs the gateway answers HTTP 400 with the split status as
  `code`; `createSplitPayment()` returns that answer instead of throwing
  (`SPLIT_PAYMENT_IN_PROGRESS_STATUSES`). A failed split payment still throws
  `ValidationError`.
- `payments.getSplitPayment(id)`, `payments.listSplitPayments(filters)` (list
  filters sent as repeated parameters), `payments.refundSplitPayment(id, amount,
  reason, idempotencyKey)`.
- `payments.list({ includeLegs: true })`; rows carry `split` (`PaymentSplitRef`).
- `PaymentMethodInfo` and `PaymentMethodProvider` typings: `splitEligible`,
  `splitBehavior`.
- `SplitBehavior`, `SplitPaymentStatus`, `SplitLegStatus`, `SplitStepKind`,
  `SplitPendingStep`, `SplitLegRefundState`, `SplitRefundStatus`,
  `SplitRefundLegStatus`, `PaymentSplitRole`, `SplitReconciliationReason`,
  `SplitPaymentEvents`, `SPLIT_LEG_EVENTS_SUBSCRIPTION`, `SPLIT_PAYMENT_FIELDS`,
  `SPLIT_PAYMENT_LEG_FIELDS`, `SPLIT_MAX_LEGS`.
- Error code sets `SplitPayErrorCode` (`split_pay.validation.*`,
  `split_pay.step.*`, `split_pay.continuation.unavailable`,
  `split_pay.checkout.order_not_open`, `split_pay.refund.*`) and
  `CheckoutFormErrorCode` (`payment.provider.disabled_in_form`,
  `payment.method.selection_attempts_exhausted`, `payment.checkout.order_locked`).
- Sample `02-payments/split-payment.js`.
- 3D Secure display of the Checkout Form split payment (set in the panel, Form
  Settings → 3D Secure → 3D Secure display): `ThreeDsDisplay` (`INLINE`,
  `REDIRECT`). Typings `SplitPaymentResult.threeDsDisplay` and
  `SplitPaymentResult.completion` (`SplitPaymentCompletion`) for the form and
  continuation page answers; absent on `POST /payments/split`.
- Typing `SplitPaymentResult.paymentId`: the main (checkout) payment's
  `paymentId` in the form answers (`form/split/init`, `form/split/status`) and
  the continuation page answers; absent on `POST /payments/split`.
- The result posted to your `callbackUrl` when a split payment concludes on the
  hosted continuation page: `SplitCompletionOutcome` (`success`, `failure`,
  `pending`) and the `SplitMerchantCallbackFields` typing (same fields and
  signature as the single-card 3D Secure return).
- `SplitPayErrorCode`: `RESUME_UNAVAILABLE` (`split_pay.resume.unavailable`,
  `details.reason` `SplitResumeUnavailableReason`), `RESUME_ALREADY_OPENED`,
  `RESUME_PROOF_INVALID`, `RESUME_NOT_CONFIGURED`,
  `THREE_DS_RESTART_EXHAUSTED` (`split_pay.three_ds.restart_exhausted`),
  `THREE_DS_RESTART_EXPIRED` (`split_pay.three_ds.restart_expired`, HTTP 410:
  the card's 3D Secure session is closed or has expired, the buyer is asked to
  enter the card again; `details.reason` `SplitThreeDsRestartExpiredReason`).
- `SplitPayErrorCode.INSURANCE_REQUIRES_CARD_LEG`
  (`split_pay.insurance.requires_card_leg`, HTTP 422): insurance is selected
  in the Checkout Form but the split payment has no card leg. The premium is
  collected from a card leg, and card legs of an insured split payment are
  single-payment (no installments).

### Changed

- Faturana Yansıt examples and the sample send the `providerCode` your buyer
  picked. `providerSelectionMode` is documented as the API behaviour; in the
  Checkout Form the buyer always picks the provider.
- `listPaymentMethods()` documents the order (your form settings) and that a
  provider turned off only in the checkout form stays in the list.
- README: parçalı ödeme örnekleri (split payment examples): multiple cards,
  multiple payment methods (several cards with a wallet and Faturana Yansıt),
  reading the steps, completing the pending step (action confirm) and handling
  `split_pay.*` errors, with links to the docs pages.

## 0.18.0

Additive: no export, method or field was removed.

### Added

- **Insurance leads** for the types sold by request only (no quote, premium,
  order or policy): `insurance.createLead(request, idempotencyKey)` (HTTP 201,
  key required), `listLeads({ limit, cursor, insuranceType, status })` /
  `iterateLeads()`, `getLead(leadId)`. Types `InsuranceLeadRequest`,
  `InsuranceLead`, `InsuranceLeadFilters`; `InsuranceLeadStatus` (`PENDING`,
  `SUBMITTED`, `UNKNOWN`, `FAILED`); `INSURANCE_LEAD_FIELDS`;
  `INSURANCE_FILTERS.listLeads`. The lead `note` is sent as given, at most 1000
  characters.
- `InsuranceEvents.LEAD_SUBMITTED` (`insurance.lead.submitted`, also in
  `INSURANCE_EVENT_TYPES`) with its `data` type `InsuranceLeadWebhookData`
  (`InsuranceWebhookLead`). `InsuranceWebhookData.eventType` is the order
  events only (`InsuranceOrderEventType`).
- `insurance.getPolicyReceipt(policyId)` and
  `insurance.getPolicyCertificate(policyId)`: the provider's receipt and
  certificate PDF of a policy, for products that issue them.
- `createQuote()` accepts the type objects `pet` (`PET_HEALTH`), `residence`
  (`FOREIGN_RESIDENT_HEALTH`) and `abroadStay` (`ABROAD_STAY_HEALTH`).

## 0.17.0

Additive: no export, method or field was removed.

### Added

- **Insurance sold without a basket item.** `insurance.listProducts({ currency })`
  without `paymentIntentId` lists the insurance types sold on their own
  (`basketItemIds` empty), and `insurance.createQuote()` with neither
  `paymentIntentId` nor `context` prices one; the insured value is in the type
  object. Both basket sources together is still a `ConfigurationError`.
- **Insurance company of a quote option.** `InsuranceQuoteOption.underwriter`
  (`InsuranceUnderwriter`: `code`, `name`, `logoUrl`, `disclosureText`), apart
  from `provider`; `underwriterName` stays. `InsuranceQuoteSet.excludedOptions`
  (`InsuranceExcludedQuoteOption[]`: `underwriter`, `provider`, `errorCode`,
  `errors[{ field, reason }]`) lists the companies the request could not be
  priced with. Types `InsuranceFieldStage` and `InsuranceFieldRequirement`
  describe the `requiredAt` / `requiredBy` keys of `InsuranceProduct.fields`.
- `createQuote()` accepts every type object of the gateway: `stay`, `device`,
  `product`, `vehicle`, `trip`, `rental`, `instrument`, `event`, `accident`,
  `procedure` next to `tickets` (`INSURANCE_QUOTE_FIELDS`). They were refused
  before sending until now.
- `InsuranceItemCategory`: `PET`, `MICROMOBILITY`, `MUSICAL_INSTRUMENT`,
  `SHIPMENT`, `EDUCATION`.
- `BasketItemInsuranceContext`: `vehicleUsageCode`, `seatCount` (VEHICLE),
  `procedureCoverCode`, `procedureDate`, `facilityName` (HEALTH), `petSpecies`,
  `petBreedCode` (PET), `areaSqm`, `constructionYear`, `dwellingTypeCode` (HOME),
  `originCityCode`, `destinationCityCode`, `departureDate` (SHIPMENT);
  `coverageStartDate` also for EVENT and MICROMOBILITY, `categoryCode`, `brand`,
  `model` also for MUSICAL_INSTRUMENT, `startDate`, `endDate`,
  `destinationCountryCodes` also for EDUCATION.
- `InsuranceReferenceKind`: `VEHICLE_USAGE`, `LIABILITY_LIMIT`, `OCCUPATION`,
  `PET_BREED` (`parentCode` `CAT` | `DOG`), `DWELLING_TYPE`, `DWELLING_FLOOR`,
  `BANK`, `BANK_BRANCH` (`parentCode` the bank), `FINANCE_INSTITUTION`,
  `MEDICAL_PROCEDURE_COVER`.

### Changed

- `InsuranceProductFilters.paymentIntentId` is optional.

## 0.16.0

### Added

- **Insurance** (`client.insurance`) — `/api/v1/insurance` (product
  INSURANCE_SERVICE). Every call is signed.
  - `listProducts({ currency, paymentIntentId })` and
    `searchProducts({ currency, context: { items } })` — insurance types offered
    for a payment's basket or for the items before the payment
  - `listReferenceValues(kind, filters)` / `iterateReferenceValues()` — Lunixi
    reference codes (`InsuranceReferenceKind`)
  - `createQuote(request, idempotencyKey?)` (HTTP 201), `getQuote(quoteId)`
  - `createOrder(request, idempotencyKey)` (HTTP 201), `listOrders()` /
    `iterateOrders()`, `getOrder(orderId)`
  - `bindPayment(orderId, paymentIntentId, idempotencyKey?)`,
    `confirmPayment(orderId, payment, idempotencyKey)`,
    `issuePolicy(orderId, idempotencyKey)`, `cancelOrder(orderId, idempotencyKey)`,
    `refundPremium(orderId, { externalRefund? }, idempotencyKey)`
  - `getPolicyDocument(policyId)` — the policy PDF
  - `getReconciliationSummary(filters)`, `listReconciliationOrders(filters)` /
    `iterateReconciliationOrders()`, `exportReconciliation(filters)` — the CSV
    with `truncated` / `nextCursor` for files over 20000 orders
  - `InsuranceClient.consentFromQuote(option, acceptedAt)` and
    `InsuranceClient.premiumBasketItem(order, { name, category1 })` — the order
    consent and the VIRTUAL premium basket item (`id` = orderId, `price` =
    premium) of an order whose premium you collect.
- Request fields and filters are checked before sending: an unknown field, a
  quote with both or neither of `paymentIntentId` and `context.items`, a
  missing or malformed `Idempotency-Key` where it is required, a non-integer
  amount or an unknown reference kind is a `ConfigurationError`. The insurance
  type's own fields are sent as given; the gateway reports their errors (422
  `insurance.validation.invalid`).
- Value sets `InsurancePremiumCollectedBy`, `InsuranceQuoteStatus`,
  `InsuranceOrderStatus`, `InsuranceCollectionStatus`, `InsurancePolicyStatus`,
  `InsuranceRefundStatus`, `InsuranceDocumentStatus`, `InsurancePaymentMode`,
  `InsuranceOrderSurface`, `InsuranceReferenceKind`; webhook event types
  `InsuranceEvents`, `INSURANCE_EVENT_TYPES`, `INSURANCE_EVENT_PATTERN` and the
  `InsuranceWebhookData` type; `INSURANCE_QUOTE_FIELDS`, `INSURANCE_FILTERS`.
- Samples in `samples/10-insurance`.

## 0.15.0

Sanctions screening (`/api/v1/sanction/*`, product SANCTION_SERVICE,
permission `sanction:view_results`). Calls carry the access token of your API
key; no per-request signature.

### Added

- `client.sanction` (`SanctionClient`): `screenName`, `screenWallet`,
  `screenAccount`, `screenTransaction`, `screenPublicProcurementBan`,
  `screenAdverseMedia`, `evaluateBehavioralAlert`, `listScreeningHistory`,
  `registerMonitoring` (`profile` is sent as `profileJson`),
  `listMonitoringAlerts`, `listMonitoredEntities`, `listMonitoringMatches`,
  `getDatasetFreshness`, `searchEntities`, `getEntityProfile`
  (`screeningRequestId`), `getEntityGraph`, `getIndirectExposure` and
  `getOwnershipAggregation` (`entityIds` of a merged match),
  `listBlacklistEntries`; every list with an `iterate…`. Lists return
  `{ items, nextCursor, hasMore, totalCount, raw }`.
- `SANCTION_ROUTES`, the single source of the sanction routes, body and query
  fields (the PHP SDK and the Postman test read it). Bodies are checked before
  sending: unknown field, missing required field, no party and no account on a
  transaction, none of `entityName` / `tckn` / `vkn` on a procurement-ban
  screening, an unknown nested field, a risk domain, mode or subject type
  outside its set → `ConfigurationError` (the gateway forwards the body to the
  sanction service, which would drop an unknown field without an error).
- `isClearScreening(result)`: true only with no match or hit and, where the
  answer reports coverage, `coverageStatus: 'COMPLETE'`. `PARTIAL`, `DEGRADED`,
  a `null` coverage (replay of a screening made before list publications),
  `isSanctioned`, `matched`, `caseRequired` or a blocking `decision` is never
  clear.
- A screening that cannot run (no list publication, `503`) throws
  `ServiceUnavailableError`; a 2xx screening answer whose `status` is not
  `success` throws `ApiError`. Neither comes back as an empty result.
- `SanctionRiskDomain`, `SanctionScreenMode`, `SanctionWalletScreenMode`,
  `SanctionSubjectType`, `SanctionCoverageStatus`, `SanctionHitType`; typings
  for the name, wallet (`publicationHits` apart from your own `hits`), account,
  transaction and procurement-ban (`searchedLists`, `uncoveredSources`) results,
  merged matches (`lists`, `riskDomains`, `sourceListName`) and the
  publication evidence (`publicationId`, `publicationRevision`,
  `coverageStatus`, `evidenceRef`).

Not in the SDK: the screening report PDF (panel session only), adding deny-list
entries, analyst decisions and case assignment (permissions an API key does not
carry), list-source syncs.

## 0.14.0

Bank transfers and currency exchange (`/api/v1/bank-connect`, product
BANK_CONNECT, scope `bank-connect:transfer`). The API key must have an IP
allowlist; calls from an unlisted IP are refused by the gateway.

### Added

- `client.bankConnect.transfers` (`BankTransferClient`): `listPurposes(connectionId)`,
  `create(request, idempotencyKey?)`, `list(filters)` / `iterate(filters)`,
  `get(transferId)`. A transfer created with an API key is `SUBMITTED` at once
  (no e-mail code) and queued for the bank.
- `client.bankConnect.fx` (`BankFxClient`): `listRates(connectionId)`,
  `createQuote(request)`, `createOrder(request, idempotencyKey?)`,
  `listOrders(filters)` / `iterateOrders(filters)`, `getOrder(orderId)`.
- `Idempotency-Key` of `transfers.create()` and `fx.createOrder()`: a UUID v4
  is generated when you do not pass one; a key you pass is checked (8–200
  printable ASCII). A network error or a 5xx is retried with the same key.
- Bodies and filters are checked before sending against `BANK_TRANSFER_ROUTES`,
  the single source of routes, body fields, query fields and the
  Idempotency-Key rule (unknown field, missing field, non-integer amount,
  both or neither quote amount → `ConfigurationError`).
- `BankTransferStatus`, `BankTransferRail`, `BankTransferInitiatedVia`,
  `BankFxOrderStatus`, `BankFxRequestedSide`, `BankTransferEvents`
  (`bank_transfer.created|completed|failed|returned`),
  `BANK_TRANSFER_EVENT_PATTERN`, `BANK_TRANSFER_EVENT_TYPES`; typings
  `BankTransfer`, `BankFxQuote`, `BankFxOrder`, `BankTransferWebhookData` …
- `BankCapability.OUTGOING_TRANSFER`, `BankCapability.FX_EXCHANGE`.
- Read typings: `BankConnection.capabilities`, `BankAccount.productCode`,
  `displayName`, `accountType`; `BankBalance.availableWithoutOverdraftMinor`,
  `overdraftAvailableMinor`; `BankTransaction.isReversal`,
  `reversalOfTransactionId`, `counterpartyBankCode`, `counterpartyBankName`.

### Fixed

- `index.d.ts`: the `ProviderNoneEligibleDetails` interface was not closed,
  which made the typings file fail to parse.

## 0.13.0

Senetle Ödeme (promissory-note payment, `paymentMethod: PROMISSORY_NOTE`).
Requires the gateway release that accepts the `promissoryNote` block; do not
publish this version before it is live.

### Added

- `DirectMethodPaymentRequest.withMethodFields(PaymentMethod.PROMISSORY_NOTE, …)`
  sends the `promissoryNote` block (debtor and guarantor fields from
  `inputFields`). The plan: `withPromissoryNoteSchedule([{ amount, dueDate }])` or
  `withPromissoryNoteCount(count)`, never both. Checked before sending: integer
  minor-unit amounts adding up to `amount`, `YYYY-MM-DD` calendar dates in
  ascending order, at most 24 rows, note count 1–24.
- `CreateIntentRequest.withPromissoryNoteSchedule(schedule)`: the plan shown on
  the hosted form. `createIntent()` checks a raw `promissoryNote` the same way.
- `payments.getPromissoryNotes(paymentId)`,
  `payments.cancelPromissoryNotes(paymentId, serialNumbers?, idempotencyKey?)`,
  `payments.downloadPromissoryNoteDocument(paymentId, locale?)` (PDF bytes).
- `client.reference` (`ReferenceClient`): `listProvinces()`,
  `listDistricts(provinceCode)`, `listNeighborhoods(districtCode)`.
- `PromissoryNoteStatus`, `PromissoryNoteDocumentType`,
  `PromissoryNoteCancelResult`, `PromissoryNoteCancelErrorCode` (Lunixi codes of
  `cancelResults[].errorCode`), `PromissoryNoteDocumentLocale`,
  `PromissoryNoteEvents`, `PROMISSORY_NOTE_MAX_SCHEDULE_ITEMS`.
- `MethodInputFieldType`: `VKN`, `ADDRESS`, `GROUP`. `MethodInputField` typings:
  `requiredWhen`, `itemFields`, `minItems`, `maxItems`.
- `ApiClient.request()` option `accept` (Accept header of a binary request).
- Sample `02-payments/promissory-note-payment.js`.

### Changed

- Method block and confirm `fields` values may be an object of scalars
  (`ADDRESS`, at most 16 fields) or a list of at most 10 objects (`GROUP`), as
  the gateway accepts them. Previously only scalars passed the local check.
- `DIRECT_METHOD_PAYMENT_FIELDS` includes `promissoryNote`.

## 0.12.0

### Added

- `ProviderSelectionMode` (`BUYER`, `PLATFORM`) and the `providerSelectionMode`
  field of each method in `payments.listPaymentMethods()` (typings:
  `PaymentMethodInfo.providerSelectionMode`). `BUYER`: the buyer picks the
  brand; with more than one provider `providerCode` is required. `PLATFORM`: do
  not ask the buyer and leave `providerCode` out; the platform picks a connected
  provider before any money moves.
- `payments.listPaymentMethods({ paymentMethod })` sends
  `GET /api/v1/payments/methods?paymentMethod=<code>` and lists that method only
  (`{ methods: [] }` when it is not open; `QR` is sent as `QR_CODE`). A code that
  is not upper case throws `ConfigurationError` before sending; an unknown code
  is a 400 `payment.method.unknown`. An unknown option key throws
  `ConfigurationError`. Without options the call is unchanged.
- 422 `payment.provider.none_eligible` (`ApiError`) on `directMethodPayment()`:
  a `PLATFORM` method without `providerCode` and no connected provider could take
  the payment; nothing was charged. Typings: `ProviderNoneEligibleDetails`.

### Changed

- `ProviderSelection.OPTIONAL` also covers a `PLATFORM` method with more than
  one provider connected. The value set (`ROUTED`, `OPTIONAL`, `REQUIRED`) is
  unchanged, and `providerSelection === 'REQUIRED'` still tells when
  `providerCode` must be sent.

## 0.11.0

### Removed (breaking)

The gateway no longer has the `POST /api/v1/payments/direct/2d` and
`/direct/3d` endpoints. A card is charged from the server only through
`POST /api/v1/payments/direct/payment` with `paymentMethod: CARD`
(`force3D: true` for 3D Secure).

- `payments.chargeCard()`, `payments.chargeCard2d()` and `payments.chargeCard3d()`
  were removed.
- `DirectPaymentRequest` was removed (class, export and typings).
- The hosted checkout (`createIntent()`), `createMarketplaceIntent()`, `capture()`,
  `refund()` and `void()` are unchanged.

### Migration

```js
// before
await lunixi.payments.chargeCard3d(
  new DirectPaymentRequest(amount, 'TRY', orderId, card, buyer, billingAddress, basketItems)
    .withInstallment(3, quoteToken)
    .withCallbackUrl(callbackUrl),
  idempotencyKey,
);

// after
await lunixi.payments.directMethodPayment(
  new DirectMethodPaymentRequest(amount, 'TRY', orderId)
    .withCard(card)                 // new card, or { cardUserKey, cardToken } for a stored card
    .withForce3D(true)              // leave out for chargeCard2d
    .withInstallment(3, quoteToken)
    .withCallbackUrl(callbackUrl)
    .withBuyer(buyer)
    .withBillingAddress(billingAddress)
    .withBasketItems(basketItems),
  idempotencyKey,
);
```

- The response is the `direct/payment` envelope: `data.paymentId`, `data.status`,
  `data.paymentMethod` and, for 3D Secure, `data.action` with `type: REDIRECT`
  (HTTP 202); send the buyer to `data.action.redirect.url`. A declined payment is
  HTTP 400 (`ValidationError`).
- `withPreauth`, `withDescription`, `withCustomerId`, `withPaymentChannel`,
  `withPaymentGroup`, `withMetadata` keep their names. `withCardUserKey` has no
  counterpart: put `cardUserKey` in the card (`CardDetails`).
- Samples: `02-payments/direct-2d-payment.js` and `direct-3d-payment.js` were
  removed (see `direct-method-card-payment.js`); `03-cards/charge-stored-card-2d.js`,
  the Express and NestJS samples use `directMethodPayment`.

## 0.10.0

### Breaking

The gateway has one amount field: `amount`. `price` and `paidPrice` were removed
from the intent, marketplace, direct 2D/3D and `direct/payment` bodies; a body that
still sends them is answered with 400 `payment.amount.field_removed`. Use this
version together with that gateway release: an older SDK sending `paidPrice` gets
the same 400.

- `DirectPaymentRequest(amount, currency, orderId, card, buyer, billingAddress, basketItems)`:
  the first argument is now sent as `amount` (was `paidPrice`). `withPrice()` was
  removed.
- `DirectMethodPaymentRequest(amount, currency, orderId)`: the first argument is
  now sent as `amount` (was `paidPrice`, with `price` copied from it).
  `withPrice()` was removed.
- `CreateIntentRequest`: `withPrice()`, `withPaidPrice()` and `withInstallment()`
  were removed. The intent has no installment field (the gateway answers it with
  400); the buyer picks the installment on the hosted form.
- `CreateIntentRequest` and `DirectPaymentRequest` now check `amount` like
  `DirectMethodPaymentRequest`: an integer of at least 1 minor unit, otherwise
  `ConfigurationError`.
- `DIRECT_METHOD_PAYMENT_FIELDS` lists `amount` instead of `price` and `paidPrice`.
- A raw body with `price` or `paidPrice` given to `createIntent()`,
  `createMarketplaceIntent()`, `chargeCard()` / `chargeCard2d()` / `chargeCard3d()`
  or `directMethodPayment()` throws `ConfigurationError` before sending. A raw
  direct card body must carry `amount`.

### Added

- `DirectPaymentRequest.withInstallment(count, quoteToken)`: the quote token from
  `payments.installmentOptions()` binds the installment charge (`installmentQuoteToken`);
  the system adds the installment fee to `amount`.
- `REMOVED_AMOUNT_FIELDS` (`['price', 'paidPrice']`).

## 0.9.0

### Added

- **Payment methods** — payments with any payment method from the merchant
  server, besides the card endpoints:
  - `payments.directMethodPayment(request, idempotencyKey)` —
    `POST /api/v1/payments/direct/payment`. `idempotencyKey` is required.
  - `payments.confirmPaymentAction(paymentId, actionId, { otp, consentAccepted, fields })`
    and `payments.resendPaymentAction(paymentId, actionId)` — the action endpoint
    (`/payments/{paymentId}/actions/{actionId}/confirm|resend`).
  - `payments.listPaymentMethods()` — `GET /api/v1/payments/methods`, with each
    provider's `inputFields` typed in `index.d.ts`.
  - `DirectMethodPaymentRequest`: `withMethodFields(method, providerCode, fields)`
    for any method other than card, `withCard(card)` with `withForce3D()` and
    `withInstallment()`, `withPreauth()`, `withCallbackUrl()` and the order fields of
    the direct 2D/3D body.
  - `PaymentMethod`, `PaymentActionType`, `ProviderSelection`,
    `MethodInputFieldType`, `DIRECT_METHOD_PAYMENT_FIELDS`,
    `PAYMENT_ACTION_CONFIRM_FIELDS`.
- Bodies are checked before sending: unknown fields, a block of another method,
  card-only fields with another method, a malformed method block, a non-boolean
  `preauth` / `force3D` and a confirm without `otp`, `consentAccepted` or `fields`
  throw `ConfigurationError`.
- Samples `02-payments/list-payment-methods.js`,
  `02-payments/mobile-billing-otp-payment.js`,
  `02-payments/direct-method-card-payment.js`.

### Unchanged

- `chargeCard2d()`, `chargeCard3d()`, `createIntent()`, `capture()` and `void()`
  keep their endpoints and behaviour.

## 0.8.0

### Added

- **Pre-authorization as a typed field** — `withPreauth(value)` on
  `CreateIntentRequest` (`payments.createIntent()` and
  `payments.createMarketplaceIntent()`) and `DirectPaymentRequest`
  (`payments.chargeCard2d()` / `chargeCard3d()`). `true` holds the amount and the
  payment becomes `AUTHORIZED`; take it with `payments.capture()` or release it
  with `payments.void()`. The value goes into the body's `preauth` field.
- Only a real boolean is accepted: `withPreauth('false')`, `withPreauth(1)` and a
  raw `chargeCard()` payload with a non-boolean `preauth` throw
  `ConfigurationError` before anything is sent.

### Upgrade note

- If you asked for a pre-authorization with
  `withMetadata({ autoCapture: false })`, switch to `withPreauth(true)` and drop
  the `autoCapture` key from your metadata. Pre-authorization through
  `metadata` is no longer documented and will stop working in a later gateway
  release.

## 0.7.0

### Added

- **Basket item insurance fields** (typings): `BasketItemFields` now types
  `insuranceCategory`, `insuranceTypes`, `insuranceEligible`,
  `insuranceValueAmount` and `insuranceContext` (`BasketItemInsuranceContext`).
  They are optional and accepted by `createIntent` (Checkout Form) only; direct
  2D/3D payments answer them with 400. `BasketItem` already sent every field it
  was given, so nothing changes at runtime.
- Value set `InsuranceItemCategory` (`TICKET`, `HOTEL`, `EVENT`, `DEVICE`,
  `ELECTRONICS`, `VEHICLE`, `TRAVEL`, `HOME`, `HEALTH`) and the
  `InsuranceItemCategoryValue` and `BasketItemType` types.

### Changed

- `BasketItemFields.itemType` is typed `'PHYSICAL' | 'VIRTUAL'` (it accepted any
  string). The gateway answers any other value with 400 on every endpoint, so
  TypeScript now reports it at compile time.

## 0.6.0

### Added

- **Bank accounts** (`client.bankConnect`) — `/api/v1/bank-connect` (product
  BANK_CONNECT): read your connected bank accounts, their balances and
  transactions. Every call is signed. The same methods as the PHP SDK's
  `$lunixi->bankConnect()`.
  - `listBanks()` / `iterateBanks()`
  - `listConnections(filters)` / `iterateConnections()`, `getConnection(id)`
  - `listAccounts(filters)` / `iterateAccounts()`, `getAccount(id)` — each
    account carries `freshness`
  - `listBalances(filters)` / `iterateBalances()`
  - `listTransactions(filters)` / `iterateTransactions()`, `getTransaction(id)`
    — newest recorded first; `bookedFrom` / `bookedTo` at most 92 days apart
  - `requestSync(accountId)` — HTTP 202 (`QUEUED` or `SCHEDULED`); a 429
    `RATE_LIMITED` is a `RateLimitError` with `retryAfter`
  - Lists return `{ items, hasMore, nextCursor }`. Filters are checked before
    sending (unknown filter, value outside its set, limit 1–100, at most 100
    account ids, integer amounts, the 92-day window): a `ConfigurationError`.
- Value sets `BankConnectionStatus`, `BankAccountStatus`,
  `BankTransactionDirection`, `BankTransactionType`, `BankAvailability`,
  `BankCapability`, `BankSyncStatus`, and `BANK_CONNECT_FILTERS`.
- **`bank_account.transaction.received`** webhook: `BankConnectEvents`,
  `BANK_CONNECT_EVENT_TYPES`, `BANK_CONNECT_EVENT_PATTERN` and the
  `BankAccountTransactionReceivedData` typing of the event `data`.
- Samples `samples/09-bank-accounts/`.

## 0.5.0

### Added

- **Wallet** (`client.wallet`) — the merchant server-to-server surface,
  `/api/v1/wallet/*` (60 routes). Every call is signed.
  - `ping()`
  - `programs`: `listMine()`, `setCollectionAnchor(programId, options)`
  - `endUsers`: `create(request, idempotencyKey)`, `list(filters)` / `iterate(filters)`,
    `get(id)`, `getByExternalId(externalCustomerId, programId)`,
    `freeze(id, options, idempotencyKey)`, `getBalances(id)`, `getKycLevel(id)`,
    `updateKycLevel(id, request, idempotencyKey)`, `getLimits(id, filters)`,
    `createWallet(id, options, idempotencyKey)`
  - `wallets`: `createAccount(walletId, currency, idempotencyKey)`, `lookup(request)`
  - `deposits`: `listInstructions(endUserId)`, `createInstruction(endUserId, options)`,
    `simulateInboundCredit(request)` (test)
  - `corporate`: `create`, `list` / `iterate`, `importEmployees`, `offboardEmployees`
  - `fees`: `quote(request)`
  - `transfers`: `quoteW2W`, `initiateW2W`, `completeW2W`, `quoteW2Iban`,
    `initiateW2Iban`, `completeW2Iban` — `endUserId` is required; the complete
    calls put `operationId` in the body for you
  - `withdrawals`: `quote`, `initiate`, `complete`, `get` (to the end user's own bank account)
  - `operations`: `list` / `iterate`, `get`, `getReceipt`
  - `topups`: `startCard`, `get`, `refund`, `agent`
  - `payments`: `request`, `approve` (`buyerEndUserId` required), `collect`, `get`, `getCommission`
  - `qr`: `create`, `list` / `iterate`, `get`, `image` (SVG/PNG bytes), `revoke`, `parse`
  - `bulkPayouts`: `create`, `list`, `get`, `listItems`, `submit`, `approve`, `reject`,
    `process`, `retryFailed`
- `WALLET_ROUTES` — the route table the client validates against (method, path,
  Idempotency-Key rule, accepted body and query fields), and the wallet enums
  (`WalletAccountType`, `WalletKycLevel`, `WalletOtpChannel`, `WalletQrType`, …).
- Samples `samples/08-wallet/`.

## 0.4.0

### Added

- **`fraud.report.ready`** webhook event type (`FraudEvents.REPORT_READY`). The
  platform catalogue publishes seven `FRAUD_SERVICE` event types and the SDK
  carried six, so an endpoint subscribed to scheduled reports had no constant to
  branch on. The event carries NO download link: download links are short-lived
  and produced from the console.

### Changed

- `fraud.events.record()` and `recordBatch()` now have result typings
  (`FraudEventResult`, `FraudEventBatchResult`) instead of a bare `JsonObject`.
  The batch typing names `failed` and `results[].error`, because the endpoint
  answers `200` even when some events were rejected — reading only the HTTP
  status loses events silently.

## 0.3.0

### Added

- **Payment links** (`client.paymentLinks`) — `/api/v1/payments/links`:
  - `create(request, idempotencyKey)` — the `Idempotency-Key` is required; the
    same key with the same body returns the stored link with `replayed: true`.
  - `list(filters)` / `iterate(filters)` — cursor pages, newest first
    (`state`, `usage`, `amountMode`, `tag`, `branchCode`, `createdById`,
    `query`, `createdFrom`/`createdTo`).
  - `get(id)`, `update(id, expectedRowVersion, changes)` — only the keys you
    pass change; `null` clears a field. `usage`, `amountMode` and `currency`
    are fixed at creation and are refused locally.
  - `pause` / `resume` / `deactivate`, `send` (e-mail or SMS; the
    `Idempotency-Key` is required so a retry cannot send twice), `qr`
    (SVG or PNG bytes), `listAttempts` / `listPayments` (+ `iterate…`).
  - Link images: `uploadImage({ fileName, contentType, content })` uploads a
    PNG, JPEG or WebP image and resolves with the published image, whose
    `assetId` is what `withImageAssetId()` takes. The steps are available one
    by one too: `createImageUpload({ fileName, contentType, sizeBytes })`
    (`POST /images`, the presigned upload URL) and
    `confirmImageUpload(assetId)` (`POST /images/:assetId/confirm`), which
    resolves only with a published image.
- **Builders**: `CreatePaymentLinkRequest` (`fixed`, `open`, `itemized`),
  `PaymentLinkItem`, `PaymentLinkCustomField`. Money is checked to be an
  integer in minor units; a decimal amount is a local error. Closed value
  sets (`usage`, `amountMode`, `locale`, `buttonLabelKey`, buyer-field
  requirements, custom-field types) and the keys of `buyerFields`,
  `recipient` and `prefill` are checked locally, so a typo fails with its
  name instead of as a 400.
- **Value sets**: `PaymentLinkUsage`, `PaymentLinkAmountMode`,
  `PaymentLinkState`, `PaymentLinkAttemptState`, `PaymentLinkEnvironment`,
  `BuyerFieldRequirement`, `CustomFieldType`, `PaymentLinkButtonLabel`,
  `PaymentLinkDeliveryChannel`, `PaymentLinkQrFormat`, `PaymentLinkLocale`,
  `PaymentLinkImageContentType`, and `PAYMENT_LINK_SPEC_FIELDS`.
- `ApiClient.request(…, { binary: true })` returns `{ contentType, data }`
  for image responses.
- Samples under `samples/07-payment-links/`.

### Notes

- Payment-link routes accept the API-key signature only. Every call — reads
  included — is sent signed (`stepUp`). The key needs the `payment-link:*`
  scopes; keys created before payment links do not have them.
- The key decides the environment: a TEST key creates and sees only TEST links.
  `withEnvironment()` is optional and must match the key.
- Create and update bodies are checked against the gateway's field list, so an
  unknown key fails locally with its name instead of as a 400.
- The image upload's PUT goes straight to the storage host behind the
  presigned URL, not through the gateway client: it carries only the upload
  headers, never the access token or the request signature. Both image routes
  need the `payment-link:create` scope. SVG is not accepted, and an image
  declared over 2 MiB is refused before anything is uploaded.

## 0.2.0

### Added

- **Fraud module** (`client.fraud`), covering the customer fraud surface:
  - `fraud.evaluate(request)` — `POST /api/v1/fraud/decisions/evaluate`.
  - `fraud.events.record(event)` / `fraud.events.recordBatch(events)` —
    `POST /api/v1/fraud/events/transactions(/batch)`. These sign every request
    (Ed25519 step-up); the signature is what binds an event to your merchant.
  - `fraud.decisions.list(filters)` / `.get(traceId)` / `.latestForPayment(id)` /
    `.iterate(filters)` — cursor-paginated decision logs.
- **Request dictionaries** exported as `fraud` (channels, surfaces, stages,
  operation kinds, auth modes, product contexts) so a closed-dictionary value is
  never a hand-typed string.
- **`FraudEvents` / `FRAUD_EVENT_TYPES`** — the six fraud webhook event types a
  merchant endpoint can subscribe to. Internal event-bus topics (`*.v1`) are not
  webhook types and are not listed.
- **`FraudDecisionValue`** — `allow` / `review` / `block` / `force_3d`.
- **Typed errors**: `ValidationError` (400), `RateLimitError` (429) and
  `ServiceUnavailableError` (503). The retry errors carry `retryAfter` and a
  `quota` snapshot read from the response headers. A header the gateway did not
  send stays `null` — the SDK never guesses a limit, because retrying at an
  invented rate is worse than not knowing it.
- Samples under `samples/06-fraud/`.

### Notes

- `evaluate()` validates against the accepted field list and rejects unknown
  fields locally, with the offending key named. The gateway runs
  `forbidNonWhitelisted`, so those fields would be a 400 anyway; failing locally
  turns a round trip into a readable error.
- `tenantId` is deliberately not an accepted field: it is stamped from the access
  token and a body value is ignored.

## 0.1.0

- Initial release: auth (Ed25519 signing, token manager), payments, v2 webhook
  verifier.
