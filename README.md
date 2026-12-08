<p align="center">
  <a href="https://lunixi.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Lunixi-Payment/lunixi-node/main/.github/assets/lunixi-logo-dark.svg">
      <img src="https://raw.githubusercontent.com/Lunixi-Payment/lunixi-node/main/.github/assets/lunixi-logo.svg" alt="Lunixi" height="64">
    </picture>
  </a>
</p>

# Lunixi Node.js SDK

**Version 1.0.0 uses canonical minor-unit strings for money.** This is a breaking change from 0.x; update request and response handling together. See [migration](MIGRATION-1.0.md).

[![CI](https://github.com/Lunixi-Payment/lunixi-node/actions/workflows/ci.yml/badge.svg)](https://github.com/Lunixi-Payment/lunixi-node/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@lunixi/node-sdk)](https://www.npmjs.com/package/@lunixi/node-sdk) [![Downloads](https://img.shields.io/npm/dm/@lunixi/node-sdk)](https://www.npmjs.com/package/@lunixi/node-sdk) [![Node.js](https://img.shields.io/node/v/@lunixi/node-sdk)](https://nodejs.org) [![Types](https://img.shields.io/npm/types/@lunixi/node-sdk)](https://www.npmjs.com/package/@lunixi/node-sdk) [![License](https://img.shields.io/npm/l/@lunixi/node-sdk)](LICENSE) [![Docs](https://img.shields.io/badge/docs-docs.lunixi.com-FF6B35)](https://docs.lunixi.com/sdks/node)

**[Documentation](https://docs.lunixi.com/sdks/node) · [Changelog](https://github.com/Lunixi-Payment/lunixi-node/blob/main/CHANGELOG.md) · [Issues](https://github.com/Lunixi-Payment/lunixi-node/issues) · [Security](https://github.com/Lunixi-Payment/lunixi-node/blob/main/SECURITY.md)**

Server-side Node.js SDK for Lunixi payment integrations. The SDK is framework-agnostic and works with Express, Fastify, NestJS, Hapi, serverless functions, and plain Node.js.

Requires Node.js 18+. Express and NestJS use this same package.

## Install

```bash
npm install @lunixi/node-sdk@1.0.0
```

Install the published [1.0.0 package from npm](https://www.npmjs.com/package/@lunixi/node-sdk/v/1.0.0) with this command. The SDK has no runtime dependencies. TypeScript type definitions are included.

## Development

```bash
npm install
npm test
python3 tools/check-secret-fixtures.py # optional release guard: Python 3.11+, Gitleaks 8.21+
```

The SDK itself has no Express dependency. Express is used only by the sample app:

```bash
npm install express
# Import createCheckoutApp from samples/express/server.js into your merchant app.
```

## NestJS usage

NestJS projects can use the same SDK through a provider. See:

- `samples/nestjs/lunixi.module.ts`
- `samples/nestjs/payments.service.ts`
- `samples/nestjs/payments.controller.ts`

The important pattern is to create one `LunixiClient` provider and inject it into your application service:

```ts
@Injectable()
export class MerchantPaymentsService {
  constructor(@Inject(LUNIXI_CLIENT) private readonly lunixi: LunixiClient) {}
}
```

## Merchant-site checkout (default) and optional redirect

The same Lunixi form mounts on the merchant website by default. Payment methods, alternative methods, multi-card, installments and insurance remain controlled in the Lunixi panel/form; multi-card does not require a redirect.

```js
const { CheckoutForm } = require('@lunixi/node-sdk');

// Only after native customer/order ownership + CSRF checks and a committed
// durable attempt with immutable server totals, request and idempotency key:
const response = await lunixi.payments.createIntent(attempt.request, attempt.key);
// Atomically bind the same payment to the native attempt and encrypt the entire
// response (token AND paymentPageUrl) before disclosing either capability.
const form = new CheckoutForm(response);
const page = form.embeddedPage('en');
res.status(page.status).set(page.headers).send(page.body);
// Optional instead: res.redirect(303, form.hostedUrl());
```

`CheckoutForm` preserves the original embedded token and mounts `Lunixi.checkout.create({type:'payment',target:'lunixi-checkout-form',options:{token}})` using the official CDN bundle. It safely escapes token attributes, emits fresh nonce CSP and no-store/no-referrer headers, and supports `en`/`tr`. Extend the merchant's CSP for its reviewed provider/frame/connect needs. It does not parse a token URL or render untrusted backend scripts. Its diagnostic/JSON representation redacts browser capabilities; use the explicit page/URL methods for disclosure.

`hostedUrl()` returns only the exact validated backend `paymentPageUrl`. That URL may contain a different pay-origin token for the same payment. A legacy response without it can embed; redirect fails closed without a guessed URL, new intent or changed key. Retained attempts preserve their original mode/body/hash/key and encrypted capabilities. `paymentId`, not browser status, identifies the pending payment; only authenticated settlement reconciliation can mark paid.

The concrete [Express factory](samples/express/server.js) and [Nest module factory](samples/nestjs/app.module.ts) both use the same mandatory [native adapter](samples/_common/native-checkout.d.ts):

```js
const { createCheckoutApp } = require('./samples/express/server');
merchantApp.use('/billing', createCheckoutApp({ lunixi, nativeCheckout }));
```

`nativeCheckout` is your real authentication/CSRF and durable SQL/order implementation. No fake identity, incoming amount, generated attempt key or in-memory fallback is provided. See [adapter requirements](samples/checkout.md) ([Türkçe](samples/checkout.tr.md)). Standalone direct API examples remain in `samples/02-payments` and are separate from form-only checkout.

## Amounts

`amount` is the only amount field of a payment request: the intent
(`CreateIntentRequest`, also for `createMarketplaceIntent`) and `direct/payment`
(`DirectMethodPaymentRequest`, card included) both take it as their first argument.

- It is the basket total as a positive canonical minor-unit string
  (`"10050"` = 100.50 TRY). Anything else throws `ConfigurationError`.
- With basket items, the items' `price` values must add up to `amount`.
- `amount` does not include an installment fee. For an installment charge send
  the installment count and the quote token from `payments.installmentOptions()`
  (`withInstallment(count, quoteToken)` on `DirectMethodPaymentRequest`; on the hosted form
  the buyer picks the installment). The system adds the fee to the charged amount.
- `price` and `paidPrice` are no longer request fields. A raw body that carries
  either is refused with `ConfigurationError` before sending; the gateway answers
  it with 400 `payment.amount.field_removed`.
- Marketplace: the sellers' `amountMinor` values must add up to `amount`.
- In responses and webhooks `amount` is the charged amount, installment fee
  included.

## Order details (required)

Payment providers do not start a payment without the buyer, so every payment
endpoint requires the order details: intents (`createIntent`,
`createMarketplaceIntent`), `directMethodPayment` (card included), split
payments, marketplace card charges and card storage.

- `buyer`: `name`, `surname`, `identityNumber` (Turkish ID or passport number),
  `email` (ASCII), `gsmNumber`, `city`, `country`, `zipCode`, `ip` (the buyer's
  browser IPv4/IPv6 address, not your server's) — `BUYER_REQUIRED_FIELDS`.
  `createIntent()` and `createMarketplaceIntent()` may leave out `ip`: the
  buyer pays on the Lunixi form, which takes the IP from the buyer's browser
  (`CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS`). A given `ip` is sent and wins.
- `billingAddress`: `contactName`, `address`, `city`, `country`, `zipCode` —
  `ADDRESS_REQUIRED_FIELDS`.
- `basketItems`: at least one item (`id`, `name`, `category1`, `itemType`,
  `price`); the `price` values add up to `amount`.
- `shippingAddress`: required when an item is `PHYSICAL`.
- `storeCard()` takes the buyer and billing address only (no basket).
- A wallet card top-up (`wallet.topups.startCard`) takes `buyer` and
  `billingAddress` too.

The SDK checks this before sending and throws `ConfigurationError` naming the
missing paths (`buyer.email`, `shippingAddress` …); `missingOrderDetails(body)`
returns the same list. The gateway answers a missing field with 400
`payment.order.field_required` and an invalid one with
`payment.order.field_invalid` (`OrderFieldErrorCode`); `error.response.details`
carries `field`, `reason` (`OrderFieldReason`) and `fields`.

```js
const { Buyer, Address, BasketItem, CreateIntentRequest } = require('@lunixi/node-sdk');

const buyer = new Buyer({
  name: 'Ada', surname: 'Yilmaz', identityNumber: '11111111111', email: 'ada@example.com',
  gsmNumber: '+905350000000', city: 'Istanbul', country: 'Turkey', zipCode: '34000', ip: buyerIp,
});
const billingAddress = new Address({
  contactName: 'Ada Yilmaz', address: 'Example Street 1', city: 'Istanbul', country: 'Turkey', zipCode: '34000',
});
const basketItems = [
  new BasketItem({ id: 'SKU-1', name: 'Gift card', category1: 'Digital', itemType: BasketItem.TYPE_VIRTUAL, price: '10050' }),
];

const request = new CreateIntentRequest('10050', 'TRY', 'ORD-1042')
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems); // a PHYSICAL item also needs .withShippingAddress(address)
```

The examples below reuse `buyer` and `billingAddress`; `basketItems` stands for each order's items, whose `price` values add up to that request's amount.

## Basket items and insurance

`itemType` is `PHYSICAL` or `VIRTUAL` on every endpoint.

`productCategory` (optional, `ProductCategory`) is the Lunixi product category
of the item. It is used by payment methods with legal installment limits (e.g.
shopping loan) and other platform features. Every endpoint that takes basket
items accepts it, and so does a payment link item
(`PaymentLinkItem.withProductCategory()`). An unknown value is answered with
400; without it nothing changes. The list only grows by appending, so the SDK
sends the value as given.

```js
const { BasketItem, ProductCategory } = require('@lunixi/node-sdk');

new BasketItem({
  id: 'item-1', price: "1500000", name: 'Smartphone', category1: 'phone',
  itemType: BasketItem.TYPE_PHYSICAL, productCategory: ProductCategory.MOBILE_PHONE,
});
```

Codes: `MOBILE_PHONE`, `TABLET`, `COMPUTER`, `TV_AUDIO`, `WHITE_GOODS`,
`SMALL_APPLIANCE`, `CAMERA`, `GAME_CONSOLE`, `WEARABLE`, `ELECTRONICS_ACCESSORY`,
`ELECTRONICS_OTHER`, `GOLD`, `JEWELRY`, `WATCH`, `APPAREL`, `SHOES_BAGS`,
`COSMETICS`, `FURNITURE`, `HOME_LIVING`, `GROCERY`, `BOOKS_MEDIA`, `TOYS`,
`SPORTS_OUTDOOR`, `PET_SUPPLIES`, `AUTO_PARTS`, `MUSICAL_INSTRUMENT`,
`MICROMOBILITY`, `VEHICLE`, `TRANSPORT_TICKET`, `EVENT_TICKET`, `ACCOMMODATION`,
`TRAVEL_PACKAGE`, `HEALTH_SERVICE`, `EDUCATION`, `SHIPPING_SERVICE`,
`DIGITAL_GOODS`, `GIFT_CARD`, `SUBSCRIPTION`, `SERVICE_OTHER`, `OTHER`.

A basket item sent to
`createIntent` (Checkout Form) can also carry the optional insurance fields, so
the checkout can offer insurance for it:

```js
const { BasketItem, InsuranceItemCategory } = require('@lunixi/node-sdk');

new BasketItem({
  id: 'item-1',
  price: "100000",
  name: 'Izmir-Ankara train ticket',
  category1: 'ticket',
  itemType: BasketItem.TYPE_VIRTUAL,
  insuranceCategory: InsuranceItemCategory.TICKET,
  insuranceTypes: ['TICKET_CANCELLATION'],
  insuranceContext: { transportMode: 'TRAIN', departureAt: '2027-06-15T09:30:00+03:00' },
});
```

- `insuranceCategory` (`InsuranceItemCategory`: `TICKET`, `HOTEL`, `EVENT`,
  `DEVICE`, `ELECTRONICS`, `VEHICLE`, `TRAVEL`, `HOME`, `HEALTH`, `PET`,
  `MICROMOBILITY`, `MUSICAL_INSTRUMENT`, `SHIPMENT`, `EDUCATION`) is required
  when `insuranceTypes`, `insuranceValueAmount` or `insuranceContext` is sent.
  `insuranceEligible: false` turns insurance off for the item.
- `insuranceValueAmount` is the insured value of one unit in minor units
  (default: the unit price).
- `insuranceContext` takes the category's keys (`BasketItemInsuranceContext`);
  it carries no personal data and an unknown key is a 400. A key the item's
  insurance type uses prefills that field; the buyer can change it.
- `insuranceData` (`BasketItemInsuranceData`) carries what the quote needs that
  only you know, so the buyer is not asked again: the root fields of the type's
  quote body (`policyholder`, `insured`, the type object such as `tickets` or
  `device`). A list type object (`tickets`) is one object for the item, without
  `basketItemId`. Partial data is allowed; when nothing is missing the Checkout
  Form prices the insurance on its own (the buyer still ticks the box). It is
  personal data: Lunixi stores it encrypted for the quote only and erases it
  after the payment intent expires. See
  `samples/10-insurance/checkout-with-insurance-data.js`.

```js
new BasketItem({
  id: 'item-1', price: "100000", name: 'Izmir-Ankara train ticket', category1: 'ticket',
  itemType: BasketItem.TYPE_VIRTUAL, insuranceCategory: InsuranceItemCategory.TICKET,
  insuranceData: {
    insured: [{ identityType: 'PASSPORT', identityNumber: '…', birthDate: '…' }],
    tickets: { pnr: '…', ticketNumber: '…' },
  },
});
```

- `insurance.listProducts({ currency, paymentIntentId })` then returns per
  product `prefill`, `providedFields` (masked), `quoteReady` and
  `insuranceDataIssues`; with `quoteReady`, `createQuote({ insuranceType,
  currency, paymentIntentId })` needs no type fields.
- With any insurance field in the basket, item `id`s must be unique.
- `directMethodPayment` (`direct/payment`) answers these fields with 400. They never reach the
  payment provider, and the payment goes on when insurance is not offered.

## Idempotency

Money-moving SDK calls require a stable `Idempotency-Key`:

- `capture`
- `refund`
- `refundToWallet`
- `void`
- `directMethodPayment`
- `storeCard`
- `deactivateStoredCard`
- `paymentLinks.create`
- `paymentLinks.send`
- `wallet.*` calls that create or move something (`endUsers.create`, `transfers.initiateW2W`/`completeW2W`, `payments.request`/`approve`, `topups.startCard`, `qr.create`, `bulkPayouts.create`, …) — the client refuses to send them without one; the full list is `WALLET_ROUTES[name].idempotencyKey`

Use a deterministic key per merchant operation, and reuse the same key when retrying the same operation.

## Payment links

`client.paymentLinks` creates and manages shareable payment links
(`https://pay.lunixi.com/<code>`). These routes accept the API-key signature
only, so every call is signed; the key needs the `payment-link:create`,
`:view`, `:manage` and `:send` scopes. The key decides the environment — a
TEST key creates and sees only TEST links.

```js
const { CreatePaymentLinkRequest, PaymentLinkUsage } = require('@lunixi/node-sdk');

// Build the body from your own record, not from the current time: a retry with
// the same Idempotency-Key must send the same body (a different body is 409).
const request = CreatePaymentLinkRequest.fixed(PaymentLinkUsage.SINGLE_USE, '150000', 'TRY', 'Consulting fee')
  .withExpiresAt(invoice.dueAt) // a Date or an ISO-8601 string in the future
  .withReference(invoice.number)
  .withRecipient({ email: invoice.customerEmail });

const link = await lunixi.paymentLinks.create(request, `plink-${invoice.number}`);
console.log(link.url);

// Changes create a new version; pass the rowVersion you read.
await lunixi.paymentLinks.update(link.id, link.rowVersion, { title: 'Consulting fee (October)' });

for await (const row of lunixi.paymentLinks.iterate({ state: ['ACTIVE', 'PAUSED'] })) {
  console.log(row.shortCode, row.paidCount);
}
```

`withCheckout({ requireThreeDs, paymentMethods, enabledInstallments })` narrows
the link's checkout. `enabledInstallments` follows the rules of
[installment limits](#installment-limits-enabledinstallments); an empty array
means no restriction:

```js
request.withCheckout({ enabledInstallments: [1, 2, 3] }); // at most 3 installments
```

Amounts are canonical minor-unit strings (`"150000"` = 1,500.00 TRY). Fulfil orders
from the `payment.captured` webhook, whose payload carries `paymentLinkId` and
`paymentLinkCode`.

### Link images

```js
const fs = require('node:fs');
const { PaymentLinkImageContentType } = require('@lunixi/node-sdk');

const image = await lunixi.paymentLinks.uploadImage({
  fileName: 'cover.png',
  contentType: PaymentLinkImageContentType.PNG,
  content: fs.readFileSync('cover.png'),
});

// The published image's assetId goes on a link (or an item) as imageAssetId.
await lunixi.paymentLinks.update(link.id, link.rowVersion, { imageAssetId: image.assetId });
```

`uploadImage()` asks the gateway for a presigned upload URL, PUTs the file
straight to the storage host and confirms it; media then checks the stored bytes
(PNG, JPEG or WebP, never SVG; at most 2 MiB and 4096×4096 px). The PUT carries
only the upload headers, never your access token or request signature. Both
image routes need the `payment-link:create` scope.

To upload from somewhere else (a browser, a worker), run the steps yourself:
`createImageUpload({ fileName, contentType, sizeBytes })` returns
`{ assetId, uploadUrl, uploadMethod: 'PUT', uploadHeaders, expiresAt }`; PUT the
file to `uploadUrl` with exactly `uploadHeaders` before `expiresAt`, then call
`confirmImageUpload(assetId)`.

## Wallet

`client.wallet` is the merchant (server-to-server) side of the closed-loop
wallet, `/api/v1/wallet/*`: end users and their wallets, balances and limits,
wallet-to-wallet and IBAN transfers, bank withdrawals, card and agent top-ups,
payments to your shop, QR codes, corporate accounts and bulk payouts.

Every call is signed with the API key. The key needs the `WALLET_SERVICE`
product and the permission behind the call — a missing one is 403
`WALLET_INSUFFICIENT_SCOPE`:

| Calls | Permission |
|---|---|
| `ping()` | a manage permission (`wallet:program:manage`) |
| reads (`get*`, `list*`, quotes) | `wallet:program:read`, `wallet:enduser:read`, `wallet:operation:read`, `wallet:qr:read` |
| end users, wallets, accounts, limits, fees set-up | `wallet:program:manage`, `wallet:enduser:manage` |
| KYC level | `wallet:enduser:kyc-override` |
| money inside the wallet: W2W, payments, collect, top-ups, top-up refund | `wallet:operation:intervene` |
| IBAN transfers and bank withdrawals (open-loop plan) | `wallet:bank-payout:operate` |
| QR create / revoke | `wallet:qr:manage` |
| bulk payout create, corporate accounts | `wallet:bulk:create` |
| bulk payout submit / approve / process / retry | `wallet:bulk:approve` (a different key than the creator) |

Money moves in two steps: `initiate*` reserves the limit and returns
`operationId`, `integrityHash`, `nonce` and `otpRequired`; `complete*` sends the
same `integrityHash` and `nonce` back (plus the OTP the end user received).
Calls that move an end user's money name that end user (`endUserId`, or
`buyerEndUserId` on payment approval); an account that is not theirs is 404
`WALLET_NOT_FOUND`.

```js
const wallet = client.wallet;
const transfer = {
  endUserId,                        // whose money it is
  sourceWalletAccountId,
  destinationWalletNo: '1234567890',
  amount: '12550',                  // minor units: 125.50 TRY
  currency: 'TRY',
};

const quote = await wallet.transfers.quoteW2W(transfer);
const started = await wallet.transfers.initiateW2W(
  { ...transfer, scheduleVersionId: quote.scheduleVersionId, otpChannel: 'SMS' },
  `w2w-init-${transferId}`,
);
const done = await wallet.transfers.completeW2W(started.operationId, {
  endUserId,
  integrityHash: started.integrityHash,
  nonce: started.nonce,
  otpCode,                          // when started.otpRequired
}, `w2w-complete-${transferId}`);
```

- Amounts are canonical minor-unit strings (`"12550"`). Numeric inputs are
  refused before the request leaves, including safe integers.
- Bodies are checked against `WALLET_ROUTES` before sending: an unknown field, a
  missing required field or a missing `Idempotency-Key` is a
  `ConfigurationError`, not a 400 from the gateway.
- List calls return `{ items, nextCursor, hasMore, raw }`; `iterate()` follows
  the cursor.
- `wallet.qr.image(id, { format: 'svg' | 'png', scale })` returns
  `{ contentType, data: Buffer }`.
- Final outcomes arrive as webhooks (`wallet.transfer.completed`,
  `wallet.payment.completed`, `wallet.topup.completed`,
  `wallet.withdrawal.completed`, `*.failed`, `*.reversed`). The wallet fields
  are under the delivery's `data`.

### Customer session on your site (merchant-vouched)

Your customers can use their wallet on your site without a separate wallet
login. Your signature stands in for the password on first activation, never
for the code: the session opens only when the customer types the code sent to
the e-mail address you pinned when you created them. The key needs
`wallet:program:read`, `wallet:enduser:read`, `wallet:enduser:manage` and
`wallet:customer-session:create`; a missing one is always 403
`auth.permission.forbidden` (the body names `required` and `missing`). Do not
give this key money permissions: the customer's money moves only through the
session.

1. Create the end user with `customerContact: { email }` (requires
   `externalCustomerId` and `accountType: 'PERSONAL'`). The address is pinned:
   another one later is 409 `WALLET_CUSTOMER_CONTACT_PINNED`. When the answer's
   `enrollment.status` is `LINKED_EXISTING`, the customer already had a wallet
   identity with this phone (verified): your e-mail is ignored, codes go to
   that identity's own address (`customerContact.emailMasked` shows it) and the
   identity is already active, so `start()` needs their wallet `password`.
2. `start()` sends the code; the platform picks the channel (EMAIL or SMS).
   An ACTIVE customer (signing in again, or `LINKED_EXISTING`) also sends
   `password`; while the identity is pending activation `password` is refused.
3. `complete()` with the code (and `newPassword` on first activation, when
   `passwordSetupRequired` is true) returns the tokens; store them.
4. Call the customer's portal routes through `client.wallet.portal()`.

```js
const target = {
  programId,
  externalCustomerId: String(user.id),
  clientInstanceId: installationId,        // stable per installation: [A-Za-z0-9._:-], 8-128
};
const challenge = await client.wallet.customerSessions.start(
  { ...target, clientLabel: 'Mağaza: example.com', locale: 'tr' },
  `ms-start-${user.id}-${attemptId}`,
  { endUserIp: request.ip },              // optional signal
);
// challenge: { challengeId, destinationMasked, deliveryChannel, expiresAt, codeLength,
//              resendAvailableAt, passwordSetupRequired, otpPurpose }

const tokens = await client.wallet.customerSessions.complete({
  ...target,
  challengeId: challenge.challengeId,
  code,                                    // what the customer typed
  newPassword,                             // only when challenge.passwordSetupRequired
});

const portal = client.wallet.portal({ customerKey: `${programId}:${user.id}`, tokenStore });
await portal.saveSession(tokens);
const balances = await portal.getBalances();
```

Every portal call carries `Authorization: Bearer <accessToken>` and your
Ed25519 signature; a token copied out of your database is useless without your
private key. The access token is refreshed before it expires (and once after a
401 `AUTH_CUSTOMER_SESSION_INVALID`), one refresh at a time per customer: a
refresh token sent twice revokes the whole session (`AUTH_REFRESH_REUSED`).

`tokenStore` implements `get(customerKey)`, `set(customerKey, record)` and
`delete(customerKey)`; `record` is `{ accessToken, refreshToken, sessionId,
expiresAt, refreshExpiresAt }` (epoch seconds). Encrypt it at rest. When more
than one process shares the store, also implement `withLock(customerKey, work)`
so two processes never refresh the same session at once.
`InMemoryWalletCustomerTokenStore` is for tests and single-process servers.

Money moves in two steps; when the operation asks for a step-up, the customer
confirms it with their wallet password and a code bound to that operation:

```js
const started = await portal.initiateW2W(
  { sourceWalletAccountId, destinationWalletNo: '5810763412', amount: '12550', currency: 'TRY' },
  `w2w-${transferId}`,
);
let trustedActionToken;
if (started.stepUpRequired) {
  const stepUp = await portal.startOperationStepUp(started.operationId, { password }, `su_${transferId}`);
  ({ trustedActionToken } = await portal.verifyOperationStepUp(started.operationId, {
    challengeId: stepUp.otpChallengeId,
    code,
  }));
}
await portal.completeW2W(started.operationId, {
  integrityHash: started.integrityHash,
  nonce: started.nonce,
  trustedActionToken,
}, `w2w-complete-${transferId}`);
```

Errors: `WalletCustomerSessionExpiredError` and
`WalletCustomerRefreshReusedError` have `sessionEnded: true` (the stored tokens
are deleted; start a new session), `WalletCustomerSessionBindingError` means the
call was signed by another key than the one that opened the session,
`WalletCustomerSessionNotIssuedError` (503 on `complete`) means the code was
consumed without a session: start again. A password policy refusal of
`newPassword` (422, `WALLET_CUSTOMER_PASSWORD_POLICY_CODES`) does not consume
the code: ask for another password and complete again. Every code the routes
return is in `WalletCustomerSessionErrorCode`.

Revoke an installation's access with `customerSessions.revoke({ ...target,
reason })` when the user is deleted, the wallet is detached or the user's
e-mail or password changes — not on logout (`portal.forgetSession()` only
deletes your stored tokens). It revokes only this installation's device; the
customer's other sessions stay. It is idempotent: on
`WalletCustomerRevokeIncompleteError` (503 `WALLET_CUSTOMER_REVOKE_INCOMPLETE`)
send the same call again.

Limits: start 5 per customer in 15 minutes and 20 a day (plus a per-identity
budget, 429 `AUTH_MERCHANT_SESSION_RATE_LIMITED` without `Retry-After`), resend
5 per code in 15 minutes, complete 10 per code a minute, refresh 1200 per key a
minute, revoke 30 per customer in 15 minutes; every route 600 per key a minute.

Before the platform sends codes by SMS, the customer's phone must be verified:
`portal.startPhoneVerification({ locale })` sends an SMS code (or answers
`phoneVerified: true` when it already is) and
`portal.completePhoneVerification({ challengeId, code })` confirms it.

The customer can change the wallet's e-mail address (where the codes go) with
the wallet password and a code to each address. Completion ends the customer's
sessions: the stored tokens are deleted and the customer signs in again.

```js
const change = await portal.startEmailChange(
  { newEmail, password, locale: 'tr' },
  `email-change-${user.id}-${attempt}`,     // required, 16-64 of [A-Za-z0-9_-]
);
// code sent to the current address (change.destinationMasked)
await portal.verifyCurrentEmailChange(change.changeId, { code: currentCode });
// code sent to the new address
const done = await portal.completeEmailChange(change.changeId, { code: newCode });
// done.reauthRequired === true → portal.hasSession() is false; start a new session
```

`resendEmailChange(changeId)` sends the current phase's code again and
`getEmailChange(changeId)` reads the request. Only the session that started the
change can continue it.

Pass the customer's IP when you create the portal client for a request; it is
sent on every portal call as `X-Lunixi-End-User-Ip` (a signal for 3-D Secure
and fraud checks, not signed):

```js
const portal = client.wallet.portal({ customerKey, tokenStore, endUserIp: request.ip });
```

## Bank accounts

`client.bankConnect` reads your connected bank accounts
(`/api/v1/bank-connect`): banks, connections, accounts, balances and
transactions, plus a request for a fresh read. Connecting a bank and entering
bank credentials happen in the Lunixi dashboard.

Every call is signed. The key needs the BANK_CONNECT product,
`bank-connect:view` (banks, connections, accounts, `requestSync`) and
`bank-connect:transactions:view` (balances, transactions), and decides the
environment — a TEST key reads only test-environment accounts.

```js
const { BankTransactionDirection, RateLimitError } = require('@lunixi/node-sdk');

for await (const account of client.bankConnect.iterateAccounts()) {
  console.log(account.ibanMasked, account.freshness.lastSuccessfulSyncAt);
}

// Newest recorded first; bookedFrom/bookedTo filter on the bank date, at most 92 days apart.
for await (const transaction of client.bankConnect.iterateTransactions({
  bookedFrom: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
  direction: BankTransactionDirection.CREDIT,
})) {
  matchOrder(transaction.description, transaction.amountMinor); // 150000 = 1,500.00 TRY
}

try {
  const sync = await client.bankConnect.requestSync(accountId); // 202: QUEUED or SCHEDULED
} catch (error) {
  if (error instanceof RateLimitError) console.log(`retry in ${error.retryAfter}s`);
}
```

- Lists return `{ items, hasMore, nextCursor }`; `iterate…()` follows the cursor.
- A field without a value is left out of the response. Amounts are canonical strings in
  minor units; IBANs and counterparty names are masked.
- Filters are checked before sending: an unknown filter, a value outside its
  set or a window over 92 days is a `ConfigurationError`.
- New transactions arrive by the `bank_account.transaction.received` webhook
  (`BankConnectEvents.TRANSACTION_RECEIVED`); its `data` is typed as
  `BankAccountTransactionReceivedData`. Dedupe on `event.id`.
- A bank lists the `providers` it can be connected through (recommended
  first); a connection has its `providerCode` and the state of each feature in
  `capabilityStatus` (`BankCapabilityStatus`; `capabilities` lists the ENABLED
  ones). Choosing or changing the provider and turning features on or off
  happen in the dashboard. When the provider changes, the connection is
  replaced: the `bank_connection.provider_changed` webhook
  (`BankConnectionEvents.PROVIDER_CHANGED`, `data` typed as
  `BankConnectionProviderChangedData`) maps the old account ids to the new
  ones in `accountLinks`.

### Transfers and currency exchange

Available on a connection whose `capabilities` include `OUTGOING_TRANSFER` /
`FX_EXCHANGE`. The key needs `bank-connect:transfer` **and an IP allowlist**;
a request from an unlisted IP is `403 bank_connect.auth.ip_not_allowed`. With
an API key there is no e-mail code: a transfer or an exchange order is
`SUBMITTED` at once and queued for the bank.

```js
const { BankTransferStatus } = require('@lunixi/node-sdk');

// Idempotency-Key: pass your own to retry safely across processes; one is generated otherwise.
const { transfer, replayed } = await client.bankConnect.transfers.create({
  accountId,
  receiverIban: 'TR050006200000000000000146',
  receiverName: 'Örnek Tedarik A.Ş.',
  amountMinor: "150075", // 1,500.75 TRY
  description: 'Invoice 2026-0042',
}, `payout-${payoutId}`);

const latest = await client.bankConnect.transfers.get(transfer.id);
if (latest.status === BankTransferStatus.FAILED) console.log(latest.failureCode);

// Exchange: quote, then order before quote.expiresAt.
const quote = await client.bankConnect.fx.createQuote({
  sourceAccountId: tryAccountId, targetAccountId: usdAccountId, targetAmountMinor: "100000", // buy 1,000.00 USD
});
const { order } = await client.bankConnect.fx.createOrder({ quoteId: quote.id });
```

- Transfer webhooks: `BankTransferEvents` (`bank_transfer.created|completed|failed|returned`),
  `data` typed as `BankTransferWebhookData`. Exchange orders have no webhook.
- Unlike the read routes, a transfer, quote or order field without a value is `null`.
## Insurance

`client.insurance` sells and services insurance for your basket items
(`/api/v1/insurance`, product INSURANCE_SERVICE). Every call is signed; the key
decides the environment. Amounts are canonical minor-unit strings.

Collecting the premium in your own Lunixi payment:

```js
const { BasketItem, CreateIntentRequest, InsuranceClient, InsuranceItemCategory } = require('@lunixi/node-sdk');

const ticket = new BasketItem({
  id: 'ticket-1', price: "100000", name: 'Izmir-Ankara train ticket', category1: 'ticket',
  itemType: BasketItem.TYPE_VIRTUAL, insuranceCategory: InsuranceItemCategory.TICKET,
  insuranceTypes: ['TICKET_CANCELLATION'],
});

// 1. Eligibility: an empty list means insurance is not offered.
const { products } = await client.insurance.searchProducts({ currency: 'TRY', context: { items: [ticket] } });

// 2. Quote with the same items and the type's fields (products[].fields lists them).
const quote = await client.insurance.createQuote({
  insuranceType: 'TICKET_CANCELLATION', currency: 'TRY', merchantOrderId: 'ORD-1042',
  context: { items: [ticket] }, insured, tickets, // from your checkout form
});
const option = quote.options[0];

// 3. The buyer accepts the option's terms.
const order = await client.insurance.createOrder({
  quoteId: option.quoteId,
  consent: InsuranceClient.consentFromQuote(option, new Date()),
}, 'ins-order:ORD-1042');

// 4. Pay the insured items plus the premium item; amount is the sum.
const premium = InsuranceClient.premiumBasketItem(order, { name: 'Ticket cancellation insurance', category1: 'insurance' });
const created = await client.payments.createIntent(
  new CreateIntentRequest((100000n + BigInt(order.premiumAmount)).toString(), 'TRY', 'ORD-1042')
    .withBuyer(buyer)
    .withBillingAddress(billingAddress)
    .withBasketItems([ticket, premium]),
  'checkout:ORD-1042',
);

// 5. Bind the order to the payment. The policy is requested once the payment is captured.
await client.insurance.bindPayment(order.orderId, (created.data ?? created).paymentId, 'ins-bind:ORD-1042');
```

- The basket of a quote is either a payment's recorded basket
  (`paymentIntentId`) or the items you will send in the payment
  (`context.items`); both is a `ConfigurationError`. To collect the premium in
  a Lunixi payment, quote with `context.items`.
- Insurance sold without a basket item: `listProducts({ currency })` without
  `paymentIntentId` lists those types, and `createQuote()` with neither
  `paymentIntentId` nor `context` prices one (the insured value is in the type
  object). A type sold only with a basket item answers that quote with 412
  `insurance.type.not_available`.
- An option names the insurance company (`underwriter: { code, name, logoUrl,
  disclosureText }`) apart from the provider (`provider`); the same company
  from two providers comes as two options with the same `underwriter.code`.
  `excludedOptions[]` lists the companies the request could not be priced
  with (`errorCode`, `errors[{ field, reason }]`); only they are left out.
  In `listProducts()` / `searchProducts()` a field may carry `requiredAt` and
  `requiredBy[{ underwriterCode, stage }]` when only some companies need it.
- The type's own fields (`insured` and the type object named by
  `InsuranceProduct.typeObject`: `tickets`, `stay`, `device`, `product`,
  `vehicle`, `trip`, `rental`, `instrument`, `event`, `accident`, `procedure`,
  `pet`, `residence`, `abroadStay`) are passed through as given.
  Policy-stage fields (e.g. PNR, ticket number, the insured's e-mail and phone)
  are sent with the quote. A rule violation is a 422
  `insurance.validation.invalid` whose `error.response.details.errors` lists
  every `{ field, reason }` at once.
- `premiumBasketItem()` builds `{ id: orderId, itemType: 'VIRTUAL', price:
  premiumAmount }` for an order whose premium you collect
  (`premiumCollectedBy: MERCHANT`); a `PROVIDER` order has no premium item.
- Premium collected outside Lunixi: `confirmPayment(orderId, { externalPaymentId,
  paidAmount, paidCurrency, paidAt }, key)`, then `issuePolicy(orderId, key)`.
- `cancelOrder()` cancels the issued policies (asynchronous, `CANCEL_PENDING`);
  it does not refund. `refundPremium()` refunds from the Lunixi payment, or
  records your own refund with `{ externalRefund: { externalRefundId, refundedAt } }`.
- `createOrder`, `confirmPayment`, `issuePolicy`, `cancelOrder` and
  `refundPremium` require an `Idempotency-Key` (8–200 printable ASCII
  characters, no spaces); `createQuote` and `bindPayment` take one optionally.
- `getPolicyDocument(policyId)` returns the PDF (`{ contentType, data }`);
  `getPolicyReceipt(policyId)` and `getPolicyCertificate(policyId)` return the
  provider's receipt and certificate the same way, only for products that issue
  them (otherwise 412 `insurance.document.not_supported`);
  `exportReconciliation({ from, to })` returns the CSV with `truncated` and
  `nextCursor` for files over 20000 orders. `getReconciliationSummary()` and
  `listReconciliationOrders()` read the same report as JSON.
- `listReferenceValues(kind)` reads the Lunixi codes a type field takes
  (`InsuranceReferenceKind`, e.g. `OCCUPATION`, `MEDICAL_PROCEDURE_COVER`,
  `PET_BREED`). `DISTRICT`, `DEVICE_MODEL`, `VEHICLE_MODEL`, `BANK_BRANCH` and
  `PET_BREED` need `parentCode` (province, brand, bank, `CAT` | `DOG`).
- Lists return `{ items, hasMore, nextCursor }`; `iterate…()` follows the cursor.
  Request fields and filters are checked before sending: an unknown field or a
  malformed value is a `ConfigurationError`.
- Webhooks (`insurance.*`): `InsuranceEvents.POLICY_ISSUED`, `POLICY_FAILED`,
  `REFUND_REQUIRED`, `POLICY_DOCUMENT_READY`, `POLICY_CANCELLED`,
  `REFUND_COMPLETED`; `data` is typed as `InsuranceWebhookData`. Decide on the
  order from the webhook and dedupe on `event.id`. `LEAD_SUBMITTED`
  (`insurance.lead.submitted`) carries a lead summary instead
  (`InsuranceLeadWebhookData`: `lead.leadId`, `insuranceType`, `status`, no
  personal data).
- The provider collecting the premium itself (`premiumCollectedBy: PROVIDER`)
  cannot be completed through the API yet.

### Leads

Some insurance types are sold by request only: the provider gives no quote, so
there is no premium, order, policy or document. `createLead()` sends the
request to the provider with your own connection, in the call:

```js
const lead = await client.insurance.createLead({
  insuranceType: 'MOTOR_COMPREHENSIVE',
  policyholder: { identityType: 'TCKN', identityNumber, birthDate, email, phone },
  vehicle: { plate, registrationDocument: { serial, number } },
  note: 'Call in the afternoon',
}, 'lead:ORD-1042');
// lead.status: SUBMITTED (the provider received it) or UNKNOWN (not known; it is not sent again)
```

- The fields follow the type's lead schema (`policyholder`, the type object,
  optional `note` up to 1000 characters): `MOTOR_THIRD_PARTY_LIABILITY` and
  `MOTOR_COMPREHENSIVE` take `vehicle`; `CARGO_TRANSIT` takes `shipment`, the
  carrying `vehicle` and an optional `company` (tax identity). A lead has no
  amount, currency, basket item or payment (`INSURANCE_LEAD_FIELDS`).
- The `Idempotency-Key` is required; the same key with the same body returns
  the same lead. A provider refusal is 422 `insurance.lead.rejected`; a type or
  connection without leads is 412 `insurance.type.not_available`.
- `listLeads({ insuranceType, status })` / `iterateLeads()` and
  `getLead(leadId)` read your leads; `requestMasked` shows the lead as sent with
  the personal fields and the note masked. `InsuranceLeadStatus`: `PENDING`,
  `SUBMITTED`, `UNKNOWN`, `FAILED` (`errorCode`).

## Sanctions screening

`client.sanction` covers the API-key routes of `/api/v1/sanction/*` (product
`SANCTION_SERVICE`, permission `sanction:view_results`). Calls carry the access
token minted from your key; no per-request signature.

```js
const { isClearScreening, SanctionRiskDomain, ServiceUnavailableError } = require('@lunixi/node-sdk');

try {
  const result = await client.sanction.screenName({
    name: 'Ayla Kurgu',
    subjectType: 'person',
    country: 'TR',
    riskDomains: [SanctionRiskDomain.SANCTIONS, SanctionRiskDomain.PEP],
    customerReference: 'cust_84213',
  });
  if (isClearScreening(result)) {
    // no match AND coverageStatus COMPLETE
  } else {
    // a match, or PARTIAL / DEGRADED coverage (see result.uncoveredRiskDomains): review
  }
  await client.sanction.registerMonitoring({ externalCustomerId: 'cust_84213', profile: { name: 'Ayla Kurgu' } });
} catch (error) {
  if (error instanceof ServiceUnavailableError) {
    // 503: no list publication could be pinned, the screening did NOT run. Hold as "not screened".
  }
  throw error;
}
```

- **Matches, not verdicts.** `isClearScreening(result)` is true only with no match
  or hit and, where the answer reports coverage, `coverageStatus: 'COMPLETE'`. A
  wallet's `publicationHits` (listed parties holding the address) are separate
  from `hits` (your own list and crypto intelligence). Public procurement ban
  screening stays `PARTIAL` while the Turkish KİK list is unpublished
  (`uncoveredSources`).
- **Ids:** `result.screeningRequestId` is the screening's id; the envelope's
  `requestId` is the HTTP request's.
- Bodies and filters are checked before sending against `SANCTION_ROUTES`
  (unknown field, unknown risk domain or mode, missing party/account →
  `ConfigurationError`): the gateway forwards the body to the sanction service,
  which would drop an unknown field without an error.
- Lists (`listScreeningHistory`, `listMonitoringAlerts`, `listMonitoredEntities`,
  `listMonitoringMatches`, `listBlacklistEntries`) return
  `{ items, nextCursor, hasMore, totalCount, raw }`, each with an `iterate…`.
- Not in the SDK: the screening report PDF (panel session only), adding deny-list
  entries, analyst decisions and case assignment (permissions an API key does
  not carry), list-source syncs.

### Country risk and website screening

`screenName` also takes `nationality` and `residenceCountry` (a person) and
`registrationCountry` (an organization), ISO 3166-1 alpha-2. They are compared
only with the country risk lists (`SanctionJurisdictionListCode`): the FATF
call-for-action list turns an `allow` into a `review`
(`decisionReasonCode: 'REVIEW_HIGH_RISK_JURISDICTION'`), the FATF
increased-monitoring list and the EU high-risk third countries are information
only. A country never blocks. Name matching does not read these fields; `country`
works as before.

```js
const { SanctionJurisdictionRiskEffect } = require('@lunixi/node-sdk');

const result = await client.sanction.screenName({ name: 'Deniz Örnekoğlu', subjectType: 'person', nationality: 'TR' });
const risk = result.jurisdictionRisk; // null on older screenings
if (risk && risk.effect === SanctionJurisdictionRiskEffect.REVIEW) {
  // risk.matches: [{ field, country, listCode, listName, effect, listDate, ... }]
}

const site = await client.sanction.screenWebsite(
  { website: 'https://www.example.com/path', customerReference: 'cust_84213' },
  { idempotencyKey: 'site-check-cust_84213' }, // optional, sent as Idempotency-Key (8–120 characters)
);
// site.domain: the compared host; site.hits[].matchType: EXACT_HOST | PARENT_DOMAIN; site.decision: review | allow
```

- A field that does not apply to the subject type is refused with 400 `sanction.screen_name.failed`,
  details.issues[].code `FIELD_NOT_APPLICABLE_FOR_SUBJECT_TYPE`; an invalid code likewise
  (`NATIONALITY_INVALID`, `RESIDENCE_COUNTRY_INVALID`, `REGISTRATION_COUNTRY_INVALID`).
- `jurisdictionRisk.status` is `ASSESSED`, `NO_COUNTRY` or `UNAVAILABLE` (the lists
  could not be read; `coverageReasons` then has `JURISDICTION_LISTS_UNAVAILABLE`).
- `screenWebsite` compares the host in canonical form with the websites on the
  lists: the listed host itself (`EXACT_HOST`) or a subdomain of it
  (`PARENT_DOMAIN`). It never blocks; `isClearScreening(site)` is false on any hit.
- `screenName`, `screenWallet`, `screenWebsite`, `screenAccount`,
  `screenTransaction` and `screenPublicProcurementBan` take an optional `{ idempotencyKey }`, sent as the
  `Idempotency-Key` header (8–120 printable ASCII characters without spaces;
  otherwise 400 `sanction.idempotency_key.invalid`). Without it no header is sent.
- Bulk rows and file columns take the same three fields
  (`SanctionBatchMappingField.NATIONALITY`, `RESIDENCE_COUNTRY`, `REGISTRATION_COUNTRY`).
  A row read with `getBatchResultRow()` may carry `jurisdictionRisk[]`
  (`SanctionBatchJurisdictionMatch`); `listBatchResults()` rows do not.
- Webhook `sanction.monitoring.jurisdiction_risk_found`
  (`SanctionEvents.MONITORING_JURISDICTION_RISK_FOUND`): a monitored subject's
  country entered the FATF call-for-action list (`SanctionJurisdictionRiskFoundData`).

### Bulk screening

Screen a whole customer file (or many API rows) as one job and download signed
reports. Writes need `sanction:batch_screen` and an `actorId` (sent as
`X-Actor-Id`: the person in your organization acting); reads need
`sanction:batch_view`.

```js
const { SanctionEvents } = require('@lunixi/node-sdk');

const actor = { actorId: 'compliance.analyst@example.com' };
const { batch } = await client.sanction.createBatch(
  { name: 'Q4 customer review', retentionDays: 30, listScope: { riskDomain: 'sanctions' } },
  { ...actor, idempotencyKey: 'q4-customer-review' },
);

// A .csv or .xlsx file: hashed, uploaded part by part to signed storage URLs, completed.
const upload = await client.sanction.uploadBatchFile(batch.batchId, { file: './customers.csv' }, actor);
await client.sanction.setBatchColumnMapping(batch.batchId, { mapping: upload.suggestedMapping }, actor);
// …or API rows instead of a file:
// await client.sanction.appendBatchRows(batch.batchId, { chunkNo: 0, rows: [{ name: 'Deniz Örnekoğlu', country: 'TR' }] }, actor);

// Once getBatchValidation() reports VALIDATED: confirm the estimate you showed, then submit.
const estimate = await client.sanction.getBatchEstimate(batch.batchId);
await client.sanction.submitBatch(batch.batchId, estimate, actor);

// On the sanction.batch_screening.completed webhook (SanctionEvents.BATCH_SCREENING_COMPLETED):
for await (const row of client.sanction.iterateBatchResults(batch.batchId, { decision: ['block', 'review'] })) {
  // row.rowNo, row.customerReference, row.decision, row.reasonCode; getBatchResultRow() for the hits
}
const report = await client.sanction.getBatchReportUrl(batch.batchId, 'pdf', { lang: 'en' }); // signed URL, 300 s
```

- One active job per merchant; a file of at most 200 MB / 500,000 rows / 64
  columns; 5000 API rows per chunk. Heavy writes may answer 503
  `sanction.batch.capacity_busy` (`error.retryAfter` seconds).
- `submitBatch` sends `confirmEstimate: true`; a changed price or row count is
  409 `sanction.batch.estimate_mismatch`: read the estimate again.
- The file parts go straight to the storage host with only the body and its
  `Content-Length`; the access token is never sent there.
- Results, rows and reports are erased after `retentionDays` (or now with
  `eraseBatch`); `getBatchErasureCertificate` returns the certificate.

## Subscriptions

`client.subscriptions` covers `/api/v1/subscriptions/*`: subscriptions plus
`plans`, `customers`, `cards`, `invoices`, `portal`, `products`, `features`,
`addons` and `usage`. Calls carry the access token minted from your key; no
per-request signature.

```js
const { SubscriptionCollectionMethod, isSubscriptionActive } = require('@lunixi/node-sdk');

// Renewals take the buyer from this record: identity, contact and billing address are required.
const customer = await client.subscriptions.customers.upsert({
  externalId: 'user-42', name: 'Ada', surname: 'Yilmaz', email: 'ada@example.com', gsmNumber: '+905350000000',
  identityNumber: '11111111111', billingAddress: 'Example Street 1', billingCity: 'Istanbul',
  billingCountry: 'Turkey', billingZipCode: '34000',
});
const plan = await client.subscriptions.plans.create({
  productId: 'prod_1', code: 'pro-monthly', name: 'Pro', price: '9900', currency: 'TRY',
  billing: { frequency: 'MONTHLY', interval: 1 },
  trialPeriodDays: 14,
});
// The card comes from the checkout SDK's token; a card number is never sent.
const card = await client.subscriptions.cards.add({ customerId: customer.id, paymentMethodToken: 'pm_tok_1', isDefault: true });

const subscription = await client.subscriptions.create(
  { customerId: customer.id, planId: plan.id, paymentCardId: card.id, collectionMethod: SubscriptionCollectionMethod.AUTO_CHARGE },
  'sub-user-42-pro', // Idempotency-Key, required: reuse it when retrying
);
if (isSubscriptionActive(subscription)) { /* TRIALING, ACTIVE or PAST_DUE */ }

await client.subscriptions.changePlan(subscription.id, { newPlanId: 'plan_team', behavior: 'NEXT_PERIOD' }, 'chg-42-team');
await client.subscriptions.cancel(subscription.id, { atPeriodEnd: true, reason: 'customer request' });
```

- **Idempotency:** `create()` requires an `Idempotency-Key` (second argument or
  `request.idempotencyKey`, sent in the header and the body). `plans.create`,
  `customers.upsert`, `cards.add`, `changePlan` and `invoices.retryCharge` accept one.
- **Amounts** (`price`, `priceSnapshotAmount`, `totalAmount`, `amountMinor`…) are
  minor-unit strings, checked in bodies, filters and answers (`"0"` is a free plan).
- **Lists** of subscriptions, plans, customers, cards and invoices return
  `{ items, nextPageToken, hasMore, pageSize, totalCount, raw }`; pass
  `nextPageToken` back as `pageToken`. Catalog, feature, add-on and portal-link
  lists return `{ items, nextCursor, hasMore, totalCount, raw }`.
- **Customer portal:** `portal.createSdkSession(customerId, origin, { sdkMode })`
  returns `portalToken`, `sessionProof`, `proofNonce` and `proofExpiresAt` for the
  browser portal SDK (`origin` must be allow-listed). `portal.createPortalLink()`
  returns a hosted link; `subscriptionPortalUrl(link)` is the URL the customer opens.
- **Webhooks:** `SubscriptionEvents` (`subscription.*`, `invoice.*`, `card.*`),
  verified with `WebhookVerifier` like payment events.
- Bodies of the typed writes (`create`, `changePlan`, `plans.create`,
  `customers.upsert`, `cards.add`) are checked against `SUBSCRIPTION_ROUTES`
  before sending: an unknown field, a missing one or an unknown value is a
  `ConfigurationError`.

## KYC and identity

`client.kyc` creates and reads KYC, KYB and evidence sessions
(`/api/v1/kyc/*`); `client.identity` reads device and account-linking signals
(`/api/v1/identity/*`). Both are bearer-only. The browser SDKs start with your
publishable key; these clients are the server side.

```js
const { KycSessionType, KycAssuranceDomain, kycAssuranceMeets, isIdentityDeviceShared } = require('@lunixi/node-sdk');

const { session } = await client.kyc.createSession({
  subjectId: 'user-42',
  sessionType: KycSessionType.KYC,
  externalCustomerId: 'user-42', // echoed on every kyc.* webhook
  jurisdiction: 'TR',
}, 'kyc-user-42-1');
// Hand session.sessionId to the browser SDK; the kyc.* webhook carries the result.

const result = await client.kyc.getSession(session.sessionId);
const achieved = result.session?.decision?.assuranceSnapshot?.achieved ?? {};
if (kycAssuranceMeets(achieved[KycAssuranceDomain.IDENTITY], 'SUBSTANTIAL')) { /* identity gate passed */ }

const links = await client.identity.accountLinks(traceIdFromBrowser);
if (isIdentityDeviceShared(links)) { /* a second account on this device: review */ }
```

- `kyc.listSessions()` takes only `limit` and `cursor` (`pageSize` / `pageToken`
  are read as the same); any other filter throws instead of silently returning
  every session.
- `person` / `company` are sent as `customer` with `customerType`; `metadata` is
  sent as `evidenceContextJson`. `ttlMinutes` is 1 to 1440.
- No personal data comes back: status, decision, risk level and the achieved
  assurance per domain (`KycAssuranceDomain`). `kycAssuranceMeets(achieved, required)`
  compares on the ladder `NONE` / `NOT_PERFORMED` < `LOW` < `SUBSTANTIAL` < `HIGH`.
- `KycEvents` lists the `kyc.*`, `kyb.*`, `screening.*` and monitoring events. A
  rescreen or a screening match on an approved session must revoke access.
- Identity answers are signals (`riskFlags`, `reasonCodes`, probabilities,
  `identitySnapshot`), not an allow / review / block verdict; that is the fraud
  decision.

### Agents calling your API or MCP tools

When an AI agent calls your API or a tool of your own MCP server, there is no
browser and no fingerprint. `client.identity.agents.verify()` checks the
agent's HTTP message signature that reached your server and, optionally, an
agent mandate: what the customer allowed the agent to do. The answer is
evidence. Lunixi does not allow or deny anything: your rule decides.

```js
// Once: the customer allows an agent to pay up to TRY 500 per payment, TRY 2,000 in total.
const mandate = await client.identity.agentMandates.create({
  subject: { type: 'account', id: 'customer-42' },          // your customer id, stored as a keyed hash
  agent: { issuerId: 'agent.example', actorId: 'assistant-01' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
  validUntil: '2027-01-08T00:00:00Z',
});

// Per call: forward the signature headers exactly as received.
const evidence = await client.identity.agents.verify({
  agentProof: { httpSignature: { signature, signatureInput, signatureAgent, method: 'POST', authority: 'shop.example.com', path: '/mcp' } },
  surface: 'mcp',
  idempotencyKey: 'order-42-attempt-1',
  mandateId: mandate.id, amount: '12500', currency: 'TRY', subjectRef: 'customer-42',
  consume: true,
});
// evidence.agent.classification: verified_agent, verification_failed, none, …
// evidence.agent.mandate.status: valid, exceeded, expired, revoked, mismatch, …
```

- Only an HTTP message signature is accepted as proof (`agentProof.botTrust`
  is refused before sending). An agent that cannot be verified is an answer
  (`verification_failed` or `none`), not an error.
- The signature covers the request line and host, not the body: the amount
  comes from your own code and is checked against the mandate.
  Ed25519 signatures over `@method`, `@authority`, `@path`, `@query`,
  `@target-uri`, `@scheme` and `signature-agent` can be verified; a signature
  over other components (for example `content-digest`) is reported as failed.
- `authority` must be one of the allowed origins of your active publishable
  key for identity; otherwise the signature is reported as failed.
- `consume: true` debits the mandate only for a verified agent, with
  `subjectRef`, and a signature with a nonce; otherwise
  `mandateConsumption.skippedReason` says why not. The same `idempotencyKey`
  returns the first answer (`replayed: true`) and never debits twice; the same
  key with another request is 409 `identity.agent_verify.idempotency_conflict`.
- The signed evidence (`proof.token`) and the signed mandate (`documentJws`)
  are returned only when they are signed with an asymmetric key
  (`proof.verifiable: true`, `documentVerifiable: true`). Otherwise
  `verifiable: false` and no signed copy comes back.
- Mandates: `agentMandates.get(id)`, `list({ status, limit, cursor })`,
  `iterate()`, `revoke(id, { reason })`. A mandate that is not yours throws
  `ApiError` with code `identity.agent_mandate.not_found`.

`withAgentGuard(handler, options)` puts this in front of an MCP tool handler
without depending on an MCP library:

```js
const { withAgentGuard, AgentGuardDecision, streamableHttpProofExtractor } = require('@lunixi/node-sdk');

const startPaymentTool = withAgentGuard(async (args, callContext, { idempotencyKey }) => {
  return yourStartPayment({ ...args, idempotencyKey });      // runs only when your policy allows
}, {
  identity: client,
  toolName: 'start_payment',
  extractProof: streamableHttpProofExtractor({ authority: 'shop.example.com' }),
  callId: (callContext, args) => `${callContext.customerId}:${args.orderReference}`,
  resolveMandate: (callContext, args) => ({ mandateId: args.mandateId, amount: args.amount, currency: 'TRY', subjectRef: callContext.customerId, consume: true }),
  policy: (evidence) => evidence.verification?.agent.classification === 'verified_agent'
    && evidence.verification.agent.mandate.status === 'valid'
    ? AgentGuardDecision.allow()
    : AgentGuardDecision.deny('agent_not_allowed'),
});
```

- **There is no default rule.** Without `policy` the guard is not created.
  The policy returns `allow()`, `deny(reason)` or `requireConfirmation(reason)`;
  anything but allow throws `AgentGuardRejectedError` (`outcome`, `reason`),
  or returns what `onReject` returns (for example an MCP result with
  `isError: true`).
- **`onVerifyError` defaults to `'deny'`.** When the verification call fails
  (network, timeout, 5xx, 429, a request still in progress) the call is denied.
  With `'allow'` your policy still runs, with `evidence.verification: null`.
  A rejected request (400, 409 conflict, 401/403) is always denied.
- The idempotency key is `agk_` + SHA-256 of the tool name, your call id and
  the arguments (keys sorted): a retried call sends the same key, so the
  mandate is not debited twice. MCP gives no stable call id (a retry can carry
  a new JSON-RPC id), so `callId` comes from your data. Reuse the key for the
  payment you start.
- With `consume: true` the mandate is debited during verification, before
  your policy runs; a later deny does not give it back. Ask for the debit only
  where your policy can allow.
- **stdio:** a stdio tool call has no HTTP headers. `stdioProofExtractor()`
  sends no proof, so the agent cannot be verified and the mandate is only
  read, never debited. What the client says about itself in the message is
  not proof. Decide in your policy what an unverified stdio call may do.
- The guard writes nothing to logs and keeps signature headers, mandates and
  tool arguments out of error messages.

See `samples/11-agent-guard` and [the Turkish guide](docs/agent-guard.tr.md).

## Marketplace (sub-dealers)

`client.marketplace` runs split charges across sub-dealers and manages the
sub-dealers, commissions, payouts and the audit log. Split charges
(`/api/v1/payments/marketplace/*`) are signed per request; the other routes
(`/api/v1/marketplace/*`) are bearer-only.

```js
const { CreateIntentRequest, MarketplaceMultiSellerPolicy, marketplaceOnboardingUrl } = require('@lunixi/node-sdk');

const dealer = await client.marketplace.createDealer({ legalName: 'Kurgu Ltd.', taxId: '1234567890', externalRef: 'vendor-7' });
const link = await client.marketplace.onboardingToken(dealer.id);
// Send the dealer to marketplaceOnboardingUrl(link): KYC, IBAN and contract, then ACTIVE.

const intent = await client.marketplace.createCheckoutIntent(
  new CreateIntentRequest('100000', 'TRY', 'ORD-7').withBuyer(buyer).withBillingAddress(billingAddress).withBasketItems(basketItems),
  [
    { subDealerId: 'd_alice', amountMinor: '60000' },
    { subDealerId: 'd_bob', amountMinor: '40000' },
  ],
  MarketplaceMultiSellerPolicy.ALL_OR_NOTHING,
  'mp-ORD-7',
);
```

- **Seller legs** are aggregate per sub-dealer (`{ subDealerId, amountMinor, scenario? }`,
  positive minor-unit strings) and must add up to `amount`; the SDK checks the
  total before sending. `createCheckoutIntent()` throws `ApiError` when the
  answer carries no token or form (for example a seller that is not eligible
  under `ALL_OR_NOTHING`). It uses the same route as `payments.createMarketplaceIntent()`.
- **Direct split card charges** (`chargeMarketplaceCard2d` / `chargeMarketplaceCard3d`)
  need the card, buyer, billing address and basket items; they are PCI DSS
  SAQ-D scope. Card data is sent as given and never put in an error message.
- Only `ACTIVE` dealers receive a split (`MarketplaceDealerStatus`). Dealer
  lists, the payout ledger, transactions, commission rules and the audit log
  return `{ items, nextCursor, hasMore, totalCount, raw }`.
- `resolveCommission(subDealerId, { categoryCode, mtdVolumeMinor })` and
  `previewCommissionRule(rule)` read the effective commission; payout amounts
  (`amountMinor`) are minor-unit strings.

## Pre-authorization (preauth)

`withPreauth(true)` holds the amount on the card instead of capturing it. The
payment becomes `AUTHORIZED`; take it with `payments.capture()` or release it with
`payments.void()`. It is available on `CreateIntentRequest` (hosted checkout and
`createMarketplaceIntent`) and on `DirectMethodPaymentRequest` (`direct/payment`, card included). Without
it, or with `withPreauth(false)`, the amount is captured immediately.

```js
const request = new CreateIntentRequest('10050', 'TRY', 'ORD-1042')
  .withPreauth(true)
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);
const intent = await lunixi.payments.createIntent(request, 'checkout:ORD-1042');
// later, once the payment is AUTHORIZED:
await lunixi.payments.capture(paymentId, undefined, 'capture:ORD-1042');
```

## Installment limits (enabledInstallments)

The buyer picks the installment on the hosted form. `withEnabledInstallments()`
limits the counts the form may offer for one payment (the same field as
iyzico's checkout form). The form shows only the counts that your panel
installment settings, the card and the platform maximum also allow, so the list
can narrow the choice but never widen it. Without it there is no restriction.

```js
// At most 3 installments for this order.
const request = new CreateIntentRequest('10050', 'TRY', 'ORD-1042')
  .withEnabledInstallments([1, 2, 3])
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);
const intent = await lunixi.payments.createIntent(request, 'checkout:ORD-1042');

// Single payment only (for example gold or gift cards).
new CreateIntentRequest('10050', 'TRY', 'ORD-1043').withEnabledInstallments([1]) /* + buyer, billingAddress, basketItems */;
```

The counts are integers from 1 to 36 and must include 1; a duplicate or an
empty array throws `ConfigurationError` before sending (a duplicate is not
removed for you). The array is sent in ascending order. A raw `createIntent()`
body with `enabledInstallments` is checked the same way.

The installment table (`installmentOptions()`) takes the same list, for example
for a product page tab:

```js
const table = await lunixi.payments.installmentOptions(
  new InstallmentOptionsRequest('10050', 'TRY').withEnabledInstallments([1, 2, 3]),
);
```

## Direct card payments

A card is charged from your server with `payments.directMethodPayment()`
(`POST /api/v1/payments/direct/payment`, `paymentMethod: CARD`). The former
`chargeCard2d()` / `chargeCard3d()` methods and the direct 2D/3D card
endpoints were removed (0.11.0). Direct card payments are PCI-sensitive (SAQ-D):
most merchants should use the hosted checkout (`createIntent()`).

- `withCard(card)`: a new card (`cardHolderName`, `cardNumber`, `expireMonth`,
  `expireYear`, `cvcNumber`) or a stored card (`cardUserKey` + `cardToken`).
- `withForce3D(true)`: 3D Secure. The response is HTTP 202 with a `REDIRECT`
  action; send the buyer to `data.action.redirect.url`. Without it the card is
  charged without 3D Secure; the bank may still ask for it with the same action.
- `withInstallment(count, quoteToken)` with the quote from
  `payments.installmentOptions()`; the system adds the installment fee.
- `buyer`, `billingAddress` and `basketItems` are required (see Order details).

```js
const request = new DirectMethodPaymentRequest('15000', 'TRY', 'ORD-1042')
  .withCard(card)
  .withForce3D(true)
  // installment count and the quote from payments.installmentOptions(); the system adds the fee
  .withInstallment(3, quoteToken)
  .withCallbackUrl('https://merchant.example/payment/callback')
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);
const result = await lunixi.payments.directMethodPayment(request, 'pay:ORD-1042');
// result.data.action.redirect.url → the bank's 3D Secure page
```

Migrating from `chargeCard2d(new DirectPaymentRequest(amount, currency, orderId, card, buyer, billingAddress, basketItems))`:
`new DirectMethodPaymentRequest(amount, currency, orderId).withCard(card).withBuyer(buyer).withBillingAddress(billingAddress).withBasketItems(basketItems)`,
then `directMethodPayment(request, idempotencyKey)`; for `chargeCard3d` add
`.withForce3D(true)`. The other setters keep their names.

## Payment methods (Faturana Yansıt, wallets, open banking, shopping loan, promissory notes, card)

`payments.directMethodPayment()` starts a payment with any payment method from
your server (`POST /api/v1/payments/direct/payment`), card included (see
"Direct card payments"). The hosted checkout (`createIntent()`) works unchanged.

1. `payments.listPaymentMethods()` lists the methods open for your account;
   `listPaymentMethods({ paymentMethod: PaymentMethod.MOBILE_BILLING })` lists
   one method (`{ methods: [] }` when it is not open, 400
   `payment.method.unknown` for an unknown code). For each method: `blockName`,
   `providerSelection` (`ROUTED` card, `OPTIONAL` `providerCode` may be omitted,
   `REQUIRED` send `providerCode`), `providerSelectionMode` (see below),
   `preauth` support, amount limits, `splitEligible` / `splitBehavior` (split
   payments) and the providers with the `inputFields` they ask the buyer for.
   Methods and providers come in the order set in your form settings (the
   platform's default order when you set none); show them in this order. A
   provider turned off only in the checkout form stays in the list and can be
   used through the API.
2. Build the body with `DirectMethodPaymentRequest` and choose the method with
   `withMethodFields(method, providerCode, fields)` (card: `withCard(card)`). The
   fields are the provider's `inputFields`; a field with `prefill` may be omitted
   when the value is in `buyer`.
3. When the buyer must act the response is HTTP 202 with `data.action`:
   - `OTP`: send the code with `payments.confirmPaymentAction(paymentId, actionId, { otp })`;
     `payments.resendPaymentAction(paymentId, actionId)` sends a new code and
     returns a new `action.id`.
   - `REDIRECT`: send the buyer to `data.action.redirect.url` (card with
     `withForce3D(true)`: the bank's 3D Secure page). The buyer returns to
     `callbackUrl` with the signed result form.
   - `INPUT`: send the values listed in `action.input.fields` as `{ fields }`.
4. The final result also arrives by webhook (`payment.captured`,
   `payment.failed` …) with `paymentMethod` and `providerCode`.

```js
const { DirectMethodPaymentRequest, PaymentMethod, PaymentActionType } = require('@lunixi/node-sdk');

const [method] = (await lunixi.payments.listPaymentMethods({ paymentMethod: PaymentMethod.MOBILE_BILLING })).data.methods;
const provider = method.providers[0]; // the provider your buyer picked

const request = new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-1042')
  .withMethodFields(PaymentMethod.MOBILE_BILLING, provider.providerCode, { gsmNumber: '+905321234567' })
  .withCallbackUrl('https://merchant.example/payment/callback')
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);

