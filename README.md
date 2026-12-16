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
  { ...transfer, feeQuoteToken: quote.feeQuoteToken, otpChannel: 'SMS' },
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

### Basket

`payments.request` and `payments.collect` require `basketItems`: what the buyer
pays for, line by line. `qr.create` requires it on a `MERCHANT_DYNAMIC` QR (kept
with the QR and copied to the payment) and refuses it on the other QR types. An
item is the card basket item (`id`, `name`, `price`, `category1`, `itemType`,
optional `category2`, `productCategory`; a plain object or a card `BasketItem`)
plus optional wallet fields: `quantity` (decimal string, at most 3 fraction
digits), `unit` (`WalletBasketUnit`), `unitPrice`, `discountAmount`, `vatRate`,
`vatAmount`, `sku`, `barcode`, `description`, `imageUrl`, `productUrl` (https).
`price` is the line total in minor units, and the prices add up to `amount`;
shipping is an item too. With `unitPrice`, `price` = `unitPrice` × `quantity` −
`discountAmount`. At most 200 items. `orderDescription` (at most 140 characters)
is the order title on the buyer's approval screen, receipt and operation lists.

```js
const { WalletBasketUnit } = require('@lunixi/node-sdk');

await wallet.payments.request({
  buyerWalletNo, amount: '4990', currency: 'TRY', paymentPurpose: 'ORDER', orderRef,
  orderDescription: '2 items — Coffee, Shipping',
  basketItems: [
    { id: 'COFFEE-250', name: 'Filter Coffee 250 g', price: '3990', category1: 'Food', itemType: 'PHYSICAL', quantity: '2', unitPrice: '1995' },
    { id: 'SHIPPING', name: 'Shipping', price: '1000', category1: 'Shipping', itemType: 'VIRTUAL', unit: WalletBasketUnit.SERVICE },
  ],
}, `wallet-pay-${orderRef}`);
```

The client checks the fields, formats and total before sending. The gateway
answers a basket error with 400 and books nothing (`WalletBasketErrorCode`:
`REQUIRED`, `INVALID`, `TOTAL_MISMATCH`, `TOO_LARGE`). `payments.get` and
`operations.get` return the basket on `operation`: `basketItems` (each with
`lineNo`), `orderDescription`, `basketItemCount`, `basketDigest` (all `null`
without a basket); lists carry `orderDescription` and `basketItemCount`. The
`wallet.payment.*` webhooks carry the basket; above 32 KB only the summary with
`basketTruncated: true` (read the items with `payments.get`).

### Fee rules

Fee rules: quote with the customer (`endUserId`, and `rail` / `recipientType` / `merchantEndUserId` when the rule depends on them) and show the fee with its reason: `appliedRuleName` (the name you gave the rule in the panel, customer-facing), `resultKind` and the remaining free allowance (`allowance`: `unit`, `period`, `limit`, `remaining`). Send the quote's `feeQuoteToken` back when starting the operation: if the fee changed before the customer confirmed (a rule or schedule changed, the allowance was used, or the token is older than 10 minutes), the gateway refuses the start (400 `WALLET_VALIDATION` "… re-quote required", or `WALLET_INTEGRITY_INVALID` for an altered token) and no money moves. Quote again, show the new fee and ask the customer to confirm again with a new key; never retry silently. Operations carry `initiationChannel`, `feeRuleName` and `feeResultKind`.