const started = await lunixi.payments.directMethodPayment(request, 'pay:ORD-1042');
if (started.data.action?.type === PaymentActionType.OTP) {
  // later, with the code the buyer entered:
  await lunixi.payments.confirmPaymentAction(started.data.paymentId, started.data.action.id, { otp: '123456' });
}
```

### Who picks the provider

In the Checkout Form the buyer always picks the provider of a non-card method
(with one provider no picker is shown and that provider is used).
`providerSelectionMode` (`ProviderSelectionMode`) is the API behaviour, when
your own page or server sends the payment:

- `BUYER`: with more than one provider connected `providerSelection` is
  `REQUIRED` and a request without `providerCode` is refused with 400
  `payment.provider.required`. Show the providers (`displayName`, `logoUrl`)
  and send the chosen one.
- `PLATFORM` (Faturana Yansıt): `providerCode` may be left out. The platform then
  picks one of the connected providers before any money moves and keeps it for
  the payment. When you let your buyer pick (as the Checkout Form does with more
  than one provider), send the chosen `providerCode`. When none of the connected
  providers can take a payment without `providerCode` the answer is 422
  `payment.provider.none_eligible`: nothing was charged and
  `error.response.details.candidates[]` gives each provider's `outcome`
  (`INELIGIBLE`, or `UNAVAILABLE` / `NOT_CHECKED`, which may succeed on a later
  try).

`providerSelection === 'REQUIRED'` remains the rule for when `providerCode` must
be sent; `providerSelectionMode` adds whether the buyer should see the choice.

```js
const { ProviderSelection, PaymentMethod } = require('@lunixi/node-sdk');

const [method] = (await lunixi.payments.listPaymentMethods({ paymentMethod: PaymentMethod.WALLET })).data.methods;

let providerCode = null;
if (method.providers.length > 1) {
  providerCode = await askBuyerToPick(method.providers); // your page: displayName + logoUrl, in this order
} else if (method.providerSelection === ProviderSelection.REQUIRED) {
  providerCode = method.providers[0].providerCode;
}
// PLATFORM without a pick: providerCode stays null; the platform picks the provider.

const request = new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-1043')
  .withMethodFields(method.paymentMethod, providerCode, fields)
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);
```

- A declined payment is HTTP 400 and throws `ValidationError`; `error.response.data`
  carries `paymentId` and `status`.
- A wrong code is HTTP 422 (`ApiError`); the action stays open and
  `error.response.details.attemptsRemaining` tells how many tries are left.
- `withPreauth(true)` holds the amount (`AUTHORIZED`). A method whose providers
  do not support it is refused with 422 `payment.preauth.unsupported_for_method`
  (`preauth: false` in the list).
- A merchant server confirms with its signature. The SDK never sends the
  checkout token fields (`token`, `checkoutSessionProof`); those belong to the
  hosted form.

### Pinning a payment to a provider or connection (`routing`)

Every payment body (`DirectMethodPaymentRequest`, `CreateIntentRequest`,
split legs, payment links, subscriptions, `InstallmentOptionsRequest`) takes
`withRouting({ providerCode?, credentialId?, mode? })`:

- `credentialId`: one of your connections, for example two accounts of the
  same provider with different settlement terms. List them once at setup time
  with `payments.connections.list()` (or copy the id from the panel) and keep
  the ids in your configuration; they do not change.
- `mode`: `RoutingPinMode.PREFER` (default) tries the target first and falls
  back to normal routing; `STRICT` uses only the target and answers 422
  `payment.routing.pin_not_eligible` (`details.reason`) before any bank call.
- Non-card methods: the block's `providerCode` stays strict; a
  `routing.providerCode` must equal it. `BANK_TRANSFER` takes no `routing`.
- A pinned payment's response, detail and webhooks carry
  `routing: { requested, outcome, reason }` (`RoutingPinOutcome`,
  `RoutingPinReason`); a payment without a pin has no `routing` field.
- `payment.connection.status_changed` (`PaymentConnectionEvents.STATUS_CHANGED`)
  tells you when the status of a connection changes (maintenance, deactivated,
  reactivated or deleted). `data`: `PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS`
  (`status` and `previousStatus` are `PaymentConnectionStatus` values,
  `DELETED` included).
- A payment link takes the pin as `checkout.routing` (`withRouting()` sets it;
  an update changes it with the whole `checkout` object).
- A subscription stores the pin for its charges; change or remove it with
  `subscriptions.updateRouting(subscriptionId, routing | null, { reason })`.
  A subscription with a pin carries `routing: { requested, blocked }`;
  `blocked` (`{ code, reason, at }`) is set while charges are stopped by the
  pin (`SubscriptionEvents.ROUTING_PIN_BLOCKED`).

```js
const { RoutingPinMode, RoutingPinErrorCode } = require('@lunixi/node-sdk');