Card spending quote (`operationType` `CARD_AUTH`): send the optional `merchantCode` (the merchant's 4-digit category code), `spendRegion` (`DOMESTIC`, `INTERNATIONAL`) and `cardEntryMode` (`CONTACTLESS`, `CHIP`, `ECOMMERCE`, `OTHER`) to get the fee a real card spend would be charged. A field you leave out counts as not provided with the spend: a fee rule that looks at it does not apply. With any other `operationType` the gateway refuses these fields (400 `WALLET_VALIDATION`). Values: `WalletFeeSpendRegion`, `WalletFeeCardEntryMode`.

Card top-up quote (`operationType` `TOPUP_CARD`): the card is charged the amount, and the fee and its tax come out of the money added to the wallet. When fee + tax is not less than the amount the quote carries `amountTooLow: true`, and starting that top-up is refused before the card is charged (422 `WALLET_TOPUP_AMOUNT_TOO_LOW`, `WalletFeeErrorCode.TOPUP_AMOUNT_TOO_LOW`): ask the customer for a higher amount. `amountTooLow` is `false` for every other movement; a gateway that does not send it yet means `false`.

```js
const { WalletFeeOperationType, WalletFeeRail, isWalletFeeRequoteRequired } = require('@lunixi/node-sdk');

const quote = await wallet.fees.quote({
  programId, operationType: WalletFeeOperationType.W2IBAN_WITHDRAW,
  currency: 'TRY', amount: '50000', endUserId, rail: WalletFeeRail.FAST,
});
// show quote.feeAmount + quote.taxTotal, quote.appliedRuleName, quote.allowance
try {
  await wallet.transfers.initiateW2Iban({ ...ibanTransfer, feeQuoteToken: quote.feeQuoteToken }, initKey);
} catch (error) {
  if (!isWalletFeeRequoteRequired(error.code, error.message)) throw error;
  // the fee changed: quote again, show the new fee, ask again (new key)
}

// what a card spend would cost (card spending only)
const cardQuote = await wallet.fees.quote({
  programId, operationType: WalletFeeOperationType.CARD_AUTH, currency: 'TRY', amount: '50000', endUserId,
  merchantCode: '5411', spendRegion: 'INTERNATIONAL', cardEntryMode: 'CONTACTLESS',
});
```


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
- `identity.analyzeSync()` / `identity.analyze()` send a replay-protection
  `requestNonce`; the SDK generates one per call when you give none (the server
  refuses a synchronous analysis without it, `identity.analysis.nonce_required`).
  A repeated attempt of the same call carries the same nonce and gets the stored
  result; a nonce reused with a different body is refused (`identity.analysis.nonce_reuse`).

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
  agent: { issuerId: 'agent.example' },                      // the publisher's agent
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
- Ed25519 signatures over `@method`, `@authority`, `@path`, `@query`,
  `@target-uri`, `@scheme`, `signature-agent` and `content-digest` can be
  verified. When the signature covers `content-digest`, forward the request's
  `Content-Digest` header as `httpSignature.contentDigest` and the digest of
  the body you received as `httpSignature.bodyDigest` (`contentDigest(body)`);
  the body itself is never sent. `bodyBound: true` in the answer says the body
  you received is the one the agent signed. Without it, the amount still comes
  from your own code and is checked against the mandate.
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
  `iterate()`, `revoke(id, { reason })`. A mandate that is not yours answers
  HTTP 404 and throws `ApiError` with code `identity.agent_mandate.not_found`.

#### Action scope and two-step reservation

A mandate can name what the agent may do (`actions`, codes of the action
catalog such as `transfer.fast` or your own `custom:<name>`), which tools it
may call (`tools`), on which host (`audience`), how much per time window
(`velocity`) and above which amount the user must confirm
(`confirmationAbove`). A mandate without these fields behaves as before.

With `reserve: true`, `agents.verify` holds the amount instead of debiting it.
Run your tool, then confirm the hold with `commitReservation`, or give it back
with `releaseReservation` when the tool failed or your own rule refused. A hold
that is neither confirmed nor released is given back when it expires.

```js
const { argumentsDigest, IDENTITY_AGENT_ACTIONS } = require('@lunixi/node-sdk');

const mandate = await client.identity.agentMandates.create({
  subject: { type: 'account', id: 'customer-001' },
  agent: { issuerId: 'agent.example' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
  validUntil: '2027-01-08T00:00:00Z',
  actions: [
    { code: 'transfer.fast', limits: { perTransactionMax: '25000', allowList: { recipientRefs: ['TR000000000000000000000001'] } } },
    { code: 'account.transactions_read', limits: { dataScope: { lookbackDays: 90 } } },
  ],
  tools: ['create_transfer', 'read_transactions'],
  velocity: [{ windowSeconds: 86400, maxAmount: '100000', maxCount: 10 }],
  confirmationAbove: '20000',
});

// Per tool call: bind the hold to the exact arguments.
const args = { amount: '12500', currency: 'TRY', recipient: 'TR000000000000000000000001' };
const digest = argumentsDigest(args);                       // "sha256:…"
const evidence = await client.identity.agents.verify({
  agentProof: { httpSignature }, surface: 'mcp', idempotencyKey: 'transfer-001-verify',
  mandateId: mandate.id, amount: args.amount, currency: args.currency, subjectRef: 'customer-001',
  action: 'transfer.fast', argumentsDigest: digest,
  context: { toolName: 'create_transfer', recipientRef: args.recipient },
  reserve: true, reserveTtlSeconds: 120,
});
const hold = evidence.mandateReservation;                   // { performed, outcome, reservationId, expiresAt, … }
// `performed` only says the mandate was asked: the amount is held when `outcome` is 'allowed'.
const held = hold?.performed === true && hold.outcome === 'allowed';

// Your own rule decides; the evidence never starts or stops a payment.
if (held && myRuleAllows(evidence)) {
  try {
    await createTransfer(args);
    await client.identity.agents.commitReservation(hold.reservationId,
      { amount: args.amount, argumentsDigest: digest, idempotencyKey: 'transfer-001-commit' });
  } catch (error) {
    await client.identity.agents.releaseReservation(hold.reservationId, { idempotencyKey: 'transfer-001-release' });
    throw error;
  }
} else if (held) {
  await client.identity.agents.releaseReservation(hold.reservationId, { idempotencyKey: 'transfer-001-release' });
}
```

- `reserve` and `consume` cannot be sent together; `reserveTtlSeconds`
  (10-900, default 300) only with `reserve: true`.
- `amount` is not needed with `mandateId` when `action` is given (an action
  that moves no money, such as `account.balance_read`). `context` also accepts
  `accountRef`, `lookbackDays` (0-3660), `instrumentRef` and `institutionRef`
  for actions limited by data scope or by an allow-list.
- `commitReservation` needs the same `amount` and `argumentsDigest` as the
  hold. A hold that can no longer be confirmed or released is an answer
  (`applied: false` with `outcome`: `reservation_expired`,
  `reservation_released`, `reservation_committed`, `amount_mismatch`,
  `arguments_mismatch`), not an error. A reservation that is not found answers
  HTTP 404 (`identity.agent_mandate.reservation_not_found`).
- `argumentsDigest(value)` is SHA-256 over canonical JSON (RFC 8785) of the
  value. Numbers must be whole and within ±9007199254740991 (`1.0` and `1`
  are the same number): pass amounts and decimals as strings, a fraction
  throws `ConfigurationError`.
- `IDENTITY_AGENT_ACTIONS` lists the 70 action codes of catalog version
  `IDENTITY_AGENT_ACTION_CATALOG_VERSION` (1), grouped by
  `IDENTITY_AGENT_ACTION_FAMILIES`. Codes outside the list are accepted; give
  their `attributes` (`nature`, `limitForms`, `risk`, `reversible`) in the
  mandate, otherwise the most cautious ones apply.

#### Request body bound to the signature

```js
const { contentDigest } = require('@lunixi/node-sdk');

// rawBody: the request body exactly as received (string or Buffer), before parsing.
const evidence = await client.identity.agents.verify({
  agentProof: { httpSignature: {
    signature, signatureInput, signatureAgent, method: 'POST', authority: 'shop.example.com', path: '/mcp',
    contentDigest: req.headers['content-digest'],          // the header, as received
    bodyDigest: contentDigest(rawBody),                    // "sha-256=:…:"
  } },
  surface: 'mcp',
  idempotencyKey: 'order-42-attempt-1',
});
// evidence.bodyBound: true when the agent's signature covers this exact body.
```

`contentDigest(body)` hashes a string as UTF-8 and bytes as they are
(`sha-256` by default, `sha-512` as a second argument); anything else throws
`ConfigurationError`. When the body does not match, `agent.reasonCodes` carries
one of `IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES`.

#### User confirmation with a passkey

A mandate can ask for the user's own confirmation (`actions[].requiresConfirmation`,
`confirmationAbove`). The user confirms with a passkey on your domain; Lunixi
verifies the assertion against the public key you registered.

```js
const { verifyConfirmationChallenge } = require('@lunixi/node-sdk');

// 1. Once per passkey: after the user created a passkey on your page, register its public key.
await client.identity.agentConfirmationKeys.register({
  subject: { type: 'account', id: 'customer-001' },
  credentialId,                     // the passkey's rawId, base64url
  publicKey,                        // its public JWK, e.g. { kty: 'EC', crv: 'P-256', x, y }
  algorithm: 'ES256',               // ES256 | RS256 | EdDSA
  rpId: 'shop.example.com',         // one of your registered domains
});

// 2. A hold that needs the user's confirmation: ask for a single-use challenge (5 minutes).
//    recipientDisplay is optional: the recipient as you show it, masked by you (at most 6 digits).
const answer = await client.identity.agents.createReservationConfirmationChallenge(reservationId,
  { recipientDisplay: 'TR** **** **** **** **** **26' });
if (!verifyConfirmationChallenge(answer) || answer.context.reservationId !== reservationId) throw new Error('unexpected challenge');
const { challengeId, challenge, statement } = answer;

// 3. Your page FIRST shows the statement exactly as returned, THEN runs the passkey prompt:
//    showStatement(statement)  // { action: 'transfer.fast', amount: '12500', currency: 'TRY', recipient: 'TR** … **26', agentPublisher: 'agent.example' }
//    navigator.credentials.get({ publicKey: { challenge: base64urlDecode(challenge), rpId: 'shop.example.com', userVerification: 'required' } })

// 4. Confirm the hold with the assertion BEFORE your tool runs. The hold stays open.
const agents = client.identity.agents;
const confirmed = await agents.confirmReservation(reservationId, {
  idempotencyKey: 'transfer-001-confirm',
  confirmation: {
    type: 'webauthn', challengeId,
    credentialId: assertion.rawId, clientDataJSON: assertion.clientDataJSON,
    authenticatorData: assertion.authenticatorData, signature: assertion.signature,   // base64url
  },
});
if (confirmed.outcome !== 'confirmed') {            // 'confirmation_invalid' (confirmed.confirmationReason), 'reservation_expired', …
  await agents.releaseReservation(reservationId, { idempotencyKey: 'transfer-001-release' });
  return;
}

// 5. Your tool, then commit (no assertion needed any more); release when the tool fails: the amount comes back.
try {
  await createTransfer(args);
} catch (error) {
  await agents.releaseReservation(reservationId, { idempotencyKey: 'transfer-001-release' });
  throw error;
}
await agents.commitReservation(reservationId, { amount: '12500', argumentsDigest: digest, idempotencyKey: 'transfer-001-commit' });
```