const { data } = await lunixi.payments.connections.list({ paymentMethod: 'CARD' });
// e.g. keep data.connections[i].credentialId as config.connections.nextDay

const request = new DirectMethodPaymentRequest('10000', 'TRY', 'ORD-1044')
  .withCard(card)
  .withRouting({ credentialId: config.connections.nextDay, mode: RoutingPinMode.STRICT })
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);

try {
  const result = await lunixi.payments.directMethodPayment(request, idempotencyKey);
  console.log(result.data.routing); // { requested, outcome: 'APPLIED', reason: null }
} catch (error) {
  if (error.code === RoutingPinErrorCode.PIN_NOT_ELIGIBLE) {
    // nothing was charged; error.response.details.reason, e.g. 'MAINTENANCE'
  }
}
```

An installment quote is bound to the pin: ask `installmentOptions()` with the
same `routing` you charge with (`installment.quote.pin_mismatch` otherwise).

### Open banking and shopping loan

`OPEN_BANKING` (pay from the buyer's bank account) and `SHOPPING_LOAN` (a loan
from the buyer's bank) take one field: `bankCode`, the 4-digit bank code the
buyer chose. Offer the banks in the method's `banks` list from
`listPaymentMethods()` (`{ bankCode, bankName, providerCode }`, sorted by
name): only banks open in your connections' agreement permissions (panel →
provider connection → Agreement Permissions) are listed. `providerCode` may be
left out (`null`): the platform then picks a connected provider that offers the
bank, even when several are connected. A code the provider does not support is
refused with 400 `payment.method.block_invalid`; a bank not open in any
connection with 422 `payment.method.bank_not_enabled`
(`CheckoutFormErrorCode.BANK_NOT_ENABLED`, `details.bankCode`). The bank order
and visibility in your form settings affect only the hosted Checkout Form, not
this API.

```js
const [method] = (await lunixi.payments.listPaymentMethods({ paymentMethod: PaymentMethod.OPEN_BANKING })).data.methods;
const banks = method.banks; // [{ bankCode: '0062', bankName: 'T. GARANTİ BANKASI A.Ş.', providerCode: 'COMPAY' }, …]

const request = new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-1044')
  .withMethodFields(PaymentMethod.OPEN_BANKING, null, { bankCode: banks[0].bankCode /* the buyer's pick */ })
  .withCallbackUrl('https://merchant.example/payment/callback')
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);

const started = await lunixi.payments.directMethodPayment(request, 'pay:ORD-1044');
if (started.data.action?.type === PaymentActionType.REDIRECT) {
  redirectBuyerTo(started.data.action.redirect.url); // the buyer approves at the bank and returns to callbackUrl
}
```

A shopping loan is built the same way with `PaymentMethod.SHOPPING_LOAN` and
also needs the basket: `withBasketItems()` with 1 to 100 items
(`SHOPPING_LOAN_MAX_BASKET_ITEMS`), checked before sending. The bank sets the
loan term from the items' `productCategory` (for example `MOBILE_PHONE`,
`COMPUTER`), so send it on every item; a basket with a `GOLD` item is refused.

- The response is HTTP 202 with a `REDIRECT` action. Send the buyer to
  `action.redirect.url`; the buyer returns to `callbackUrl`. Decide the order
  only from the webhook (`payment.captured` / `payment.failed`).
- A shopping loan may wait for the bank's approval. You then receive
  `payment.provider_pending`: the payment is not paid yet. Do not deliver the
  order; the result follows as `payment.captured` or `payment.failed`.
- Refunds: a shopping loan can be refunded in full or in part with
  `payments.refund()`. An open-banking payment has no refund or void.
- Neither method can be a split payment leg (`SPLIT_LEG_BLOCK_FIELDS`).

Redirect wallets (`PaymentMethod.WALLET` with `providerCode` `COMPAY_PAYCELL_WALLET`,
`COMPAY_FASTPAY` or `COMPAY_PASSO_WALLET`) take no fields:
`withMethodFields(PaymentMethod.WALLET, 'COMPAY_FASTPAY')`. They answer with a
`REDIRECT` action the same way and have no refund or void. A meal card
(`MEAL_CARD`) is sent in the `mealCard` block:
`withMethodFields(PaymentMethod.MEAL_CARD, 'METROPOL')`.

## Split payments

`payments.createSplitPayment()` funds one payment with several legs
(`POST /api/v1/payments/split`): stored cards of the same owner and, when split
payments with other methods are enabled in your form settings, non-card methods
with the same block as `direct/payment`. The platform sets the order of the
legs and returns it as `steps`. Leg amounts are minor units and add up to
`totalAmount`; 1 to 5 legs. The builder checks the rules before sending
(`ConfigurationError`): known fields only, one leg per card and per provider,
card fields only on card legs, `callbackUrl` with a 3D Secure leg, an
installment quote from 2 installments, `noteCount` (no schedule) on a
promissory-note leg.

Docs: [Split Payments](https://docs.lunixi.com/payments/split-payments),
[Multiple Cards](https://docs.lunixi.com/payments/split-payments/multi-card),
[Multiple Payment Methods](https://docs.lunixi.com/payments/split-payments/multi-method).

### Multiple cards

Card legs only. Each card leg has its own 3D Secure (`force3D`, then
`withCallbackUrl()` is required) and its own installments. An installment
quote is taken with that leg's amount, without an intent.

```js
const { SplitPaymentRequest, InstallmentOptionsRequest } = require('@lunixi/node-sdk');