- The challenge is derived from the hold: `challenge = base64url(SHA-256(serverNonce
  bytes || contextDigest bytes))`, `contextDigest` = SHA-256 of the canonical
  JSON of `context` (mandate, hold, action, amount, currency, recipient hash,
  arguments digest, agent publisher, agent key, expiry).
  `verifyConfirmationChallenge(answer)` recomputes both and compares them in
  constant time; compare `context` with your own call as well. Show
  `statement` (`{ action, amount, currency, recipient?, agentPublisher }`)
  verbatim before the passkey prompt; `recipient` is present only when you
  sent `recipientDisplay` (not stored by Lunixi). `confirmReservation` answers `confirmed` (`userConfirmed: true`; a
  hold confirmed before answers `confirmed` with `applied: false`),
  `confirmation_invalid` with `confirmationReason`
  (`IDENTITY_AGENT_CONFIRMATION_REASON_CODES`), `reservation_expired`,
  `reservation_committed` or `reservation_released`; the hold stays open and
  can still be released. Every step answer (confirm, commit, release) carries
  `userConfirmed`.
- A commit of a hold that asks for confirmation and was not confirmed answers
  `confirmation_required` and the hold stays open; `commitReservation` also
  still accepts `confirmation` directly (verified at commit, after your tool
  ran). A one-step debit (`consume: true`) of such a mandate is refused with
  `confirmation_required`: hold, confirm, run your tool, then commit.
- `evidence.agent.mandate.userConfirmed` is true when the mandate itself was
  confirmed with a passkey when it was created.
- A mandate can be confirmed when it is created:
  `agentMandates.createConfirmationChallenge(body)` with the exact body you are
  about to send, then `agentMandates.create({ ...body, confirmation })`. A
  confirmation that is not accepted throws `ApiError` 400
  `identity.agent_mandate.confirmation_invalid` (`details.reason`) and no
  mandate is created. The mandate then reads `userConfirmation: { method:
  'passkey', confirmed: true, confirmedAt, credentialIdHash }`.
- `agentConfirmationKeys.list({ subject, status, limit, cursor })` (the customer
  id travels in the body, never in the URL) and `revoke(keyId)`. Lunixi does
  not check attestation; customer and credential ids are stored as keyed hashes.
- `agentMandates.listReservations(mandateId, { status, limit, cursor })` lists
  the holds of a mandate with their state.
- A mandate is granted to the publisher's agent (`agent.issuerId`);
  `agent.actorId` is not accepted on creation (refused before sending; the
  server refuses it too). Mandates created earlier with an actor still show
  `agent.actorId` and refuse a call that does not present that actor
  (`agent_mismatch`). After a customer's data is erased, a mandate's
  `subject.hash` is null and `subjectErasedAt` is set.

#### Passkey registration (`passkeyPublicKeyFromSpki`)

`passkeyPublicKeyFromSpki(spki, coseAlgorithm)`
turns what the browser returns at registration into the `publicKey` (public
JWK) and `algorithm` fields of `register`, with Node's `crypto` only:

```js
// Browser (your page): create the passkey on your domain, then send these four values to your server.
const credential = await navigator.credentials.create({ publicKey: {
  rp: { id: 'shop.example.com', name: 'Shop' },
  user: { id: userHandleBytes, name: 'customer-001', displayName: 'Customer' },
  challenge: registrationChallengeBytes,                               // your own single-use value
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }, { type: 'public-key', alg: -257 }],
  authenticatorSelection: { userVerification: 'required' },
} });
const body = {
  credentialId: base64url(credential.rawId),
  spki: base64url(credential.response.getPublicKey()),                 // DER SubjectPublicKeyInfo
  coseAlgorithm: credential.response.getPublicKeyAlgorithm(),          // -7, -8 or -257
};

// Server: check your own registration challenge and the user, then register.
const { passkeyPublicKeyFromSpki } = require('@lunixi/node-sdk');
await client.identity.agentConfirmationKeys.register({
  subject: { type: 'account', id: 'customer-001' },
  credentialId: body.credentialId,
  rpId: 'shop.example.com',
  ...passkeyPublicKeyFromSpki(body.spki, body.coseAlgorithm),         // { publicKey, algorithm }
});
```

- Accepted, as the identity service accepts them: COSE `-7` → `ES256` (EC
  P-256, `{ kty, crv, x, y }`), `-8` → `EdDSA` (Ed25519, `{ kty, crv, x }`),
  `-257` → `RS256` (RSA PKCS#1 v1.5 of at least 2048 bits and members of at
  most 700 characters, about 4096 bits, `{ kty, n, e }`). List only these in
  `pubKeyCredParams`. `spki` is a base64url string or bytes (`Buffer`,
  `Uint8Array`, `ArrayBuffer`).