// Card B in 3 installments: quote with the leg's amount and the stored card's BIN.
const quote = await lunixi.payments.installmentOptions(
  new InstallmentOptionsRequest('40000', 'TRY').withBinOrPan(cardBBin).withInstallment(3),
);

const request = new SplitPaymentRequest('100000', 'TRY', cardUserKey)
  .withOrderId('ORD-1050')
  .withCallbackUrl('https://merchant.example/payment/callback')
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems)
  .addCardLeg(cardAToken, '60000', { force3D: true })
  .addCardLeg(cardBToken, '40000', { installment: 3, installmentQuoteToken: quote.data.quoteToken });

const key = 'split:ORD-1050'; // the identity of this split payment; reuse it on every call
const split = (await lunixi.payments.createSplitPayment(request, key)).data;
// Card A waits for 3D Secure: split.pendingStep.step === 'THREE_DS' (see "Completing the pending step").
```

`cardAToken` / `cardBToken` are stored card tokens of `cardUserKey`. The cards
are processed in the order you add them.

### Multiple payment methods

Several cards together with non-card methods. Use providers with
`splitEligible: true` from `listPaymentMethods()`; `splitBehavior`
(`SplitBehavior`) tells how a provider is charged. The platform holds the cards
first (each with its own 3D Secure and installments), then charges reversible
methods (wallet), and the non-reversible method (Faturana Yansıt, promissory
note; at most one) last. More than one card needs the "Pay with Multiple
Cards" switch in your form settings; four legs need "Maximum parts" of at
least 4.

```js
const { SplitPaymentRequest, PaymentMethod } = require('@lunixi/node-sdk');