- Another algorithm, a key that does not match it (P-384, Ed448, RSA-PSS,
  RSA under 2048 bits), input that is not a DER SubjectPublicKeyInfo and
  private key material (a `KeyObject`, PEM or PKCS#8) throw
  `ConfigurationError`; the message never contains key bytes.
- The helper does not parse the CBOR `attestationObject` (no CBOR decoder in
  the SDK) and checks no attestation: Lunixi does not verify attestation.
  Use `getPublicKey()` / `getPublicKeyAlgorithm()` (WebAuthn Level 2; when a
  browser returns null from `getPublicKey()`, the key is in the attestation
  object and must be extracted with a CBOR library of your choice).
- `rpId` must be one of your registered domains; an assertion is later
  accepted only from an `https` origin on `rpId` or one of its subdomains that
  is also one of your registered origins, never cross-origin.

#### Integrity, binding on commit and transaction receipts

A mandate can ask that the agent's signature covers the request body: then
the mandate is neither debited nor held for an agent call whose body is not
bound to the signature (`bodyBound` not true; mandate reason `body_not_bound`).
`requireBodyBound` on an action overrides the mandate's value.

```js
await client.identity.agentMandates.create({
  subject: { type: 'account', id: 'customer-001' },
  agent: { issuerId: 'agent.example' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
  validUntil: '2027-01-08T00:00:00Z',
  integrity: { requireBodyBound: true },
  actions: [{ code: 'transfer.fast' }, { code: 'account.balance_read', requireBodyBound: false }],
});

// Commit: what you send is compared with the hold the user confirmed.
const step = await client.identity.agents.commitReservation(reservationId, {
  amount: '12500', argumentsDigest: digest, idempotencyKey: 'transfer-001-commit',
  currency: 'TRY', action: 'transfer.fast', recipientRef: 'beneficiary-42', agentKeyId: 'agent-key-2026-01',
});
// step.outcome: 'committed', or 'currency_mismatch' | 'action_mismatch' | 'recipient_mismatch' | 'agent_key_mismatch' (hold stays open)

const receipt = await client.identity.agents.getReservationReceipt(reservationId);
// { reservationId, mandateId, receipt, receiptDigest, signingAlg, verifiable, receiptJws?, signingKid?, createdAt, subjectErasedAt? }
```

- `integrity.requireBodyBound` is a required boolean inside `integrity`;
  `actions[].requireBodyBound` a boolean. The mandate shows `integrity` only
  when it was created with it.
- Commit binding fields are optional and checked only when sent;
  `recipientRef` is hashed by the server and never stored.
- The policy `strict` (panel recommendation and the guard's ready preset)
  denies a money movement or commitment by a verified agent whose signature
  does not cover the body (`body_not_bound`); `balanced` does not.
- The receipt holds the agent verification (verification id, publisher, key,
  `bodyBound`, signature digest), the hold, the user's confirmation (credential
  id hash, challenge, context and statement digests) and the commit time,
  never a raw signature, recipient or credential. `receiptDigest` is the
  SHA-256 (hex) of its canonical JSON; `receiptJws` comes back only when
  `verifiable` is true. A hold that is not found throws `ApiError` 404
  `identity.agent_mandate.reservation_not_found`; one without a receipt
  (not committed) 404 `identity.agent_mandate.receipt_not_found`.

#### Agent policy and verification records

If you chose an agent policy in the panel (`strict`, `balanced` or `observe`),
`agents.verify` answers `recommendation`: `{ decision: 'allow' | 'deny' |
'require_confirmation', reasonCodes, policy, policyVersion }` (under `observe`
the decision is always `allow` and `wouldDecide` says what `strict` would
recommend). It is advice about this agent call: it never starts or stops a
payment, it is not a fraud decision, and Lunixi does not act on it (a hold made
by the call stays held until you commit or release it). Your own rule decides.

```js
const { policy } = await client.identity.agents.getPolicy();      // null when none was chosen; read only
const page = await client.identity.agents.listVerifications({ recommendation: 'deny', createdFrom: '2026-12-01T00:00:00Z', limit: 50 });
const record = await client.identity.agents.getVerification(page.items[0].verificationId);
```

`listVerifications` filters: `classification`, `mandateId`, `action`,
`recommendation`, `sessionId`, `createdFrom`, `createdTo` (inclusive), `limit`
(1-100), `cursor`. A record holds ids, the classification, reason codes and the
mandate, hold and recommendation outcomes, never signature headers or customer
references. A record that is not yours throws `ApiError` 404
`identity.agent_verification.not_found`.

#### Agent sessions

An agent can log in to your site with the customer's mandate instead of the
customer's password. `agents.openSession` verifies the agent's signature of
its login request, debits one `auth.login` from the mandate and opens a
short-lived session bound to the mandate, the customer and the agent
(publisher and signing key). The mandate must be of action catalog version 2
and allow `auth.login` (`auth.token_refresh` for refresh); mandates created
before version 2 answer `catalog_version_unsupported`. At most 10 sessions are
open per mandate (`session_limit`). Whether to let the agent in is your
decision: the answer is evidence.

```js
// 1. Login: the agent signed its request to your login endpoint.
const opening = await client.identity.agents.openSession({
  agentProof: { httpSignature: { signature, signatureInput, signatureAgent, method: 'POST', authority: 'shop.example.com', path: '/agent/login' } },
  surface: 'api',
  mandateId: '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6',   // a mandate that allows auth.login
  subjectRef: 'customer-42',
  idempotencyKey: 'login-customer-42-0001',
  ttlSeconds: 900,                // 60-86400, never past the mandate's validity
  idleTimeoutSeconds: 300,        // 60-3600
});
if (opening.session.opened !== true) {
  return refuseLogin(opening.session.reason);   // session_limit, catalog_version_unsupported, agent_not_verified, …
}
// The token (ags_…) is returned ONCE. It stays on the server side: keep the
// session in your server-side store and hand the token to the agent only in the
// body of your login response. Never log it, never put it in a URL.
await sessionStore.save('customer-42', { sessionId: opening.session.id, expiresAt: opening.session.expiresAt });
respondToAgent({ sessionToken: opening.session.token, expiresAt: opening.session.expiresAt });

// 2. Every agent call: the agent presents the token; verify it with the call's signature.
const evidence = await client.identity.agents.verify({
  agentProof: { httpSignature: callSignature },
  surface: 'api',
  idempotencyKey: 'balance-customer-42-0007',
  mandateId: '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6',
  subjectRef: 'customer-42',
  action: 'account.balance_read',
  consume: true,
  sessionToken: presentedToken,
});
if (evidence.session?.status !== 'active' || evidence.session.binding !== 'matched') {
  return refuseCall();   // ended, expired, not_found, or another agent holds the token
}
// (Without a mandate check: agents.introspectSession({ sessionToken, agentProof }) answers the same session state.)

// 3. Logout.
await client.identity.agents.endSession(opening.session.id, { endReason: 'logout' });
```

- `introspectSession({ sessionToken, agentProof? })` answers `session: {
  status: 'active' | 'ended' | 'expired' | 'not_found', id, mandateId,
  expiresAt, idleExpiresAt, endReason?, binding? }`. `binding` (`matched`,
  `issuer_mismatch`, `key_mismatch`, `proof_failed`, `proof_missing`) is
  present only with `agentProof`. An unknown token and another merchant's
  token both answer `not_found`. A valid use renews the idle timeout.
- `verify` with `sessionToken` neither debits nor holds the mandate unless the
  session is active and was opened by the agent that signed the call
  (`skippedReason` `session_not_active` / `session_binding_mismatch`).
- `refreshSession(sessionId, { idempotencyKey, ttlSeconds? })` extends an
  active session (the token does not change); `refreshed: false` with `reason`
  is an answer, not an error. `endSession(sessionId, { endReason? })` is
  idempotent (`ended: false` when already over); `endReason` is `logout`
  (default) or `ended_by_merchant`. Revoking the mandate ends its sessions.
- `agentMandates.listSessions(mandateId, { status?, limit?, cursor? })` lists
  the sessions of a mandate, newest first; a session view never carries the
  token. A session that is not found throws `ApiError` 404
  `identity.agent_session.not_found`.
- A malformed `sessionToken` is refused before sending with a
  `ConfigurationError` naming the field, never the value.

Constants: `IDENTITY_AGENT_SESSION_STATUSES`,
`IDENTITY_AGENT_SESSION_LOOKUP_STATUSES`, `IDENTITY_AGENT_SESSION_END_REASONS`,
`IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS`,
`IDENTITY_AGENT_SESSION_BINDINGS`; the `auth` family (`auth.login`,
`auth.token_refresh`, `auth.logout`, `auth.signup`, `auth.password_reset`,
`auth.session_list`) and the nature `access` are in action catalog version 2
(`IDENTITY_AGENT_ACTION_CATALOG_VERSION`).

#### One customer's mandates (`agentMandates.search`)

`agentMandates.search({ subjectRef, status?, issuerId?, limit?, cursor? })`
lists every mandate one customer granted (delegated mandates of the same
customer included), newest first, in the same page shape as `list`. The
customer id travels in the request body, never in a URL, and Lunixi does not
store it; mandates of an erased customer are not matched.

```js
let page = await client.identity.agentMandates.search({ subjectRef: 'customer-001', status: 'active', limit: 50 });
while (true) {
  for (const mandate of page.items) show(mandate.id, mandate.agent.issuerId, mandate.validUntil);
  if (!page.hasMore) break;
  page = await client.identity.agentMandates.search({ subjectRef: 'customer-001', status: 'active', limit: 50, cursor: page.nextCursor });
}
```

#### Revoking all mandates and the emergency stop

`agentMandates.revokeAll` revokes every mandate of one customer (`subjectRef`,
your customer id, hashed by the server and never stored) or of one agent
publisher (`issuerId`); send exactly one. Each mandate is revoked like a single
`revoke`: its open holds are released (`releaseReason: 'mandate_revoked'`), its
agent sessions end and its delegated mandates are revoked too. One call handles
at most 500 mandates: repeat the same request while `hasMore` is true.

```js
let result;
do {
  result = await client.identity.agentMandates.revokeAll({ issuerId: 'agent.example', reason: 'publisher_incident' });
} while (result.hasMore);
// { selector: 'issuer', mandatesRevoked, alreadyRevoked, reservationsReleased, sessionsEnded, processed, hasMore, batchLimit }
```

The emergency stop suspends every agent operation of your account at once:

```js
await client.identity.agents.setEmergencyStop({ suspended: true, reason: 'suspected agent abuse' });
const stop = await client.identity.agents.getEmergencyStop();
// { suspended: true, version, changedBy, changedAt, reason, history: [...] }
await client.identity.agents.setEmergencyStop({ suspended: false });
```

- While it is on, no agent debit, hold, confirmation, commit, session open or
  session refresh happens: the reason is `agent_operations_suspended` (mandate
  reason, hold step outcome, `skippedReason` of `verify`). If you chose an agent
  policy, every preset recommends `deny` with that code alone.
- What keeps working: `verify` still returns evidence about who the agent is;
  ending sessions, revoking mandates and releasing holds.
- `reason` (at most 256 characters) is required when turning the stop on and
  refused before sending otherwise. Setting the current state again changes
  nothing (`changed: false`).

#### Delegation chain

A mandate created with `delegation: { allowed: true, maxDepth }` lets its agent
hand part of it to another publisher's agent. You call
`agentMandates.createDelegation` on behalf of the delegating agent:

```js
const parent = await client.identity.agentMandates.create({
  subject: { type: 'account', id: 'customer-001' },
  agent: { issuerId: 'agent.example' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
  validUntil: '2027-01-08T00:00:00Z',
  delegation: { allowed: true, maxDepth: 1 },
});

const child = await client.identity.agentMandates.createDelegation(parent.id, {
  subject: { type: 'account', id: 'customer-001' },
  agent: { issuerId: 'booking-helper.example' },
  limits: { perTransactionMax: '10000', totalMax: '30000', currency: 'TRY' },
  validUntil: '2026-12-31T00:00:00Z',
  agentProof: { httpSignature },          // the DELEGATING agent's signature, forwarded as for verify
  idempotencyKey: 'delegate-0001',
});
const chain = await client.identity.agentMandates.getChain(child.id);
// { mandateId, depth: 1, ancestors: [{ id, depth: 0, status, agentIssuerId, ... }], children: [], childrenHasMore }
const children = await client.identity.agentMandates.list({ parentMandateId: parent.id });
```

Rules (checked by the server; `delegation` and the required fields also before sending):

- `maxDepth` is 1-3 and required with `allowed: true` (not sent with `false`);
  it is the deepest the chain may go, the root being depth 0.
- The delegating agent's proof is verified like `verify` (replay-protected)
  and must be the parent's publisher; the child's publisher (`agent.issuerId`)
  must be another publisher, registered and active at your account.
- The child fits inside the parent: same customer and currency, a subset of
  the scope, every limit at most the parent's, validity inside the parent's.
  What you leave out is inherited; `confirmation` is not accepted.
- Every use of the child also counts against every ancestor; revoking a
  mandate revokes its delegated mandates.
- A broken rule throws `ApiError` 400 `identity.agent_mandate.delegation_refused`
  with `details.field` and `details.reason`
  (`IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS`). The same `idempotencyKey` and
  body return the first child (`replayed: true`).

A refusal by an ancestor names it in `refusedByMandateId`; new reasons are
`parent_not_active` (an ancestor is revoked, expired, exhausted or not yet
valid) and `issuer_inactive` (the publisher of the mandate or of an ancestor is
inactive at your account).

#### No-money mandates

A mandate for actions that carry no amount (data reads, access, settings) can
leave out the money limits:

```js
await client.identity.agentMandates.create({
  subject: { type: 'account', id: 'customer-001' },
  agent: { issuerId: 'agent.example' },
  limits: { maxCount: 100 },                 // or no limits at all
  actions: [{ code: 'account.balance_read' }, { code: 'account.transactions_read' }],
  validUntil: '2027-01-08T00:00:00Z',
});
```

`actions` must then list catalog actions only (no `custom:` code) and
`confirmationAbove` / `velocity[].maxAmount` cannot be given; the server
decides whether each action carries no amount. Such a mandate refuses every
use with an amount (`amount_not_allowed`) and reads back
`limits.perTransactionMax`, `totalMax` and `currency` as `null`.

#### Agent history and trust layers

`verify` can add two answer blocks with `include`:

```js
const evidence = await client.identity.agents.verify({ ...request, include: ['trust', 'agentHistory'] });
// evidence.trust: { publisher: 'verified' | 'unverified' | 'failed', session: { status, binding? }, bodyBound, userConfirmed,
//                   history: { firstSeenAt, verifications30d, failedProofs30d } | null }
// evidence.agentHistory: { issuerId, firstSeenAt, lastSeenAt, last24h: { verifications, failedProofs }, last30d, windowCapped } | null
const detail = await client.identity.agents.getIssuerHistory('agent.example', { keyId: 'agent-key-2026-01' });
// + mandateRefusals, invalidConfirmations, sessionsEnded (by reason, last 24 hours and 30 days), computedAt
```

- Verified is not the same as trusted: `publisher: 'verified'` says the
  publisher's signature checked out, nothing more. Each layer is a separate
  fact and they are never combined into a score or a verdict.
- History is facts, not a score: counts and timestamps at your account (the
  current call excluded), at most the newest 10,000 verifications of 30 days
  (`windowCapped`). No customer data. A publisher not registered for your
  account throws `ApiError` 404 `identity.agent_history.issuer_not_found`.
- Without `include` the answer is unchanged.

#### Agent endpoint domains and the publisher directory

The host names of your MCP / API servers are accepted as the `@authority` of an
agent signature, besides the origins of your identity SDK keys:

```js
await client.identity.agents.addEndpointDomain({ domain: 'mcp.shop.example' });   // { added, domain: { id, domain, ... } }
const { items, maxItems } = await client.identity.agents.listEndpointDomains();
await client.identity.agents.removeEndpointDomain(items[0].id);
```

A domain is a host name with an optional port; no scheme, path, wildcard or IP
address (refused before sending). At most 50 per account (409
`identity.agent_endpoint_domain.limit_reached`); adding a registered domain
answers `added: false`. Passkey origins are not affected.

Lunixi keeps a shared directory of known agent publishers. Enabling an entry
registers that publisher for your account without manual setup:

```js
const directory = await client.identity.agents.listPublisherDirectory();
// items: [{ directoryId, displayName, issuerId, signatureAgent, keyDirectoryUrl, status: 'listed' | 'suspended', enabled, ... }]
await client.identity.agents.enablePublisherDirectoryEntry('example-agent');    // { changed, entry }
await client.identity.agents.disablePublisherDirectoryEntry('example-agent');   // { changed, directoryId }
```

Enabling a suspended entry throws 409
`identity.agent_publisher_directory.entry_suspended`; a publisher you
registered manually 409 `identity.agent_publisher_directory.issuer_conflict`.
A suspended entry makes the publisher inactive for every account that enabled
it (mandates then refuse with `issuer_inactive`).

#### Agent guard (`guardAgentTool`)

`guardAgentTool(handler, options)` puts verification, the mandate hold and a
policy in front of a tool handler of your MCP server (or an API operation),
without depending on an MCP library:

```js
const { guardAgentTool, extendAgentToolMapping, walletTransferToolMapping } = require('@lunixi/node-sdk');

const sendMoney = guardAgentTool(async (args, callContext, guard) => {
  return client.wallet.transfers.initiateW2W(args, guard.idempotencyKey);  // runs only when allowed
}, {
  identity: client,
  mapping: extendAgentToolMapping(walletTransferToolMapping, {
    toolName: 'send_money',
    subjectRef: (args, callContext) => callContext.customerId,              // from your own session
    mandateId: (args, callContext) => callContext.mandateId,
  }),
  policy: 'strict',                                                         // required: strict | balanced | observe | (ctx) => decision
  requestId: (callContext, args) => `${callContext.customerId}:${args.transferReference}`,
});
// In your MCP server: sendMoney(args, { request, customerId, mandateId })
```

Per call: the arguments are read through the mapping → `agents.verify` with
`reserve: true`, the `action`, `argumentsDigest(args)` and a deterministic
idempotency key → the policy → on deny the hold is released and the call is
refused; on allow the handler runs, then the hold is committed with the same
amount and digest; if the handler throws, the hold is released and the error
is rethrown unchanged.

- **Tool mappings** describe the tool: `action` (`IDENTITY_AGENT_ACTIONS` or
  `custom:<name>`), `kind` (stated by you: `money_movement`, `commitment`,
  `setting_change`, `data_read`) and where to read `amount`, `currency`,
  `recipientRef`, `accountRef`, `instrumentRef`, `institutionRef`,
  `lookbackDays`, `subjectRef` and `mandateId` (a dotted path or a function
  `(args, callContext) => value`). `amountFormat: 'decimal'` converts a decimal
  string exactly with the currency's exponent (`"125.50"` TRY → `"12550"`);
  a fraction the currency cannot hold, a JSON number or zero refuses the call
  with `arguments_invalid` (the error names the field, never the value).
- **Ready mappings** (argument names of the SDK method): `paymentToolMapping`
  (`payments.createIntent`), `walletPaymentToolMapping` (`wallet.payments.request`),
  `walletTransferToolMapping` (`wallet.transfers.initiateW2W`),
  `walletIbanPayoutToolMapping` (`wallet.transfers.initiateW2Iban`),
  `walletTopUpToolMapping` (`wallet.topups.startCard`), `refundToolMapping`
  (`payments.refund`; your tool also carries `currency`). **Templates** for
  banking tools, where you give your own argument names:
  `bankTransferToolTemplate`, `cardSettingToolTemplate`, `loanToolTemplate`,
  `investmentOrderToolTemplate`, `accountReadToolTemplate`. Your own:
  `defineAgentToolMapping`, `extendAgentToolMapping`.
- **Policies.** There is no default; a guard without `policy` is not created.
  `strict`: deny an agent that is not verified, a missing or not-found
  mandate, a mandate that does not cover the call (any limit, scope or
  velocity reason code), a hold that was not made, and a money movement or
  commitment by a verified agent whose signature does not cover the body
  (`bodyBound: false` → `body_not_bound`, as the server's strict table); require confirmation
  when the mandate asks for it; otherwise allow. `balanced`: as strict for
  `money_movement`, `commitment` and `setting_change` (without the body rule
  below); for `data_read` a
  verified agent without a mandate is allowed, an agent whose proof failed
  or that sent no proof is denied (a named mandate still applies). A catalog
  action of a more cautious nature than the kind you stated is treated as
  that nature. `observe`: always allow and report what strict would have
  decided (`observed` in the audit event). Policies are plain functions
  (`strictAgentPolicy`, `balancedAgentPolicy`, `observeAgentPolicy`): wrap one
  to tighten it.
- **Confirmation.** On `require_confirmation`, `onConfirmationRequired(ctx)` is
  called with `ctx.reservationId`: ask
  `client.identity.agents.createReservationConfirmationChallenge(ctx.reservationId)`,
  have your user confirm with their passkey, and return the assertion (or
  null to refuse). The guard sends it with `agents.confirmReservation`
  **before** the handler runs; the handler runs only when the answer is
  `confirmed` (`guard.confirmed: true`). The hold is then committed without an
  assertion after the handler succeeded, or released when it throws (the amount
  comes back). `confirmation_invalid` refuses the call with
  `require_confirmation`; a confirm that cannot be completed after the retries
  (`commitAttempts`) refuses it with `deny` / `confirmation_unsettled`; in both
  cases the hold is released. Without a hook, without a confirmation, or when
  no hold was made (no mandate), the hold is released and the call is refused
  with `confirmation_required`. Audit events `confirmed` / `confirm_failed`
  report the step.
- **Recommendation.** `ctx.recommendation` gives your own policy the server's
  recommendation (read only; null when you chose no agent policy in the
  panel). The ready policies decide by their own tables.
- **Request body.** `streamableHttpProofExtractor({ rawBody: (callContext) =>
  rawBody })` forwards the request's `Content-Digest` header and the digest of
  the raw body, so a signature that covers the body can be checked.
- **Arguments = signed arguments.** With the raw body (above) and an answer
  with `bodyBound: true`, the guard parses `params.arguments` from those exact
  bytes and compares their `argumentsDigest` with the arguments your handler
  is about to receive; a difference (for example defaults your framework
  added) refuses the call before the policy runs (`arguments_body_mismatch`).
  The handle, the policy context and the decision event carry
  `argumentsBodyCheck: 'matched' | 'mismatch' | 'not_available'`. The body
  and the arguments are never logged.
- **`requireBodyBound`.** `true` refuses, before the policy, every call whose
  answer does not say `bodyBound: true` (`body_not_bound`; stdio calls too);
  `'auto'` does so only under the `strict` preset for a money movement or
  commitment; `false` or not given: as before. The hold is released.
- **`confirmationChallenge`.** `true` or `{ recipientDisplay: (callContext,
  args) => maskedRecipient }`: the guard fetches the hold's challenge,
  checks it (`verifyConfirmationChallenge` and its context against this call;
  otherwise `confirmation_challenge_mismatch`, `confirmation_unsettled` when it
  cannot be fetched) and calls `onConfirmationRequired` with `ctx.challenge`
  and `ctx.statement`. Your page must show the statement verbatim before the
  passkey prompt:

  ```js
  const tool = guardAgentTool(handler, {
    identity: client, mapping, policy: 'strict', requestId, requireBodyBound: 'auto',
    extractProof: streamableHttpProofExtractor({ rawBody: (callContext) => callContext.rawBody }),
    confirmationChallenge: { recipientDisplay: (callContext) => callContext.maskedRecipient },
    onConfirmationRequired: async (ctx) => {
      await showStatement(ctx.statement);                       // first, verbatim
      const assertion = await askUserForPasskey(ctx.challenge.challenge);
      return assertion ? { type: 'webauthn', challengeId: ctx.challenge.challengeId, ...assertion } : null;
    },
  });
  ```
- **Server controls.** A verify answer that says your emergency stop is on
  (`agent_operations_suspended`), the publisher of the mandate (or of an
  ancestor) is inactive (`issuer_inactive`) or an ancestor of a delegated
  mandate is not active (`parent_not_active`) refuses the call before any
  policy, your own and `observe` included, with that exact reason first
  (`AgentGuardReasonCode.AGENT_OPERATIONS_SUSPENDED`, `ISSUER_INACTIVE`,
  `PARENT_NOT_ACTIVE`). The answer was received, so `failOpenFor` never
  applies. A data read without a mandate learns about the emergency stop only
  through the panel policy's recommendation code.
- **`include`.** `['trust']`, `['agentHistory']` or both: sent with the
  verification; your policy then reads `ctx.trust` / `ctx.agentHistory` (null
  when the answer has none) and the decision event carries the history counts
  only (`agentHistory: { last24h, last30d }`). Not given: as before.
- **Mappings without an amount.** A mapping with no `amount` reader (the card
  setting and account read templates, or your own) sends no amount and no
  currency to `verify` and `commitReservation`, so it works with a no-money
  mandate.
- **Failures.** Verification unavailable (network, timeout, 5xx, 429, or an
  error raised before the request reached Lunixi): fail closed
  (`verify_unavailable`); `failOpenFor: ['data_read']` is the only
  opt-in. A rejected request is `verify_rejected`. When the commit fails after
  the handler succeeded, the handler's result is returned and never re-run;
  the commit is retried with the same key (`commitAttempts`, default 3, only
  for transient errors) and then reported as `commit_failed`. A release that
  fails is reported as `release_failed` and never hides the original outcome;
  an open hold is given back when it expires (`reserveTtlSeconds`).
- **Idempotency.** `requestId(callContext, args)` must be the same for a retry
  of the same call. Keys come from the tool name, the request id and the
  arguments digest (`agentGuardCallKeys`); reuse `guard.idempotencyKey` for
  what your tool starts.
- **The handler's `guard` argument.** `handler(args, callContext, guard)`
  receives a frozen `guard = { idempotencyKey, verification, call,
  reasonCodes, confirmed, reservationId, verificationId, mandateId, session }`.
  `reservationId` is the hold this call commits after your handler succeeded
  (null when nothing is held: no mandate, failed open, or a hold that is no
  longer open on a retry); `verificationId` is the verify answer's id (null
  when failed open); `mandateId` the mandate the mapping named (or null);
  `session` is `{ presented, status, binding }` with the `session` option,
  never the token, else null. Store `reservationId` with your own record of
  the operation: `client.identity.agents.getReservationReceipt(reservationId)`
  returns the signed receipt of the committed hold in a dispute. The guard
  never wraps or changes your handler's return value; the same ids are in the
  `onAudit` events (`callKey`, `verificationId`, `reservationId`), and
  `createAgentGate` handles carry them as `handle.reservation.reservationId`,
  `handle.verification?.verificationId`, `handle.call?.mandateId` and
  `handle.session`. Handlers that take two arguments are not affected.

  ```js
  const sendMoney = guardAgentTool(async (args, callContext, guard) => {
    const transfer = await ledger.transfer(args, guard.idempotencyKey);
    await records.save({ transferId: transfer.id, reservationId: guard.reservationId, mandateId: guard.mandateId });
    return transfer;
  }, options);
  ```
- **Audit.** `onAudit(event)` receives `decision`, `confirmed`, `confirm_failed`, `committed`, `commit_failed`,
  `released` and `release_failed` events with ids, the decision, reason codes
  and timings, never argument values, references or signature headers.
- **Core.** `createAgentGate(options).begin(args, callContext)` performs the
  verify, hold and policy steps and returns a handle with `commit()` and
  `release(cause)`, for frameworks the wrapper does not fit.
- **stdio:** no HTTP headers, so `stdioProofExtractor()` sends no proof, the
  agent cannot be verified and nothing is held; strict and balanced deny.
- **Agent sessions.** `session: { token: (callContext, args) => string |
  undefined, required?: boolean }` sends the token the agent presented as
  `sessionToken` in the same `agents.verify` call (no separate
  introspection). Checked in this order, before the policy runs and before
  anything is held: `required` and no token → `session_missing` (nothing is
  verified); a token that is not well formed → `session_not_active` (it is not
  sent); `session.status` not `active` → `session_not_active`;
  `session.binding` not `matched` → `session_binding_mismatch` (also when the
  server skipped the hold for a session of another mandate). With a token in
  play `failOpenFor` does not apply. Policies see `ctx.session`, the handle
  carries `session: { presented, status, binding }`; the token never appears
  in audit events or errors. Without the option the guard behaves exactly as
  before.

  ```js
  const tool = guardAgentTool(handler, {
    identity: client, mapping, policy: 'strict', requestId,
    session: { token: (callContext) => callContext.request.headers['lunixi-agent-session'], required: true },
  });
  ```

`withAgentGuard` (version 1) keeps working unchanged but is deprecated: it
can debit the mandate before your rule runs (`consume: true`), and a later
deny or a failing tool does not give the amount back. Use `guardAgentTool`.

See `samples/11-agent-guard` and [the Turkish guide](docs/agent-guard.tr.md).

If you run your own wallet and want your users' AI agents to log in and act in
it, [`samples/12-agent-wallet-kit`](samples/12-agent-wallet-kit/README.md) puts
the pieces together with the SDK only: the consent step (mandate with a
passkey), the agent login (`openSession`), guarded wallet tools, the user's
"my agents" page, the emergency stop and the receipt for a dispute. The
wallet in it is the sample's own; it does not use `client.wallet`.

#### Agent MCP gate (`lunixi-agent-gate`)

`guardAgentTool` guards the tool handlers you write. When the MCP server is
not yours (for example a payment provider's MCP server), run the agent gate
in front of it: a small proxy that checks every tool call before it reaches
that server.

```
agent ──HTTPS──▶ your TLS endpoint ──▶ lunixi-agent-gate ──▶ upstream MCP server (HTTP or stdio)
                                              │
                                              └──▶ Lunixi: agents.verify (hold) → commit / release
```

```sh
lunixi-agent-gate --check --config agent-gate.json   # validate, print the tool table, do not start
LUNIXI_KEY_ID=… LUNIXI_PRIVATE_KEY_PATH=… PAYMENT_MCP_AUTHORIZATION=… \
  lunixi-agent-gate --config agent-gate.json
```

An example configuration for an external payment MCP server is in
`src/agent-mcp-gate/examples/payment-mcp-gate.json`; its tool names
(`create_payment`, `create_refund`, `get_balance`) and argument names are
placeholders: take the real ones from your provider's current documentation.

Per `tools/call`: the tool's mapping → `createAgentGate().begin()` with the
incoming request's signature headers, method and path and the configured
`publicAuthority` → refused: answered with a tool result `isError: true`
carrying `_meta["com.lunixi/agent-gate"] = { outcome, reasonCodes }`, never
forwarded, the hold released → allowed: the original call is forwarded; a
successful result commits the hold, a JSON-RPC error, a result with
`isError: true` or a 4xx from the upstream releases it; a timeout, a broken
connection or a 5xx after forwarding is an **unknown outcome**: the hold is
neither committed nor released (it expires), the call is not retried, the
agent gets JSON-RPC error `-32603` with `data.reasonCodes: ["outcome_unknown"]`
and the log line is `tool_call_outcome_unknown`.

| Field | Meaning |
|---|---|
| `listen` | `{ host: "127.0.0.1", port, path: "/mcp" }`; `port` required. |
| `publicAuthority` | Required. The host (and port) agents address and sign; a list when there are several. |
| `trustedProxy` | `{ addresses: [ip…], hostHeader: "x-forwarded-host" }`. Only then is a forwarded host used (when it is one of `publicAuthority`). |
| `allowedOrigins` | Origins allowed in an `Origin` header; any other is answered 403. |
| `upstream` | `{ type: "http", url, headers: { name: { fromEnv: "VAR" } } }` or `{ type: "stdio", command, args, cwd, env: { NAME: { fromEnv: "VAR" } }, inheritEnv, stderr }`. Values are never written in the file. Plain `http://` only to this machine (or `allowPlainHttp: true`). |
| `policy` | Required: `strict`, `balanced`, `observe` (a function in a `.js` configuration). |
| `tools` | Required. Tool name → mapping (`action`, `kind`, `amount`, `amountFormat`, `currency`, `recipientRef`, `accountRef`, `instrumentRef`, `institutionRef`, `lookbackDays`, `productContext`; argument paths). Unlisted tools are refused. A tool passes without a mandate only with `kind: "data_read"` and a policy that allows it (`balanced`: a verified agent). |
| `customer` | Where `subjectRef` and `mandateId` come from: `{ header }`, `{ argument }`, `{ meta }` (a `_meta` key), a list (first found wins). Default headers `lunixi-subject-ref`, `lunixi-mandate-id`. |
| `requestId` | `{ header }`, `{ argument }` or `{ meta }`: the same value for a retry of the same call. Without it: session id + JSON-RPC id when the client has a session, otherwise a fresh value per call (a retry is then a new call with a new hold). |
| `failOpenFor` | `[]` or `["data_read"]`. |
| `reserveTtlSeconds` | 10–900 (server default 300); must cover `timeouts.toolCallMs` + `timeouts.verifyMs`. |
| `filterToolsList` | Default `true`: `tools/list` shows mapped tools only. |
| `session` | `{ header: "lunixi-agent-session", required: false }`: the agent session token is read from that header and sent as `sessionToken` with the call's verification. See **Agent session** below. |
| `requireBodyBound` | `true`: refuse every tool call whose verification does not say `bodyBound: true` (`body_not_bound`); `"auto"`: only under `strict` for money movements and commitments. Not given: as before. The gate always sends the body digest, and with `bodyBound: true` checks that the forwarded arguments are the signed ones (`argumentsBodyCheck` in the log line). |
| `forwardRequestHeaders`, `forwardResponseHeaders` | Extra header names passed through (default: MCP headers only; the agent's `Authorization`, cookies and signature headers are not forwarded). |
| `timeouts` | `headersMs`, `requestMs`, `keepAliveMs` (agent side), `upstreamHeadersMs`, `toolCallMs`, `verifyMs`, `shutdownMs`. |
| `limits` | `maxBodyBytes` (1 MiB), `maxHeaderBytes` (16 KiB), `maxResultBytes` (8 MiB, buffered tool results and events). |

- **Customer and mandate** values come from the agent. They are inputs to
  verification, not facts: the gate sends only the signature headers and the
  request's method, authority, path and query for verification, so these
  headers and `_meta` fields are **not covered by the agent's signature** (a
  signature that also covers them is reported as failed). The mandate check on
  the server ties the mandate to the verified agent.
- **Request body**: when the agent's request carries a `Content-Digest`
  header, the gate forwards it with the digest of the body it received
  (`bodyDigest`); the body itself is not sent. When the agent's signature
  covers `content-digest`, the tool arguments are then bound to the signature
  (`bodyBound` in the verification).
- **Signed authority**: `publicAuthority`; the request's `Host` only when it
  is in that list; a forwarded host only from `trustedProxy` addresses.
- **Agent session**: with `session`, a call whose session is not active
  (`session_not_active`) or was opened by another agent
  (`session_binding_mismatch`) is refused before anything is held or
  forwarded; with `required: true` a call without the header is refused
  (`session_missing`). The token is never logged (the log line carries only
  `session: { presented, status, binding }`) and never forwarded to the
  upstream: the header cannot be listed in `forwardRequestHeaders` or be an
  MCP or transport header. With a token in play `failOpenFor` does not apply.
- **Duplicates**: a call whose verification is a replay of an earlier one
  (same request id and arguments) is refused with `duplicate_call` instead of
  being forwarded a second time.
- **Other refusals**: `tool_not_mapped` (JSON-RPC `-32602`), `request_id_missing`,
  `request_id_invalid`, `task_augmentation_not_supported`, `gate_error`
  (`AgentMcpGateReasonCode`). `require_confirmation` is refused with
  `confirmation_required`: the gate cannot ask the user.
- **Transport**: MCP revision 2026-07-28. Session headers, GET streams and
  DELETE (2025-06-18, 2025-11-25) pass through to an HTTP upstream. JSON-RPC
  batches are refused (400), so is a message that repeats a member name. With
  a stdio upstream: one process serves every agent (ids are mapped per
  request; a legacy `initialize` is sent once and its result reused), its
  notifications and its own requests are not relayed, `subscriptions/listen`
  and GET are not available, and there is no restart: when the process
  exits, the gate exits with code 3.
- **Operations**: no TLS in the gate (run it behind your TLS endpoint; it
  binds to 127.0.0.1 by default). One JSON line per tool call on stdout
  (tool, decision, reason codes, call key, verification and reservation ids,
  timings), never argument values, references, session ids or credentials.
  Lunixi credentials come from `LUNIXI_KEY_ID`, `LUNIXI_PRIVATE_KEY_PATH` (or
  `LUNIXI_PRIVATE_KEY`) and optional `LUNIXI_BASE_URL`; they are never passed
  to the upstream.
- **Exit codes**: 0 stopped (SIGTERM / SIGINT) or `--check` valid, 1 internal
  error, 2 usage or configuration error, 3 upstream exited or could not start,
  4 cannot listen.
- **Programmatic**: `createAgentMcpGate(config, { identity, env, writeLog, onFatal })`
  returns `{ listen(), close(), handleRequest(req, res) }`; mount
  `handleRequest` at the exact path agents sign.
- **Not protected**: an agent that reaches the upstream directly. Make the
  upstream reachable only through the gate.

See [the Turkish guide](docs/agent-mcp-gate.tr.md).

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
node samples/08-wallet/fee-quote.js
node samples/08-wallet/transfer-w2w.js
node samples/09-bank-accounts/list-accounts.js
node samples/10-insurance/offer-insurance-in-payment.js
node samples/11-agent-guard/create-agent-mandate.js
node samples/12-agent-wallet-kit/server.js   # needs: npm install express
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
- `11-agent-guard`: agent mandate create / read / list; a "start payment" MCP tool behind `guardAgentTool` with the strict policy and a confirmation hook; banking tools (transfer, card setting, account read) from the templates, and the same transfer on `createAgentGate` (mount into your server)
- `12-agent-wallet-kit`: for a company that runs its own wallet: consent with a passkey, agent login and logout with the user's mandate, balance / transfer / IBAN payout / top-up tools behind `guardAgentTool`, the user's "my agents" endpoints, emergency stop and transaction receipt (Express; the wallet is in memory)
- `express`: minimal Express integration server
- `nestjs`: provider/module/service/controller sample for NestJS applications

Before upgrading from 0.x, follow [the money-string migration](MIGRATION-1.0.md).

### Card rewards

See [Card rewards](docs/card-rewards.md) for signed balance queries, approved reward selections on direct or split payments, and allocation reporting.