const { methods } = (await lunixi.payments.listPaymentMethods()).data;
const splitProvider = (code) =>
  methods.find((method) => method.paymentMethod === code)?.providers.find((provider) => provider.splitEligible);
const wallet = splitProvider(PaymentMethod.WALLET);
const mobileBilling = splitProvider(PaymentMethod.MOBILE_BILLING);

// 2 cards + wallet + Faturana Yansıt = 100000
const request = new SplitPaymentRequest('100000', 'TRY', cardUserKey)
  .withOrderId('ORD-1051')
  .withCallbackUrl('https://merchant.example/payment/callback')
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems)
  .addCardLeg(cardAToken, '30000', { force3D: true })
  .addCardLeg(cardBToken, '25000', { installment: 3, installmentQuoteToken: cardBQuoteToken })
  .addMethodLeg(PaymentMethod.WALLET, wallet.providerCode, '20000', { gsmNumber: buyerGsm })
  .addMethodLeg(PaymentMethod.MOBILE_BILLING, mobileBilling.providerCode, '25000', { gsmNumber: buyerGsm });

const key = 'split:ORD-1051';
const split = (await lunixi.payments.createSplitPayment(request, key)).data;
```

`buyerGsm` is the number your buyer entered for the wallet and Faturana Yansıt
(the provider's `inputFields`). The method fields are not stored: send the
same request with the same key on every call.

### Reading the steps

`steps` is the order the platform set, one entry per leg (`SplitPaymentStep`);
`pendingStep` is what the payment waits for, `null` when nothing waits on you.
`expiresAt` is the end of the payment window (`null` for cards only or once
the non-reversible leg has started).

```js
const { SplitStepKind } = require('@lunixi/node-sdk');

for (const step of split.steps) {
  const leg = step.kind === SplitStepKind.CARD ? 'card' : `${step.paymentMethod} (${step.providerCode})`;
  console.log(`${step.sequence}. ${leg} ${step.splitBehavior} ${step.amount} ${step.status}${step.current ? ' <- waiting' : ''}`);
}
```

### Completing the pending step

`pendingStep.step` (`SplitPendingStep`) tells you what to do. After each step
call `createSplitPayment()` again with the same request and the same key: no new
payment is created (`duplicate: true`) and the answer carries the current
steps.

- `THREE_DS`: send the buyer to `redirectPath` on `https://api-gateway.lunixi.com`;
  the buyer returns to your `callbackUrl`.
- `ACTION`: the buyer's code for a non-card leg. Confirm it with
  `confirmPaymentAction(pendingStep.paymentId, pendingStep.actionId, { otp })`;
  `resendPaymentAction()` sends a new code.
- `START_METHOD`: the next non-card leg is waiting to start; call again.
- `RESULT_PENDING`, `CREDIT_APPROVAL`: wait. Read it later with
  `getSplitPayment(splitPaymentId)`; the result also arrives by webhook.

```js
const { SplitPendingStep } = require('@lunixi/node-sdk');

const GATEWAY = 'https://api-gateway.lunixi.com';

async function nextSplitStep(request, key, codeFromBuyer = null) {
  const split = (await lunixi.payments.createSplitPayment(request, key)).data;
  const pending = split.pendingStep;
  if (!pending) return { split };
  switch (pending.step) {
    case SplitPendingStep.THREE_DS:
      return { split, redirectTo: new URL(pending.redirectPath, GATEWAY).toString() };
    case SplitPendingStep.ACTION: {
      if (!codeFromBuyer) return { split, askBuyerForCode: true };
      const input = { otp: codeFromBuyer };
      if (pending.action?.consent?.required) input.consentAccepted = true;
      await lunixi.payments.confirmPaymentAction(pending.paymentId, pending.actionId, input);
      return nextSplitStep(request, key);
    }
    case SplitPendingStep.START_METHOD:
      return nextSplitStep(request, key);
    default:
      return { split }; // RESULT_PENDING, CREDIT_APPROVAL: wait for the webhook
  }
}
```

### Errors (`split_pay.*`)

- A rule broken before sending throws `ConfigurationError`; nothing was sent.
- Rule violations found by the gateway are HTTP 422 with a
  `split_pay.validation.*` code (`SplitPayErrorCode`, `ApiError`); nothing was
  charged. `error.response.details` gives the limit (`min`, `max`,
  `minLegAmount`, `minAmount`, `maxAmount`).
- While the payment runs the gateway answers HTTP 400 with the status as
  `code`; `createSplitPayment()` returns that answer
  (`SPLIT_PAYMENT_IN_PROGRESS_STATUSES`) instead of throwing.
- A failed payment (`VOIDED`, `FAILED`, `COMPENSATING`,
  `RECONCILIATION_REQUIRED`) throws `ValidationError` with the split in
  `error.response.data`. The same key keeps returning this payment; a new
  attempt needs a new key.
- `split_pay.step.busy` (409): another request is processing the payment;
  retry shortly with the same key. `split_pay.step.not_allowed` (409): read the
  current step and follow it (`details.reason`).

```js
const { ApiError, ValidationError, SplitPayErrorCode } = require('@lunixi/node-sdk');

try {
  const result = await nextSplitStep(request, key, codeFromBuyer);
  // show result.redirectTo / ask for the code / wait for the webhook
} catch (error) {
  if (error instanceof ValidationError && error.response?.data?.splitPaymentId) {
    // the split payment failed: error.code is its status, error.response.data.steps its legs
  } else if (error instanceof ApiError && error.code === SplitPayErrorCode.STEP_BUSY) {
    // retry in a few seconds with the same request and key
  } else if (error instanceof ApiError && error.code === SplitPayErrorCode.LEG_OUTSIDE_PROVIDER_LIMITS) {
    const { minAmount, maxAmount } = error.response.details; // move the leg into this range
  } else if (error instanceof ApiError && error.code?.startsWith('split_pay.')) {
    // see the Split Payments error table for what to do
  } else {
    throw error;
  }
}
```

Error codes and what to do: [Split Payments › Errors](https://docs.lunixi.com/payments/split-payments#errors).

### Refunds, listing and webhooks

- `getSplitPayment(id)` returns the legs with `chargeAmount`, `capturedAmount`,
  `refundedAmount`, `refundState` and `dispute`, and `refund` / `dispute` of the
  main payment. `listSplitPayments({ status: ['COMPLETED', 'VOIDED'], limit: 25 })`
  pages with `after: pageInfo.endCursor`.
- `refundToWallet(intentId, { amount?, reason?, programId?, customerId? }, key)`
  refunds a captured LIVE payment to the buyer's wallet in your wallet program
  instead of the card (`POST /payments/{id}/refund-to-wallet`, permission
  `payment:refund-to-wallet`, signed, key required). Omit `amount` to refund the
  remaining refundable amount. `customerId` (your own id of the buyer) is a
  STRONG match; without it only the phone on the order is tried (WEAK). When no
  wallet user is found the refund goes to the card. Marketplace / split payments
  are refused. `refundToWalletEligibility(intentId, { customerId?, programId? })`
  (`…/refund-to-wallet/eligibility`, read-only, no key) answers `{ eligible,
  matchedBy, matchStrength, maskedTarget, defaultDestination: 'CARD', reason }`
  so you can offer the option; nothing moves until `refundToWallet()` is called.
  Other fields are refused before sending. A payment paid with the wallet is
  refunded with `refund()` and only in full (`WALLET_PARTIAL_REFUND_UNSUPPORTED`).
- `refundSplitPayment(id, amount, reason, key)` refunds the main payment: card
  legs first (partial allowed), then the other refundable legs in full; a
  non-reversible leg is never refunded. `split_pay.refund.incomplete` carries the
  per-leg result in `error.response.data`; retry with the same key. The main
  payment of a Checkout Form split is refunded with `refund()`.
- `list({ includeLegs: true })` also returns each leg as a row; `split.role` is
  `PARENT` on the main payment and `LEG` on a leg.
- Webhooks: deliver the order on the main payment's `payment.captured` /
  `payment.failed` (`settlementMode: 'SPLIT'`, `legs[]`). `SplitPaymentEvents`
  lists the split events; add `SPLIT_LEG_EVENTS_SUBSCRIPTION` to an endpoint's
  event types to also receive each leg's events.

## Senetle Ödeme (promissory notes)

`paymentMethod: PROMISSORY_NOTE` issues promissory notes (or payment orders,
by your provider connection settings) through the provider's API. There is no
buyer action: on success the payment is `CAPTURED` at once. The money does not
pass through Lunixi; each note is collected at its due date from the debtor to
your own account.

- Debtor and guarantor fields are the provider's `inputFields`
  (`payments.listPaymentMethods()`), sent in the `promissoryNote` block with
  `withMethodFields(PaymentMethod.PROMISSORY_NOTE, providerCode, fields)`. Field
  types include `ADDRESS` (`{ provinceCode, districtCode, neighborhoodCode, line }`,
  codes from `client.reference`), `GROUP` (a list of objects, e.g. guarantors)
  and `VKN`. A field with `requiredWhen: { field, equals }` is required only when
  that sibling field has that value, and must be left out otherwise.
- The plan is either a schedule or a note count, never both:
  - `withPromissoryNoteSchedule([{ amount, dueDate }])`: amounts in minor units
    adding up to `amount`, `YYYY-MM-DD` due dates at least 8 days after the issue
    date (Istanbul) in ascending order, at most 24 rows;
  - `withPromissoryNoteCount(count)`: the amount is split evenly (the remaining
    minor units go to the last note) and due dates follow your connection
    settings. Allowed counts are the `noteCount` options in `inputFields`.
- On the hosted form, `CreateIntentRequest.withPromissoryNoteSchedule(schedule)`
  fixes the plan; without it the buyer chooses the number of notes.

```js
const { DirectMethodPaymentRequest, PaymentMethod } = require('@lunixi/node-sdk');

const request = new DirectMethodPaymentRequest('300000', 'TRY', 'ORD-2001')
  .withMethodFields(PaymentMethod.PROMISSORY_NOTE, null, {
    debtorType: 'INDIVIDUAL',
    birthDate: '1990-01-01',
    address: { provinceCode: '06', districtCode: '1001', neighborhoodCode: '2001', line: 'Example Street 1' },
  })
  .withPromissoryNoteSchedule([
    { amount: "100000", dueDate: '2030-01-15' },
    { amount: "200000", dueDate: '2030-02-15' },
  ])
  .withBuyer(buyer)
  .withBillingAddress(billingAddress)
  .withBasketItems(basketItems);

const payment = await lunixi.payments.directMethodPayment(request, 'pay:ORD-2001');
const notes = await lunixi.payments.getPromissoryNotes(payment.data.paymentId);
const pdf = await lunixi.payments.downloadPromissoryNoteDocument(payment.data.paymentId, 'tr-TR');
// pdf.contentType === 'application/pdf', pdf.data is a Buffer
```

- `getPromissoryNotes(paymentId)`: serial number, sequence, amount, due date and
  `status` (`ISSUED`, `PAID`, `PROTESTED`, `CANCELLED`) of each note.
- `cancelPromissoryNotes(paymentId, serialNumbers?)`: cancels the given notes,
  or every open note; the answer carries `cancelResults[]` per note (`CANCELLED`,
  `ALREADY_CLOSED`, `NOT_CANCELLABLE` for a collected note, `FAILED`) and an
  `errorCode` that is always a Lunixi code (`PromissoryNoteCancelErrorCode`):
  `payment.promissory_note.not_cancellable`, `…provider_unavailable` (temporary,
  cancel again later) or `…cancel_rejected` (permanent); `null` otherwise. The
  payment stays `CAPTURED`. Partial refunds do not apply to notes.
- `downloadPromissoryNoteDocument(paymentId, locale?)`: the printable notes as a
  PDF (`tr-TR` default, `en-GB`); built on request and not stored.
- `client.reference.listProvinces()`, `listDistricts(provinceCode)`,
  `listNeighborhoods(districtCode)`: address codes. An empty list means that
  level is not published yet.
- Webhooks (`PromissoryNoteEvents`): `payment.promissory_note.paid`,
  `payment.promissory_note.protested`, `payment.promissory_note.cancelled`; the
  payload adds `promissoryNote: { serialNumber, sequence, amountMinor, dueDate,
  status, occurredAt }`. Statuses are polled from the provider, so an event
  arrives some time after the due date.
- Errors: a malformed schedule (not a list, more than 24 rows, a non-integer
  amount, a date format, an extra key) is `400 VALIDATION_ERROR` from the gateway
  (the SDK stops it before sending); the plan and field rules are
  `400 payment.method.block_invalid` with `details.errors[] = { field, reason }`
  (e.g. `promissoryNote.schedule[2].dueDate` / `not_in_future`; an intent schedule
  with another pinned method: `not_allowed_for_<METHOD>`);
  `422 payment.provider.not_available`; `404 payment.promissory_note.not_found`;
  `503 payment.promissory_note.document_unavailable`.

## Samples

Copy `samples/.env.example` to `samples/.env`, then run any sample with Node:

```bash
node samples/01-auth/generate-keypair.js
node samples/02-payments/create-checkout-intent.js
node samples/02-payments/create-preauth-checkout-intent.js
node samples/02-payments/direct-method-card-payment.js
node samples/02-payments/list-payment-methods.js
node samples/02-payments/mobile-billing-otp-payment.js
node samples/02-payments/promissory-note-payment.js
node samples/02-payments/split-payment.js
node samples/03-cards/store-card-with-3ds.js
node samples/04-reporting/list-payments.js
node samples/07-payment-links/create-invoice-link.js
node samples/08-wallet/transfer-w2w.js
node samples/09-bank-accounts/list-accounts.js
node samples/10-insurance/offer-insurance-in-payment.js
node samples/11-agent-guard/create-agent-mandate.js
```

Sample groups:

- `01-auth`: keypair generation and token fetch
- `02-payments`: checkout intent, pre-authorized checkout intent, payment methods list, Faturana Yansıt with OTP, promissory notes, split payment (stored card + Faturana Yansıt), card through `directMethodPayment`, capture, refund, void
- `03-cards`: verify-and-store, list/get/deactivate, stored-card charge
- `04-reporting`: payment lookup/listing, BIN/installments/taxonomy, analytics
- `05-webhooks`: signature verification and Express raw-body endpoint
- `06-fraud`: standalone decision, event feed, decision logs
- `07-payment-links`: create (invoice, tickets), list, update and pause, send, QR, payments, image upload
- `08-wallet`: end user, balances, W2W transfer, payment request, card top-up, QR, bulk payout, operations
- `09-bank-accounts`: connections and accounts with freshness, balances, incoming transfers matched to orders, fresh-read request, transaction webhook endpoint
- `10-insurance`: ticket cancellation insurance sold with your payment (eligibility, quote, order, premium item, bind), insurance data on the checkout item (prefill, quote on the payment), premium collected outside Lunixi with policy request, cancel and refund, policy PDF, orders, reconciliation summary and CSV, reference codes, webhook endpoint
- `11-agent-guard`: agent mandate create / read / list, and a "start payment" MCP tool behind `withAgentGuard` (mount into your server)
- `express`: minimal Express integration server
- `nestjs`: provider/module/service/controller sample for NestJS applications

Before upgrading from 0.x, follow [the money-string migration](MIGRATION-1.0.md).

### Card rewards

See [Card rewards](docs/card-rewards.md) for signed balance queries, approved reward selections on direct or split payments, and allocation reporting.
