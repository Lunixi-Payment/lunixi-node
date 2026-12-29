export interface LunixiClientOptions {
  baseUrl: string;
  keyId: string;
  privateKey: string;
  authTokenPath?: string;
  timeoutMs?: number;
  maxRetries?: number;
  userAgent?: string;
  fetch?: typeof fetch;
  tokenStore?: TokenStore;
}

export interface TokenStore {
  get(): string | null;
  set(token: string, ttlSeconds: number): void;
  clear(): void;
}

export interface KeyPair {
  privateKey: string;
  publicKey: string;
}

export interface RequestOptions {
  /** Adds the per-request Ed25519 signature to the bearer token. */
  stepUp?: boolean;
  /** Return `{ contentType, data: Buffer }` for a 2xx response instead of parsing JSON. */
  binary?: boolean;
  /** `Accept` header; default images for a binary request, JSON otherwise (not part of the signature). */
  accept?: string;
  idempotencyKey?: string | null;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** `false` = one attempt only (no retry after a network error or a 5xx). Default: `maxRetries`. */
  retry?: boolean;
  /** Sent as `Authorization: Bearer` instead of the merchant token (wallet customer session); a 401 is not re-authenticated. */
  bearer?: string;
  /** `false` = a 401 is thrown at once instead of minting a new merchant token and re-sending. */
  reauth?: boolean;
  /** Sent as `X-Lunixi-End-User-Ip` (a signal only; not signed). */
  endUserIp?: string;
}

export interface BinaryResponse {
  contentType: string | null;
  data: Buffer;
}

export type JsonObject = Record<string, unknown>;

/** Actual create-intent payload. Embedded token and hosted URL may use distinct origin-bound sessions. */
export interface CheckoutIntent extends JsonObject {
  paymentId: string;
  token: string;
  checkoutFormContent?: string;
  /** Optional exact backend URL. Never rebuild it from token. */
  paymentPageUrl?: string;
  /** When `token` expires (ISO-8601), when the gateway sends it. */
  tokenExpiresAt?: string;
}
export interface CheckoutIntentEnvelope extends JsonObject { data: CheckoutIntent; success?: boolean }
export interface CheckoutPage { status: number; headers: Record<string, string>; body: string }
/** Browser capability; instantiate only after native ownership/CSRF checks. */
export class CheckoutForm {
  constructor(response: CheckoutIntent | CheckoutIntentEnvelope | JsonObject);
  readonly paymentId: string;
  readonly token: string;
  readonly paymentPageUrl: string | undefined;
  hostedUrl(): string;
  embeddedPage(locale?: 'en' | 'tr'): CheckoutPage;
  toJSON(): JsonObject;
  toString(): string;
}
export function validatePaymentPageUrl(value: unknown): string;

export class LunixiClient {
  constructor(options: LunixiClientOptions);
  readonly payments: PaymentClient;
  readonly paymentLinks: PaymentLinkClient;
  readonly fraud: FraudClient;
  readonly wallet: WalletClient;
  readonly bankConnect: BankConnectClient;
  /** Sanctions screening (`/api/v1/sanction/*`). */
  readonly sanction: SanctionClient;
  /** Public reference data (Türkiye address codes for `ADDRESS` fields). */
  readonly reference: ReferenceClient;
  readonly insurance: InsuranceClient;
  /** Physical POS payments, transactions, reports and end-of-day results (`/api/v1/physical-pos`). */
  readonly physicalPos: PhysicalPosClient;
  /** Physical POS stores, registers, terminals, devices, catalog and overview. */
  readonly physicalPosManagement: PhysicalPosManagementClient;
  /** Subscriptions, plans, customers, saved cards, invoices and the customer portal (`/api/v1/subscriptions/*`). */
  readonly subscriptions: SubscriptionsClient;
  /** KYC / KYB / evidence sessions (`/api/v1/kyc/*`). */
  readonly kyc: KycClient;
  /** Device and account-linking signals (`/api/v1/identity/*`). */
  readonly identity: IdentityClient;
  /** Marketplace split charges, sub-dealers, commissions and payouts. */
  readonly marketplace: MarketplaceClient;
  readonly tokens: TokenManager;
  readonly api: ApiClient;
  static generateKeyPair(): KeyPair;
  publicKeyPem(): string;
}

export class Configuration {
  constructor(options: LunixiClientOptions);
  readonly baseUrl: string;
  readonly keyId: string;
  readonly privateKey: string;
  readonly authTokenPath: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly userAgent: string;
}

export class ApiClient {
  request(method: string, path: string, body?: JsonObject | JsonObject[] | null, options?: RequestOptions & { binary?: false }): Promise<JsonObject>;
  request(method: string, path: string, body: JsonObject | JsonObject[] | null, options: RequestOptions & { binary: true }): Promise<BinaryResponse>;
}

export class Ed25519Signer {
  constructor(privateKey: string);
  sign(message: string): string;
  publicKeyPem(): string;
  static generateKeyPair(): KeyPair;
}

export class TokenManager {
  getToken(): Promise<string>;
  invalidate(): void;
}

export class InMemoryTokenStore implements TokenStore {
  get(): string | null;
  set(token: string, ttlSeconds: number): void;
  clear(): void;
}

export interface CardDetailsFields {
  cardHolderName?: string;
  cardNumber?: string;
  expireMonth?: string;
  expireYear?: string;
  cvcNumber?: string;
  cardToken?: string;
  cardUserKey?: string;
  publicCardStorageToken?: string;
  cardSave?: boolean;
  [key: string]: unknown;
}

/**
 * The buyer. Required on every payment endpoint; the fields below are required
 * there (`BUYER_REQUIRED_FIELDS`). Optional elsewhere (wallet top-up input).
 */
export interface BuyerFields {
  name?: string;
  surname?: string;
  /** Turkish ID number or passport number. */
  identityNumber?: string;
  /** ASCII email address. */
  email?: string;
  gsmNumber?: string;
  city?: string;
  country?: string;
  zipCode?: string;
  /**
   * IPv4/IPv6 address of the buyer's browser, not your server's. Optional on
   * checkout intents (`createIntent()`, `createMarketplaceIntent()`): the
   * Lunixi form takes it from the buyer's browser.
   */
  ip?: string;
  [key: string]: unknown;
}

/** An address. On a payment every field is required (`ADDRESS_REQUIRED_FIELDS`). */
export interface AddressFields {
  address?: string;
  zipCode?: string;
  contactName?: string;
  city?: string;
  country?: string;
  [key: string]: unknown;
}

/** Order objects every payment endpoint requires; a `PHYSICAL` basket item also requires `shippingAddress`. */
export const ORDER_DETAILS_REQUIRED_FIELDS: readonly ['buyer', 'billingAddress', 'basketItems'];
export const BUYER_REQUIRED_FIELDS: readonly ['name', 'surname', 'identityNumber', 'email', 'gsmNumber', 'city', 'country', 'zipCode', 'ip'];
/** `buyer` fields a checkout intent may leave out: the Lunixi form takes the IP from the buyer's browser. */
export const CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS: readonly ['ip'];
export const ADDRESS_REQUIRED_FIELDS: readonly ['contactName', 'address', 'city', 'country', 'zipCode'];
export const BASKET_ITEM_REQUIRED_FIELDS: readonly ['id', 'name', 'category1', 'itemType', 'price'];
/** Gateway error codes of a missing / invalid order field (`details.field`, `details.reason`, `details.fields`). */
export const OrderFieldErrorCode: {
  readonly FIELD_REQUIRED: 'payment.order.field_required';
  readonly FIELD_INVALID: 'payment.order.field_invalid';
};
export const OrderFieldReason: {
  readonly REQUIRED: 'required';
  readonly REQUIRED_WHEN_PHYSICAL: 'required_when_physical';
  readonly INVALID_TYPE: 'invalid_type';
  readonly INVALID_FORMAT: 'invalid_format';
  readonly TOO_LONG: 'too_long';
  readonly TOO_FEW_ITEMS: 'too_few_items';
};
/**
 * Paths of the missing order fields of a payment body in the gateway's format
 * (`buyer.email`, `shippingAddress` …); empty when complete. `{ basket: false }`
 * checks the buyer and billing address only (card storage); `{ checkoutIntent: true }`
 * does not require `CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS`.
 */
export function missingOrderDetails(body: JsonObject, options?: { basket?: boolean; checkoutIntent?: boolean }): string[];

/** Item kind. Every endpoint that takes basket items accepts only these two (400 otherwise). */
export type BasketItemType = 'PHYSICAL' | 'VIRTUAL';

/** Item kind for insurance (`insuranceCategory`). */
export const InsuranceItemCategory: {
  readonly TICKET: 'TICKET';
  readonly HOTEL: 'HOTEL';
  readonly EVENT: 'EVENT';
  readonly DEVICE: 'DEVICE';
  readonly ELECTRONICS: 'ELECTRONICS';
  readonly VEHICLE: 'VEHICLE';
  readonly TRAVEL: 'TRAVEL';
  readonly HOME: 'HOME';
  readonly HEALTH: 'HEALTH';
  readonly PET: 'PET';
  readonly MICROMOBILITY: 'MICROMOBILITY';
  readonly MUSICAL_INSTRUMENT: 'MUSICAL_INSTRUMENT';
  readonly SHIPMENT: 'SHIPMENT';
  readonly EDUCATION: 'EDUCATION';
};
export type InsuranceItemCategoryValue = (typeof InsuranceItemCategory)[keyof typeof InsuranceItemCategory];

/**
 * Lunixi product category (`productCategory`). Used by payment methods with
 * legal installment limits (e.g. shopping loan) and other platform features.
 * Optional; an unknown value is answered with 400. The list only grows by appending.
 */
export const ProductCategory: {
  readonly MOBILE_PHONE: 'MOBILE_PHONE';
  readonly TABLET: 'TABLET';
  readonly COMPUTER: 'COMPUTER';
  readonly TV_AUDIO: 'TV_AUDIO';
  readonly WHITE_GOODS: 'WHITE_GOODS';
  readonly SMALL_APPLIANCE: 'SMALL_APPLIANCE';
  readonly CAMERA: 'CAMERA';
  readonly GAME_CONSOLE: 'GAME_CONSOLE';
  readonly WEARABLE: 'WEARABLE';
  readonly ELECTRONICS_ACCESSORY: 'ELECTRONICS_ACCESSORY';
  readonly ELECTRONICS_OTHER: 'ELECTRONICS_OTHER';
  readonly GOLD: 'GOLD';
  readonly JEWELRY: 'JEWELRY';
  readonly WATCH: 'WATCH';
  readonly APPAREL: 'APPAREL';
  readonly SHOES_BAGS: 'SHOES_BAGS';
  readonly COSMETICS: 'COSMETICS';
  readonly FURNITURE: 'FURNITURE';
  readonly HOME_LIVING: 'HOME_LIVING';
  readonly GROCERY: 'GROCERY';
  readonly BOOKS_MEDIA: 'BOOKS_MEDIA';
  readonly TOYS: 'TOYS';
  readonly SPORTS_OUTDOOR: 'SPORTS_OUTDOOR';
  readonly PET_SUPPLIES: 'PET_SUPPLIES';
  readonly AUTO_PARTS: 'AUTO_PARTS';
  readonly MUSICAL_INSTRUMENT: 'MUSICAL_INSTRUMENT';
  readonly MICROMOBILITY: 'MICROMOBILITY';
  readonly VEHICLE: 'VEHICLE';
  readonly TRANSPORT_TICKET: 'TRANSPORT_TICKET';
  readonly EVENT_TICKET: 'EVENT_TICKET';
  readonly ACCOMMODATION: 'ACCOMMODATION';
  readonly TRAVEL_PACKAGE: 'TRAVEL_PACKAGE';
  readonly HEALTH_SERVICE: 'HEALTH_SERVICE';
  readonly EDUCATION: 'EDUCATION';
  readonly SHIPPING_SERVICE: 'SHIPPING_SERVICE';
  readonly DIGITAL_GOODS: 'DIGITAL_GOODS';
  readonly GIFT_CARD: 'GIFT_CARD';
  readonly SUBSCRIPTION: 'SUBSCRIPTION';
  readonly SERVICE_OTHER: 'SERVICE_OTHER';
  readonly OTHER: 'OTHER';
};
export type ProductCategoryValue = (typeof ProductCategory)[keyof typeof ProductCategory];
export type ProductCategory = ProductCategoryValue;

/**
 * Facts about the item that prefill the insurance type's fields. A key the
 * type uses goes to the same field of its type object
 * (`InsuranceProduct.typeObject`): the Checkout Form shows it filled in and the
 * buyer can change it, the products answer returns it in `prefill`, and a quote
 * starts from it (a field sent in the quote request wins). A key the type does
 * not use, or a value its schema does not accept, is left out; it does not stop
 * the payment or the quote. Send only the keys of the item's
 * `insuranceCategory`; an unknown key is a 400. It carries no personal data
 * (PNR, ticket number, IMEI, plate, chassis or serial number, address code,
 * identity) and no amounts: send those in `insuranceData`. Dates are
 * `YYYY-MM-DD`; `departureAt` is ISO 8601 with a time zone. Text values are
 * 1–100 characters (`hotelName` and `facilityName` 200); leave a key out
 * instead of sending an empty or placeholder value.
 */
export interface BasketItemInsuranceContext {
  /** TICKET */
  transportMode?: 'BUS' | 'FLIGHT' | 'TRAIN';
  /** TICKET */
  carrier?: string;
  /** TICKET — ISO 8601 with a time zone, e.g. `2025-12-23T12:50:00+03:00`. */
  departureAt?: string;
  /** TICKET */
  originCity?: string;
  /** TICKET */
  destinationCity?: string;
  /** TICKET — 3-letter IATA code. */
  originAirportCode?: string;
  /** TICKET — 3-letter IATA code. */
  destinationAirportCode?: string;
  /** TICKET */
  flightNumber?: string;
  /** TICKET */
  isPromotional?: boolean;
  /** HOTEL */
  hotelName?: string;
  /** HOTEL — `YYYY-MM-DD`. */
  checkInDate?: string;
  /** HOTEL — `YYYY-MM-DD`. */
  checkOutDate?: string;
  /** HOTEL — integer, at least 1. */
  guestCount?: number;
  /** HOTEL — Turkish province plate code `01`–`81`. */
  cityCode?: string;
  /** DEVICE, VEHICLE — Lunixi reference code. */
  brandCode?: string;
  /** DEVICE, VEHICLE — Lunixi reference code. */
  modelCode?: string;
  /** DEVICE, EVENT, MICROMOBILITY — `YYYY-MM-DD`. */
  coverageStartDate?: string;
  /** ELECTRONICS, MUSICAL_INSTRUMENT — Lunixi reference code. */
  categoryCode?: string;
  /** ELECTRONICS, MUSICAL_INSTRUMENT */
  brand?: string;
  /** ELECTRONICS, MUSICAL_INSTRUMENT */
  model?: string;
  /** ELECTRONICS */
  warrantyMonths?: 12 | 24;
  /** VEHICLE — integer. */
  modelYear?: number;
  /** VEHICLE — Lunixi reference code (`VEHICLE_TYPE`). */
  vehicleTypeCode?: string;
  /** VEHICLE — usage, Lunixi reference code (`VEHICLE_USAGE`). */
  vehicleUsageCode?: string;
  /** VEHICLE — seat count, integer 1–999. */
  seatCount?: number;
  /** TRAVEL */
  scope?: 'DOMESTIC' | 'INTERNATIONAL';
  /** TRAVEL, EDUCATION — `YYYY-MM-DD`. */
  startDate?: string;
  /** TRAVEL, EDUCATION — `YYYY-MM-DD`. */
  endDate?: string;
  /** TRAVEL, EDUCATION — ISO 3166-1 alpha-2 codes, at most 20. */
  destinationCountryCodes?: string[];
  /** HEALTH — procedure or cover, Lunixi reference code (`MEDICAL_PROCEDURE_COVER`). */
  procedureCoverCode?: string;
  /** HEALTH — procedure date, `YYYY-MM-DD`. */
  procedureDate?: string;
  /** HEALTH — name of the health facility, 1–200 characters. */
  facilityName?: string;
  /** PET */
  petSpecies?: 'CAT' | 'DOG';
  /** PET — breed, Lunixi reference code (`PET_BREED`). */
  petBreedCode?: string;
  /** HOME — gross area in square metres, integer 1–100000. */
  areaSqm?: number;
  /** HOME — construction year, integer. */
  constructionYear?: number;
  /** HOME — dwelling type, Lunixi reference code (`DWELLING_TYPE`). */
  dwellingTypeCode?: string;
  /** SHIPMENT — origin province, plate code `01`–`81`. */
  originCityCode?: string;
  /** SHIPMENT — destination province, plate code `01`–`81`. */
  destinationCityCode?: string;
  /** SHIPMENT — departure date, `YYYY-MM-DD`. */
  departureDate?: string;
}

/**
 * Insurance data of a basket item (`insuranceData`): what the quote needs that
 * only you know (the insured, the PNR, the IMEI, the plate …), so the buyer is
 * not asked again.
 *
 * The keys are the root fields of the insurance type's quote body
 * (`createQuote()`): `policyholder`, `insured` and the type object
 * (`InsuranceProduct.typeObject`). Field names and formats are those of the
 * type's fields (`InsuranceProduct.fields`, the insurance types reference);
 * there is no other vocabulary. A list type object (`tickets`) is ONE object
 * here, for this item; never send `basketItemId`, the item's `id` is used.
 *
 * Partial data is allowed: required fields are not checked on the basket, the
 * Checkout Form asks the buyer only for what is missing. When everything the
 * quote needs is there, the form prices the insurance on its own; the buyer
 * still ticks the box and the insurer's consent. The gateway checks the shape
 * (an object of at most 16 KB as JSON, known roots only, `insured` a list of
 * 1–10 objects, the format of each known field, no `null` values) and answers
 * 400 with the field path, never the value. Data the type's schema does not
 * accept does not stop the payment: it is not stored, the buyer is asked for
 * it and the products answer lists why in `insuranceDataIssues`.
 *
 * It carries personal data. It never reaches the payment provider or the
 * payment record: it is stored encrypted for the insurance quote only and
 * erased after the payment intent expires. The Checkout Form shows the fields
 * masked and read-only (the buyer can replace them); the products answer
 * returns them masked in `providedFields`. Needs `insuranceCategory` on the
 * item; an insurance premium item (`id` `inso_…`) cannot carry it. Leave it
 * out instead of sending `{}`.
 */
export interface BasketItemInsuranceData {
  /** Policyholder: person fields (`identityType`, `identityNumber`, `firstName`, `lastName`, `birthDate`, `email`, `phone`, `address` …). */
  policyholder?: JsonObject;
  /** Insured persons, 1–10 (`identityType` with `identityNumber`, `birthDate`, `email`, `phone` …). */
  insured?: JsonObject[];
  /** `TICKET_CANCELLATION` — one object for this item (`pnr`, `ticketNumber`, `carrier`, `priceAmount` …), no `basketItemId`. */
  tickets?: JsonObject;
  /** `HOTEL_CANCELLATION` */
  stay?: JsonObject;
  /** `DEVICE_INSURANCE`, `DEVICE_PROTECTION` (`imei`, `serialNumber`, `deviceValueAmount` …) */
  device?: JsonObject;
  /** `EXTENDED_WARRANTY` */
  product?: JsonObject;
  /**
   * `ROADSIDE_ASSISTANCE`, `VEHICLE_TAG_PROTECTION`, `MOTOR_GREEN_CARD`,
   * `MOTOR_THIRD_PARTY_LIABILITY`, `MOTOR_COMPREHENSIVE`,
   * `MOTOR_EXCESS_LIABILITY` (`plate`, `chassisNumber`, `engineNumber`,
   * `registrationDocument` …)
   */
  vehicle?: JsonObject;
  /** `TRAVEL_HEALTH`, `INBOUND_TRAVEL_HEALTH` */
  trip?: JsonObject;
  /** `MICROMOBILITY_ACCIDENT` */
  rental?: JsonObject;
  /** `MUSICAL_INSTRUMENT_PROTECTION` */
  instrument?: JsonObject;
  /** `EVENT_ACCIDENT` */
  event?: JsonObject;
  /** `PERSONAL_ACCIDENT` */
  accident?: JsonObject;
  /** `MEDICAL_COMPLICATION` */
  procedure?: JsonObject;
  /** `PET_HEALTH` */
  pet?: JsonObject;
  /** `FOREIGN_RESIDENT_HEALTH` */
  residence?: JsonObject;
  /** `ABROAD_STAY_HEALTH` */
  abroadStay?: JsonObject;
  /** `COMPULSORY_EARTHQUAKE`, `HOME_INSURANCE` (`uavtAddressCode` …) */
  property?: JsonObject;
  /** `SUPPLEMENTARY_HEALTH` */
  health?: JsonObject;
}

/**
 * A basket line. `price` is the line total in minor units.
 *
 * The `insurance*` fields are optional. A payment accepts them only on
 * `createIntent` (`POST /api/v1/payments/intents`, Checkout Form);
 * `directMethodPayment` (`direct/payment`) answers them with 400. The insurance
 * calls take the same items in `context.items` (`searchProducts`,
 * `createQuote`). They do not reach the payment provider. When any item
 * carries one, the `id`s in the basket must be unique.
 */
export interface BasketItemFields {
  id?: string;
  price?: string;
  name?: string;
  category1?: string;
  category2?: string;
  itemType?: BasketItemType;
  /** Lunixi product category; optional on every endpoint that takes basket items. Unknown values: 400. */
  productCategory?: ProductCategory;
  /** Required when `insuranceTypes`, `insuranceValueAmount`, `insuranceContext` or `insuranceData` is sent. */
  insuranceCategory?: InsuranceItemCategoryValue;
  /** Lunixi insurance type codes (e.g. `TICKET_CANCELLATION`), unique, at most 10. Narrows the category's types. */
  insuranceTypes?: string[];
  /** `false`: no insurance is offered for this item, whatever the other fields say. */
  insuranceEligible?: boolean;
  /** Insured value of one unit, minor units, integer >= 1. Defaults to the unit price. */
  insuranceValueAmount?: string;
  insuranceContext?: BasketItemInsuranceContext;
  /** Insurance data for the quote; personal data, stored encrypted by Lunixi only for insurance. */
  insuranceData?: BasketItemInsuranceData;
  [key: string]: unknown;
}

export class CardDetails {
  constructor(fields?: CardDetailsFields);
  toJSON(): CardDetailsFields;
}

export class Buyer {
  constructor(fields?: BuyerFields);
  toJSON(): BuyerFields;
}

export class Address {
  constructor(fields?: AddressFields);
  toJSON(): AddressFields;
}

export class BasketItem {
  static readonly TYPE_PHYSICAL: 'PHYSICAL';
  static readonly TYPE_VIRTUAL: 'VIRTUAL';
  /** Fields are sent as given; `undefined` and `null` values are left out. */
  constructor(fields?: BasketItemFields);
  toJSON(): BasketItemFields;
}

/**
 * Amount fields removed from the payment bodies: `amount` is the only amount
 * field. A body carrying one of them is refused with 400
 * `payment.amount.field_removed`; the SDK throws `ConfigurationError` first.
 */
export const REMOVED_AMOUNT_FIELDS: readonly ['price', 'paidPrice'];

export class CreateIntentRequest {
  /**
   * `amount`: the basket total in minor units (canonical positive string), without any
   * installment fee; basket item `price` values must add up to it. Anything else
   * throws `ConfigurationError`.
   */
  constructor(amount: string, currency: string, orderId: string);
  withCallbackUrl(value: string): this;
  withDescription(value: string): this;
  withCustomerId(value: string): this;
  withCardUserKey(value: string): this;
  withMethod(value: string): this;
  withPaymentMethod(value: string): this;
  withWalletProvider(value: string): this;
  /**
   * Senetle Ödeme on the hosted form: your schedule (`[{ amount, dueDate }]`,
   * minor units adding up to `amount`, `YYYY-MM-DD` ascending, at most 24 rows).
   * The form shows the plan; without it the buyer chooses the number of notes.
   * Only with no `paymentMethod` or `PROMISSORY_NOTE`. Invalid rows throw
   * `ConfigurationError`.
   */
  withPromissoryNoteSchedule(schedule: PromissoryNoteScheduleRow[]): this;
  /**
   * The installment counts the hosted form may offer for this payment, e.g.
   * `[1, 2, 3]`; `[1]` closes installments (single payment only). Only narrows
   * your panel settings, the card and the platform maximum; not calling this
   * means no restriction. Integers 1–36, no duplicates, 1 included (otherwise
   * `ConfigurationError`); sent as `enabledInstallments` in ascending order.
   */
  withEnabledInstallments(counts: number[]): this;
  withForce3D(value: boolean): this;
  /**
   * Pre-authorization. `true` holds the amount on the card and the payment becomes
   * `AUTHORIZED`; take it later with `payments.capture()` or release it with
   * `payments.void()`. `false` (or not calling this) captures immediately.
   * A non-boolean value throws `ConfigurationError`.
   */
  withPreauth(value: boolean): this;
  withSettings(value: JsonObject): this;
  withPaymentChannel(value: string): this;
  withPaymentGroup(value: string): this;
  /** Required. */
  withBuyer(value: Buyer | BuyerFields): this;
  /** Required. */
  withBillingAddress(value: Address | AddressFields): this;
  /** Required when a basket item is `PHYSICAL`. */
  withShippingAddress(value: Address | AddressFields): this;
  /** Required, at least one item; `price` values add up to `amount`. */
  withBasketItems(value: Array<BasketItem | BasketItemFields>): this;
  withMetadata(value: JsonObject): this;
  /**
   * Pins the payment to a provider and/or one of your connections; written to
   * the intent, never shown to the browser. `STRICT`: the form offers only the
   * methods the target supports. An invalid object throws `ConfigurationError`.
   */
  withRouting(value: RoutingPin): this;
  toJSON(): JsonObject;
}

// ─────────────────────────── Payment methods ───────────────────────────

export const PaymentMethod: {
  readonly CARD: 'CARD';
  readonly BNPL: 'BNPL';
  readonly SHOPPING_LOAN: 'SHOPPING_LOAN';
  readonly PROMISSORY_NOTE: 'PROMISSORY_NOTE';
  readonly MEAL_CARD: 'MEAL_CARD';
  readonly GIFT_CARD: 'GIFT_CARD';
  readonly CASH: 'CASH';
  readonly CASH_ON_DELIVERY: 'CASH_ON_DELIVERY';
  readonly WALLET: 'WALLET';
  readonly BANK_TRANSFER: 'BANK_TRANSFER';
  readonly OPEN_BANKING: 'OPEN_BANKING';
  /** Faturana Yansıt (charge to the mobile phone bill). */
  readonly MOBILE_BILLING: 'MOBILE_BILLING';
  readonly QR_CODE: 'QR_CODE';
  readonly CRYPTO: 'CRYPTO';
  readonly OTHER: 'OTHER';
};
export type PaymentMethodCode = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const PaymentActionType: {
  readonly OTP: 'OTP';
  readonly REDIRECT: 'REDIRECT';
  readonly DISPLAY: 'DISPLAY';
  readonly APP_APPROVAL: 'APP_APPROVAL';
  readonly INPUT: 'INPUT';
};
export type PaymentActionTypeValue = (typeof PaymentActionType)[keyof typeof PaymentActionType];

export const ProviderSelection: { readonly ROUTED: 'ROUTED'; readonly OPTIONAL: 'OPTIONAL'; readonly REQUIRED: 'REQUIRED' };
export type ProviderSelectionValue = (typeof ProviderSelection)[keyof typeof ProviderSelection];

/**
 * Who picks a method's provider (`providerSelectionMode`). `BUYER`: the buyer
 * picks the brand; with more than one provider `providerCode` is required.
 * `PLATFORM`: the buyer picks no brand; `providerCode` is optional and, when it
 * is omitted, the platform picks a connected provider (422
 * `payment.provider.none_eligible` when none can take the payment).
 */
export const ProviderSelectionMode: { readonly BUYER: 'BUYER'; readonly PLATFORM: 'PLATFORM' };
export type ProviderSelectionModeValue = (typeof ProviderSelectionMode)[keyof typeof ProviderSelectionMode];

export const MethodInputFieldType: {
  readonly PHONE: 'PHONE';
  readonly TCKN: 'TCKN';
  readonly EMAIL: 'EMAIL';
  readonly DATE: 'DATE';
  readonly TEXT: 'TEXT';
  readonly NUMBER: 'NUMBER';
  readonly SELECT: 'SELECT';
  readonly CONSENT: 'CONSENT';
  /** 10-digit Turkish tax number with checksum. */
  readonly VKN: 'VKN';
  /** Turkish IBAN; spaces and dashes are removed and the mod-97 check is applied by the server. */
  readonly IBAN: 'IBAN';
  /** `{ provinceCode, districtCode, neighborhoodCode, line }`; codes from `client.reference`. */
  readonly ADDRESS: 'ADDRESS';
  /** List of objects validated by `itemFields`; `minItems` / `maxItems` bound the count. */
  readonly GROUP: 'GROUP';
};
export type MethodInputFieldTypeValue = (typeof MethodInputFieldType)[keyof typeof MethodInputFieldType];

/** Body fields of `POST /payments/direct/payment` (the gateway answers any other key with 400). */
export const DIRECT_METHOD_PAYMENT_FIELDS: readonly string[];
/** Body fields a merchant server sends to the confirm endpoint. */
export const PAYMENT_ACTION_CONFIRM_FIELDS: readonly ['otp', 'consentAccepted', 'fields'];
/**
 * Method blocks of `POST /payments/direct/payment` besides `card`; the block
 * name is the camelCase form of the method code (`OPEN_BANKING` → `openBanking`).
 */
export const METHOD_BLOCK_FIELDS: readonly ['mobileBilling', 'wallet', 'promissoryNote', 'mealCard', 'openBanking', 'shoppingLoan', 'bankTransfer'];
/** Most basket items of a shopping-loan payment (`SHOPPING_LOAN`); the basket is required. */
export const SHOPPING_LOAN_MAX_BASKET_ITEMS: 100;

/** A scalar field value. */
export type MethodFieldScalar = string | number | boolean;
/** An `ADDRESS` value (at most 16 scalar fields). */
export type MethodFieldObject = Record<string, MethodFieldScalar>;
/** One item of a `GROUP` value. */
export type MethodFieldGroupItem = Record<string, MethodFieldScalar | MethodFieldObject>;
/**
 * Values of a method block or of confirm `fields`, keyed by `inputFields[].key`:
 * a scalar, an object (`ADDRESS`) or a list of at most 10 objects (`GROUP`).
 */
export type MethodFields = Record<string, MethodFieldScalar | MethodFieldObject | MethodFieldGroupItem[]>;

export class DirectMethodPaymentRequest {
  /** `amount`: the basket total in minor units (canonical positive string), without any installment fee. */
  constructor(amount: string, currency: string, orderId: string);
  /**
   * Pays with a method other than card. `fields` are the provider's `inputFields`
   * values; `providerCode` may be null when `providerSelection` is `OPTIONAL`
   * (with `providerSelectionMode: PLATFORM` the platform then picks the provider).
   * Open banking and shopping loan: `{ bankCode }`, a 4-digit bank code from the
   * provider's `bankCode` options; the response carries a `REDIRECT` action.
   * A shopping loan also needs `withBasketItems()` (1 to 100 items).
   */
  withMethodFields(paymentMethod: Exclude<PaymentMethodCode, 'CARD'> | 'QR' | string, providerCode: string | null, fields?: MethodFields): this;
  /**
   * Senetle Ödeme plan, one note per row: amounts in minor units adding up to
   * `amount`, `YYYY-MM-DD` due dates after today (Istanbul) in ascending order,
   * at most 24 rows. Replaces a note count.
   */
  withPromissoryNoteSchedule(schedule: PromissoryNoteScheduleRow[]): this;
  /**
   * Senetle Ödeme plan by number of notes (1–24, within your provider connection
   * limits). Sent as the string `noteCount`. Replaces a schedule.
   */
  withPromissoryNoteCount(count: number | string): this;
  /**
   * Pays by card: the only server-side card charge. `withForce3D(true)` for 3D
   * Secure. A stored card: `cardUserKey` + `cardToken` in `CardDetails`.
   */
  withCard(card: CardDetails | CardDetailsFields): this;
  /** Card only. `quoteToken` binds the charge to a quote; the system adds the installment fee. */
  withInstallment(value: number, quoteToken?: string | null): this;
  /** Card only. Attach a query selection and the approved reward amount; new-card 2D sale only. */
  withCardRewardSelection(selectionId: string, amountMinor: string): this;
  /** Not for card. `pricing.quoteToken` of the method, listed with this amount; required when the method has `pricing`. */
  withMethodFeeQuoteToken(quoteToken: string): this;
  /** Card only. `true`: 3D Secure; the response carries a `REDIRECT` action. */
  withForce3D(value: boolean): this;
  /** Attach a query selection and the approved reward amount; new-card 2D sale only. */
  withCardRewardSelection(selectionId: string, amountMinor: string): this;
  /**
   * Pre-authorization. `true` holds the amount and the payment becomes `AUTHORIZED`.
   * A method whose providers do not support it is refused with 422
   * `payment.preauth.unsupported_for_method`. A non-boolean throws `ConfigurationError`.
   */
  withPreauth(value: boolean): this;
  /** Where the buyer's browser returns after a `REDIRECT` action, with the signed result form. */
  withCallbackUrl(value: string): this;
  withLocale(value: string): this;
  withDescription(value: string): this;
  withCustomerId(value: string): this;
  withPaymentChannel(value: string): this;
  withPaymentGroup(value: string): this;
  /** Required. */
  withBuyer(value: Buyer | BuyerFields): this;
  /** Required. */
  withBillingAddress(value: Address | AddressFields): this;
  /** Required when a basket item is `PHYSICAL`. */
  withShippingAddress(value: Address | AddressFields): this;
  /** Required, at least one item; `price` values add up to `amount`. */
  withBasketItems(value: Array<BasketItem | BasketItemFields>): this;
  withMetadata(value: JsonObject): this;
  /**
   * Pins the payment to a provider and/or one of your connections. Card:
   * `STRICT` only the target (422 `payment.routing.pin_not_eligible`),
   * `PREFER` falls back to normal routing. Other methods: the block's
   * `providerCode` stays strict and must equal `routing.providerCode`; `mode`
   * applies to the connection choice. Not for `BANK_TRANSFER`.
   */
  withRouting(value: RoutingPin): this;
  toJSON(): JsonObject;
}

export interface PaymentActionConfirmInput {
  /** The code the buyer entered (`action.type = OTP`), digits only. */
  otp?: string;
  /** Required as `true` when `action.consent.required` is true. */
  consentAccepted?: boolean;
  /** Values an `INPUT` action asks for (`action.input.fields`). */
  fields?: MethodFields;
}

export interface LocalizedLabel {
  tr: string;
  en: string;
}

/** A field the provider asks the buyer for. Send the value in the method block under `key`. */
export interface MethodInputField {
  key: string;
  type: MethodInputFieldTypeValue;
  required: boolean;
  label: LocalizedLabel;
  /** Buyer data used when the field is omitted (still validated), e.g. `buyer.gsmNumber`. */
  prefill: string | null;
  /** Personal data: not logged, stored in metadata or returned by the gateway. */
  pii: boolean;
  pattern: string | null;
  minLength: number | null;
  maxLength: number | null;
  options: Array<{ value: string; label: LocalizedLabel }>;
  /** CONSENT: agreement URL. */
  url: string | null;
  /** Required when the sibling SELECT field `field` equals `equals`; otherwise leave the field out. */
  requiredWhen: { field: string; equals: string } | null;
  /** GROUP: fields of each item; empty for other types. */
  itemFields: MethodInputField[];
  /** GROUP: least items; null = none. */
  minItems: number | null;
  /** GROUP: most items; null = platform cap (10). */
  maxItems: number | null;
}

export interface PaymentMethodProvider {
  providerCode: string;
  displayName: string;
  logoUrl: string | null;
  actionTypes: PaymentActionTypeValue[];
  currencies: string[];
  /** Minor units; null = no limit. */
  minAmount: string | null;
  maxAmount: string | null;
  /** Whether `preauth: true` is accepted with this provider. */
  preauth: boolean;
  inputFields: MethodInputField[];
  /**
   * Whether this provider can be used in a split payment leg now: it supports
   * split payments and split payments with this method are enabled in your
   * form settings.
   */
  splitEligible: boolean;
  /** How the provider behaves in a split payment; null when it cannot be used in one. */
  splitBehavior: SplitBehaviorValue | null;
}

/**
 * A bank the buyer can pay with in a bank-selection method (`OPEN_BANKING`,
 * `SHOPPING_LOAN`): a bank open in the agreement permissions of your connections.
 */
export interface PaymentMethodBank {
  /** 4-digit BKM bank code; send it as the block's `bankCode`. */
  bankCode: string;
  /** Bank name to show the buyer. */
  bankName: string;
  /**
   * The provider the platform picks for this bank when you send only
   * `bankCode` (for information; you may send another provider that offers
   * the bank as `providerCode`).
   */
  providerCode: string;
}

/** Price of a method whose fee is passed on to the buyer; amounts in minor units. */
export interface PaymentMethodPricing {
  mode: 'ON_TOP';
  baseAmount: string;
  feeAmount: string;
  taxAmount: string;
  /** Show this total to the buyer before the payment starts. */
  chargeAmount: string;
  currency: string;
  quoteId: string;
  /** Send it with `withMethodFeeQuoteToken()`. */
  quoteToken: string;
  /** The quote is valid for 15 minutes. */
  expiresAt: string;
}

export interface PaymentMethodInfo {
  /** Only when listed with `amount` and `currency` and the method has a buyer fee. */
  pricing?: PaymentMethodPricing;
  paymentMethod: PaymentMethodCode;
  category: string;
  /** Name of the method block in the request body (`mobileBilling`, `wallet`, `openBanking`, `card` …). */
  blockName: string;
  /** Label from your form settings. */
  displayName: string | null;
  providerSelection: ProviderSelectionValue;
  /**
   * API behaviour. `BUYER`: send `providerCode` when more than one provider is
   * connected. `PLATFORM`: `providerCode` may be left out and the platform then
   * picks the provider. In the Checkout Form the buyer always picks.
   */
  providerSelectionMode: ProviderSelectionModeValue;
  actionTypes: PaymentActionTypeValue[];
  currencies: string[];
  minAmount: string | null;
  maxAmount: string | null;
  preauth: boolean;
  /**
   * Empty for CARD (routing picks the provider). In the order set in your form
   * settings; a provider turned off only in the checkout form is still listed.
   */
  providers: PaymentMethodProvider[];
  /**
   * Only `OPEN_BANKING` and `SHOPPING_LOAN` (absent for other methods): the
   * banks open in your connections' agreement permissions, sorted by name.
   * Show them to the buyer and send the chosen `bankCode`; without
   * `providerCode` the platform picks a connected provider that offers the
   * bank. A bank not open anywhere is refused with 422
   * `payment.method.bank_not_enabled`.
   */
  banks?: PaymentMethodBank[];
  /** Whether the method can be a split payment leg now (CARD: always). */
  splitEligible: boolean;
  /**
   * Common split behaviour of the method's providers (CARD: `HOLD_CAPTURE`);
   * null when no provider can be used or they differ (read `providers[].splitBehavior`).
   */
  splitBehavior: SplitBehaviorValue | null;
}

export interface PaymentAction {
  /** `act_…` (card 3D Secure: `3ds_<paymentId>`); pass it to confirm or resend. */
  id: string;
  type: PaymentActionTypeValue;
  expiresAt: string;
  otp?: { maskedTarget?: string };
  consent?: { required: boolean; url?: string };
  input?: { fields: MethodInputField[] };
  /** Amount the buyer pays including fees and tax (minor units). */
  charge?: { amount: string; feeTotal: string; taxTotal: string; buyerTotalCharge: string; currency: string };
  maskedBusinessName?: string;
  stepUpRequired?: true;
  redirect?: { url: string };
  /**
   * `REDIRECT` of a payment that can continue on the buyer's phone: a short link
   * for a QR code. Draw the QR from `handoff.url` on computers, tablets and
   * devices; on a phone send the buyer to `redirect.url` instead.
   */
  handoff?: PaymentActionHandoff;
  /** `DISPLAY`: QR payload and optional six-digit short code (meal card). */
  display?: { qrCode: string; shortCode?: string };
  /** `DISPLAY` of a `BANK_TRANSFER` payment: the transfer instruction to show the buyer. */
  bankTransfer?: PaymentActionBankTransfer;
  /** `APP_APPROVAL` of Request to Pay (`OPEN_BANKING`): the bank that received the payment request. */
  appApproval?: PaymentActionAppApproval;
  /** `APP_APPROVAL` of `MOBILE_BILLING`: an approval SMS went to the buyer's line. */
  smsApproval?: PaymentActionSmsApproval;
}

/**
 * Mobile billing approved by SMS reply: the operator sent an approval message to the buyer's line and the
 * buyer approves by replying to it. Nothing is confirmed; follow the result with `payments.get()` or the webhook.
 */
export interface PaymentActionSmsApproval {
  /** Masked line the message went to; the full number is never returned. */
  maskedTarget: string;
  expiresAt: string;
}

/**
 * Continue on phone (QR). Opening `url` on a phone binds it to the same payment
 * request; it can be opened again until `expiresAt`. After the bank, the phone
 * shows a neutral result page; the result reaches you as usual (webhook,
 * `payments.get()`).
 */
export interface PaymentActionHandoff {
  /** Short link (`…/api/v1/t/{code}`); put it in the QR and show it as text. */
  url: string;
  /** ISO 8601. */
  expiresAt: string;
  /** `HANDOFF_OPENED`: the link was opened on a phone; the buyer is at the bank. */
  status: 'WAITING' | 'HANDOFF_OPENED';
}

/**
 * Request to Pay: a payment request was sent to the buyer's bank; the buyer approves it in the banking
 * app. Nothing is confirmed; follow the result with `payments.get()` or the webhook.
 */
export interface PaymentActionAppApproval {
  /** 4-digit BKM code of the buyer's bank (derived from the IBAN). */
  bankCode: string;
  bankName: string;
  /** Masked IBAN; the full IBAN is never returned. */
  maskedIban: string;
  expiresAt: string;
}

/** Transfer instruction of a `BANK_TRANSFER` payment (the merchant's own bank account). */
export interface PaymentActionBankTransfer {
  /** 4-digit BKM code of the merchant's bank the money is sent to. */
  bankCode: string;
  bankName: string;
  /** Account holder name; the buyer enters it as the recipient name. */
  holderName: string;
  /** IBAN without spaces. */
  iban: string;
  /** Amount to send (minor units). */
  amountMinor: string;
  currency: string;
  /** Code the buyer writes in the transfer description; it matches the transfer to the payment. */
  paymentCode: string;
  expiresAt: string;
  /** `true`: the buyer chose "Other banks" (`9999`); the instruction is for EFT/FAST. */
  otherBank: boolean;
}

/** A card saved by this payment (card, 3D Secure with `cardSave: true`). */
export interface MethodPaymentSavedCard {
  storedCardToken: string;
  cardUserKey: string;
  maskedNumber: string;
  binNumber: string;
  lastFour: string;
  expireMonth: string;
  expireYear: string;
  cardBrand?: string;
  cardType?: string;
  cardFamily?: string;
  bankCode?: string;
  provider?: string;
  cardName?: string;
  deduplicated: boolean;
}

export interface MethodPayment {
  paymentId: string;
  orderId: string;
  /** `CAPTURED`, `AUTHORIZED`, `INITIATED`, `PROCESSING`, `NEEDS_RECONCILIATION`, `FAILED` … */
  status: string;
  paymentMethod: PaymentMethodCode;
  providerCode?: string;
  /** Present while the buyer must act. */
  action?: PaymentAction;
  savedCard?: MethodPaymentSavedCard;
  /** Only on a payment sent with `routing`. */
  routing?: RoutingPinResult;
}

/** The gateway response envelope. */
export interface GatewayResponse<T> {
  status: 'success' | 'partial' | 'failure';
  code: string;
  message: string;
  data: T;
  statusCode: number;
  timestamp?: string;
  requestId?: string;
  details?: JsonObject;
  [key: string]: unknown;
}

export type MethodPaymentResponse = GatewayResponse<MethodPayment>;
export type PaymentMethodListResponse = GatewayResponse<{ methods: PaymentMethodInfo[] }>;

/** Options of `payments.listPaymentMethods()`. */
export interface ListPaymentMethodsOptions {
  /** Lists this method only (`QR` is sent as `QR_CODE`); `{ methods: [] }` when it is not open. */
  paymentMethod?: PaymentMethodCode | 'QR';
  /** Sale amount in minor units, sent together with `currency`; adds `pricing` to methods with a buyer fee. */
  amount?: string;
  /** ISO 4217 code, sent together with `amount`. */
  currency?: string;
}

/** `details` of 409 `payment.method_fee.quote_required`, `quote_expired` and `quote_mismatch`. */
export interface MethodFeeQuoteDetails {
  paymentMethod: PaymentMethodCode;
  /** The current price; null when the method no longer has a buyer fee (start again without a quote token). */
  pricing: PaymentMethodPricing | null;
}

/** The fee shares of a paid amount (payment detail, list and webhooks); only when the buyer paid more than the sale amount. */
export interface PaymentAmountBreakdown {
  baseAmount: string;
  methodFeeAmount: string;
  installmentFeeAmount: string;
}

/** `details` of 422 `payment.provider.none_eligible`. */
export interface ProviderNoneEligibleDetails {
  paymentMethod: PaymentMethodCode;
  candidates: Array<{
    providerCode: string;
    /** `INELIGIBLE`: final. `UNAVAILABLE` / `NOT_CHECKED`: the same request may be retried later. */
    outcome: 'INELIGIBLE' | 'UNAVAILABLE' | 'NOT_CHECKED';
    reason: string;
  }>;
}

// ─────────────────────────── Routing pin ───────────────────────────

/**
 * `routing.mode`. `PREFER` (the gateway's default): the first attempt goes to
 * the target, otherwise normal routing (`outcome: FALLBACK`). `STRICT`: only
 * the target; when it cannot take the payment, 422
 * `payment.routing.pin_not_eligible` before any bank call.
 */
export const RoutingPinMode: { readonly PREFER: 'PREFER'; readonly STRICT: 'STRICT' };
export type RoutingPinModeValue = (typeof RoutingPinMode)[keyof typeof RoutingPinMode];

export const RoutingPinOutcome: { readonly APPLIED: 'APPLIED'; readonly FALLBACK: 'FALLBACK' };
export type RoutingPinOutcomeValue = (typeof RoutingPinOutcome)[keyof typeof RoutingPinOutcome];

/** Why the target could not take the payment (`routing.reason`, `details.reason` of `pin_not_eligible`). The list may grow. */
export const RoutingPinReason: {
  readonly INACTIVE: 'INACTIVE';
  readonly MAINTENANCE: 'MAINTENANCE';
  readonly CAPACITY: 'CAPACITY';
  readonly ENVIRONMENT_MISMATCH: 'ENVIRONMENT_MISMATCH';
  readonly CURRENCY_NOT_SUPPORTED: 'CURRENCY_NOT_SUPPORTED';
  readonly AMOUNT_OUT_OF_RANGE: 'AMOUNT_OUT_OF_RANGE';
  readonly INSTALLMENT_NOT_AUTHORIZED: 'INSTALLMENT_NOT_AUTHORIZED';
  readonly THREE_DS_NOT_SUPPORTED: 'THREE_DS_NOT_SUPPORTED';
  readonly TWO_D_NOT_SUPPORTED: 'TWO_D_NOT_SUPPORTED';
  readonly BANK_NOT_ENABLED: 'BANK_NOT_ENABLED';
  readonly REWARD_BINDING: 'REWARD_BINDING';
};
export type RoutingPinReasonValue = (typeof RoutingPinReason)[keyof typeof RoutingPinReason];

export const RoutingPinErrorCode: {
  /** 400: `credentialId` is not one of your connections. */
  readonly CREDENTIAL_UNKNOWN: 'payment.routing.credential_unknown';
  /** 400: `providerCode` is not connected to your account. */
  readonly PROVIDER_NOT_CONNECTED: 'payment.routing.provider_not_connected';
  /** 400: the pin does not fit the request; `details.mismatch` is a `RoutingPinMismatch`. */
  readonly PIN_MISMATCH: 'payment.routing.pin_mismatch';
  /** 422 (`STRICT`): the target cannot take this payment; `details.reason`. Nothing was charged. */
  readonly PIN_NOT_ELIGIBLE: 'payment.routing.pin_not_eligible';
  /** 422 (`STRICT`): conflicts with a card reward selection bound to another connection. */
  readonly PIN_CONFLICT: 'payment.routing.pin_conflict';
  /** 500: the payment could not be completed; nothing was charged. Retry later. */
  readonly PIN_VIOLATION: 'payment.routing.pin_violation';
  /** 422: the installment quote was made with another pin (or without one). */
  readonly INSTALLMENT_QUOTE_PIN_MISMATCH: 'installment.quote.pin_mismatch';
};
export type RoutingPinErrorCodeValue = (typeof RoutingPinErrorCode)[keyof typeof RoutingPinErrorCode];

/** `details.mismatch` of 400 `payment.routing.pin_mismatch`. */
export const RoutingPinMismatch: {
  /** The connection does not belong to `routing.providerCode`. */
  readonly PROVIDER_CREDENTIAL: 'PROVIDER_CREDENTIAL';
  /** The method block's `providerCode` differs from `routing.providerCode`. */
  readonly BLOCK_PROVIDER: 'BLOCK_PROVIDER';
  /** The target does not support this payment method. */
  readonly PAYMENT_METHOD: 'PAYMENT_METHOD';
  /** Payment link: the target has no connection in the link's environment. */
  readonly ENVIRONMENT: 'ENVIRONMENT';
};
export type RoutingPinMismatchValue = (typeof RoutingPinMismatch)[keyof typeof RoutingPinMismatch];

/** `details` of 400 `payment.routing.pin_mismatch`. */
export interface RoutingPinMismatchDetails {
  mismatch: RoutingPinMismatchValue | string;
  providerCode: string | null;
  credentialId: string | null;
  paymentMethod?: string;
  environment?: PaymentConnectionEnvironmentValue;
  [key: string]: unknown;
}

export const ROUTING_PIN_FIELDS: readonly ['providerCode', 'credentialId', 'mode'];
export const ROUTING_PIN_RESULT_FIELDS: readonly ['requested', 'outcome', 'reason'];

/**
 * `routing` of a payment request: pins it to a provider and/or one of your
 * connections. At least one of `providerCode` and `credentialId`.
 */
export interface RoutingPin {
  /** A provider code connected to your account. */
  providerCode?: string;
  /** One of your connections (`payments.connections.list()` or the panel). */
  credentialId?: string;
  /** `PREFER` when left out. */
  mode?: RoutingPinModeValue;
}

/**
 * `routing` of a pinned payment's response, detail and webhooks, and of an
 * installment quote (`data.routing`). Absent without a pin.
 */
export interface RoutingPinResult {
  /** The pin as stored; a field not given is `null`. */
  requested: { providerCode: string | null; credentialId: string | null; mode: RoutingPinModeValue };
  /**
   * `null` only in an installment quote with a `STRICT` pin whose target does
   * not offer the installment (`offered: false`; `reason` says why).
   */
  outcome: RoutingPinOutcomeValue | null;
  /** `null` when `APPLIED`. */
  reason: RoutingPinReasonValue | string | null;
}

/** `data` of the `payments.installmentOptions()` answer (the fields named here; the rest as sent). */
export interface InstallmentOptionsData extends JsonObject {
  binding?: boolean;
  quoteToken?: string;
  expiresAt?: string;
  methods?: JsonObject;
  html?: string;
  /** Only on a quote requested with `routing`. */
  routing?: RoutingPinResult;
}

/** `details` of 422 `payment.routing.pin_not_eligible`. */
export interface RoutingPinNotEligibleDetails {
  reason: RoutingPinReasonValue | string;
  [key: string]: unknown;
}

/** `DELETED` only in `payment.connection.status_changed` (a deleted connection is not listed). */
export const PaymentConnectionStatus: { readonly ACTIVE: 'ACTIVE'; readonly MAINTENANCE: 'MAINTENANCE'; readonly INACTIVE: 'INACTIVE'; readonly DELETED: 'DELETED' };
export type PaymentConnectionStatusValue = (typeof PaymentConnectionStatus)[keyof typeof PaymentConnectionStatus];
export const PaymentConnectionEnvironment: { readonly LIVE: 'LIVE'; readonly TEST: 'TEST' };
export type PaymentConnectionEnvironmentValue = (typeof PaymentConnectionEnvironment)[keyof typeof PaymentConnectionEnvironment];
export const PAYMENT_CONNECTION_FIELDS: readonly (keyof PaymentConnection)[];

/** Webhook event of a connection whose status changed (maintenance, deactivation, reactivation, deletion). */
export const PaymentConnectionEvents: { readonly STATUS_CHANGED: 'payment.connection.status_changed' };
export type PaymentConnectionEventType = (typeof PaymentConnectionEvents)[keyof typeof PaymentConnectionEvents];
export const PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS: readonly ['credentialId', 'merchantId', 'providerCode', 'displayName', 'environment', 'status', 'previousStatus'];

/** `data` of `payment.connection.status_changed`. */
export interface PaymentConnectionStatusChangedData {
  credentialId: string;
  merchantId: string;
  providerCode: string;
  displayName: string;
  /** The connection's environment. */
  environment: PaymentConnectionEnvironmentValue | string;
  /** The new status; `DELETED` when the connection was deleted. */
  status: PaymentConnectionStatusValue | string;
  previousStatus: PaymentConnectionStatusValue | string;
  [key: string]: unknown;
}

/** One of your provider connections (`GET /payments/connections`). No secrets, no provider-side account numbers. */
export interface PaymentConnection {
  credentialId: string;
  /** The code to send in `routing.providerCode`. */
  providerCode: string;
  providerName: string;
  /** The name you gave the connection. */
  displayName: string;
  paymentMethods: Array<PaymentMethodCode | string>;
  environment: PaymentConnectionEnvironmentValue;
  status: PaymentConnectionStatusValue | string;
  supports2D: boolean;
  supports3DS: boolean;
  installment: boolean;
  currencies: string[];
}

export type PaymentConnectionListResponse = GatewayResponse<{ connections: PaymentConnection[] }>;

/** Options of `payments.connections.list()`. */
export interface ListPaymentConnectionsOptions {
  /** Lists the connections of this method only (`QR` is sent as `QR_CODE`). */
  paymentMethod?: PaymentMethodCode | 'QR';
}

/** `client.payments.connections`. */
export class PaymentConnectionsClient {
  /**
   * `GET /payments/connections` (signed, server only), ordered by
   * `providerCode`, then `displayName`; maintenance and inactive connections
   * included, deleted ones not. Call it at setup time: a `credentialId` does
   * not change, keep it in your configuration.
   */
  list(options?: ListPaymentConnectionsOptions): Promise<PaymentConnectionListResponse>;
}

// ─────────────────────────── Senetle Ödeme ───────────────────────────

/** One note of a promissory-note plan. */
export interface PromissoryNoteScheduleRow {
  /** Minor units, integer ≥ 1. */
  amount: string;
  /** `YYYY-MM-DD`. */
  dueDate: string;
}

/** Most rows of a schedule. */
export const PROMISSORY_NOTE_MAX_SCHEDULE_ITEMS: 24;

export const PromissoryNoteStatus: {
  readonly ISSUED: 'ISSUED';
  readonly PAID: 'PAID';
  readonly PROTESTED: 'PROTESTED';
  readonly CANCELLED: 'CANCELLED';
};
export type PromissoryNoteStatusValue = (typeof PromissoryNoteStatus)[keyof typeof PromissoryNoteStatus];

export const PromissoryNoteDocumentType: { readonly PROMISSORY_NOTE: 'PROMISSORY_NOTE'; readonly PAYMENT_ORDER: 'PAYMENT_ORDER' };
export type PromissoryNoteDocumentTypeValue = (typeof PromissoryNoteDocumentType)[keyof typeof PromissoryNoteDocumentType];

export const PromissoryNoteCancelResult: {
  readonly CANCELLED: 'CANCELLED';
  readonly ALREADY_CLOSED: 'ALREADY_CLOSED';
  readonly NOT_CANCELLABLE: 'NOT_CANCELLABLE';
  readonly FAILED: 'FAILED';
};
export type PromissoryNoteCancelResultValue = (typeof PromissoryNoteCancelResult)[keyof typeof PromissoryNoteCancelResult];

/** `cancelResults[].errorCode`: a Lunixi code (never the provider's), or null. */
export const PromissoryNoteCancelErrorCode: {
  readonly NOT_CANCELLABLE: 'payment.promissory_note.not_cancellable';
  /** Temporary; cancel again later. */
  readonly PROVIDER_UNAVAILABLE: 'payment.promissory_note.provider_unavailable';
  /** Permanent refusal. */
  readonly CANCEL_REJECTED: 'payment.promissory_note.cancel_rejected';
};
export type PromissoryNoteCancelErrorCodeValue = (typeof PromissoryNoteCancelErrorCode)[keyof typeof PromissoryNoteCancelErrorCode];

export const PromissoryNoteDocumentLocale: { readonly TR: 'tr-TR'; readonly EN: 'en-GB' };
export type PromissoryNoteDocumentLocaleValue = (typeof PromissoryNoteDocumentLocale)[keyof typeof PromissoryNoteDocumentLocale];

/** Webhook event types of a note (`payment.*` envelope, payload `promissoryNote`). */
export const PromissoryNoteEvents: {
  readonly PAID: 'payment.promissory_note.paid';
  readonly PROTESTED: 'payment.promissory_note.protested';
  readonly CANCELLED: 'payment.promissory_note.cancelled';
};
export type PromissoryNoteEventType = (typeof PromissoryNoteEvents)[keyof typeof PromissoryNoteEvents];

/** "Other banks" option of a `BANK_TRANSFER` payment's `bankCode` field (EFT/FAST from a bank not listed). */
export const BANK_TRANSFER_OTHER_BANKS_CODE: '9999';
/** Most items `listBankTransferExceptions()` returns. */
export const BANK_TRANSFER_EXCEPTION_LIMIT_MAX: 200;
export const PaymentBankTransferExceptionKind: { readonly LATE: 'LATE'; readonly UNDERPAID: 'UNDERPAID'; readonly OVERPAID: 'OVERPAID' };
export type PaymentBankTransferExceptionKindValue = (typeof PaymentBankTransferExceptionKind)[keyof typeof PaymentBankTransferExceptionKind];
export const PaymentBankTransferExceptionStatus: {
  readonly PENDING_DECISION: 'PENDING_DECISION';
  readonly ACCEPTED: 'ACCEPTED';
  readonly REFUND_PENDING: 'REFUND_PENDING';
  readonly REFUNDED: 'REFUNDED';
};
export type PaymentBankTransferExceptionStatusValue = (typeof PaymentBankTransferExceptionStatus)[keyof typeof PaymentBankTransferExceptionStatus];
/** Webhook events of a `BANK_TRANSFER` payment (`payment.*` envelope, payload `bankTransfer`). */
export const PaymentBankTransferEvents: {
  readonly PARTIALLY_RECEIVED: 'payment.bank_transfer.partially_received';
  readonly UNDERPAID: 'payment.bank_transfer.underpaid';
  readonly OVERPAID: 'payment.bank_transfer.overpaid';
  readonly LATE_ARRIVAL: 'payment.bank_transfer.late_arrival';
};
export type PaymentBankTransferEventType = (typeof PaymentBankTransferEvents)[keyof typeof PaymentBankTransferEvents];

/** A late, short or excess bank transfer (`GET /payments/bank-transfer/exceptions`). */
export interface BankTransferException {
  id: string;
  paymentId: string;
  kind: PaymentBankTransferExceptionKindValue | string;
  status: PaymentBankTransferExceptionStatusValue | string;
  environment: 'TEST' | 'LIVE' | string;
  amountMinor: string;
  currency: string;
  expectedMinor: string;
  receivedMinor: string;
  counterpartyNameMasked: string | null;
  /** The new linked payment opened when a late transfer was accepted. */
  acceptedPaymentId: string | null;
  refundSource: string | null;
  decidedAt: string | null;
  refundedAt: string | null;
  createdAt: string | null;
}

export interface BankTransferExceptionFilters {
  environment?: 'TEST' | 'LIVE';
  status?: PaymentBankTransferExceptionStatusValue;
  /** 1–200, default 50. */
  limit?: number;
}

export interface PromissoryNote {
  serialNumber: string;
  /** 1-based position in the plan. */
  sequence: number;
  /** Minor units. */
  amount: string;
  dueDate: string;
  status: PromissoryNoteStatusValue;
  paidAt: string | null;
  protestedAt: string | null;
  cancelledAt: string | null;
}

export interface PromissoryNoteCancelOutcome {
  serialNumber: string;
  result: PromissoryNoteCancelResultValue;
  /** Lunixi code for `NOT_CANCELLABLE` / `FAILED`; null otherwise. */
  errorCode: PromissoryNoteCancelErrorCodeValue | null;
}

export interface PromissoryNotes {
  paymentId: string;
  providerCode: string;
  documentType: PromissoryNoteDocumentTypeValue;
  /** Serial number of the issue (all notes of the payment). */
  rowSerialNumber: string;
  currency: string;
  /** Minor units. */
  totalAmount: string;
  notes: PromissoryNote[];
  /** Only in the answer of `cancelPromissoryNotes()`. */
  cancelResults?: PromissoryNoteCancelOutcome[];
}

export type PromissoryNotesResponse = GatewayResponse<PromissoryNotes>;

/** `payload.promissoryNote` of a `payment.promissory_note.*` webhook. */
export interface PromissoryNoteEventData {
  serialNumber: string;
  sequence: number;
  /** Minor units as a digit string. */
  amountMinor: string;
  dueDate: string;
  status: 'PAID' | 'PROTESTED' | 'CANCELLED';
  occurredAt: string;
}

export class InstallmentOptionsRequest {
  constructor(amount: string, currency: string);
  withBinOrPan(value: string): this;
  withInstallment(value: number): this;
  withCardBrand(value: string): this;
  /**
   * Limits the installment table to these counts (same rules as
   * `CreateIntentRequest.withEnabledInstallments()`).
   */
  withEnabledInstallments(counts: number[]): this;
  /** The `routing` you will charge with; the quote token is bound to it (`installment.quote.pin_mismatch` otherwise). */
  withRouting(value: RoutingPin): this;
  toJSON(): JsonObject;
}

/** `POST /payments/cards`: verify and store a card without a payment. Buyer and billing address are required. */
export class StoreCardRequest {
  constructor(card: CardDetails | CardDetailsFields, cardUserKey: string, callbackUrl: string);
  withCurrency(value: string): this;
  withBuyer(value: Buyer | BuyerFields): this;
  withBillingAddress(value: Address | AddressFields): this;
  toJSON(): JsonObject;
}

// ─────────────────────────── Split payments ───────────────────────────

export const SplitBehavior: {
  readonly APPROVE_THEN_DISBURSE: 'APPROVE_THEN_DISBURSE';
  readonly HOLD_CAPTURE: 'HOLD_CAPTURE';
  readonly CAPTURE_REVERSIBLE: 'CAPTURE_REVERSIBLE';
  readonly CAPTURE_IRREVERSIBLE: 'CAPTURE_IRREVERSIBLE';
};
export type SplitBehaviorValue = (typeof SplitBehavior)[keyof typeof SplitBehavior];

export const SplitPaymentStatus: {
  readonly COMPOSING: 'COMPOSING';
  readonly AUTHORIZING: 'AUTHORIZING';
  readonly AWAITING_3DS: 'AWAITING_3DS';
  readonly AWAITING_ACTION: 'AWAITING_ACTION';
  readonly AWAITING_CREDIT_APPROVAL: 'AWAITING_CREDIT_APPROVAL';
  readonly AWAITING_REPLACEMENT_CARD: 'AWAITING_REPLACEMENT_CARD';
  readonly AUTHORIZED: 'AUTHORIZED';
  readonly CAPTURING: 'CAPTURING';
  readonly COMPLETED: 'COMPLETED';
  readonly COMPENSATING: 'COMPENSATING';
  readonly VOIDED: 'VOIDED';
  readonly FAILED: 'FAILED';
  readonly RECONCILIATION_REQUIRED: 'RECONCILIATION_REQUIRED';
};
export type SplitPaymentStatusValue = (typeof SplitPaymentStatus)[keyof typeof SplitPaymentStatus];

/** Statuses of a running split payment; `createSplitPayment()` returns these answers instead of throwing. */
export const SPLIT_PAYMENT_IN_PROGRESS_STATUSES: readonly SplitPaymentStatusValue[];

export const SplitLegStatus: {
  readonly PENDING: 'PENDING';
  readonly AUTHORIZING: 'AUTHORIZING';
  readonly AWAITING_3DS: 'AWAITING_3DS';
  readonly AWAITING_ACTION: 'AWAITING_ACTION';
  readonly AUTHORIZED: 'AUTHORIZED';
  readonly CAPTURED: 'CAPTURED';
  readonly VOIDED: 'VOIDED';
  readonly REFUNDED: 'REFUNDED';
  readonly COMPENSATING: 'COMPENSATING';
  readonly FAILED: 'FAILED';
};
export type SplitLegStatusValue = (typeof SplitLegStatus)[keyof typeof SplitLegStatus];

export const SplitStepKind: { readonly CARD: 'CARD'; readonly METHOD: 'METHOD' };
export type SplitStepKindValue = (typeof SplitStepKind)[keyof typeof SplitStepKind];

export const SplitPendingStep: {
  readonly THREE_DS: 'THREE_DS';
  readonly START_METHOD: 'START_METHOD';
  readonly ACTION: 'ACTION';
  readonly RESULT_PENDING: 'RESULT_PENDING';
  readonly CREDIT_APPROVAL: 'CREDIT_APPROVAL';
  readonly CARD_INPUT: 'CARD_INPUT';
  readonly REPLACEMENT_CARD: 'REPLACEMENT_CARD';
};
export type SplitPendingStepValue = (typeof SplitPendingStep)[keyof typeof SplitPendingStep];

export const SplitLegRefundState: { readonly REFUND_PENDING: 'REFUND_PENDING'; readonly REFUNDED: 'REFUNDED'; readonly NOT_REFUNDABLE: 'NOT_REFUNDABLE' };
export type SplitLegRefundStateValue = (typeof SplitLegRefundState)[keyof typeof SplitLegRefundState];

export const SplitRefundStatus: { readonly PROCESSING: 'PROCESSING'; readonly COMPLETED: 'COMPLETED'; readonly PARTIAL: 'PARTIAL'; readonly FAILED: 'FAILED' };
export type SplitRefundStatusValue = (typeof SplitRefundStatus)[keyof typeof SplitRefundStatus];

export const SplitRefundLegStatus: { readonly PENDING: 'PENDING'; readonly SUCCEEDED: 'SUCCEEDED'; readonly FAILED: 'FAILED' };
export type SplitRefundLegStatusValue = (typeof SplitRefundLegStatus)[keyof typeof SplitRefundLegStatus];

export const PaymentSplitRole: { readonly PARENT: 'PARENT'; readonly LEG: 'LEG' };
export type PaymentSplitRoleValue = (typeof PaymentSplitRole)[keyof typeof PaymentSplitRole];

export const SplitReconciliationReason: {
  readonly REPLACEMENT_CARD_FAILED: 'REPLACEMENT_CARD_FAILED';
  readonly REPLACEMENT_WINDOW_EXPIRED: 'REPLACEMENT_WINDOW_EXPIRED';
  readonly BUYER_ABANDONED: 'BUYER_ABANDONED';
  readonly CAPTURE_NOT_RECOVERABLE: 'CAPTURE_NOT_RECOVERABLE';
};
export type SplitReconciliationReasonValue = (typeof SplitReconciliationReason)[keyof typeof SplitReconciliationReason];

/** Webhook event types of a split payment (the main result arrives as `payment.captured` / `payment.failed`). */
export const SplitPaymentEvents: {
  readonly COMPLETED: 'payment.split.completed';
  readonly VOIDED: 'payment.split.voided';
  readonly COMPENSATING: 'payment.split.compensating';
  readonly OUTCOME_PENDING: 'payment.split.outcome_pending';
  readonly RECONCILIATION_REQUIRED: 'payment.split.reconciliation_required';
  /** Leg event (needs `SPLIT_LEG_EVENTS_SUBSCRIPTION`). */
  readonly LEG_REFUND_PENDING: 'payment.split.leg_refund_pending';
};
export type SplitPaymentEventType = (typeof SplitPaymentEvents)[keyof typeof SplitPaymentEvents];

/** Event-type key that turns on leg events for a webhook endpoint (not an event type; `payment.*` does not include it). */
export const SPLIT_LEG_EVENTS_SUBSCRIPTION: 'payment.split.leg_events';

export const SplitPayErrorCode: {
  readonly METHODS_DISABLED: 'split_pay.validation.methods_disabled';
  readonly METHOD_NOT_ALLOWED: 'split_pay.validation.method_not_allowed';
  readonly PROVIDER_NOT_AVAILABLE: 'split_pay.validation.provider_not_available';
  readonly PROVIDER_NOT_SPLIT_ELIGIBLE: 'split_pay.validation.provider_not_split_eligible';
  readonly DUPLICATE_PROVIDER: 'split_pay.validation.duplicate_provider';
  readonly MULTIPLE_IRREVERSIBLE_LEGS: 'split_pay.validation.multiple_irreversible_legs';
  readonly LEG_BELOW_MINIMUM: 'split_pay.validation.leg_below_minimum';
  readonly LEG_OUTSIDE_PROVIDER_LIMITS: 'split_pay.validation.leg_outside_provider_limits';
  readonly CARD_LEG_COUNT_OUT_OF_RANGE: 'split_pay.validation.card_leg_count_out_of_range';
  readonly INVALID_INSTALLMENT: 'split_pay.validation.invalid_installment';
  readonly INSTALLMENT_QUOTE_REJECTED: 'split_pay.validation.installment_quote_rejected';
  readonly AMOUNT_MISMATCH: 'split_pay.validation.amount_mismatch';
  readonly LEG_COUNT_OUT_OF_RANGE: 'split_pay.validation.leg_count_out_of_range';
  readonly INVALID_LEG_AMOUNT: 'split_pay.validation.invalid_leg_amount';
  readonly CURRENCY_MISMATCH: 'split_pay.validation.currency_mismatch';
  readonly MISSING_CARD_TOKEN: 'split_pay.validation.missing_card_token';
  readonly STEP_NOT_ALLOWED: 'split_pay.step.not_allowed';
  readonly STEP_BUSY: 'split_pay.step.busy';
  readonly CONTINUATION_UNAVAILABLE: 'split_pay.continuation.unavailable';
  readonly RESUME_UNAVAILABLE: 'split_pay.resume.unavailable';
  readonly RESUME_ALREADY_OPENED: 'split_pay.resume.already_opened';
  readonly RESUME_PROOF_INVALID: 'split_pay.resume.proof_invalid';
  readonly RESUME_NOT_CONFIGURED: 'split_pay.resume.not_configured';
  readonly THREE_DS_RESTART_EXHAUSTED: 'split_pay.three_ds.restart_exhausted';
  readonly THREE_DS_RESTART_EXPIRED: 'split_pay.three_ds.restart_expired';
  readonly CHECKOUT_ORDER_NOT_OPEN: 'split_pay.checkout.order_not_open';
  readonly INSURANCE_REQUIRES_CARD_LEG: 'split_pay.insurance.requires_card_leg';
  readonly REFUND_AMOUNT_EXCEEDED: 'split_pay.refund.amount_exceeded';
  readonly REFUND_AMOUNT_NOT_DISTRIBUTABLE: 'split_pay.refund.amount_not_distributable';
  readonly REFUND_NOT_ALLOWED: 'split_pay.refund.not_allowed';
  readonly REFUND_INCOMPLETE: 'split_pay.refund.incomplete';
};
export type SplitPayErrorCodeValue = (typeof SplitPayErrorCode)[keyof typeof SplitPayErrorCode];

/** Checkout Form codes of payment options and the order lock. */
export const CheckoutFormErrorCode: {
  readonly PROVIDER_DISABLED_IN_FORM: 'payment.provider.disabled_in_form';
  readonly BANK_NOT_ENABLED: 'payment.method.bank_not_enabled';
  readonly METHOD_SELECTION_ATTEMPTS_EXHAUSTED: 'payment.method.selection_attempts_exhausted';
  readonly ORDER_LOCKED: 'payment.checkout.order_locked';
};
export type CheckoutFormErrorCodeValue = (typeof CheckoutFormErrorCode)[keyof typeof CheckoutFormErrorCode];

/** `details.reason` of 409 `split_pay.step.not_allowed`. */
export type SplitStepNotAllowedReason =
  | 'SPLIT_NOT_WAITING'
  | 'NOT_CURRENT_LEG'
  | 'LEG_NOT_STARTABLE'
  | 'PROVIDER_MISMATCH'
  | 'METHOD_MISMATCH'
  | 'SPLIT_EXPIRED'
  | 'REPLACEMENT_WINDOW_CLOSED'
  | 'CARD_LEG_REQUIRED'
  | 'CARD_SOURCE_UNSUPPORTED';
/** `details.reason` of 409 `split_pay.refund.not_allowed`. */
export type SplitRefundNotAllowedReason = 'SPLIT_NOT_COMPLETED' | 'SPLIT_IN_PROGRESS' | 'COMPENSATION_REFUND_PENDING';
/** `details.reason` of 409 `split_pay.checkout.order_not_open`. */
export type SplitOrderNotOpenReason = 'ORDER_NOT_OPEN' | 'METHOD_IN_PROGRESS' | 'WALLET_PAYMENT_IN_PROGRESS' | 'METHOD_PINNED' | 'ORDER_LOCKED';
/** `details.reason` of 410 `split_pay.resume.unavailable`. */
export type SplitResumeUnavailableReason = 'INVALID' | 'EXPIRED';
/** `details.reason` of 410 `split_pay.three_ds.restart_expired`. */
export type SplitThreeDsRestartExpiredReason = 'THREE_DS_CLOSED' | 'THREE_DS_SESSION_EXPIRED';

/**
 * How the Checkout Form opens a card leg's 3D Secure in a split payment
 * (panel: Form Settings → 3D Secure → 3D Secure display; set in the panel, not
 * through the API). INLINE (default): a window over the form, restarted once on
 * a separate page if the bank does not allow a window. REDIRECT: a separate
 * page; the remaining steps run on the hosted continuation page.
 */
export const ThreeDsDisplay: { readonly INLINE: 'INLINE'; readonly REDIRECT: 'REDIRECT' };
export type ThreeDsDisplayValue = (typeof ThreeDsDisplay)[keyof typeof ThreeDsDisplay];

/** `completion.outcome` and the `status` posted to your `callbackUrl` when a split payment concludes on the continuation page. */
export const SplitCompletionOutcome: { readonly SUCCESS: 'success'; readonly FAILURE: 'failure'; readonly PENDING: 'pending' };
export type SplitCompletionOutcomeValue = (typeof SplitCompletionOutcome)[keyof typeof SplitCompletionOutcome];

/**
 * Fields of the signed form POST (`application/x-www-form-urlencoded`) your
 * `callbackUrl` receives when a split payment concludes on the continuation
 * page. Same fields and signature as the single-card 3D Secure return.
 * Informational: confirm with the `payment.captured` webhook or `GET /payments/{paymentId}`.
 */
export interface SplitMerchantCallbackFields {
  /** The order's payment record (main payment); leg ids are not sent. */
  paymentId: string;
  /** Your order reference; only when set on the intent. */
  orderId?: string;
  status: SplitCompletionOutcomeValue;
  /** `'true'` only when `status` is `success`. */
  success: 'true' | 'false';
  /** The split payment status (e.g. `COMPLETED`, `VOIDED`). */
  code: SplitPaymentStatusValue | string;
  message: string;
  /** ISO 8601. */
  _timestamp: string;
  /** `v2=<hex>`. */
  _signature: string;
}

/** Result of a split payment that concluded on the continuation page. */
export interface SplitPaymentCompletion {
  outcome: SplitCompletionOutcomeValue;
  /** The split payment status. */
  code: SplitPaymentStatusValue | string;
  message: string;
  /** The order's payment record (main payment). */
  paymentId: string;
  orderId: string | null;
  /** The POST to your `callbackUrl`; null when the intent has no `callbackUrl` (the page shows the result). */
  merchantCallback: { url: string; method: 'POST'; fields: SplitMerchantCallbackFields } | null;
}

/** `details` of 400 `split_pay.refund.amount_exceeded`. */
export interface SplitRefundAmountExceededDetails {
  splitPaymentId: string;
  refundAmount: string;
  refundableAmount: string;
  nonRefundableAmount: string;
}

/** Body fields of `POST /payments/split`. */
export const SPLIT_PAYMENT_FIELDS: readonly string[];
/** Fields of one leg of `POST /payments/split`. */
export const SPLIT_PAYMENT_LEG_FIELDS: readonly string[];
/** Method blocks a non-card split payment leg can carry (no meal card, open banking or shopping loan). */
export const SPLIT_LEG_BLOCK_FIELDS: readonly ['mobileBilling', 'wallet', 'promissoryNote'];
/** Most legs of a split payment. */
export const SPLIT_MAX_LEGS: 5;

export interface SplitCardLegOptions {
  /** 3D Secure for this leg; the split's `callbackUrl` is then required. */
  force3D?: boolean;
  /** 1–36; from 2 upwards `installmentQuoteToken` is required. */
  installment?: number;
  /** Quote from `installmentOptions()` with this leg's amount (no intent). */
  installmentQuoteToken?: string;
  /** Pins this leg to a provider and/or one of your connections. */
  routing?: RoutingPin;
}

export interface SplitMethodLegOptions {
  /** `pricing.quoteToken` of the method listed with this leg's amount; required when the method has `pricing`. */
  methodFeeQuoteToken?: string;
  /** Pins this leg to one of the provider's connections; a `providerCode` in it must equal the leg's. */
  routing?: RoutingPin;
}

export class SplitPaymentRequest {
  /** `totalAmount`: minor units, the sum of the leg amounts. `ownerRef`: your customer's card owner key. */
  constructor(totalAmount: string, currency: string, ownerRef: string);
  withOrderId(value: string): this;
  withCallbackUrl(value: string): this;
  /** Required. Every leg goes to the payment provider with this buyer. */
  withBuyer(value: Buyer | BuyerFields): this;
  /** Required. */
  withBillingAddress(value: Address | AddressFields): this;
  /** Required when a basket item is `PHYSICAL`. */
  withShippingAddress(value: Address | AddressFields): this;
  /** At least one item; `price` values add up to `totalAmount`. */
  withBasketItems(value: Array<BasketItem | BasketItemFields>): this;
  /** A stored card of `ownerRef`. */
  addCardLeg(cardToken: string, amount: string, options?: SplitCardLegOptions): this;
  /** New-card 2D sale with rewards in the existing split request. */
  addRewardCardLeg(card: CardDetails | CardDetailsFields, amount: string, selectionId: string, amountMinor: string, options?: Pick<SplitCardLegOptions, 'installment' | 'installmentQuoteToken'>): this;
  /**
   * A non-card leg with the `direct/payment` block. `providerCode` is required
   * (a provider with `splitEligible: true`). Promissory note: `noteCount` in
   * `fields`, no schedule.
   */
  addMethodLeg(paymentMethod: Exclude<PaymentMethodCode, 'CARD'> | string, providerCode: string, amount: string, fields?: MethodFields, options?: SplitMethodLegOptions): this;
  /** Checks the body (`ConfigurationError`) and returns it. */
  toJSON(): JsonObject;
}

/** A step of a split payment, in the order the platform set. */
export interface SplitPaymentStep {
  legId: string;
  sequence: number;
  kind: SplitStepKindValue;
  paymentMethod: PaymentMethodCode | string;
  /** Non-card leg's provider; null for a card. */
  providerCode: string | null;
  splitBehavior: SplitBehaviorValue;
  /** Minor units. */
  amount: string | null;
  status: SplitLegStatusValue;
  /** Payment record of a non-card leg (`paymentId` of the action endpoints); null for a card or before it starts. */
  paymentId: string | null;
  /** This card replaces the card leg with this id (shortfall after a failed capture). */
  replacesLegId: string | null;
  /** The payment waits at this step. */
  current: boolean;
}

/** What the split payment waits for. */
export interface SplitPaymentPendingStep {
  legId: string;
  sequence: number;
  step: SplitPendingStepValue;
  paymentMethod: PaymentMethodCode | string;
  providerCode: string | null;
  amount: string | null;
  /** Non-card leg's payment record; null for a card. */
  paymentId: string | null;
  /** Open action (`step: ACTION`). */
  actionId: string | null;
  /** Card 3D Secure: where to send the buyer. */
  redirectPath: string | null;
  /** The action opened by this call, without secrets; null otherwise. */
  action: (PaymentAction & { status?: string }) | null;
}

/** A leg in the create / continue answer. */
export interface SplitPaymentLegSummary {
  id: string;
  sequence: number;
  legStatus: SplitLegStatusValue;
  paymentIntentId: string | null;
  paymentMethod?: PaymentMethodCode | string;
  splitBehavior?: SplitBehaviorValue;
  providerCode?: string | null;
  legAmount?: string;
  installmentCount?: number;
  replacesLegId?: string | null;
}

export interface SplitPaymentResult {
  splitPaymentId: string;
  /**
   * Checkout Form split answers only (`form/split/init`, `form/split/status`
   * and the continuation page): the main (checkout) payment's `paymentId`,
   * the id sent to your `callbackUrl`. Absent on `POST /payments/split`.
   */
  paymentId?: string;
  status: SplitPaymentStatusValue;
  /** The same Idempotency-Key was used before; no new payment was created. */
  duplicate: boolean;
  needsReconciliation: boolean;
  /** Another request is processing this split payment; read it again shortly. */
  lockContended: boolean;
  pendingLeg?: {
    id: string;
    sequence: number;
    paymentIntentId: string | null;
    redirectPath?: string;
    step?: SplitPendingStepValue;
    actionId?: string | null;
    paymentMethod?: string;
    providerCode?: string | null;
    legAmount?: string;
  };
  legs: SplitPaymentLegSummary[];
  steps: SplitPaymentStep[];
  pendingStep: SplitPaymentPendingStep | null;
  /** End of the payment window; null when there is none or the non-reversible leg has started. */
  expiresAt: string | null;
  /**
   * Checkout Form split answers only (form and continuation page): the
   * 3D Secure display the payment started with. Absent on `POST /payments/split`.
   */
  threeDsDisplay?: ThreeDsDisplayValue;
  /**
   * Continuation page answers only: the result once the split payment has
   * concluded, `null` while steps remain. Absent on `POST /payments/split`.
   */
  completion?: SplitPaymentCompletion | null;
}

export type SplitPaymentResponse = GatewayResponse<SplitPaymentResult>;

export interface SplitPaymentAggregate {
  totalAmount: string;
  legsAmount: string;
  amountsBalanced: boolean;
  legCount: number;
  capturedAmount: string;
  authorizedAmount: string;
  compensatedAmount: string;
  legStatusBreakdown: Array<{ status: SplitLegStatusValue; count: number; amount: string }>;
}

/** A leg in `getSplitPayment()`. The card token is never returned. */
export interface SplitPaymentLegDetail {
  id: string;
  sequence: number;
  legAmount: string;
  installmentCount: number;
  /** Leg amount plus the installment fee; null before the leg is charged. */
  chargeAmount: string | null;
  /** Refund ceiling of the leg; null before the leg is charged. */
  capturedAmount: string | null;
  refundedAmount: string | null;
  legStatus: SplitLegStatusValue;
  paymentMethod: PaymentMethodCode | string | null;
  providerCode: string | null;
  paymentIntentId: string | null;
  paymentIntentStatus: string | null;
  refundState: SplitLegRefundStateValue | null;
  compensationRefund: {
    status: 'PENDING' | 'COMPLETED';
    amount: string;
    attempt: number;
    requestedAt: string | null;
    nextAttemptAt: string | null;
    lastErrorCode: string | null;
    refundedAt: string | null;
  } | null;
  dispute: { state: string; disputedAmount: string; openChargebackCount: number } | null;
  cardTokenMasked: string | null;
  cardLast4: string | null;
  cardBrand: string | null;
  threeDRequired: boolean;
  failureReason: { normalizedCode: string | null; providerMessage: string | null; occurredAt: string | null } | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface SplitPaymentListItem {
  id: string;
  orderId: string | null;
  status: SplitPaymentStatusValue;
  currency: string;
  ownerScope: string;
  createdAt: string;
  updatedAt: string;
  aggregate: SplitPaymentAggregate;
  needsReconciliation: boolean;
}

export interface SplitPaymentDetail extends SplitPaymentListItem {
  ownerRef: string;
  legs: SplitPaymentLegDetail[];
  /** What can still be refunded from the main payment. */
  refund: { refundableAmount: string; nonRefundableAmount: string; refundedAmount: string };
  /** Chargebacks on the legs; the main payment's status does not change. */
  dispute: { hasDispute: boolean; disputedAmount: string; legCount: number };
  [key: string]: unknown;
}

export type SplitPaymentDetailResponse = GatewayResponse<SplitPaymentDetail>;

export interface ListSplitPaymentsFilters {
  status?: SplitPaymentStatusValue | SplitPaymentStatusValue[];
  currency?: string | string[];
  createdFrom?: string;
  createdTo?: string;
  orderId?: string;
  ownerRef?: string;
  /** 1–100, default 25. */
  limit?: number;
  /** `pageInfo.endCursor` of the previous page. */
  after?: string;
}

export type SplitPaymentListResponse = GatewayResponse<{
  items: SplitPaymentListItem[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  totalCount: null;
}>;

export interface SplitRefundLegResult {
  legId: string;
  sequence: number;
  paymentIntentId: string;
  paymentMethod: PaymentMethodCode | string | null;
  providerCode: string | null;
  /** Minor units refunded from this leg in this request. */
  amount: string;
  status: SplitRefundLegStatusValue;
  errorCode: string | null;
}

export interface SplitRefundResult {
  refundRequestId: string;
  splitPaymentId: string;
  /** Checkout Form main payment; null for an API split payment. */
  parentPaymentId: string | null;
  orderId: string | null;
  currency: string;
  status: SplitRefundStatusValue;
  requestedAmount: string;
  refundedAmount: string;
  /** A completed request repeated with the same key; nothing was sent to the bank. */
  duplicate: boolean;
  legs: SplitRefundLegResult[];
  /** What is left to refund after this request. */
  refundableAmount: string;
  /** Amount of the non-reversible legs (never refunded). */
  nonRefundableAmount: string;
}

export type SplitRefundResponse = GatewayResponse<SplitRefundResult>;

/** `split` of a payment row (`list({ includeLegs })`, `get()`); absent or null for other payments. */
export interface PaymentSplitRef {
  splitPaymentId: string;
  role: PaymentSplitRoleValue;
  /** Checkout Form main payment of a leg; null otherwise. */
  parentPaymentId: string | null;
  /** Position of a leg; null on the main payment. */
  legSequence: number | null;
}

/** Filters of `payments.list()`. */
export interface ListPaymentsFilters {
  page?: number;
  limit?: number;
  status?: string;
  customerId?: string;
  /** Also return each split payment leg as its own row (default: one row per split payment). */
  includeLegs?: boolean;
}

/** One leg in the `legs[]` of a split payment's main result webhook (`payment.captured` / `payment.failed`, `settlementMode: 'SPLIT'`). */
export interface SplitEventLeg {
  legId: string;
  sequence: number;
  /** Minor units as a digit string. */
  amountMinor: string;
  legStatus: SplitLegStatusValue;
  paymentIntentId: string | null;
  paymentMethod?: PaymentMethodCode | string;
  providerCode?: string;
  refundState?: SplitLegRefundStateValue;
}

export interface CardRewardSelection { selectionId: string; amountMinor: string; }
export interface CardRewardOptionsRequest {
  orderId: string; amount: string; currency: string; installment?: number; installmentQuoteToken?: string;
}
export interface CardRewardQueryRequest extends CardRewardOptionsRequest {
  optionId: string; card: CardDetailsFields; emailAddress: string; ipAddress: string;
}
export interface CardRewardAllocation {
  programId: string; currency: string; totalAmountMinor: string;
  requestedRewardAmountMinor: string; requestedCardAmountMinor: string;
  status: 'REQUESTED' | 'CONFIRMED' | 'UNCONFIRMED';
  actual?: { rewardAmountMinor: string; cardAmountMinor: string };
}
export class PaymentClient {
  /** Your provider connections, the targets of `routing.credentialId`. */
  readonly connections: PaymentConnectionsClient;
  /** Signed read, no charge or points reservation. */
  listCardRewards(request: CardRewardOptionsRequest): Promise<JsonObject>;
  /** Signed read, bound to this order, card, amount and installment quote. */
  queryCardRewards(request: CardRewardQueryRequest): Promise<JsonObject>;
  createIntent(request: CreateIntentRequest | JsonObject, idempotencyKey?: string | null): Promise<CheckoutIntent | CheckoutIntentEnvelope>;
  createMarketplaceIntent(request: JsonObject, idempotencyKey?: string | null): Promise<CheckoutIntent | CheckoutIntentEnvelope>;
  capture(intentId: string, amount?: string, idempotencyKey?: string | null): Promise<JsonObject>;
  refund(intentId: string, amount?: string, reason?: string | null, idempotencyKey?: string | null): Promise<JsonObject>;
  /** Refund of a captured LIVE payment to the buyer's wallet (`payment:refund-to-wallet`); the key is required. Falls back to the card when no wallet user is found. */
  refundToWallet(intentId: string, request: RefundToWalletRequest, idempotencyKey: string): Promise<JsonObject>;
  /** Read-only: whether a refund to the wallet can be offered (nothing moves; the default destination stays the card). */
  refundToWalletEligibility(intentId: string, request?: RefundToWalletEligibilityRequest): Promise<{ data: RefundToWalletEligibility } & JsonObject>;
  void(intentId: string, idempotencyKey?: string | null): Promise<JsonObject>;
  /**
   * `POST /payments/direct/payment`, also the only server-side card charge
   * (`withCard`, `withForce3D(true)` for 3D Secure). `idempotencyKey` is
   * required. A declined payment throws `ValidationError` (HTTP 400). Without
   * `providerCode` on a `PLATFORM` method, 422 `payment.provider.none_eligible`
   * (`ApiError`, `details`: `ProviderNoneEligibleDetails`) means no connected
   * provider could take the payment; nothing was charged.
   */
  directMethodPayment(request: DirectMethodPaymentRequest | JsonObject, idempotencyKey: string): Promise<MethodPaymentResponse>;
  /** `POST /payments/{paymentId}/actions/{actionId}/confirm`. A rejected code throws `ApiError` (HTTP 422, `details.attemptsRemaining`). */
  confirmPaymentAction(paymentId: string, actionId: string, input: PaymentActionConfirmInput): Promise<MethodPaymentResponse>;
  /** `POST /payments/{paymentId}/actions/{actionId}/resend`. Confirm with the new `data.action.id`. */
  resendPaymentAction(paymentId: string, actionId: string): Promise<MethodPaymentResponse>;
  /** `GET /payments/methods`; `{ paymentMethod }` adds `?paymentMethod=` (400 `payment.method.unknown` for an unknown code); `{ amount, currency }` adds `pricing`. */
  listPaymentMethods(options?: ListPaymentMethodsOptions): Promise<PaymentMethodListResponse>;
  /** `GET /payments/methods`. */
  listPaymentMethods(): Promise<PaymentMethodListResponse>;
  /** `GET /payments/bank-transfer/exceptions` (signed): late, short and excess bank transfers. */
  listBankTransferExceptions(filters?: BankTransferExceptionFilters): Promise<GatewayResponse<{ items: BankTransferException[] }>>;
  /** `POST /payments/bank-transfer/exceptions/{id}/accept` (signed, `payment:refund`). `OVERPAID` cannot be accepted. */
  acceptBankTransferException(exceptionId: string): Promise<GatewayResponse<BankTransferException | null>>;
  /** `POST /payments/bank-transfer/exceptions/{id}/refunded` (signed, `payment:refund`): you refunded the sender yourself. */
  markBankTransferExceptionRefunded(exceptionId: string): Promise<GatewayResponse<BankTransferException | null>>;
  /** `GET /payments/{paymentId}/promissory-notes` (signed). 404 `payment.promissory_note.not_found` when the payment has no notes. */
  getPromissoryNotes(paymentId: string): Promise<PromissoryNotesResponse>;
  /**
   * `POST /payments/{paymentId}/promissory-notes/cancel` (signed). Without
   * `serialNumbers` every open note is cancelled; the result is per note in
   * `cancelResults`. The payment stays `CAPTURED`.
   */
  cancelPromissoryNotes(paymentId: string, serialNumbers?: string[] | null, idempotencyKey?: string | null): Promise<PromissoryNotesResponse>;
  /** `GET /payments/{paymentId}/promissory-notes/document` (signed): the printable notes, `contentType` `application/pdf`. */
  downloadPromissoryNoteDocument(paymentId: string, locale?: PromissoryNoteDocumentLocaleValue | null): Promise<BinaryResponse>;
  binInfo(binOrPan: string): Promise<JsonObject>;
  /** The answer's `data` carries `routing` (`InstallmentOptionsData`) on a quote requested with a pin. */
  installmentOptions(request: InstallmentOptionsRequest | JsonObject): Promise<JsonObject>;
  cardTaxonomy(): Promise<JsonObject>;
  storeCard(request: StoreCardRequest | JsonObject, idempotencyKey?: string | null): Promise<JsonObject>;
  listStoredCards(cardUserKey: string): Promise<JsonObject>;
  getStoredCard(storedCardToken: string): Promise<JsonObject>;
  deactivateStoredCard(storedCardToken: string, idempotencyKey?: string | null): Promise<JsonObject>;
  get(intentId: string): Promise<JsonObject>;
  /** `GET /payments`; `includeLegs: true` also returns split payment legs as rows (`split.role` `LEG`). */
  list(filters?: ListPaymentsFilters | JsonObject): Promise<JsonObject>;
  /**
   * `POST /payments/split` (signed, `idempotencyKey` required). Continue after
   * a step with the same request and the same key. A running payment's answer
   * (HTTP 400 with the status as `code`) is returned, not thrown; a failed one
   * throws `ValidationError` (`response.data` carries the split).
   */
  createSplitPayment(request: SplitPaymentRequest | JsonObject, idempotencyKey: string): Promise<SplitPaymentResponse>;
  /** `GET /payments/split/{splitPaymentId}`. */
  getSplitPayment(splitPaymentId: string): Promise<SplitPaymentDetailResponse>;
  /** `GET /payments/split`; a list filter is sent as repeated parameters. */
  listSplitPayments(filters?: ListSplitPaymentsFilters): Promise<SplitPaymentListResponse>;
  /**
   * `POST /payments/split/{splitPaymentId}/refund` (signed, `idempotencyKey`
   * required). Incomplete: throws `ValidationError` with code
   * `split_pay.refund.incomplete` and the per-leg result in `response.data`.
   */
  refundSplitPayment(splitPaymentId: string, amount: string, reason?: string | null, idempotencyKey?: string | null): Promise<SplitRefundResponse>;
  failoverRecoveryAnalytics(filters?: JsonObject): Promise<JsonObject>;
  providerCredentialAnalytics(credentialId: string, filters?: JsonObject): Promise<JsonObject>;
}

// ───────────────────────────── Reference data ─────────────────────────────

export interface AddressReferenceItem {
  code: string;
  name: string;
}

export type AddressReferenceResponse = GatewayResponse<{ items: AddressReferenceItem[] }>;

/** Türkiye address codes (Lunixi) for `ADDRESS` fields. An empty list: that level is not published yet. */
export class ReferenceClient {
  /** `GET /reference/tr-address/provinces` (codes `01`–`81`). */
  listProvinces(): Promise<AddressReferenceResponse>;
  /** `GET /reference/tr-address/districts?provinceCode=…`. */
  listDistricts(provinceCode: string): Promise<AddressReferenceResponse>;
  /** `GET /reference/tr-address/neighborhoods?districtCode=…`. */
  listNeighborhoods(districtCode: string): Promise<AddressReferenceResponse>;
}

// ───────────────────────────── Payment links ─────────────────────────────

export const PaymentLinkUsage: { readonly SINGLE_USE: 'SINGLE_USE'; readonly MULTI_USE: 'MULTI_USE' };
export type PaymentLinkUsageValue = (typeof PaymentLinkUsage)[keyof typeof PaymentLinkUsage];

export const PaymentLinkAmountMode: { readonly FIXED: 'FIXED'; readonly OPEN: 'OPEN'; readonly ITEMIZED: 'ITEMIZED' };
export type PaymentLinkAmountModeValue = (typeof PaymentLinkAmountMode)[keyof typeof PaymentLinkAmountMode];

export const PaymentLinkState: {
  readonly ACTIVE: 'ACTIVE';
  readonly PAUSED: 'PAUSED';
  readonly COMPLETED: 'COMPLETED';
  readonly EXPIRED: 'EXPIRED';
  readonly DEACTIVATED: 'DEACTIVATED';
  readonly TAKEN_DOWN: 'TAKEN_DOWN';
};
export type PaymentLinkStateValue = (typeof PaymentLinkState)[keyof typeof PaymentLinkState];

export const PaymentLinkAttemptState: {
  readonly OPEN: 'OPEN';
  readonly BOUND: 'BOUND';
  readonly SUCCEEDED: 'SUCCEEDED';
  readonly FAILED: 'FAILED';
  readonly EXPIRED: 'EXPIRED';
  readonly ABANDONED: 'ABANDONED';
  readonly NEEDS_REVIEW: 'NEEDS_REVIEW';
};
export type PaymentLinkAttemptStateValue = (typeof PaymentLinkAttemptState)[keyof typeof PaymentLinkAttemptState];

export const PaymentLinkEnvironment: { readonly TEST: 'TEST'; readonly LIVE: 'LIVE' };
export type PaymentLinkEnvironmentValue = (typeof PaymentLinkEnvironment)[keyof typeof PaymentLinkEnvironment];

/** The link page always asks all five buyer fields: `REQUIRED` is the only value. */
export const BuyerFieldRequirement: { readonly REQUIRED: 'REQUIRED' };
export type BuyerFieldRequirementValue = (typeof BuyerFieldRequirement)[keyof typeof BuyerFieldRequirement];

export const CustomFieldType: {
  readonly TEXT: 'TEXT';
  readonly NUMBER: 'NUMBER';
  readonly EMAIL: 'EMAIL';
  readonly PHONE: 'PHONE';
  readonly DATE: 'DATE';
  readonly SELECT: 'SELECT';
  readonly CHECKBOX: 'CHECKBOX';
  readonly TCKN: 'TCKN';
  readonly VKN: 'VKN';
};
export type CustomFieldTypeValue = (typeof CustomFieldType)[keyof typeof CustomFieldType];

export const PaymentLinkButtonLabel: { readonly PAY: 'PAY'; readonly DONATE: 'DONATE'; readonly BUY: 'BUY'; readonly BOOK: 'BOOK' };
export type PaymentLinkButtonLabelValue = (typeof PaymentLinkButtonLabel)[keyof typeof PaymentLinkButtonLabel];

export const PaymentLinkDeliveryChannel: { readonly EMAIL: 'EMAIL'; readonly SMS: 'SMS' };
export type PaymentLinkDeliveryChannelValue = (typeof PaymentLinkDeliveryChannel)[keyof typeof PaymentLinkDeliveryChannel];

export const PaymentLinkQrFormat: { readonly SVG: 'svg'; readonly PNG: 'png' };
export type PaymentLinkQrFormatValue = (typeof PaymentLinkQrFormat)[keyof typeof PaymentLinkQrFormat];

export const PaymentLinkLocale: { readonly TR: 'tr'; readonly EN: 'en' };
export type PaymentLinkLocaleValue = (typeof PaymentLinkLocale)[keyof typeof PaymentLinkLocale];

/** Declarable link image types. The stored bytes must match the declared type; SVG is never accepted. */
export const PaymentLinkImageContentType: { readonly PNG: 'image/png'; readonly JPEG: 'image/jpeg'; readonly WEBP: 'image/webp' };
export type PaymentLinkImageContentTypeValue = (typeof PaymentLinkImageContentType)[keyof typeof PaymentLinkImageContentType];

/** Every definition field of a payment link, in REST (camelCase) spelling. */
export const PAYMENT_LINK_SPEC_FIELDS: readonly (keyof PaymentLinkSpecFields)[];
/** Create-only body fields besides `PAYMENT_LINK_SPEC_FIELDS`. */
export const PAYMENT_LINK_CREATE_ONLY_FIELDS: readonly ['environment'];

export interface PaymentLinkItemFields {
  /** Permanent identity of the line; generated (`it_…`) when omitted. */
  itemKey?: string;
  name: string;
  description?: string;
  /** Integer, minor units. */
  unitPriceMinor: string;
  minQuantity?: number;
  maxQuantity?: number;
  /** Units available for this line; `null` = unlimited. */
  capacity?: number | null;
  imageAssetId?: string | null;
  /** Lunixi product category; optional. Unknown values: 400. */
  productCategory?: ProductCategory;
}

export interface PaymentLinkCustomFieldFields {
  key: string;
  label: string;
  fieldType: CustomFieldTypeValue;
  required?: boolean;
  options?: string[];
  maxLength?: number;
  helpText?: string;
}

export interface PaymentLinkBuyerFields {
  name?: BuyerFieldRequirementValue;
  email?: BuyerFieldRequirementValue;
  phone?: BuyerFieldRequirementValue;
  address?: BuyerFieldRequirementValue;
  identityNumber?: BuyerFieldRequirementValue;
}

export interface PaymentLinkRecipient {
  name?: string;
  email?: string;
  /** E.164, e.g. `+905321112233`. */
  phone?: string;
}

export interface PaymentLinkPrefill {
  name?: string;
  surname?: string;
  email?: string;
  phone?: string;
  identityNumber?: string;
  address?: string;
  city?: string;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  zipCode?: string;
}

export interface PaymentLinkVerification {
  required: boolean;
  channel?: PaymentLinkDeliveryChannelValue;
}

export interface PaymentLinkReminders {
  enabled: boolean;
  intervalHours?: number;
  maxCount?: number;
}

export interface PaymentLinkCheckoutPolicy {
  requireThreeDs?: boolean;
  paymentMethods?: string[];
  /**
   * Installment counts the form may offer; empty or left out = no restriction.
   * Otherwise integers 1–36, no duplicates, 1 included; sent in ascending order.
   */
  enabledInstallments?: number[];
  /**
   * Provider / connection pin of every payment of the link (create and
   * update). The answer gives it back as `{ providerCode, credentialId, mode }`
   * (a field not given is `null`).
   */
  routing?: RoutingPin;
}

/**
 * The definition of a payment link (REST, camelCase). Amounts are canonical strings in
 * minor units. Times are ISO-8601 strings (a `Date` is accepted on input).
 */
export interface PaymentLinkSpecFields {
  usage: PaymentLinkUsageValue;
  amountMode: PaymentLinkAmountModeValue;
  currency: string;
  amountMinor?: string;
  minAmountMinor?: string | null;
  maxAmountMinor?: string | null;
  suggestedAmountsMinor?: string[];
  quantityEnabled?: boolean;
  minQuantity?: number;
  maxQuantity?: number;
  items?: PaymentLinkItemFields[];
  capacity?: number | null;
  title: string;
  description?: string;
  imageAssetId?: string | null;
  successMessage?: string;
  successRedirectUrl?: string | null;
  taxNote?: string;
  locale?: PaymentLinkLocaleValue;
  startsAt?: string | Date | null;
  expiresAt?: string | Date | null;
  eventAt?: string | Date | null;
  buttonLabelKey?: PaymentLinkButtonLabelValue | null;
  requireTermsAcceptance?: boolean;
  buyerFields?: PaymentLinkBuyerFields | null;
  customFields?: PaymentLinkCustomFieldFields[];
  recipient?: PaymentLinkRecipient | null;
  prefill?: PaymentLinkPrefill | null;
  verification?: PaymentLinkVerification | null;
  reminders?: PaymentLinkReminders | null;
  checkout?: PaymentLinkCheckoutPolicy | null;
  reference?: string;
  tags?: string[];
  branchCode?: string;
  salesChannel?: string;
  campaign?: string;
  agentCode?: string;
  merchantNotifyEmails?: string[];
  metadata?: Record<string, string> | null;
}

export interface CreatePaymentLinkBody extends PaymentLinkSpecFields {
  /** Optional; must equal the API key's environment. */
  environment?: PaymentLinkEnvironmentValue;
}

/** Update: only the keys present change; `null` clears. `usage`, `amountMode` and `currency` are fixed. */
export type PaymentLinkChanges = Partial<Omit<PaymentLinkSpecFields, 'usage' | 'amountMode' | 'currency'>>;

export class PaymentLinkItem {
  constructor(name: string, unitPriceMinor: string);
  withItemKey(value: string): this;
  withDescription(value: string): this;
  withQuantityRange(minQuantity: number, maxQuantity: number): this;
  withCapacity(value: number | null): this;
  withImageAssetId(value: string | null): this;
  /** Lunixi product category (`ProductCategory`). */
  withProductCategory(value: ProductCategory): this;
  toJSON(): PaymentLinkItemFields;
}

export class PaymentLinkCustomField {
  constructor(key: string, label: string, fieldType: CustomFieldTypeValue);
  withRequired(value?: boolean): this;
  withOptions(values: string[]): this;
  withMaxLength(value: number): this;
  withHelpText(value: string): this;
  toJSON(): PaymentLinkCustomFieldFields;
}

export class CreatePaymentLinkRequest {
  static fixed(usage: PaymentLinkUsageValue, amountMinor: string, currency: string, title: string): CreatePaymentLinkRequest;
  static open(
    usage: PaymentLinkUsageValue,
    currency: string,
    title: string,
    amounts: { minAmountMinor: string; maxAmountMinor?: string | null; suggestedAmountsMinor?: string[] | null },
  ): CreatePaymentLinkRequest;
  static itemized(
    usage: PaymentLinkUsageValue,
    currency: string,
    title: string,
    items: Array<PaymentLinkItem | PaymentLinkItemFields>,
  ): CreatePaymentLinkRequest;
  constructor(usage: PaymentLinkUsageValue, amountMode: PaymentLinkAmountModeValue, currency: string, title: string);
  withEnvironment(value: PaymentLinkEnvironmentValue): this;
  withAmountMinor(value: string): this;
  withMinAmountMinor(value: string): this;
  withMaxAmountMinor(value: string): this;
  withSuggestedAmountsMinor(values: string[]): this;
  withQuantity(minQuantity: number, maxQuantity: number): this;
  withItems(items: Array<PaymentLinkItem | PaymentLinkItemFields>): this;
  addItem(item: PaymentLinkItem | PaymentLinkItemFields): this;
  withCapacity(value: number | null): this;
  withDescription(value: string): this;
  withImageAssetId(value: string | null): this;
  withSuccessMessage(value: string): this;
  withSuccessRedirectUrl(value: string | null): this;
  withTaxNote(value: string): this;
  withLocale(value: PaymentLinkLocaleValue): this;
  withStartsAt(value: string | Date | null): this;
  withExpiresAt(value: string | Date | null): this;
  withEventAt(value: string | Date | null): this;
  withButtonLabelKey(value: PaymentLinkButtonLabelValue | null): this;
  withTermsAcceptanceRequired(value?: boolean): this;
  withBuyerFields(value: PaymentLinkBuyerFields | null): this;
  withCustomFields(fields: Array<PaymentLinkCustomField | PaymentLinkCustomFieldFields>): this;
  addCustomField(field: PaymentLinkCustomField | PaymentLinkCustomFieldFields): this;
  withRecipient(value: PaymentLinkRecipient | null): this;
  withPrefill(value: PaymentLinkPrefill | null): this;
  withVerification(required?: boolean, channel?: PaymentLinkDeliveryChannelValue): this;
  withReminders(intervalHours: number, maxCount: number): this;
  withCheckout(policy?: PaymentLinkCheckoutPolicy): this;
  withReference(value: string): this;
  withTags(values: string[]): this;
  withBranchCode(value: string): this;
  withSalesChannel(value: string): this;
  withCampaign(value: string): this;
  withAgentCode(value: string): this;
  withMerchantNotifyEmails(values: string[]): this;
  withMetadata(value: Record<string, string> | null): this;
  /** Pins every payment of the link to a provider and/or one of your connections (`checkout.routing`). */
  withRouting(value: RoutingPin): this;
  toJSON(): CreatePaymentLinkBody;
}

export interface PaymentLinkCounters {
  paidCount: number;
  collectedAmountMinor: string;
  refundedAmountMinor: string;
  soldQuantity: number;
  reservedQuantity: number;
  attemptCount: number;
}

export interface PaymentLinkAvailability {
  soldOut: boolean;
  remainingQuantity: number | null;
  /** SINGLE_USE: another buyer is paying right now. */
  inProgress: boolean;
  items: Array<{ itemKey: string; soldOut: boolean; remainingQuantity: number | null }>;
}

/** A payment link as returned by create/get/update and the actions. */
export interface PaymentLink extends Omit<PaymentLinkSpecFields, 'startsAt' | 'expiresAt' | 'eventAt' | 'locale'> {
  id: string;
  shortCode: string;
  /** `https://pay.lunixi.com/<shortCode>` — share this. */
  url: string;
  organizationId: string;
  environment: PaymentLinkEnvironmentValue;
  state: PaymentLinkStateValue;
  /** `NONE` | `PENDING` | `APPROVED` | `REJECTED`. A PENDING link cannot be paid or sent yet. */
  reviewState: string;
  version: number;
  /** Pass back as `expectedRowVersion` on update and actions. */
  rowVersion: number;
  createdBy: { type: 'USER' | 'API_KEY' | string; id: string };
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  expiredAt: string | null;
  deactivatedAt: string | null;
  takedown: { reasonCode: string; takenDownAt: string | null } | null;
  verificationLocked: boolean;
  hasActiveAttempt: boolean;
  /** Amount fields cannot be edited (payment in progress or already paid). */
  amountLocked: boolean;
  counters: PaymentLinkCounters;
  availability: PaymentLinkAvailability;
  /** `''` when no language was set on the link. */
  locale: PaymentLinkLocaleValue | '';
  startsAt: string | null;
  expiresAt: string | null;
  eventAt: string | null;
  /** Present on create: `true` when an identical earlier request with the same Idempotency-Key was returned. */
  replayed?: boolean;
}

/** A row of the link list. */
export interface PaymentLinkSummary {
  id: string;
  shortCode: string;
  url: string;
  organizationId: string;
  environment: PaymentLinkEnvironmentValue;
  state: PaymentLinkStateValue;
  reviewState: string;
  usage: PaymentLinkUsageValue;
  amountMode: PaymentLinkAmountModeValue;
  currency: string;
  amountMinor: string | null;
  title: string;
  reference: string;
  tags: string[];
  paidCount: number;
  collectedAmountMinor: string;
  expiresAt: string | null;
  createdByType: 'USER' | 'API_KEY' | string;
  createdById: string;
  createdAt: string | null;
  version: number;
  rowVersion: number;
  [key: string]: unknown;
}

export interface PaymentLinkAttempt {
  id: string;
  state: PaymentLinkAttemptStateValue;
  linkVersion: number;
  paymentId: string | null;
  amountMinor: string;
  currency: string;
  quantity: number;
  lines: Array<{ itemKey: string; name: string; quantity: number; unitPriceMinor: string; lineTotalMinor: string }>;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  customFields: Array<{ key: string; value: string }>;
  /** Canonical failure key when FAILED (e.g. `card.insufficient_funds`); never a raw bank message. */
  failureCode: string | null;
  /** `DEFINITIVE_FAILURE` | `UNKNOWN` | null. */
  outcomeCertainty: string | null;
  /** `HELD` | `CONVERTED` | `RELEASED`. */
  reservationState: string;
  createdAt: string | null;
  boundAt: string | null;
  finalizedAt: string | null;
  [key: string]: unknown;
}

export interface PaymentLinkPayment {
  attemptId: string;
  paymentId: string;
  paymentStatus: string;
  amountMinor: string;
  capturedAmountMinor: string;
  refundedAmountMinor: string;
  currency: string;
  paidAt: string | null;
  buyerEmail: string;
  receiptNumber: string | null;
  [key: string]: unknown;
}

export interface PaymentLinkDelivery {
  id: string;
  kind: string;
  channel: PaymentLinkDeliveryChannelValue;
  recipientMasked: string;
  /** `QUEUED` | `SENT` | `DELIVERED` | `FAILED`. */
  state: string;
  /** Set when FAILED, e.g. `channel_not_available`, `test_mode_recipient_not_allowed`. */
  failureReason: string | null;
  attemptId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  [key: string]: unknown;
}

export interface PaymentLinkPage<T> {
  items: T[];
  hasMore: boolean;
  /** Opaque — pass back verbatim as `cursor`. */
  nextCursor: string | null;
  /** Only when `includeTotal: true` was requested. */
  totalCount: number | null;
}

export interface PaymentLinkPageFilters {
  /** 1–100 (default 25). */
  limit?: number;
  cursor?: string;
  /** Adds `totalCount` to the page. Costs a count query. */
  includeTotal?: boolean;
}

export interface PaymentLinkListFilters extends PaymentLinkPageFilters {
  state?: PaymentLinkStateValue | PaymentLinkStateValue[];
  usage?: PaymentLinkUsageValue | PaymentLinkUsageValue[];
  amountMode?: PaymentLinkAmountModeValue | PaymentLinkAmountModeValue[];
  environment?: PaymentLinkEnvironmentValue;
  tag?: string;
  branchCode?: string;
  createdById?: string;
  /** Exact short code, or a title/reference prefix. */
  query?: string;
  /** Half-open window `[createdFrom, createdTo)`. */
  createdFrom?: string | Date;
  createdTo?: string | Date;
}

export interface PaymentLinkAttemptFilters extends PaymentLinkPageFilters {
  state?: PaymentLinkAttemptStateValue | PaymentLinkAttemptStateValue[];
}

export interface PaymentLinkActionOptions {
  /** The link's current `rowVersion`; omitted = no version check. */
  expectedRowVersion?: number;
  /** Stored in the link's audit trail. */
  reason?: string;
}

export interface SendPaymentLinkOptions {
  channel: PaymentLinkDeliveryChannelValue;
  recipientEmail?: string;
  recipientPhone?: string;
  locale?: PaymentLinkLocaleValue;
}

export interface PaymentLinkImageUploadRequest {
  /** Original file name, recorded only (1–255 characters). */
  fileName: string;
  contentType: PaymentLinkImageContentTypeValue;
  /** The file's size in bytes. Over 2 MiB is refused before anything is uploaded. */
  sizeBytes: number;
}

/** Where to PUT the image: the storage host, not the gateway. Send it no access token and no signature. */
export interface PaymentLinkImageUploadTarget {
  /** Pass to `confirmImageUpload()` once the PUT has succeeded. */
  assetId: string;
  uploadUrl: string;
  uploadMethod: 'PUT';
  /** Send exactly these headers with the PUT: the URL is signed over them. */
  uploadHeaders: Record<string, string>;
  /** ISO-8601; the upload URL stops working after this. */
  expiresAt: string | null;
}

export interface PaymentLinkImage {
  /** Use as `imageAssetId` of a link or an item. */
  assetId: string;
  /** Public URL of the published image; null when the public image host is not configured. */
  url: string | null;
  state: 'PUBLISHED';
}

export interface PaymentLinkImageContent {
  /** Original file name, recorded only (1–255 characters). */
  fileName: string;
  contentType: PaymentLinkImageContentTypeValue;
  /** The file's bytes (a Buffer is a Uint8Array); at most 2 MiB. */
  content: Uint8Array | ArrayBuffer;
}


export class PaymentLinkClient {
  create(request: CreatePaymentLinkRequest | CreatePaymentLinkBody, idempotencyKey: string): Promise<PaymentLink>;
  list(filters?: PaymentLinkListFilters): Promise<PaymentLinkPage<PaymentLinkSummary>>;
  iterate(filters?: PaymentLinkListFilters): AsyncGenerator<PaymentLinkSummary, void, void>;
  get(linkId: string): Promise<PaymentLink>;
  update(linkId: string, expectedRowVersion: number, changes: PaymentLinkChanges, idempotencyKey?: string | null): Promise<PaymentLink>;
  pause(linkId: string, options?: PaymentLinkActionOptions, idempotencyKey?: string | null): Promise<PaymentLink>;
  resume(linkId: string, options?: PaymentLinkActionOptions, idempotencyKey?: string | null): Promise<PaymentLink>;
  deactivate(linkId: string, options?: PaymentLinkActionOptions, idempotencyKey?: string | null): Promise<PaymentLink>;
  action(linkId: string, action: 'pause' | 'resume' | 'deactivate', options?: PaymentLinkActionOptions, idempotencyKey?: string | null): Promise<PaymentLink>;
  send(linkId: string, options: SendPaymentLinkOptions, idempotencyKey: string): Promise<{ delivery: PaymentLinkDelivery | null; replayed: boolean }>;
  qr(linkId: string, options?: { format?: PaymentLinkQrFormatValue; size?: number }): Promise<BinaryResponse>;
  listAttempts(linkId: string, filters?: PaymentLinkAttemptFilters): Promise<PaymentLinkPage<PaymentLinkAttempt>>;
  iterateAttempts(linkId: string, filters?: PaymentLinkAttemptFilters): AsyncGenerator<PaymentLinkAttempt, void, void>;
  listPayments(linkId: string, filters?: PaymentLinkPageFilters): Promise<PaymentLinkPage<PaymentLinkPayment>>;
  iteratePayments(linkId: string, filters?: PaymentLinkPageFilters): AsyncGenerator<PaymentLinkPayment, void, void>;
  /** Image step 1 of 3 (scope `payment-link:create`). */
  createImageUpload(image: PaymentLinkImageUploadRequest): Promise<PaymentLinkImageUploadTarget>;
  /** Image step 3 of 3: resolves only with a published image. */
  confirmImageUpload(assetId: string): Promise<PaymentLinkImage>;
  /** All three image steps; the PUT to storage carries no access token and no signature. */
  uploadImage(image: PaymentLinkImageContent): Promise<PaymentLinkImage>;
}

export interface WebhookEvent {
  id: string;
  type: string;
  timestamp: string;
  data: JsonObject;
  raw: JsonObject;
}

export interface WebhookVerifierOptions {
  /** Replay window in seconds (default 300). Pass null to disable the freshness check. */
  toleranceSeconds?: number | null;
}

export class WebhookVerifier {
  constructor(secret: string, options?: WebhookVerifierOptions);
  verify(rawBody: string | Buffer, headers?: Record<string, string | string[] | undefined>): WebhookEvent;
}

export class LunixiError extends Error {
  readonly cause?: unknown;
}

export class ConfigurationError extends LunixiError {}
export class SignatureError extends LunixiError {}

export class ApiError extends LunixiError {
  readonly statusCode: number;
  readonly code: string | null;
  readonly response: unknown;
  readonly requestId: string | null;
  /** Set on errors of physical POS writes: the `Idempotency-Key` that was sent. */
  idempotencyKey?: string;
}

/** 400 — the gateway rejected the body (a value outside a closed dictionary, an unknown field). */
export class ValidationError extends ApiError {}

/** Quota numbers read from the response headers. A field is null when the gateway did not send it. */
export interface QuotaSnapshot {
  rateLimit: number | null;
  rateRemaining: number | null;
  rateReset: number | null;
  dailyLimit: number | null;
  dailyRemaining: number | null;
  dailyReset: number | null;
}

/** 429 — quota exceeded. */
export class RateLimitError extends ApiError {
  readonly retryAfter: number | null;
  readonly quota: QuotaSnapshot | null;
}

/** 503 — the service or its quota backend is unavailable. */
export class ServiceUnavailableError extends ApiError {
  readonly retryAfter: number | null;
  readonly quota: QuotaSnapshot | null;
}

/**
 * Wallet customer session error. `sessionEnded`: the session can no longer be
 * used (start a new one); through `client.wallet.portal()` the stored tokens of
 * `customerKey` are already deleted.
 */
export class WalletCustomerSessionError extends ApiError {
  readonly sessionEnded: boolean;
  readonly customerKey: string | null;
}
/** 401 `AUTH_SESSION_BINDING_MISMATCH` / `AUTH_SESSION_BINDING_REQUIRED`: signed by another key than the one that opened the session. */
export class WalletCustomerSessionBindingError extends WalletCustomerSessionError {}
/** 401 `AUTH_REFRESH_REUSED`: a rotated refresh token was sent again; the session is revoked. */
export class WalletCustomerRefreshReusedError extends WalletCustomerSessionError {}
/** Expired, revoked or missing session (`statusCode` 0 when none is stored). */
export class WalletCustomerSessionExpiredError extends WalletCustomerSessionError {}
/** 503 `WALLET_CUSTOMER_SESSION_NOT_ISSUED`: the code was consumed, no session opened. Start again; do not retry. */
export class WalletCustomerSessionNotIssuedError extends ServiceUnavailableError {
  static readonly CODE: 'WALLET_CUSTOMER_SESSION_NOT_ISSUED';
}
/** 503 `WALLET_CUSTOMER_REVOKE_INCOMPLETE`: the revocation was recorded but not finished; send the same `revoke()` again. */
export class WalletCustomerRevokeIncompleteError extends ServiceUnavailableError {
  static readonly CODE: 'WALLET_CUSTOMER_REVOKE_INCOMPLETE';
}
/** 502 `AUTH_UPSTREAM_ERROR` (customer session routes): unmapped identity-service answer; not retryable as is. */
export class WalletCustomerUpstreamError extends WalletCustomerSessionError {
  static readonly CODE: 'AUTH_UPSTREAM_ERROR';
}

/**
 * Physical POS — `physical_pos.payment.card_data_rejected`. `field` is the
 * path only (never the value). `statusCode` 0 = refused by the SDK before sending.
 */
export class PhysicalPosCardDataRejectedError extends ValidationError {
  static readonly CODE: 'physical_pos.payment.card_data_rejected';
  readonly field: string | null;
  idempotencyKey?: string;
}

/**
 * Physical POS — 409 `physical_pos.payment.void_after_settlement`: the payment is in a device
 * end-of-day and can no longer be voided; refund it (`REFUND`, new key). `allowedOperation` =
 * `details.allowedOperation` (`REFUND`).
 */
export class PhysicalPosVoidAfterSettlementError extends ApiError {
  static readonly CODE: 'physical_pos.payment.void_after_settlement';
  readonly allowedOperation: 'REFUND' | (string & {}) | null;
  idempotencyKey?: string;
}

/** Physical POS — 429. `retryAfter` = `Retry-After` header or `details.retryAfterSeconds`. */
export class PhysicalPosRateLimitError extends RateLimitError {
  idempotencyKey?: string;
}

/**
 * Physical POS — the outcome of a payment write is unknown: an attempt got no
 * HTTP answer, a 2xx without a payment, or a 5xx that does not say "not
 * started" (then for the whole call, whatever a later attempt answered — a 429
 * or 409 included). Call again with the same `idempotencyKey`; a new key can
 * charge twice. `cause` is the last error.
 */
export class PhysicalPosOutcomeUnknownError extends ApiError {
  idempotencyKey: string;
  readonly retryAfter: number | null;
  /** Attempts made by the SDK for this call. */
  readonly attempts: number | null;
}

// ───────────────────────────── Fraud ─────────────────────────────

/** Channels an external caller may declare. Platform channels are not declarable. */
export type FraudChannel = 'merchant_form' | 'standalone_api' | 'card_present';
export type FraudSurface = 'form_gate' | 'transaction' | 'withdrawal_gate' | 'settlement';
export type FraudStage =
  | 'pre_authorization'
  | 'post_authentication'
  | 'post_hoc'
  | 'async_event'
  | 'scheduled';
export type FraudOperationKind =
  | 'card_sale'
  | 'card_preauth'
  | 'w2w_transfer'
  | 'w2iban_withdrawal'
  | 'bulk_payout'
  | 'agent_cash_out'
  | 'bill_payment'
  | 'merchant_payment'
  | 'qr_payment'
  | 'card_topup'
  | 'agent_topup'
  | 'bank_transfer_topup'
  | 'outbound_transfer'
  | 'inbound_transfer'
  | FraudPosOperationKind;
export type FraudAuthMode = '2d' | '3d';
export type FraudProductContext =
  | 'live_session'
  | 'payment_form'
  | 'hosted_payment_form'
  | 'direct_api';
export type FraudDecisionOutcome = 'allow' | 'review' | 'block' | 'force_3d';

// Card-present (physical POS). Every field is optional. A value outside a
// dictionary is dropped from a decision request (the decision still runs) and
// is a 400 at event ingest. There is no field for a card number, track data,
// PIN or CVV: identify the card with `payment.cardFingerprint`.
export type FraudPosOperationKind =
  | 'pos_sale'
  | 'pos_preauth'
  | 'pos_preauth_close'
  | 'pos_void'
  | 'pos_refund'
  | 'pos_unmatched_refund';
export type FraudPosPaymentInstrument =
  | 'card'
  | 'meal_card'
  | 'gift_card'
  | 'city_card'
  | 'qr'
  | 'wallet'
  | 'cash'
  | 'bank_transfer'
  | 'other';
export type FraudPosEntryMode = 'chip' | 'contactless' | 'swipe' | 'manual' | 'qr' | 'other';
export type FraudPosCardholderVerification = 'pin' | 'signature' | 'consumer_device' | 'none';
export type FraudPosCardType = 'credit' | 'debit' | 'prepaid';
export type FraudPosTerminalEventType =
  | 'terminal_relocated'
  | 'terminal_bank_list_changed'
  | 'terminal_software_changed'
  | 'terminal_went_offline'
  | 'terminal_came_online'
  | 'terminal_paired'
  | 'terminal_pairing_rejected'
  | 'terminal_key_rotated';
export type FraudPosCashierEventType = 'cashier_login_failed' | 'cashier_locked';
export type FraudPosContextEventType = FraudPosTerminalEventType | FraudPosCashierEventType | 'settlement_reported';

export interface FraudPointOfSaleLocation {
  /** ISO 3166 alpha-2. */
  country?: string;
  /** Up to 64 characters. */
  city?: string;
  /** Up to 64 characters. */
  district?: string;
}

/** The original transaction of a refund, void or pre-authorization close. */
export interface FraudPointOfSaleOriginal {
  paymentId?: string;
  transactionRef?: string;
  /** ISO 8601. */
  occurredAt?: string;
  /** Minor units as an integer string; needs `currency`. */
  amount?: string;
  currency?: string;
  terminalId?: string;
  storeId?: string;
  cashierId?: string;
  /** Your own digest or token of the card. */
  cardFingerprint?: string;
}

/** `pointOfSale` of a decision request, sent with `channel: 'card_present'`. */
export interface FraudPointOfSale {
  /** Ids: letters, digits and `. _ : @ / -`, 1-128 characters. */
  terminalId?: string;
  terminalLocation?: FraudPointOfSaleLocation;
  storeId?: string;
  registerId?: string;
  cashierId?: string;
  /** IANA time zone of the terminal, e.g. `Europe/Istanbul`. */
  timezone?: string;
  paymentInstrument?: FraudPosPaymentInstrument;
  entryMode?: FraudPosEntryMode;
  cardholderVerification?: FraudPosCardholderVerification;
  offlineApproved?: boolean;
  fallbackUsed?: boolean;
  cardType?: FraudPosCardType;
  cardDomestic?: boolean;
  /** Letters, digits and `. _ + -`, 1-64 characters. */
  terminalSoftwareVersion?: string;
  original?: FraudPointOfSaleOriginal;
}

/** `settlement` of a `settlement_reported` event: the bank's end-of-day versus your system. */
export interface FraudPosSettlement {
  /** YYYY-MM-DD. */
  businessDate?: string;
  bankCount?: number;
  /** Minor units as an integer string; needs `currency`. */
  bankAmount?: string;
  systemCount?: number;
  systemAmount?: string;
  currency?: string;
}

/**
 * Body of a decision request.
 *
 * `tenantId` is absent by design: it is stamped from the access token and a body
 * value is ignored. Engine-internal fields are not part of this surface.
 */
export interface FraudEvaluateRequest {
  /** Only `standalone` is declarable from outside; anything else is a 400. */
  integrationMode?: 'standalone';
  productContext?: FraudProductContext;
  /** Up to 180 characters. Repeat evaluations of the same ref count as one transaction for 30 days. */
  transactionRef?: string;
  channel?: FraudChannel;
  surface?: FraudSurface;
  stage?: FraudStage;
  operationKind?: FraudOperationKind;
  authModeRequested?: FraudAuthMode;
  authModeApplied?: FraudAuthMode;
  /** Letters, digits and `. _ : @ -`, up to 180 characters. */
  subMerchantRef?: string;
  subjectType?: string;
  /** Up to 180 characters. Required with `channel: 'merchant_form'`, and must equal the SDK session's subjectId. */
  subjectId?: string;
  paymentRail?: string;
  transferDirection?: string;
  merchantGroupIds?: string[];
  paymentId?: string;
  payment?: JsonObject;
  bankTransfer?: JsonObject;
  cryptoTransfer?: JsonObject;
  walletOperation?: JsonObject;
  billPayment?: JsonObject;
  loanApplication?: JsonObject;
  payout?: JsonObject;
  /** Card-present details, with `channel: 'card_present'`. Unknown keys fail locally. */
  pointOfSale?: FraudPointOfSale;
  customer?: JsonObject;
  device?: JsonObject;
  session?: JsonObject;
  merchant?: JsonObject;
  mobileApp?: JsonObject;
  telemetry?: JsonObject;
  metadata?: JsonObject;
  identitySnapshot?: JsonObject;
  /** Signed identity artefact from the browser SDK. Sent only with `channel: 'merchant_form'`, alongside `subjectId`. */
  identityAssertion?: string;
}

export type FraudDecisionWarningCode = 'field_missing';
export type FraudDecisionWarningAffects =
  | 'customer_history'
  | 'amount_rules'
  | 'outcome_labels'
  | 'device_signals'
  | 'network_signals'
  | 'card_signals'
  | 'payee_history';

/**
 * A request field that was missing and weakens detection. Informational only:
 * a warning never changes the decision. New codes and families may be added;
 * ignore unknown ones.
 */
export interface FraudDecisionWarning extends JsonObject {
  code: FraudDecisionWarningCode | string;
  /** Request field path, e.g. `device.ipAddress`. */
  field: string;
  /** Check family that is weaker without the field. */
  affects: FraudDecisionWarningAffects | string;
}

export interface FraudDecision extends JsonObject {
  decision?: FraudDecisionOutcome;
  score?: number;
  traceId?: string;
  reasonCodes?: string[];
  matchedRules?: string[];
  tags?: string[];
  /** Missing request fields (evaluate responses; empty when nothing is missing). */
  warnings?: FraudDecisionWarning[];
}

export interface FraudDecisionFilters {
  paymentId?: string;
  decision?: FraudDecisionOutcome;
  integrationMode?: string;
  productContext?: string;
  limit?: number;
  /** Opaque cursor from the previous page's `nextCursor`. Do not build or modify it. */
  cursor?: string;
}

/** A cursor page. `pageInfo` is a sibling of `data` in the envelope; this flattens it. */
export interface FraudDecisionPage {
  items: FraudDecision[];
  hasMore: boolean;
  nextCursor: string | null;
  totalCount: number | null;
}

/** Result of recording one event. `id` is absent when the event was deduplicated. */
export interface FraudEventResult extends JsonObject {
  eventId?: string;
  id?: string;
  deduplicated?: boolean;
  matchedFlowCount?: number;
  /** Per-event validation message inside a batch result. */
  error?: string;
}

/**
 * Result of a batch call. A batch answers 200 even when some events were
 * rejected, so `failed` is the field to check — not the HTTP status.
 */
export interface FraudEventBatchResult extends JsonObject {
  total?: number;
  inserted?: number;
  deduplicated?: number;
  failed?: number;
  results?: FraudEventResult[];
}

export class FraudEventsClient {
  record(event: JsonObject, idempotencyKey?: string | null): Promise<FraudEventResult>;
  recordBatch(events: JsonObject[], idempotencyKey?: string | null): Promise<FraudEventBatchResult>;
}

export class FraudDecisionsClient {
  list(filters?: FraudDecisionFilters): Promise<FraudDecisionPage>;
  get(traceId: string): Promise<FraudDecision>;
  latestForPayment(paymentId: string): Promise<FraudDecision | null>;
  iterate(filters?: FraudDecisionFilters): AsyncGenerator<FraudDecision, void, void>;
}

export type UkClaimRole = 'sending' | 'receiving';
export type UkClaimScheme = 'faster_payments' | 'chaps' | 'bacs' | 'sepa' | 'swift' | 'on_us' | 'card' | 'other';
export type UkClaimPayerType = 'individual' | 'micro_enterprise' | 'charity' | 'business_other';
export type UkClaimScamType =
  | 'impersonation_bank_police' | 'impersonation_other' | 'investment' | 'romance' | 'purchase'
  | 'advance_fee' | 'invoice_mandate' | 'ceo_fraud' | 'other';

export interface UkClaimPayment {
  /** ISO 8601. */
  executedAt: string;
  /** Pence, canonical minor-unit string (`"250000"` = £2,500.00). */
  amountMinor: string;
  scheme?: UkClaimScheme;
  receivingPspCode?: string;
  paymentRef?: string;
  fraudDecisionLogId?: string;
  traceId?: string;
  /** Stored encrypted; never returned. */
  payeeIban?: string;
  payeeSortCode?: string;
  payeeAccountNumber?: string;
  warningRecord?: JsonObject;
  delayRecord?: JsonObject;
}

export interface UkClaimOpenRequest {
  role: UkClaimRole;
  /** ISO 8601; every deadline is counted from here. */
  reportedAt: string;
  payments: UkClaimPayment[];
  externalClaimRef?: string;
  linkedClaimIds?: string[];
  subMerchantRef?: string;
  victimRef?: string;
  payerType?: UkClaimPayerType;
  payerStaffCount?: number;
  payerTurnoverOrBalanceEurMinor?: string;
  payerAnnualIncomeGbpMinor?: string;
  reportedBy?: 'victim' | 'agent';
  scamType?: UkClaimScamType;
  currency?: 'GBP';
  counterpartyPspCode?: string;
}

export interface UkClaimDeadlineAlert {
  kind: 'receiving_notify' | 'reimburse' | 'hard_close';
  dueAt: string;
  status: 'due_soon' | 'overdue';
}

export interface UkClaim extends JsonObject {
  id: string;
  caseId: string;
  role: UkClaimRole;
  regime: 'UK_APP_FPS' | 'UK_APP_CHAPS' | 'UK_APP_HYBRID' | 'VOLUNTARY';
  claimState: string;
  channel: 'panel' | 'api';
  deadlineAlerts: UkClaimDeadlineAlert[];
}

export class FraudUkClaimsClient {
  /** `actorId` is sent as `X-Actor-Id` (the analyst recording the claim); required with an API key. */
  open(claim: UkClaimOpenRequest, options: { actorId: string }): Promise<UkClaim>;
}

export type NamedListValueKind =
  | 'country' | 'currency' | 'mcc' | 'bin' | 'ip' | 'asn' | 'customer_id' | 'terminal_id' | 'text'
  | 'email' | 'phone' | 'tc_number' | 'card_fingerprint';
export type NamedListItemVerdict = 'new' | 'duplicate_in_request' | 'already_listed' | 'invalid';
export type NamedListItemReason = 'invalid_value' | 'note_too_long' | 'invalid_expires_at';

export interface NamedList extends JsonObject {
  id: string;
  slug: string;
  /** `@list:<slug>`: the value to write in a rule. */
  reference: string;
  label: string;
  description: string | null;
  valueKind: NamedListValueKind;
  /** `email`, `phone`, `tc_number`, `card_fingerprint`: values are returned masked. */
  personalData: boolean;
  scope: 'platform' | 'merchant';
  /** Ready-made platform lists are read-only. */
  readOnly: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  version: number;
  itemCount: number;
  source: string | null;
  asOf: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NamedListCreateRequest {
  /** 2-64 lowercase letters, digits or underscores, starting with a letter. Cannot be changed. */
  slug: string;
  /** Up to 120 characters. */
  label: string;
  /** Cannot be changed. */
  valueKind: NamedListValueKind;
  /** Up to 500 characters. */
  description?: string;
}

export interface NamedListUpdateRequest {
  label?: string;
  description?: string;
}

export interface NamedListItem extends JsonObject {
  id: string;
  /** Canonical value; masked for personal data kinds. */
  value: string;
  note: string | null;
  expiresAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface NamedListItemPage {
  list: NamedList;
  items: NamedListItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface NamedListItemInput {
  /** Value in the list's kind (`"TR"`, `"6011"`, an e-mail address …), up to 256 characters. */
  value: string;
  /** Up to 200 characters. */
  note?: string;
  /** ISO 8601; the value stops matching after this time. */
  expiresAt?: string;
}

export interface NamedListAddRow {
  index: number;
  verdict: NamedListItemVerdict;
  value?: string;
  reason?: NamedListItemReason;
}

export interface NamedListAddResult {
  dryRun: boolean;
  listVersion: number;
  itemCount: number;
  added: number;
  duplicates: number;
  invalid: number;
  rows: NamedListAddRow[];
}

export interface NamedListRemoveResult {
  removed: number;
  notFound: number;
  invalid: number;
  listVersion: number;
  itemCount: number;
}

/** Writes need `actorId` (sent as `X-Actor-Id`): the person in your organization making the change. */
export class FraudNamedListsClient {
  list(filters?: { includeArchived?: boolean }): Promise<NamedList[]>;
  create(list: NamedListCreateRequest, options: { actorId: string }): Promise<NamedList>;
  update(listId: string, changes: NamedListUpdateRequest, options: { actorId: string }): Promise<NamedList>;
  archive(listId: string, options: { actorId: string }): Promise<NamedList>;
  listItems(listId: string, filters?: { limit?: number; offset?: number; search?: string }): Promise<NamedListItemPage>;
  addItems(listId: string, items: NamedListItemInput[], options: { actorId: string; dryRun?: boolean }): Promise<NamedListAddResult>;
  removeItems(
    listId: string,
    selection: { values?: string[]; itemIds?: string[] },
    options: { actorId: string },
  ): Promise<NamedListRemoveResult>;
}

export type HistoryImportKind = 'events' | 'labels' | 'list_entries' | 'customer_profiles';
export type HistoryImportStatus = 'OPEN' | 'SEALED' | 'REBUILDING' | 'DONE' | 'FAILED' | 'CANCELLED' | 'ROLLED_BACK';
export type HistoryImportLabelOutcome = 'fraud' | 'legit' | 'loss_non_fraud';
export type HistoryImportListType = 'block' | 'trusted';

export interface HistoryImportCreateRequest {
  /** Start of the period (inclusive), ISO-8601 with an explicit offset; at most 13 months before `cutoverAt`. */
  rangeFrom: string;
  /** End of the period (exclusive): when live event sending started. Defaults to now. */
  cutoverAt?: string;
  /** Default `['events']`. */
  kinds?: HistoryImportKind[];
  /** Up to 120 characters. */
  label?: string;
}

export interface HistoryImportKindCounters {
  received: number;
  inserted: number;
  deduplicated: number;
  rejected: number;
}

export interface HistoryImportJob extends JsonObject {
  id: string;
  status: HistoryImportStatus;
  kinds: HistoryImportKind[];
  label: string | null;
  rangeFrom: string;
  cutoverAt: string;
  counters: Partial<Record<HistoryImportKind, HistoryImportKindCounters>>;
  minOccurredAt: string | null;
  maxOccurredAt: string | null;
  lastBatchSeq: number;
  /** How many imported events carried each field; weak coverage means weaker history-based checks. */
  fieldPresence: { total: number; fields: Record<string, number>; scopes: Record<string, number> };
  rebuild: JsonObject | null;
  errorCode: string | null;
  requestedBy: string | null;
  cancelledAt: string | null;
  sealedAt: string | null;
  rolledBackAt: string | null;
  rolledBackRows: number;
  rollbackCompletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HistoryImportJobPage {
  items: HistoryImportJob[];
  hasMore: boolean;
  nextCursor: string | null;
  totalCount: number | null;
}

export interface HistoryImportRowRejection extends JsonObject {
  /** Row index in the batch. */
  index: number;
  /** Your `eventId` / `ref`, when the row had one. */
  ref: string | null;
  code: string;
}

export interface HistoryImportBatchResult extends JsonObject {
  jobId: string;
  kind: HistoryImportKind;
  batchSeq: number;
  received: number;
  inserted: number;
  deduplicated: number;
  rejected: number;
  rejections: HistoryImportRowRejection[];
  lastBatchSeq: number;
  /** true when the same batch was sent before and the stored result is returned. */
  replayed: boolean;
}

export interface HistoryImportRejection extends JsonObject {
  id: string;
  kind: HistoryImportKind;
  batchSeq: number;
  ref: string | null;
  code: string;
  createdAt: string;
}

export interface HistoryImportRejectionPage {
  items: HistoryImportRejection[];
  hasMore: boolean;
  nextCursor: string | null;
  totalCount: number | null;
}

export interface HistoryImportLabelInput {
  /** Give `eventId` or `paymentId`. */
  eventId?: string;
  paymentId?: string;
  label: HistoryImportLabelOutcome;
  /** ISO-8601 with an explicit offset. */
  labeledAt: string;
  reasonCode?: string;
}

export interface HistoryImportListEntryInput {
  ref?: string;
  listType: HistoryImportListType;
  /** Value type, as in the list API (`email`, `phone`, `ip`, `card_bin`, `device_id`, …). */
  dataType: string;
  value: string;
  description?: string;
  expiresAt?: string;
}

export interface HistoryImportCustomerProfileInput {
  ref?: string;
  customerId: string;
  /** `{ amount: '2500000', currency: 'TRY' }` — minor-unit string. */
  declaredMonthlyIncome?: { amount: string; currency: string };
  expectedMonthlyVolume?: { amount: string; currency: string };
  /** ISO-8601 with an explicit offset; the latest declaration wins. */
  declaredAt: string;
}

export interface HistoryImportUploadSummary {
  batches: number;
  lastBatchSeq: number | null;
  received: number;
  inserted: number;
  deduplicated: number;
  rejected: number;
  rejections: Array<HistoryImportRowRejection & { batchSeq: number }>;
}

export interface HistoryImportRollbackResult extends JsonObject {
  job: HistoryImportJob;
  deletedRows: number;
  deletedByKind?: Partial<Record<HistoryImportKind, number>>;
  /** false: call `rollback()` again to remove the rest. */
  completed: boolean;
}

/**
 * Writes need `actorId` (sent as `X-Actor-Id`): the person in your organization running the import.
 * A batch is identified by kind + `batchSeq`; sending it again returns the stored result.
 */
export class FraudHistoryImportsClient {
  create(job: HistoryImportCreateRequest, options: { actorId: string; idempotencyKey?: string }): Promise<HistoryImportJob>;
  get(jobId: string): Promise<HistoryImportJob>;
  list(filters?: { limit?: number; cursor?: string; status?: HistoryImportStatus }): Promise<HistoryImportJobPage>;
  listRejections(jobId: string, filters?: { limit?: number; cursor?: string }): Promise<HistoryImportRejectionPage>;
  recordEvents(jobId: string, batchSeq: number, events: JsonObject[], options: { actorId: string; idempotencyKey?: string }): Promise<HistoryImportBatchResult>;
  recordLabels(jobId: string, batchSeq: number, labels: HistoryImportLabelInput[], options: { actorId: string; idempotencyKey?: string }): Promise<HistoryImportBatchResult>;
  recordListEntries(jobId: string, batchSeq: number, entries: HistoryImportListEntryInput[], options: { actorId: string; idempotencyKey?: string }): Promise<HistoryImportBatchResult>;
  recordCustomerProfiles(
    jobId: string,
    batchSeq: number,
    profiles: HistoryImportCustomerProfileInput[],
    options: { actorId: string; idempotencyKey?: string },
  ): Promise<HistoryImportBatchResult>;
  upload(
    jobId: string,
    kind: HistoryImportKind,
    rows: JsonObject[],
    options: { actorId: string; startBatchSeq?: number },
  ): Promise<HistoryImportUploadSummary>;
  seal(jobId: string, options: { actorId: string }): Promise<HistoryImportJob>;
  cancel(jobId: string, options: { actorId: string }): Promise<HistoryImportJob>;
  rollback(jobId: string, options: { actorId: string }): Promise<HistoryImportRollbackResult>;
  retryRebuild(jobId: string, options: { actorId: string }): Promise<HistoryImportJob>;
}

export const HISTORY_IMPORT_KINDS: readonly HistoryImportKind[];
export const HISTORY_IMPORT_STATUSES: readonly HistoryImportStatus[];
export const HISTORY_IMPORT_LABEL_OUTCOMES: readonly HistoryImportLabelOutcome[];
export const HISTORY_IMPORT_LIST_TYPES: readonly HistoryImportListType[];
export const HISTORY_IMPORT_CREATE_FIELDS: readonly (keyof HistoryImportCreateRequest)[];
export const HISTORY_IMPORT_LABEL_FIELDS: readonly (keyof HistoryImportLabelInput)[];
export const HISTORY_IMPORT_LIST_ENTRY_FIELDS: readonly (keyof HistoryImportListEntryInput)[];
export const HISTORY_IMPORT_CUSTOMER_PROFILE_FIELDS: readonly (keyof HistoryImportCustomerProfileInput)[];
export const HISTORY_IMPORT_TIMESTAMP_PATTERN: RegExp;
export const HISTORY_IMPORT_LIMITS: {
  readonly eventsPerBatch: 500;
  readonly labelsPerBatch: 1000;
  readonly listEntriesPerBatch: 1000;
  readonly customerProfilesPerBatch: 1000;
  readonly maxDepthMonths: 13;
  readonly labelLength: 120;
  readonly batchSeqMax: 2147483647;
  readonly listPageSizeMax: 100;
  readonly rejectionsPageSizeMax: 500;
};
export const FRAUD_DECISION_WARNING_CODES: readonly FraudDecisionWarningCode[];
export const FRAUD_DECISION_WARNING_AFFECTS: readonly FraudDecisionWarningAffects[];

export const CARD_PRESENT_CHANNEL: 'card_present';
export const POS_OPERATION_KINDS: readonly FraudPosOperationKind[];
export const POS_PAYMENT_INSTRUMENTS: readonly FraudPosPaymentInstrument[];
export const POS_ENTRY_MODES: readonly FraudPosEntryMode[];
export const POS_CARDHOLDER_VERIFICATIONS: readonly FraudPosCardholderVerification[];
export const POS_CARD_TYPES: readonly FraudPosCardType[];
export const POS_TERMINAL_EVENT_TYPES: readonly FraudPosTerminalEventType[];
export const POS_CASHIER_EVENT_TYPES: readonly FraudPosCashierEventType[];
export const POS_SETTLEMENT_EVENT_TYPE: 'settlement_reported';
/** Event types for terminal, cashier and end-of-day events at event ingest. */
export const POS_CONTEXT_EVENT_TYPES: readonly FraudPosContextEventType[];
export const POINT_OF_SALE_FIELDS: readonly (keyof FraudPointOfSale)[];
export const POINT_OF_SALE_LOCATION_FIELDS: readonly (keyof FraudPointOfSaleLocation)[];
export const POINT_OF_SALE_ORIGINAL_FIELDS: readonly (keyof FraudPointOfSaleOriginal)[];
/** Card-present fields that sit flat on an ingested event. */
export const POS_EVENT_FIELDS: readonly string[];
export const POS_SETTLEMENT_FIELDS: readonly (keyof FraudPosSettlement)[];

export class FraudClient {
  readonly events: FraudEventsClient;
  readonly decisions: FraudDecisionsClient;
  readonly ukClaims: FraudUkClaimsClient;
  readonly namedLists: FraudNamedListsClient;
  readonly historyImports: FraudHistoryImportsClient;
  evaluate(request: FraudEvaluateRequest): Promise<FraudDecision>;
}

export const NAMED_LIST_VALUE_KINDS: readonly NamedListValueKind[];
export const NAMED_LIST_PERSONAL_DATA_KINDS: readonly NamedListValueKind[];
export const NAMED_LIST_ITEM_VERDICTS: readonly NamedListItemVerdict[];
export const NAMED_LIST_ITEM_REASONS: readonly NamedListItemReason[];
export const NAMED_LIST_SCOPES: readonly NamedList['scope'][];
export const NAMED_LIST_STATUSES: readonly NamedList['status'][];
export const NAMED_LIST_CREATE_FIELDS: readonly (keyof NamedListCreateRequest)[];
export const NAMED_LIST_UPDATE_FIELDS: readonly (keyof NamedListUpdateRequest)[];
export const NAMED_LIST_ITEM_FIELDS: readonly (keyof NamedListItemInput)[];
export const NAMED_LIST_REMOVE_FIELDS: readonly ('values' | 'itemIds')[];
export const NAMED_LIST_REFERENCE_PREFIX: '@list:';
export const NAMED_LIST_SLUG_PATTERN: RegExp;
export const NAMED_LIST_LIMITS: {
  readonly listsPerMerchant: 200;
  readonly itemsPerList: 100000;
  readonly itemsPerCall: 5000;
  readonly labelLength: 120;
  readonly descriptionLength: 500;
  readonly noteLength: 200;
  readonly valueLength: 256;
  readonly pageSizeMax: 500;
};

export const UK_CLAIM_FIELDS: readonly (keyof UkClaimOpenRequest)[];
export const UK_CLAIM_PAYMENT_FIELDS: readonly (keyof UkClaimPayment)[];
export const UK_CLAIM_ROLES: readonly UkClaimRole[];
export const UK_CLAIM_PAYER_TYPES: readonly UkClaimPayerType[];
export const UK_CLAIM_REPORTED_BY: readonly ('victim' | 'agent')[];
export const UK_CLAIM_SCAM_TYPES: readonly UkClaimScamType[];
export const UK_CLAIM_SCHEMES: readonly UkClaimScheme[];
export const UK_CLAIM_DEADLINE_KINDS: readonly UkClaimDeadlineAlert['kind'][];

/** Fraud webhook event types deliverable to a merchant endpoint. */
export const FraudEvents: {
  readonly FLOW_ASYNC_COMPLETED: 'fraud.flow.async_completed';
  readonly FLOW_ACTION_TRIGGERED: 'fraud.flow.action_triggered';
  readonly QUOTA_THRESHOLD_REACHED: 'fraud.quota.threshold_reached';
  readonly ALERT_TRIGGERED: 'fraud.alert.triggered';
  readonly SERVICE_DEGRADED: 'fraud.service.degraded';
  readonly SERVICE_RECOVERED: 'fraud.service.recovered';
  readonly REPORT_READY: 'fraud.report.ready';
  readonly UK_CLAIM_DEADLINE: 'fraud.uk_claim.deadline';
};

export type FraudEventType = (typeof FraudEvents)[keyof typeof FraudEvents];
export const FRAUD_EVENT_TYPES: readonly FraudEventType[];

export const FraudDecisionValue: {
  readonly ALLOW: 'allow';
  readonly REVIEW: 'review';
  readonly BLOCK: 'block';
  readonly FORCE_3D: 'force_3d';
};

export const FRAUD_DECISION_VALUES: readonly FraudDecisionOutcome[];
export const FRAUD_EVALUATE_FIELDS: readonly (keyof FraudEvaluateRequest)[];

/** Fraud request dictionaries. */
export const fraud: {
  readonly CHANNELS: {
    readonly MERCHANT_FORM: 'merchant_form';
    readonly STANDALONE_API: 'standalone_api';
    readonly CARD_PRESENT: 'card_present';
  };
  readonly SURFACES: Record<string, FraudSurface>;
  readonly STAGES: Record<string, FraudStage>;
  readonly OPERATION_KINDS: Record<string, FraudOperationKind>;
  readonly AUTH_MODES: { readonly TWO_D: '2d'; readonly THREE_D: '3d' };
  readonly PRODUCT_CONTEXTS: Record<string, FraudProductContext>;
  readonly INTEGRATION_MODE_STANDALONE: 'standalone';
  readonly TRANSACTION_REF_MAX_LENGTH: 180;
  readonly SUBJECT_ID_MAX_LENGTH: 180;
  readonly SUB_MERCHANT_REF_PATTERN: RegExp;
  readonly CHANNEL_VALUES: readonly FraudChannel[];
  readonly SURFACE_VALUES: readonly FraudSurface[];
  readonly STAGE_VALUES: readonly FraudStage[];
  readonly OPERATION_KIND_VALUES: readonly FraudOperationKind[];
  readonly AUTH_MODE_VALUES: readonly FraudAuthMode[];
  readonly PRODUCT_CONTEXT_VALUES: readonly FraudProductContext[];
};

// ── Wallet — /api/v1/wallet/* (merchant server-to-server) ─────────────────────

export const WalletAccountType: { readonly PERSONAL: 'PERSONAL'; readonly BUSINESS: 'BUSINESS' };
export type WalletAccountTypeValue = (typeof WalletAccountType)[keyof typeof WalletAccountType];
export const WalletEndUserStatus: { readonly ACTIVE: 'ACTIVE'; readonly FROZEN: 'FROZEN'; readonly CLOSED: 'CLOSED' };
export type WalletEndUserStatusValue = (typeof WalletEndUserStatus)[keyof typeof WalletEndUserStatus];
export const WalletKycLevel: { readonly NONE: 'NONE'; readonly LOW: 'LOW'; readonly SUBSTANTIAL: 'SUBSTANTIAL'; readonly HIGH: 'HIGH' };
export type WalletKycLevelValue = (typeof WalletKycLevel)[keyof typeof WalletKycLevel];
export const WalletOtpChannel: { readonly EMAIL: 'EMAIL'; readonly SMS: 'SMS'; readonly PUSH: 'PUSH' };
export type WalletOtpChannelValue = (typeof WalletOtpChannel)[keyof typeof WalletOtpChannel];
export const WalletQrType: {
  readonly P2P_STATIC: 'P2P_STATIC';
  readonly P2P_DYNAMIC: 'P2P_DYNAMIC';
  readonly MERCHANT_STATIC: 'MERCHANT_STATIC';
  readonly MERCHANT_DYNAMIC: 'MERCHANT_DYNAMIC';
};
export type WalletQrTypeValue = (typeof WalletQrType)[keyof typeof WalletQrType];
export const WalletQrImageFormat: { readonly SVG: 'svg'; readonly PNG: 'png' };
export type WalletQrImageFormatValue = (typeof WalletQrImageFormat)[keyof typeof WalletQrImageFormat];
export const WalletBulkTargetType: { readonly WALLET: 'WALLET'; readonly IBAN: 'IBAN' };
export type WalletBulkTargetTypeValue = (typeof WalletBulkTargetType)[keyof typeof WalletBulkTargetType];
export const WalletCorporateAccountStatus: { readonly ACTIVE: 'ACTIVE'; readonly ARCHIVED: 'ARCHIVED' };
export type WalletCorporateAccountStatusValue = (typeof WalletCorporateAccountStatus)[keyof typeof WalletCorporateAccountStatus];
/** Movements a fee can be defined for — `operationType` of `fees.quote`. */
export const WalletFeeOperationType: {
  readonly W2W_TRANSFER: 'W2W_TRANSFER';
  readonly W2IBAN_WITHDRAW: 'W2IBAN_WITHDRAW';
  readonly WITHDRAW_BANK: 'WITHDRAW_BANK';
  readonly TOPUP_CARD: 'TOPUP_CARD';
  readonly TOPUP_AGENT: 'TOPUP_AGENT';
  readonly PAYMENT_BUY: 'PAYMENT_BUY';
  readonly BILL_PAY: 'BILL_PAY';
  readonly CASHOUT_ATM: 'CASHOUT_ATM';
  readonly CASHOUT_QR: 'CASHOUT_QR';
  readonly TOPUP_TRANSFER: 'TOPUP_TRANSFER';
  readonly BULK_PAYOUT_WALLET: 'BULK_PAYOUT_WALLET';
  readonly BULK_PAYOUT_IBAN: 'BULK_PAYOUT_IBAN';
  readonly CRYPTO_SWAP: 'CRYPTO_SWAP';
  readonly CRYPTO_TRANSFER: 'CRYPTO_TRANSFER';
  readonly CARD_AUTH: 'CARD_AUTH';
};
export type WalletFeeOperationTypeValue = (typeof WalletFeeOperationType)[keyof typeof WalletFeeOperationType];
/** `operationType` of an operation. */
export const WalletOperationType: {
  readonly W2W_TRANSFER: 'W2W_TRANSFER';
  readonly W2IBAN_WITHDRAW: 'W2IBAN_WITHDRAW';
  readonly WITHDRAW_BANK: 'WITHDRAW_BANK';
  readonly TOPUP_CARD: 'TOPUP_CARD';
  readonly TOPUP_TRANSFER: 'TOPUP_TRANSFER';
  readonly TOPUP_AGENT: 'TOPUP_AGENT';
  readonly TOPUP_REFUND: 'TOPUP_REFUND';
  readonly PAYMENT_BUY: 'PAYMENT_BUY';
  readonly REFUND_CREDIT: 'REFUND_CREDIT';
  readonly CASHOUT_ATM: 'CASHOUT_ATM';
  readonly CASHOUT_QR: 'CASHOUT_QR';
  readonly BILL_PAY: 'BILL_PAY';
  readonly CRYPTO_SWAP: 'CRYPTO_SWAP';
  readonly CARD_AUTH: 'CARD_AUTH';
  readonly FEE_GOODWILL_CREDIT: 'FEE_GOODWILL_CREDIT';
};
export type WalletOperationTypeValue = (typeof WalletOperationType)[keyof typeof WalletOperationType];
export const WalletFeeResultKind: {
  readonly NO_TARIFF: 'NO_TARIFF';
  readonly TARIFF: 'TARIFF';
  readonly OWN_FEE: 'OWN_FEE';
  readonly DISCOUNT: 'DISCOUNT';
  readonly FREE: 'FREE';
  readonly ALLOWANCE: 'ALLOWANCE';
};
export type WalletFeeResultKindValue = (typeof WalletFeeResultKind)[keyof typeof WalletFeeResultKind];
/** `feeReason` of the customer portal. */
export const WalletFeeReason: {
  readonly NO_FEE: 'NO_FEE';
  readonly TARIFF: 'TARIFF';
  readonly OWN_FEE: 'OWN_FEE';
  readonly DISCOUNT: 'DISCOUNT';
  readonly FREE: 'FREE';
  readonly ALLOWANCE: 'ALLOWANCE';
};
export type WalletFeeReasonValue = (typeof WalletFeeReason)[keyof typeof WalletFeeReason];
export const WalletFeeRail: { readonly FAST: 'FAST'; readonly EFT: 'EFT'; readonly HAVALE: 'HAVALE' };
export type WalletFeeRailValue = (typeof WalletFeeRail)[keyof typeof WalletFeeRail];
export const WalletFeeRecipientType: { readonly PERSONAL: 'PERSONAL'; readonly BUSINESS: 'BUSINESS' };
export type WalletFeeRecipientTypeValue = (typeof WalletFeeRecipientType)[keyof typeof WalletFeeRecipientType];
/** `spendRegion` of a card spending (`CARD_AUTH`) fee quote. */
export const WalletFeeSpendRegion: { readonly DOMESTIC: 'DOMESTIC'; readonly INTERNATIONAL: 'INTERNATIONAL' };
export type WalletFeeSpendRegionValue = (typeof WalletFeeSpendRegion)[keyof typeof WalletFeeSpendRegion];
/** `cardEntryMode` of a card spending (`CARD_AUTH`) fee quote: how the card was used. */
export const WalletFeeCardEntryMode: {
  readonly CONTACTLESS: 'CONTACTLESS';
  readonly CHIP: 'CHIP';
  readonly ECOMMERCE: 'ECOMMERCE';
  readonly OTHER: 'OTHER';
};
export type WalletFeeCardEntryModeValue = (typeof WalletFeeCardEntryMode)[keyof typeof WalletFeeCardEntryMode];
export const WalletFeeClamp: { readonly MIN: 'MIN'; readonly MAX: 'MAX' };
export type WalletFeeClampValue = (typeof WalletFeeClamp)[keyof typeof WalletFeeClamp];
export const WalletFeeAllowanceUnit: { readonly COUNT: 'COUNT'; readonly AMOUNT: 'AMOUNT' };
export type WalletFeeAllowanceUnitValue = (typeof WalletFeeAllowanceUnit)[keyof typeof WalletFeeAllowanceUnit];
export const WalletFeeAllowancePeriod: {
  readonly DAY: 'DAY';
  readonly WEEK: 'WEEK';
  readonly MONTH: 'MONTH';
  readonly YEAR: 'YEAR';
  readonly LIFETIME: 'LIFETIME';
};
export type WalletFeeAllowancePeriodValue = (typeof WalletFeeAllowancePeriod)[keyof typeof WalletFeeAllowancePeriod];
/** Where an operation was started (set by the gateway). */
export const WalletInitiationChannel: {
  readonly APP: 'APP';
  readonly API: 'API';
  readonly PANEL: 'PANEL';
  readonly QR_MERCHANT: 'QR_MERCHANT';
  readonly QR_P2P: 'QR_P2P';
  readonly TERMINAL: 'TERMINAL';
  readonly CPM: 'CPM';
  readonly INVOICE: 'INVOICE';
  readonly AGENT: 'AGENT';
  readonly ATM: 'ATM';
  readonly CARD_NETWORK: 'CARD_NETWORK';
  readonly BANK_INBOUND: 'BANK_INBOUND';
  readonly BULK: 'BULK';
  readonly SYSTEM: 'SYSTEM';
};
export type WalletInitiationChannelValue = (typeof WalletInitiationChannel)[keyof typeof WalletInitiationChannel];
export const WalletFeeErrorCode: {
  readonly VALIDATION: 'WALLET_VALIDATION';
  readonly QUOTE_INVALID: 'WALLET_INTEGRITY_INVALID';
  readonly BULK_INSUFFICIENT_FUNDS: 'WALLET_BULK_INSUFFICIENT_FUNDS';
  /** 422 — a card top-up whose fee + tax is not less than the amount; the card is not charged. */
  readonly TOPUP_AMOUNT_TOO_LOW: 'WALLET_TOPUP_AMOUNT_TOO_LOW';
  readonly ALLOWANCE_EXHAUSTED: 'WALLET_FEE_ALLOWANCE_EXHAUSTED';
};
/**
 * True when an `initiate*` call was refused because the quoted fee is no longer
 * the fee that would be charged: quote again, show the new fee, ask again.
 */
export function isWalletFeeRequoteRequired(code: string | null | undefined, message: string | null | undefined): boolean;

/** `feeStatus` of a card spend. */
export const WalletCardFeeStatus: {
  readonly NONE: 'NONE';
  readonly RESERVED: 'RESERVED';
  readonly CHARGED: 'CHARGED';
  readonly RETURNED: 'RETURNED';
};
export type WalletCardFeeStatusValue = (typeof WalletCardFeeStatus)[keyof typeof WalletCardFeeStatus];
/** Fee fields of a card movement (portal `me/cards/:id/authorizations`). */
export interface WalletCardAuthorizationFeeFields {
  /** Reserved while open, taken once cleared; reserved again when returned. */
  feeTotal: string;
  taxTotal: string;
  /** Spend + fee + tax; `"0"` when returned. */
  totalCharge: string;
  feeStatus: WalletCardFeeStatusValue;
  appliedRuleName: string | null;
  resultKind: WalletFeeResultKindValue | null;
}
export const WALLET_BULK_INSUFFICIENT_FUNDS_DETAIL_FIELDS: readonly string[];
/** `error.response.details` of 422 `WALLET_BULK_INSUFFICIENT_FUNDS` (minor units, batch currency). */
export interface WalletBulkInsufficientFundsDetails {
  requiredMinor: string;
  availableMinor: string;
  shortfallMinor: string;
  amountMinor: string;
  feeTotalMinor: string;
  taxTotalMinor: string;
  currency: string;
}
/** `paymentPurpose` prefix of a fee refund credit (`FEE_GOODWILL_CREDIT`). */
export const WALLET_FEE_REFUND_PURPOSE_PREFIX: 'FEE_REFUND:';
/** `FEE_REFUND:CASHOUT_ATM` → `CASHOUT_ATM`; `null` for any other purpose. */
export function walletFeeRefundMovement(paymentPurpose: string | null | undefined): string | null;
/** Fee fields of a crypto swap quote / execution / transfer (portal); `providerCode` is not returned. */
export interface WalletPortalCryptoFeeFields {
  /** Swap quote: received before the fee (`toAmount` is net). */
  grossToAmount?: string;
  feeAsset: string;
  feeTotal: string;
  taxTotal: string;
  appliedRuleName?: string | null;
  resultKind?: WalletFeeResultKindValue | null;
}
/** The customer's remaining free allowance of the applied fee rule. */
export interface WalletFeeAllowance {
  unit: WalletFeeAllowanceUnitValue;
  period: WalletFeeAllowancePeriodValue;
  /** COUNT: number of movements; AMOUNT: minor-unit amount. */
  limit: string;
  /** Left after this movement; `null` when it could not be read right now. */
  remaining: string | null;
  /** Merchant API only: the allowance covered part of the amount, the fee is on the rest. */
  partial?: boolean;
}
/** Why a fee applies (merchant API quotes). */
export interface WalletFeeDecision {
  appliedRuleKey: string | null;
  /** The rule's name as set in the panel (customer-facing text); `null` = default fee schedule. */
  appliedRuleName: string | null;
  resultKind: WalletFeeResultKindValue | null;
  /** The default schedule's fee without the rule. */
  tariffFee: string | null;
  /** Signed fee quote (with `endUserId`, valid 10 minutes): send it back to `initiate*`. */
  feeQuoteToken: string | null;
  allowance: WalletFeeAllowance | null;
}
export interface WalletFeeQuote extends WalletFeeDecision {
  feeAmount: string;
  constantPart: string;
  percentagePart: string;
  percentageBps: number | string;
  expenseAmount: string;
  taxLegs: Array<{ taxType: string; rateBps: number | string; amount: string }>;
  taxTotal: string;
  totalCharge: string;
  scheduleVersionId: string | null;
  appliedTimeKey: string | null;
  appliedThreshold: string | null;
  clamp: WalletFeeClampValue | null;
  /**
   * Card top-up quote (`TOPUP_CARD`) only: `true` when fee + tax is not less
   * than the amount, so a top-up of this amount is refused (422
   * `WALLET_TOPUP_AMOUNT_TOO_LOW`). `false` for every other movement; absent
   * on a gateway that does not send it yet (read it as `false`).
   */
  amountTooLow?: boolean;
  [key: string]: unknown;
}
/** Quote of a wallet transfer, IBAN transfer or bank withdrawal. */
export interface WalletTransferQuote extends WalletFeeDecision {
  feeTotal: string;
  taxTotal: string;
  totalCharge: string;
  requiredAmount: string;
  scheduleVersionId: string;
  sourceBalance: string;
  sufficientBalance: boolean;
  limitBlocked: boolean;
  [key: string]: unknown;
}
/** Fee fields of an operation (`operations.get`, `operations.list`). */
export interface WalletOperationFeeFields {
  operationType: WalletOperationTypeValue | string;
  feeTotal: string;
  taxTotal: string;
  totalCharge: string;
  initiationChannel: WalletInitiationChannelValue | null;
  /** The applied fee rule's name; `null` = default fee schedule. */
  feeRuleName: string | null;
  feeResultKind: WalletFeeResultKindValue | null;
  [key: string]: unknown;
}
/** Fee fields of a bulk payout preview (amounts in minor units). */
export interface WalletBulkPayoutFeePreview {
  feeTotalMinor: string;
  taxTotalMinor: string;
  /** Amounts + fees + taxes; approval is refused (422 `WALLET_BULK_INSUFFICIENT_FUNDS`) when the balance is lower. */
  requiredAmountMinor: string;
  shortfallMinor: string;
}
/**
 * Party fields of the money webhooks (`wallet.topup.*`, `wallet.transfer.*`,
 * `wallet.payment.*`, `wallet.refund.*`, under the delivery's `data`): the end
 * user of the operation and, for a movement between two wallets, its source
 * and destination, each with your own customer id when it has one.
 */
export interface WalletMoneyWebhookPartyFields {
  endUserId?: string | null;
  externalCustomerId?: string | null;
  sourceEndUserId?: string | null;
  sourceExternalCustomerId?: string | null;
  destinationEndUserId?: string | null;
  destinationExternalCustomerId?: string | null;
}
/**
 * `data` of the `wallet.topup.completed` webhook: the amounts of the top-up in
 * minor units (card, payment method, agent and bank transfer top-ups). Show
 * `netAmount` to the customer as the amount credited to the wallet.
 */
export interface WalletTopupCompletedFeeFields {
  feeTotal?: string;
  taxTotal?: string;
  /** Credited to the wallet: `amount` − `feeTotal` − `taxTotal`; equal to `amount` for an agent top-up (the agent pays the fee). */
  netAmount?: string;
}
/** Fee fields of a customer portal quote (no rule key, no internal cost). */
export interface WalletPortalFeeDecision {
  appliedRuleName: string | null;
  feeReason: WalletFeeReasonValue | null;
  feeQuoteToken: string | null;
  allowance: Omit<WalletFeeAllowance, 'partial'> | null;
}

/** A per-field check of a route (pattern, string length, value set, integer range, list). */
export interface WalletFieldRule {
  readonly pattern?: RegExp;
  readonly min?: number;
  readonly max?: number;
  readonly trim?: boolean;
  readonly oneOf?: readonly string[];
  readonly int?: { readonly min?: number; readonly max?: number };
  readonly list?: { readonly max?: number; readonly pattern?: RegExp };
}
export interface WalletRoute {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  /** The gateway rejects the call without an `Idempotency-Key`. */
  readonly idempotencyKey: boolean;
  /** The gateway also takes an `Idempotency-Key` (sent only when given). */
  readonly idempotencyKeyOptional?: boolean;
  readonly required?: readonly string[];
  readonly optional?: readonly string[];
  readonly query?: readonly string[];
  readonly requiredQuery?: readonly string[];
  readonly rules?: Readonly<Record<string, WalletFieldRule>>;
  readonly binary?: boolean;
}
/** Every route the wallet client calls, with the gateway's field and Idempotency-Key rules. */
export const WALLET_ROUTES: Readonly<Record<string, WalletRoute>>;

/** Minor units as a digit string (`"12550"` = 125.50). Numeric inputs are rejected. */
export type WalletAmount = string;

export interface WalletPage<T = JsonObject> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  /** The unwrapped `data` of the list response. */
  raw: JsonObject;
}
export interface WalletPageFilters {
  limit?: number;
  cursor?: string;
}

export interface WalletCreateEndUserRequest {
  programId: string;
  accountType: WalletAccountTypeValue;
  /** Required for PERSONAL. Optional for BUSINESS: without it `externalCustomerId` is required, `phoneMasked` is `null` and the wallet cannot be found by phone. */
  phone?: string;
  externalCustomerId?: string;
  kycRef?: string;
  kycLevelCache?: string;
  displayName?: string;
  corporateAccountId?: string;
  defaultCurrency?: string;
  /**
   * Pins the address the customer session code goes to (it cannot be changed
   * through the API later; another e-mail is 409 `WALLET_CUSTOMER_CONTACT_PINNED`).
   * Requires `externalCustomerId` and `accountType: 'PERSONAL'`.
   */
  customerContact?: WalletCustomerContact;
  /** The referral code the customer signed up with (attaches the referral). */
  referralCode?: string;
  /** Your device reference for referral abuse checks (at most 128 characters). */
  deviceRef?: string;
}
export interface WalletCustomerContact {
  /** At most 160 characters. */
  email: string;
}
export interface WalletEndUserFilters extends WalletPageFilters {
  programId?: string;
  accountType?: WalletAccountTypeValue;
  status?: WalletEndUserStatusValue;
  corporateAccountId?: string;
  merchantCategoryState?: 'UNSET' | 'SET';
}
export interface WalletUpdateKycLevelRequest {
  kycLevel: WalletKycLevelValue;
  /** Your KYC session id. */
  sourceRef: string;
  externalCustomerId?: string;
  programId?: string;
  reason?: string;
  effectiveAt?: string;
  expectedCurrentLevel?: WalletKycLevelValue;
}
export interface WalletLookupRequest {
  programId?: string;
  phone?: string;
  walletNo?: string;
}
export interface WalletSimulateInboundCreditRequest {
  programId: string;
  railId: string;
  amount: WalletAmount;
  currency: string;
  rawReference: string;
  senderName?: string;
  senderIban?: string;
  creditedIban?: string;
  receiptNumber?: string;
}
export interface WalletCreateCorporateAccountRequest {
  programId: string;
  code: string;
  name: string;
  ownerEndUserId: string;
  fundingCurrency?: string;
}
export interface WalletCorporateFilters extends WalletPageFilters {
  programId?: string;
  status?: WalletCorporateAccountStatusValue;
}
export interface WalletEmployeeImportRow {
  phone: string;
  displayName?: string;
  externalCustomerId?: string;
  kycRef?: string;
}
export interface WalletEmployeeOffboardRow {
  endUserId?: string;
  externalCustomerId?: string;
}
export interface WalletQuoteFeesRequest {
  programId: string;
  operationType: WalletFeeOperationTypeValue | string;
  currency: string;
  amount: WalletAmount;
  at?: string;
  /** The customer: fee rules for this customer apply and the answer carries `feeQuoteToken`. */
  endUserId?: string;
  /** IBAN transfer / bank withdrawal. */
  rail?: WalletFeeRailValue;
  /** Wallet-to-wallet transfer. */
  recipientType?: WalletFeeRecipientTypeValue;
  /** The business paid (payment at a business). */
  merchantEndUserId?: string;
  /**
   * Card spending (`operationType` `CARD_AUTH`) only: the merchant's 4-digit
   * category code. Left out, a fee rule that looks at it does not apply; with
   * another `operationType` the gateway refuses it (400 `WALLET_VALIDATION`).
   */
  merchantCode?: string;
  /** Card spending (`CARD_AUTH`) only: where the card was used. */
  spendRegion?: WalletFeeSpendRegionValue;
  /** Card spending (`CARD_AUTH`) only: how the card was used. */
  cardEntryMode?: WalletFeeCardEntryModeValue;
}
export interface WalletW2WQuoteRequest {
  /** The end user who owns `sourceWalletAccountId`. */
  endUserId: string;
  sourceWalletAccountId: string;
  destinationWalletNo?: string;
  destinationPhone?: string;
  amount: WalletAmount;
  currency: string;
  paymentPurpose?: string;
}
export interface WalletOtpOptions {
  /** Older binding to the quoted fee schedule; prefer `feeQuoteToken`. */
  scheduleVersionId?: string;
  /** `feeQuoteToken` of the quote shown to the customer: holds that fee. */
  feeQuoteToken?: string;
  otpDestination?: string;
  otpChannel?: WalletOtpChannelValue;
  locale?: string;
}
export type WalletW2WInitiateRequest = WalletW2WQuoteRequest & WalletOtpOptions;
export interface WalletIbanQuoteRequest {
  endUserId: string;
  sourceWalletAccountId: string;
  beneficiaryName: string;
  iban: string;
  bankCode?: string;
  amount: WalletAmount;
  currency: string;
  paymentPurpose?: string;
}
export type WalletIbanInitiateRequest = WalletIbanQuoteRequest & WalletOtpOptions;
/** `operationId` is filled from the method argument. */
export interface WalletCompleteRequest {
  endUserId: string;
  integrityHash: string;
  nonce: string;
  otpCode?: string;
  trustedActionToken?: string;
  operationId?: string;
}
/** `transfers.resendW2WOtp()`: the end user the transfer belongs to (404 otherwise). */
export interface WalletW2WResendOtpRequest {
  endUserId: string;
  /** Must be the first send's destination (at most 255); the destination cannot change. */
  otpDestination?: string;
  /** At most 16 characters. */
  locale?: string;
}
/** `data` of `transfers.resendW2WOtp()`. */
export interface WalletW2WResendOtpResult extends JsonObject {
  operationId: string;
  otpChannel: string;
  destinationMasked: string;
  expiresAt: string;
  /** Before this time a new send is refused. */
  resendAvailableAt: string;
}
/** `transfers.cancelW2W()`: the sending end user (404 when the transfer is not theirs). */
export interface WalletW2WCancelRequest {
  endUserId: string;
}
/** `data` of `transfers.cancelW2W()`. */
export interface WalletW2WCancelResult extends JsonObject {
  operationId: string;
  /** `FAILED` after the cancel. */
  status: 'FAILED' | (string & {});
  /** `WALLET_TRANSFER_CANCELLED`. */
  failureCode: 'WALLET_TRANSFER_CANCELLED' | (string & {}) | null;
}
export interface WalletOperationFilters extends WalletPageFilters {
  endUserId?: string;
  walletAccountId?: string;
  status?: string;
  operationType?: string;
  destinationWalletAccountId?: string;
  /** Operations whose source OR destination account is this account, newest first, one cursor. Not with `endUserId`, `walletAccountId` or `destinationWalletAccountId`. */
  participantWalletAccountId?: string;
  /** Created at or after this moment (inclusive), ISO 8601. */
  createdFrom?: string;
  /** Created before this moment (exclusive), ISO 8601. */
  createdTo?: string;
  /** `orderRef` starts with this text (case-sensitive, at most 128). */
  orderRefPrefix?: string;
  /** The exact Idempotency-Key of the request that opened the operation (at most 128). An empty list: none yet; the request may still be running. */
  idempotencyKey?: string;
}
export interface WalletCardTopupRequest {
  creditWalletAccountId: string;
  amount: WalletAmount;
  currency: string;
  fundingMerchantId?: string;
  savedCardUserKey?: string;
  savedCardToken?: string;
  savedConsumerToken?: string;
  savedPublicCardStorageToken?: string;
  returnUrl?: string;
  /** Required: `name`, `surname`, `identityNumber`, `email`, `gsmNumber`, `ip` (the user's browser IP); `city`/`country`/`zipCode` default to the billing address. */
  buyer: BuyerFields;
  /** Required: `address`, `city`, `country`, `zipCode`; `contactName` defaults to the buyer's full name. */
  billingAddress: AddressFields;
  shippingAddress?: AddressFields;
  /** Methods the payment form opens (at most 16); only narrows the program's top-up form setting. */
  paymentMethods?: Array<WalletTopupFormMethodValue | (string & {})>;
  /** A saved funding card of the credited account's owner (`endUsers.listFundingCards`); not with `saved*`; the key needs `wallet:enduser:manage`. */
  fundingCardId?: string;
  /** The credited account's owner; another end user is 400 `WALLET_VALIDATION`. */
  endUserId?: string;
  /** Forces 3-D Secure; only `true` is accepted (`false` is 400). */
  force3D?: true;
}
/** `topups.startCard()` answer. */
export interface WalletCardTopupStart extends JsonObject {
  operationId: string;
  paymentId: string;
  status: string;
  /** Form path (also with `fundingCardId`): the script that opens the hosted form. */
  checkoutFormContent: string | null;
  /** `saved*` path only. */
  threeDsHtml: string | null;
  /** `saved*` path only. */
  redirectUrl: string | null;
  paymentPageUrl: string | null;
  /** Form path: the form session the app sends to `payments/form/3d` or `payments/form/2d` (`threeDsRequired`). */
  checkoutToken: string | null;
  /** When `checkoutToken` expires (ISO-8601); start a new top-up after it. */
  checkoutTokenExpiresAt: string | null;
  /** Form path: `true` sends the card to `payments/form/3d`, `false` to `payments/form/2d`; `null` on the `saved*` path. */
  threeDsRequired: boolean | null;
  /** Form path: ask for the CVC unless it is `false`; `null` on the `saved*` path. */
  cvcRequired: boolean | null;
}
/** `operation` of `topups.get()` (main fields). */
export interface WalletTopupOperation extends JsonObject {
  id: string;
  operationType: string;
  status: string;
  amount: string;
  failureCode: string | null;
  failureReason: string | null;
  /** The bank's reason for a refused top-up, a normalized key (`INSUFFICIENT_FUNDS`, `EXPIRED_CARD` …); `null` otherwise. */
  declineCode: string | null;
  paymentRef: string | null;
}
/** `topups.getMethods()` answer. */
export interface WalletProgramTopupMethods extends JsonObject {
  /** Methods `topups.startMethod()` opens (`OPEN_BANKING`, `REQUEST_TO_PAY`, `SHOPPING_LOAN`); `[]` when none. */
  topupMethods: string[];
  /** Methods the card top-up form opens; `["CARD"]` without a setting. */
  topupFormMethods: Array<WalletTopupFormMethodValue | (string & {})>;
}
/** `topups.listMethodBanks()` answer. */
export interface WalletMethodTopupBanks extends JsonObject {
  items: Array<{ bankCode: string; bankName: string }>;
}
/** `topups.startLoanVerification()` / `topups.resendLoanVerification()` answer. */
export interface WalletLoanTopupVerification extends JsonObject {
  verificationId: string;
  maskedPhone: string | null;
  expiresAt: string | null;
  /** The earliest moment `resendLoanVerification()` sends a new code. */
  resendAvailableAt: string | null;
}
/** The loan consent text the customer accepted (its id, version and moment; the text itself is not sent). */
export interface WalletLoanTopupConsent {
  /** At most 128. */
  textId: string;
  /** At most 32. */
  version: string;
  /** ISO-8601 with a time zone. */
  acceptedAt: string;
}
/** `endUsers.startFundingCardSetup()`: buyer and billing address as for a card top-up; no charge. */
export interface WalletFundingCardSetupRequest {
  /** https only, at most 2048, no fragment; `setupId` and `status` are added to it. Lunixi's result page when left out. */
  returnUrl?: string;
  buyer: BuyerFields;
  billingAddress: AddressFields;
  shippingAddress?: AddressFields;
}
/** Masked details of a saved funding card. */
export interface WalletFundingCard extends JsonObject {
  id: string;
  name: string | null;
  maskedNumber: string;
  lastFour: string;
  expireMonth: string;
  expireYear: string;
  brand: string | null;
  bankName: string | null;
  createdAt: string;
}
/** A funding card setup (start and get answers). `url` is set only while PENDING (30 minutes). */
export interface WalletFundingCardSetup extends JsonObject {
  setupId: string;
  endUserId: string;
  status: WalletFundingCardSetupStatusValue | (string & {});
  url: string | null;
  expiresAt: string;
  cardId: string | null;
  card: JsonObject | null;
  /** The card was already in the wallet: the existing `cardId` is returned. */
  alreadySaved: boolean;
  failureReason: WalletFundingCardFailureReasonValue | (string & {}) | null;
  createdAt: string;
  completedAt: string | null;
}
/** `data` of `wallet.funding_card.added`. */
export interface WalletFundingCardAddedEventData extends JsonObject {
  programId: string;
  endUserId: string;
  externalCustomerId: string | null;
  setupId: string;
  cardId: string;
  card: { brand: string | null; lastFour: string; expireMonth: string; expireYear: string; bankName: string | null };
  alreadySaved: boolean;
  occurredAt: string;
}
/** `data` of `wallet.funding_card.failed`. */
export interface WalletFundingCardFailedEventData extends JsonObject {
  programId: string;
  endUserId: string;
  externalCustomerId: string | null;
  setupId: string;
  reason: WalletFundingCardFailureReasonValue | (string & {});
  occurredAt: string;
}
export interface WalletTopupRefundRequest {
  reason: string;
  requesterPrincipal: string;
  /** Must differ from `requesterPrincipal` (four eyes). */
  approverPrincipal: string;
}
export interface WalletAgentTopupRequest {
  agentId: string;
  creditWalletAccountId: string;
  amount: WalletAmount;
  currency: string;
}
export const WalletBasketUnit: {
  readonly PIECE: 'PIECE';
  readonly KG: 'KG';
  readonly G: 'G';
  readonly L: 'L';
  readonly ML: 'ML';
  readonly M: 'M';
  readonly HOUR: 'HOUR';
  readonly DAY: 'DAY';
  readonly MONTH: 'MONTH';
  readonly SERVICE: 'SERVICE';
};
export type WalletBasketUnitValue = (typeof WalletBasketUnit)[keyof typeof WalletBasketUnit];
/** Basket error codes (HTTP 400); nothing is booked. */
export const WalletBasketErrorCode: {
  readonly REQUIRED: 'WALLET_BASKET_REQUIRED';
  readonly INVALID: 'WALLET_BASKET_INVALID';
  readonly TOTAL_MISMATCH: 'WALLET_BASKET_TOTAL_MISMATCH';
  readonly TOO_LARGE: 'WALLET_BASKET_TOO_LARGE';
};
export type WalletBasketErrorCodeValue = (typeof WalletBasketErrorCode)[keyof typeof WalletBasketErrorCode];
/** Refusals of an instant discount quote sent as `priceQuoteId`. */
export const WalletPriceQuoteErrorCode: {
  /** 422 */ readonly INVALID: 'WALLET_PRICE_QUOTE_INVALID';
  /** 410 — older than 2 minutes */ readonly EXPIRED: 'WALLET_PRICE_QUOTE_EXPIRED';
  /** 409 */ readonly USED: 'WALLET_PRICE_QUOTE_USED';
  /** 409 — customer, terminal, basket or amount differs */ readonly MISMATCH: 'WALLET_PRICE_QUOTE_MISMATCH';
  /** 404 */ readonly NOT_FOUND: 'WALLET_PRICE_QUOTE_NOT_FOUND';
};
export type WalletPriceQuoteErrorCodeValue = (typeof WalletPriceQuoteErrorCode)[keyof typeof WalletPriceQuoteErrorCode];
/** `calculatorType` of a campaign; the basket calculators are CASHBACK only. */
export const WalletCampaignCalculatorType: {
  readonly FIXED_AMOUNT: 'fixed_amount';
  readonly PERCENTAGE: 'percentage';
  readonly TIERED: 'tiered';
  readonly MULTIPLIER: 'multiplier';
  readonly FEE_BASED: 'fee_based';
  readonly PROGRESSIVE: 'progressive';
  readonly NTH_ITEM_DISCOUNT: 'nth_item_discount';
  readonly FIXED_PRICE: 'fixed_price';
  readonly BUNDLE: 'bundle';
};
export type WalletCampaignCalculatorTypeValue = (typeof WalletCampaignCalculatorType)[keyof typeof WalletCampaignCalculatorType];
export const WalletCampaignApplyMode: { readonly CASHBACK: 'CASHBACK'; readonly INSTANT: 'INSTANT' };
export type WalletCampaignApplyModeValue = (typeof WalletCampaignApplyMode)[keyof typeof WalletCampaignApplyMode];
export const WalletCouponRedemptionChannel: { readonly WALLET: 'WALLET'; readonly PARTNER: 'PARTNER' };
export type WalletCouponRedemptionChannelValue = (typeof WalletCouponRedemptionChannel)[keyof typeof WalletCouponRedemptionChannel];
export const WalletPartnerCouponStatus: {
  readonly VALID: 'VALID';
  readonly REDEEMED: 'REDEEMED';
  readonly EXPIRED: 'EXPIRED';
  readonly INACTIVE: 'INACTIVE';
  readonly NOT_CLAIMED: 'NOT_CLAIMED';
};
export type WalletPartnerCouponStatusValue = (typeof WalletPartnerCouponStatus)[keyof typeof WalletPartnerCouponStatus];
export const WalletFundingCardSetupStatus: { readonly PENDING: 'PENDING'; readonly COMPLETED: 'COMPLETED'; readonly FAILED: 'FAILED' };
export type WalletFundingCardSetupStatusValue = (typeof WalletFundingCardSetupStatus)[keyof typeof WalletFundingCardSetupStatus];
export const WalletFundingCardFailureReason: {
  readonly CARD_VERIFICATION_FAILED: 'CARD_VERIFICATION_FAILED';
  readonly EXPIRED: 'EXPIRED';
  readonly CARD_NOT_SAVED: 'CARD_NOT_SAVED';
  readonly CARD_STORAGE_DISABLED: 'CARD_STORAGE_DISABLED';
};
export type WalletFundingCardFailureReasonValue = (typeof WalletFundingCardFailureReason)[keyof typeof WalletFundingCardFailureReason];
export const WalletTopupFormMethod: {
  readonly CARD: 'CARD';
  readonly BANK_TRANSFER: 'BANK_TRANSFER';
  readonly OPEN_BANKING: 'OPEN_BANKING';
  readonly SHOPPING_LOAN: 'SHOPPING_LOAN';
};
export type WalletTopupFormMethodValue = (typeof WalletTopupFormMethod)[keyof typeof WalletTopupFormMethod];
/** Error codes of the shopping-loan top-up steps. */
export const WalletLoanTopupErrorCode: {
  readonly CODE_INVALID: 'WALLET_LOAN_CODE_INVALID';
  readonly OTP_MAX_ATTEMPTS: 'WALLET_OTP_MAX_ATTEMPTS';
  readonly OTP_EXPIRED: 'WALLET_OTP_EXPIRED';
  readonly OTP_NOT_FOUND: 'WALLET_OTP_NOT_FOUND';
  readonly OTP_COOLDOWN: 'WALLET_OTP_COOLDOWN';
  readonly OTP_RESEND_LIMIT: 'WALLET_OTP_RESEND_LIMIT';
  readonly APPLICANT_INVALID: 'WALLET_LOAN_APPLICANT_INVALID';
  readonly NOT_ELIGIBLE: 'WALLET_LOAN_NOT_ELIGIBLE';
  readonly OPERATION_STATE_INVALID: 'WALLET_OPERATION_STATE_INVALID';
  readonly PAYMENT_UNAVAILABLE: 'WALLET_PAYMENT_UNAVAILABLE';
};
export type WalletLoanTopupErrorCodeValue = (typeof WalletLoanTopupErrorCode)[keyof typeof WalletLoanTopupErrorCode];
/** Fields of one wallet basket item. */
export const WALLET_BASKET_ITEM_FIELDS: {
  readonly required: readonly ['id', 'name', 'price', 'category1', 'itemType'];
  readonly optional: readonly string[];
};
/** At most 200 items per basket. */
export const WALLET_BASKET_MAX_ITEMS: 200;
/** `orderDescription` is at most 140 characters. */
export const WALLET_ORDER_DESCRIPTION_MAX: 140;
/** Basket fields of a payment / operation detail (`null` without a basket). */
export const WALLET_BASKET_DETAIL_FIELDS: readonly ['basketItems', 'orderDescription', 'basketItemCount', 'basketDigest'];

/**
 * One line of a wallet basket: the card basket item (`id`, `name`, `price`,
 * `category1`, `itemType`, `category2`, `productCategory`) plus the wallet's
 * optional fields. Pass a plain object or a card `BasketItem` (without
 * insurance fields). `price` is the line total in minor units; the prices of a
 * basket add up to `amount`. Shipping is an item too. Do not put personal data
 * in the free-text fields.
 */
export interface WalletBasketItemInput {
  /** Your item id (at most 64 characters); the same id may appear on two lines. */
  id: string;
  /** At most 256 characters. */
  name: string;
  /** Line total, minor units (`unitPrice` × `quantity` − `discountAmount` when `unitPrice` is sent). */
  price: WalletAmount;
  category1: string;
  category2?: string;
  itemType: BasketItemType;
  productCategory?: ProductCategory;
  /** Decimal string, at most 3 fraction digits (`"2"`, `"0.75"`); `"1"` when left out. */
  quantity?: string;
  /** `PIECE` when left out. */
  unit?: WalletBasketUnitValue;
  /** Price of one unit, minor units. */
  unitPrice?: WalletAmount;
  /** Line discount, minor units, already taken off `price`; sent with `unitPrice`. */
  discountAmount?: WalletAmount;
  /** VAT rate percentage (`"20"`, `"8.5"`), informational. */
  vatRate?: string;
  /** VAT included in `price`, minor units, informational. */
  vatAmount?: WalletAmount;
  sku?: string;
  /** A GTIN (8, 12, 13 or 14 digits) must carry a valid check digit. */
  barcode?: string;
  /** Short description (option, size, colour), at most 512 characters. */
  description?: string;
  /** https only. */
  imageUrl?: string;
  /** https only. */
  productUrl?: string;
}
/** A basket item as the gateway answers it: every field present, `null` when not sent. */
export interface WalletBasketItemView {
  /** Line number, from 1, stable for the operation. */
  lineNo: number;
  id: string;
  name: string;
  price: string;
  category1: string;
  category2: string | null;
  itemType: BasketItemType;
  productCategory: string | null;
  quantity: string;
  unit: WalletBasketUnitValue;
  unitPrice: string | null;
  discountAmount: string | null;
  vatRate: string | null;
  vatAmount: string | null;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  imageUrl: string | null;
  productUrl: string | null;
}
/** Basket fields of `operation` in `payments.get` / `operations.get`: all `null` without a basket. */
export interface WalletBasketDetailFields {
  basketItems: WalletBasketItemView[] | null;
  orderDescription: string | null;
  basketItemCount: number | null;
  /** SHA-256 (hex) of the basket the buyer approved. */
  basketDigest: string | null;
}
/**
 * Basket fields of `wallet.payment.completed` / `failed` / `reversed` (under
 * the delivery's `data`; absent without a basket). A basket larger than 32 KB
 * is sent as its summary with `basketTruncated: true`: read the items with
 * `payments.get`. A refund (`wallet.payment.reversed` with `refundId`) carries
 * the summary only (`orderDescription`, `basketItemCount`, `basketDigest`;
 * `null` without a basket).
 */
export interface WalletPaymentWebhookBasketFields {
  basketItems?: WalletBasketItemView[];
  orderDescription?: string | null;
  basketItemCount?: number | null;
  basketDigest?: string | null;
  basketTruncated?: true;
}
/** `type` of a coupon / points discount line at payment. */
export type WalletPaymentDiscountType = 'COUPON' | 'POINTS';
/** `status` of a discount line: reserved with the request, applied on completion, released, refunded. */
export type WalletPaymentDiscountStatus = 'RESERVED' | 'APPLIED' | 'RELEASED' | 'REFUNDED';
/** A coupon / points discount line of a wallet payment (`discounts[]` in answers and operation reads). */
export interface WalletPaymentDiscount {
  type: WalletPaymentDiscountType | (string & {});
  code: string | null;
  points: string | null;
  /** Minor-unit string. */
  amount: string;
  campaignId: string | null;
  status: WalletPaymentDiscountStatus | (string & {});
  refundedAmount: string;
  pointsRestored: string | null;
}
/** Discount fields of a payment answer (`payments.request`, `payments.collect`). */
export interface WalletPaymentDiscountFields {
  /** `"0"` without a discount. */
  discountTotal: string;
  /** Taken from the buyer's balance: total with fee and tax minus `discountTotal`. */
  customerCharge: string | null;
  discounts: WalletPaymentDiscount[];
}
/** Discount fields of `operation` in `payments.get` / `operations.get`. */
export interface WalletOperationDiscountFields {
  /** `"0"` without a discount on a wallet payment; `null` on other operations. */
  discountAmount: string | null;
  discounts: WalletPaymentDiscount[];
}
/**
 * Discount fields of `wallet.payment.completed` (under the delivery's `data`):
 * present only on a payment with a coupon or points.
 */
export interface WalletPaymentWebhookDiscountFields {
  discountTotal?: string;
  discounts?: Array<{ type: WalletPaymentDiscountType | (string & {}); code?: string; points?: string; amount: string; campaignId?: string }>;
}
/** `data` of `wallet.coupon.redeemed`; a coupon used at payment adds `channel: 'PAYMENT'`, `operationId`, `discountAmount`, `currency`. */
export interface WalletCouponRedeemedEventData extends JsonObject {
  programId: string;
  redemptionId: string;
  campaignId: string;
  couponCodeId: string | null;
  endUserId: string;
  channel: string;
  grantId: string | null;
  variant: string | null;
  operationId?: string;
  discountAmount?: string;
  currency?: string;
}
/** `data` of `wallet.coupon.claimed`: a customer got a code with "Get code" (the code itself is not sent). */
export interface WalletCouponClaimedEventData extends JsonObject {
  programId: string;
  campaignId: string;
  couponCodeId: string;
  endUserId: string;
  channel: 'APP' | 'API' | (string & {});
  redemptionChannel: WalletCouponRedemptionChannelValue | (string & {});
  partnerName: string | null;
  validUntil: string | null;
  occurredAt: string;
}
/** `coupons.claimCode()` answer. */
export interface WalletCouponClaimResult extends JsonObject {
  coupon: { code: string; campaignId: string; title: string; description: string; imageUrl: string | null; validUntil: string | null; redemptionChannel: string; partnerName: string | null } | null;
  /** The customer was at the per-customer limit: the code they hold. */
  alreadyClaimed: boolean;
}
/** A partner coupon as the partner sees it (no customer data). */
export interface WalletPartnerCoupon extends JsonObject {
  couponCode: string;
  campaignId: string;
  campaignName: string;
  partnerName: string;
  status: WalletPartnerCouponStatusValue | (string & {});
  validUntil: string | null;
  claimedAt: string | null;
  redemptionId: string | null;
  redeemedAt: string | null;
  partnerReference: string | null;
}
/** `payments.priceBasket()` body: the customer by wallet number, phone or payment code (only read). */
export interface WalletPriceBasketRequest {
  amount: WalletAmount;
  currency: string;
  basketItems: Array<WalletBasketItemInput | BasketItem>;
  orderDescription?: string;
  buyerWalletNo?: string;
  buyerPhone?: string;
  paymentCode?: string;
}
/** Instant discount quote (`payments.priceBasket()`, portal `priceQrPay()`). */
export interface WalletPriceQuote extends JsonObject {
  /** `null` when no campaign applies; otherwise `priceQuoteId` of the payment (2 minutes, single use). */
  quoteId: string | null;
  currency: string;
  amount: string;
  discountTotal: string;
  payableAmount: string;
  expiresAt: string | null;
  discounts: Array<{ campaignId: string; amount: string; lines: Array<{ lineNo: number; amount: string }> }>;
}
/** One spending scope of the reward balance (`rewardScopes` of a balance row). */
export interface WalletRewardScopeBalance {
  amountMinor: string;
  categories: string[];
  merchantIds: string[];
  storeCodes: string[];
  earliestExpiresAt: string;
}
/** `data` of `wallet.campaign.budget_changed`: an approved budget change was applied. */
export interface WalletCampaignBudgetChangedEventData extends JsonObject {
  programId: string;
  campaignId: string;
  budgetChangeId: string;
  previousBudgetMinor: string;
  totalBudgetMinor: string;
  budgetSpentMinor: string;
  payerType: string;
  asset: string;
  requestedBy: string;
  approvedBy: string;
}
/** Coupon / points preview at payment (`payments.quote`). */
export interface WalletPaymentDiscountQuoteRequest {
  amount: WalletAmount;
  currency: string;
  buyerWalletNo?: string;
  buyerPhone?: string;
  couponCode?: string;
  /** Positive integer string; omit to read only `maxUsablePoints`. */
  pointsToUse?: string;
}
/** `data` of `payments.quote()`; amounts are minor-unit strings. */
export interface WalletPaymentDiscountQuote extends JsonObject {
  amount: string;
  couponDiscount: string;
  couponCampaignId: string | null;
  pointsUsed: string;
  pointsValue: string;
  discountTotal: string;
  remainingAmount: string;
  maxUsablePoints: string;
  pointsBalance: string;
  pointsPerMinor: string | null;
}
export interface WalletPaymentRequest {
  buyerWalletNo?: string;
  buyerPhone?: string;
  amount: WalletAmount;
  currency: string;
  paymentPurpose: string;
  orderRef?: string;
  cashierRef?: string;
  otpDestination?: string;
  otpChannel?: WalletOtpChannelValue;
  locale?: string;
  /** At least one item, at most 200; the prices add up to `amount`. */
  basketItems: Array<WalletBasketItemInput | BasketItem>;
  /** Order title on the buyer's approval screen, receipt and operation lists (at most 140 characters). */
  orderDescription?: string;
  /** Coupon applied at payment (4-32 letters, digits, spaces, hyphens). */
  couponCode?: string;
  /** Loyalty points used at payment (positive integer string). */
  pointsToUse?: string;
  /** Instant discount quote from `priceBasket()`. */
  priceQuoteId?: string;
}
/**
 * `payments.platformBuy()` (key permission `wallet:payment:platform`): the
 * `payments.request()` body without `cashierRef`, plus the business that
 * receives the payment by your own customer id.
 */
export interface WalletPlatformPaymentRequest extends Omit<WalletPaymentRequest, 'cashierRef'> {
  /** Your own customer id of the receiving business (1-128); a business wallet in the buyer's program. */
  businessExternalCustomerId: string;
  /** Your own customer id of the paying customer (at most 128); or `buyerWalletNo` / `buyerPhone`. */
  buyerExternalCustomerId?: string;
}
export interface WalletPaymentApproveRequest {
  buyerEndUserId: string;
  integrityHash: string;
  nonce: string;
  otpCode?: string;
  trustedActionToken?: string;
}
/** A returned basket line of a wallet payment refund. */
export interface WalletPaymentRefundItemInput {
  /** The payment's basket line (`basketItems[].lineNo`). */
  lineNo: number;
  /** Minor units refunded for this line; defaults to the line's price share of `quantity`, else its unrefunded rest. */
  amount?: WalletAmount;
  /** Returned quantity (up to 3 decimals), at most the line's quantity. */
  quantity?: string;
}
/**
 * A full or partial refund. Without `amount` and `items` the remaining amount
 * is refunded; with `items` and no `amount`, the amount is the items' sum.
 * `currency` and `orderRef` are checks: each must match the payment when sent.
 */
export interface WalletPaymentRefundRequest {
  /** Minor units; at most the unrefunded amount. Must equal the items' sum when both are sent. */
  amount?: WalletAmount;
  /** The returned products (the payment needs a basket); at most 200 lines. */
  items?: WalletPaymentRefundItemInput[];
  currency?: string;
  orderRef?: string;
  reason?: string;
}
/** A refunded basket line in the refund answer and in `wallet.payment.refunded`. */
export interface WalletPaymentRefundItem extends JsonObject {
  lineNo: number;
  amount: string;
  quantity: string | null;
  itemId: string | null;
  name: string | null;
}
/** `data` of `payments.refund()`. */
export interface WalletPaymentRefundResult extends JsonObject {
  operationId: string;
  /** This refund's id (the id in `wallet.payment.refunded`). */
  refundId: string;
  /** `COMPLETED` while part of the payment is unrefunded, `REVERSED` after the last refund. */
  status: 'COMPLETED' | 'REVERSED' | (string & {});
  /** This refund's amount. */
  refundedAmount: string;
  feeReversed: string;
  taxReversed: string;
  commissionReversed: string;
  /** All refunds of the payment so far, this one included. */
  totalRefunded: string;
  remainingAmount: string;
  items: WalletPaymentRefundItem[];
  /** What goes back to the customer (`refundedAmount` includes the discount); `null` when not provable. */
  customerRefundAmount: string | null;
  /** Of it, to the main balance. */
  customerCashAmount: string | null;
  /** Of it, to the reward balance. */
  customerRewardAmount: string | null;
  /** The discount's share returned to its payer. */
  discountRefundAmount: string | null;
  /** Every refund to the customer so far, this one included. */
  totalCustomerRefunded: string | null;
  replayed: boolean;
}
export interface WalletCollectRequest {
  code: string;
  amount: WalletAmount;
  currency: string;
  orderRef?: string;
  paymentPurpose?: string;
  locale?: string;
  /** The lines of the till receipt; the prices add up to `amount`. */
  basketItems: Array<WalletBasketItemInput | BasketItem>;
  orderDescription?: string;
  /** Coupon applied at payment. Points are attached to the payment code by the customer, not sent here. */
  couponCode?: string;
  /** Instant discount quote from `priceBasket()` (taken with the same payment code). */
  priceQuoteId?: string;
}
export interface WalletCreateQrRequest {
  qrType: WalletQrTypeValue;
  currency: string;
  targetEndUserId?: string;
  targetExternalCustomerId?: string;
  programId?: string;
  /** Required for dynamic QR codes, refused for static ones. */
  amount?: WalletAmount;
  expiresInSeconds?: number;
  metadata?: JsonObject;
  /** Required on a `MERCHANT_DYNAMIC` QR, refused on the other types; the prices add up to `amount`. */
  basketItems?: Array<WalletBasketItemInput | BasketItem>;
  /** `MERCHANT_DYNAMIC` only, with `basketItems`. */
  orderDescription?: string;
}
export interface WalletQrFilters extends WalletPageFilters {
  programId?: string;
  qrType?: WalletQrTypeValue;
  status?: string;
  targetEndUserId?: string;
}
export interface WalletBulkPayoutItem {
  targetType: WalletBulkTargetTypeValue;
  targetRef: string;
  beneficiaryName?: string;
  amount: WalletAmount;
}
export interface WalletCreateBulkPayoutRequest {
  programId: string;
  sourceWalletAccountId: string;
  currency: string;
  items: WalletBulkPayoutItem[];
  reason?: string;
}

export class WalletPrograms {
  listMine(): Promise<WalletPage>;
  setCollectionAnchor(programId: string, options?: { collectionEndUserId?: string; reason?: string; expectedVersion?: number }): Promise<JsonObject>;
}
export class WalletEndUsers {
  create(request: WalletCreateEndUserRequest, idempotencyKey: string): Promise<JsonObject>;
  list(filters?: WalletEndUserFilters): Promise<WalletPage>;
  iterate(filters?: WalletEndUserFilters): AsyncGenerator<JsonObject, void, undefined>;
  get(endUserId: string): Promise<JsonObject>;
  getByExternalId(externalCustomerId: string, programId?: string): Promise<JsonObject>;
  freeze(endUserId: string, options: { reason?: string } | undefined, idempotencyKey: string): Promise<JsonObject>;
  /** Every balance zero and nothing pending (409 `WALLET_BALANCE_NOT_ZERO` / `WALLET_ENDUSER_PENDING_OPERATIONS`). */
  close(endUserId: string, options: { reason?: string } | undefined, idempotencyKey: string): Promise<JsonObject>;
  /** A CLOSED end user comes back; 409 `WALLET_ENDUSER_EXISTS` carries `WalletEndUserExistsDetails`. */
  reopen(endUserId: string, options: { reason?: string; externalCustomerId?: string } | undefined, idempotencyKey: string): Promise<JsonObject>;
  getBalances(endUserId: string): Promise<JsonObject>;
  getKycLevel(endUserId: string): Promise<JsonObject>;
  updateKycLevel(endUserId: string, request: WalletUpdateKycLevelRequest, idempotencyKey: string): Promise<JsonObject>;
  getLimits(endUserId: string, filters?: { operationType?: string; currency?: string }): Promise<JsonObject>;
  createWallet(endUserId: string, options: { name?: string; currencies?: string[] } | undefined, idempotencyKey: string): Promise<JsonObject>;
  /** Adds a funding card without a charge: send the customer to `url`; result by webhook or `getFundingCardSetup`. */
  startFundingCardSetup(endUserId: string, request: WalletFundingCardSetupRequest, idempotencyKey: string): Promise<WalletFundingCardSetup>;
  getFundingCardSetup(endUserId: string, setupId: string): Promise<WalletFundingCardSetup>;
  listFundingCards(endUserId: string): Promise<{ items: WalletFundingCard[]; cardStorageEnabled: boolean }>;
  deleteFundingCard(endUserId: string, cardId: string): Promise<{ deleted: boolean }>;
}
export class WalletAccounts {
  createAccount(walletId: string, currency: string, idempotencyKey: string): Promise<JsonObject>;
  lookup(request: WalletLookupRequest): Promise<JsonObject>;
}
export class WalletDeposits {
  listInstructions(endUserId: string): Promise<JsonObject>;
  createInstruction(endUserId: string, options: { walletAccountId: string; currency?: string }): Promise<JsonObject>;
  simulateInboundCredit(request: WalletSimulateInboundCreditRequest): Promise<JsonObject>;
}
export class WalletCorporate {
  create(request: WalletCreateCorporateAccountRequest, idempotencyKey: string): Promise<JsonObject>;
  list(filters?: WalletCorporateFilters): Promise<WalletPage>;
  iterate(filters?: WalletCorporateFilters): AsyncGenerator<JsonObject, void, undefined>;
  importEmployees(corporateAccountId: string, rows: WalletEmployeeImportRow[], idempotencyKey: string): Promise<JsonObject>;
  offboardEmployees(corporateAccountId: string, rows: WalletEmployeeOffboardRow[], options: { reason?: string } | undefined, idempotencyKey: string): Promise<JsonObject>;
}
export class WalletFees {
  quote(request: WalletQuoteFeesRequest): Promise<WalletFeeQuote>;
}
export class WalletTransfers {
  quoteW2W(request: WalletW2WQuoteRequest): Promise<WalletTransferQuote>;
  initiateW2W(request: WalletW2WInitiateRequest, idempotencyKey: string): Promise<JsonObject>;
  completeW2W(operationId: string, request: WalletCompleteRequest, idempotencyKey: string): Promise<JsonObject>;
  /** Sends the code of a merchant-API W2W transfer waiting for it again (no Idempotency-Key). */
  resendW2WOtp(operationId: string, request: WalletW2WResendOtpRequest): Promise<WalletW2WResendOtpResult>;
  /** Cancels a merchant-API W2W transfer that is not completed (no Idempotency-Key; a repeat returns the same answer). */
  cancelW2W(operationId: string, request: WalletW2WCancelRequest): Promise<WalletW2WCancelResult>;
  quoteW2Iban(request: WalletIbanQuoteRequest): Promise<WalletTransferQuote>;
  initiateW2Iban(request: WalletIbanInitiateRequest, idempotencyKey: string): Promise<JsonObject>;
  completeW2Iban(operationId: string, request: WalletCompleteRequest, idempotencyKey: string): Promise<JsonObject>;
}
export class WalletWithdrawals {
  quote(request: WalletIbanQuoteRequest): Promise<WalletTransferQuote>;
  initiate(request: WalletIbanInitiateRequest, idempotencyKey: string): Promise<JsonObject>;
  complete(operationId: string, request: WalletCompleteRequest, idempotencyKey: string): Promise<JsonObject>;
  get(operationId: string): Promise<JsonObject>;
}
export class WalletOperations {
  list(filters?: WalletOperationFilters): Promise<WalletPage>;
  iterate(filters?: WalletOperationFilters): AsyncGenerator<JsonObject, void, undefined>;
  get(operationId: string): Promise<JsonObject>;
  getReceipt(operationId: string): Promise<JsonObject>;
}
export class WalletTopups {
  startCard(request: WalletCardTopupRequest, idempotencyKey: string): Promise<WalletCardTopupStart>;
  get(operationId: string): Promise<JsonObject & { operation: WalletTopupOperation | null; history: JsonObject[] }>;
  refund(operationId: string, request: WalletTopupRefundRequest): Promise<JsonObject>;
  agent(request: WalletAgentTopupRequest, idempotencyKey: string): Promise<JsonObject>;
  startMethod(request: { method: string; creditWalletAccountId: string; amount: string; currency: string; returnUrl?: string; bankCode?: string; iban?: string; accountHolderName?: string; buyer?: JsonObject; billingAddress?: JsonObject; shippingAddress?: JsonObject }, idempotencyKey: string): Promise<JsonObject>;
  /** `GET /programs/:programId/topup-methods` */
  getMethods(programId: string): Promise<WalletProgramTopupMethods>;
  /** `GET /topups/method/banks`; `programId` and `method` are required. */
  listMethodBanks(filters: { programId: string; method: string }): Promise<WalletMethodTopupBanks>;
  startLoanVerification(operationId: string, request: { identityNumber: string; birthDate: string; phone: string }): Promise<WalletLoanTopupVerification>;
  /** Sends the started verification's code again (no body). */
  resendLoanVerification(operationId: string): Promise<WalletLoanTopupVerification>;
  getLoanOffers(operationId: string, request: { verificationId: string; code: string }): Promise<JsonObject>;
  startLoan(operationId: string, request: { offerId: string; consent?: WalletLoanTopupConsent }, idempotencyKey: string): Promise<JsonObject>;
}
export class WalletPayments {
  request(request: WalletPaymentRequest, idempotencyKey: string): Promise<JsonObject & WalletPaymentDiscountFields>;
  /** Platform payment to a business named by `businessExternalCustomerId` (`wallet:payment:platform`). */
  platformBuy(request: WalletPlatformPaymentRequest, idempotencyKey: string): Promise<JsonObject & WalletPaymentDiscountFields>;
  /** Coupon / points preview; reserves nothing, fees and tax not included. */
  quote(request: WalletPaymentDiscountQuoteRequest): Promise<WalletPaymentDiscountQuote>;
  /** Instant discount at the till (no key): send `quoteId` as `priceQuoteId` on the payment. */
  priceBasket(request: WalletPriceBasketRequest): Promise<WalletPriceQuote>;
  approve(operationId: string, request: WalletPaymentApproveRequest, idempotencyKey: string): Promise<JsonObject>;
  collect(request: WalletCollectRequest, idempotencyKey: string): Promise<JsonObject & WalletPaymentDiscountFields>;
  get(operationId: string): Promise<JsonObject>;
  /** Full refund; the key is the refund's identity (retry with the same key). */
  refund(operationId: string, request: WalletPaymentRefundRequest | undefined, idempotencyKey: string): Promise<WalletPaymentRefundResult>;
  getCommission(businessAccountId: string): Promise<JsonObject>;
}
export class WalletQr {
  create(request: WalletCreateQrRequest, idempotencyKey: string): Promise<JsonObject>;
  list(filters?: WalletQrFilters): Promise<WalletPage>;
  iterate(filters?: WalletQrFilters): AsyncGenerator<JsonObject, void, undefined>;
  get(qrId: string): Promise<JsonObject>;
  image(qrId: string, options?: { format?: WalletQrImageFormatValue; scale?: number }): Promise<BinaryResponse>;
  revoke(qrId: string): Promise<JsonObject>;
  parse(payload: string): Promise<JsonObject>;
}
export class WalletBulkPayouts {
  create(request: WalletCreateBulkPayoutRequest, idempotencyKey: string): Promise<JsonObject>;
  list(filters?: { programId?: string; status?: string; limit?: number }): Promise<WalletPage>;
  get(batchId: string): Promise<JsonObject>;
  listItems(batchId: string, filters?: { status?: string; limit?: number }): Promise<WalletPage>;
  submit(batchId: string): Promise<JsonObject>;
  approve(batchId: string, options?: { approve?: boolean; reason?: string }): Promise<JsonObject>;
  reject(batchId: string, options?: { reason?: string }): Promise<JsonObject>;
  process(batchId: string): Promise<JsonObject>;
  retryFailed(batchId: string): Promise<JsonObject>;
}

/** Event rewards: report customer events, read the rewards they earned, export grants. */
export class WalletRewards {
  listEventTypes(filters?: { programId?: string; status?: WalletRewardEventTypeStatus }): Promise<WalletPage>;
  submitEvent(request: { programId: string; eventTypeCode: string; eventId: string; endUserId: string; occurredAt: string; attributes?: JsonObject; triggeringOperationId?: string; deviceRef?: string; attestation?: string }): Promise<JsonObject>;
  dryRunEvent(request: { programId: string; eventTypeCode: string; eventId: string; endUserId: string; occurredAt: string; attributes?: JsonObject; triggeringOperationId?: string; deviceRef?: string; attestation?: string }): Promise<JsonObject>;
  attestEvent(rewardEventId: string, request: { attestation: string }): Promise<JsonObject>;
  listEvents(filters?: { programId?: string; endUserId?: string; status?: string; eventTypeCode?: string; limit?: number }): Promise<WalletPage>;
  getEvent(rewardEventId: string): Promise<JsonObject>;
  cancelEvent(rewardEventId: string, request?: { reason?: string }): Promise<JsonObject>;
  listAwards(filters?: { campaignId?: string; status?: string; endUserId?: string; beneficiaryRole?: string; limit?: number }): Promise<WalletPage>;
  listGrants(filters?: { campaignId?: string; endUserId?: string; status?: string; sourceKind?: string; limit?: number }): Promise<WalletPage>;
  exportGrants(filters?: { from?: string; to?: string; campaignId?: string; limit?: number; cursor?: string }): Promise<JsonObject>;
  /** Every reward type in one stream (`GET /reward-ledger/export`); `types` comma-separated. */
  exportLedger(filters?: { from?: string; to?: string; campaignId?: string; endUserId?: string; types?: string; limit?: number; cursor?: string }): Promise<JsonObject>;
  getEarnOpportunities(endUserId: string, filters: { programId: string; language?: string; merchantId?: string }): Promise<JsonObject>;
  /** The end user's reward movements, newest first (`GET /end-users/:endUserId/reward-history`); `kinds` comma-separated. */
  listHistory(endUserId: string, filters?: { language?: string; limit?: number; cursor?: string; kinds?: string }): Promise<WalletPage>;
}

/** `status` filter of `rewards.listEventTypes`; `ARCHIVED` is a removed type that had history. */
export type WalletRewardEventTypeStatus = 'ACTIVE' | 'DISABLED' | 'ARCHIVED';
/** An item of `rewards.listHistory()`; amounts are minor-unit strings. */
export interface WalletRewardHistoryItem extends JsonObject {
  id: string;
  occurredAt: string;
  rewardKind: string;
  rewardForm: string | null;
  amountMinor: string;
  asset: string;
  status: string;
  payableAt: string | null;
  campaignId: string | null;
  /** The campaign's internal name (business only; not shown to the customer). */
  campaignName: string | null;
  title: string | null;
  description: string | null;
  counterpartyName: string | null;
  relatedOperationId: string | null;
}
/**
 * `error.response.details` of 409 `WALLET_ENDUSER_EXISTS` (`endUsers.create`, `endUsers.reopen`): the end user
 * that already has the phone / external id. A CLOSED one can be reopened with `endUsers.reopen`. Absent in the
 * rare race where the match could not be read.
 */
export interface WalletEndUserExistsDetails {
  endUserId: string;
  status: WalletEndUserStatusValue | (string & {});
  matchedBy: string;
}

export type WalletRewardLedgerType = 'CASHBACK' | 'EVENT' | 'REFERRAL' | 'PROMO_CREDIT' | 'COUPON' | 'QUEST' | 'LEADERBOARD' | 'BADGE';

/** Customer groups (segments): lists, members, bulk add / remove (up to 1000) on a manually managed group. */
export class WalletSegments {
  list(filters?: { programId?: string }): Promise<WalletPage>;
  listMembers(segmentId: string, filters?: { limit?: number; cursor?: string }): Promise<WalletPage>;
  addMembers(segmentId: string, request: { endUserIds: string[]; reason: string }, idempotencyKey: string): Promise<JsonObject>;
  removeMembers(segmentId: string, request: { endUserIds: string[]; reason: string }, idempotencyKey: string): Promise<JsonObject>;
}

/** Loyalty of an end user: summary (points, expiring points, tier, badges), points ledger and redeem. */
export class WalletLoyalty {
  getSummary(endUserId: string, filters?: { loyaltyProgramId?: string; expiringWithinDays?: number }): Promise<JsonObject>;
  listLedger(endUserId: string, filters?: { loyaltyProgramId?: string; limit?: number; cursor?: string }): Promise<WalletPage>;
  redeem(endUserId: string, request: { loyaltyProgramId: string; walletAccountId: string; points: string }, idempotencyKey: string): Promise<JsonObject>;
}

/** Promo credit: grant a campaign credit to an end user, list and reverse it. */
export class WalletPromoCredits {
  grant(request: { programId: string; campaignId: string; endUserId: string; amountMinor: string; reasonCode: string; externalRef: string; reasonText?: string }, idempotencyKey: string): Promise<JsonObject>;
  list(filters?: { campaignId?: string; endUserId?: string; status?: string; limit?: number }): Promise<WalletPage>;
  reverse(promoCreditId: string, request?: { reason?: string }): Promise<JsonObject>;
}

/** Referrals (invite and earn): referral codes, invites, attaching a referee, funnel and lists. */
export class WalletReferrals {
  getOrCreateCode(endUserId: string): Promise<JsonObject>;
  setCustomCode(endUserId: string, request: { referralCode: string; campaignId?: string }): Promise<JsonObject>;
  getSummary(endUserId: string, filters?: { language?: string }): Promise<JsonObject>;
  /** `sendSms: true`: Lunixi sends the invite SMS with your SMS provider; the answer's `smsStatus` is `QUEUED` (else `null`). */
  createInvite(endUserId: string, request: { phone: string; sendSms?: boolean; language?: string }): Promise<JsonObject>;
  listInvites(endUserId: string, filters?: { limit?: number }): Promise<WalletPage>;
  validateCode(code: string, filters: { programId: string; language?: string }): Promise<JsonObject>;
  attach(request: { refereeEndUserId: string; referralCode?: string; referrerEndUserId?: string; deviceRef?: string }): Promise<JsonObject>;
  getFunnel(filters?: { programId?: string; campaignId?: string; from?: string; to?: string }): Promise<JsonObject>;
  listTopReferrers(filters: { programId: string; campaignId?: string; from?: string; to?: string; limit?: number }): Promise<WalletPage>;
  list(filters?: { programId?: string; campaignId?: string; status?: string; reason?: string; referrerEndUserId?: string; refereeEndUserId?: string; from?: string; to?: string; cursor?: string; limit?: number }): Promise<WalletPage>;
  get(referralId: string): Promise<JsonObject>;
}

/** Coupons: redeem, the end user's coupons, campaign coupon codes and redemptions. */
export class WalletCoupons {
  redeem(request: { programId: string; endUserId: string; couponCode?: string; qrPayload?: string; channel?: string; requestRef?: string }, idempotencyKey: string): Promise<JsonObject>;
  listForEndUser(endUserId: string, filters: { programId: string; language?: string }): Promise<WalletPage>;
  createCode(campaignId: string, request: { code: string; maxRedemptions?: number; validFrom?: string; validUntil?: string }): Promise<JsonObject>;
  generateCodes(campaignId: string, request: { count: number; length?: number; prefix?: string; validFrom?: string; validUntil?: string }, idempotencyKey: string): Promise<JsonObject>;
  listCodes(campaignId: string, filters?: { status?: string; batchId?: string; beforeId?: string; limit?: number }): Promise<WalletPage>;
  setCodeStatus(couponCodeId: string, request: { status: string }): Promise<JsonObject>;
  getCodeQr(couponCodeId: string): Promise<JsonObject>;
  listRedemptions(filters?: { campaignId?: string; endUserId?: string; status?: string; limit?: number; channel?: 'APP' | 'QR' | 'API' | 'PANEL' | 'PAYMENT' | 'PARTNER' }): Promise<WalletPage>;
  /** "Get code" for a customer (`wallet:reward:event`); the same `requestRef` returns the same code. */
  claimCode(campaignId: string, request: { programId: string; endUserId: string; requestRef?: string; language?: string }): Promise<WalletCouponClaimResult>;
  /** Partner key (`wallet:coupon:partner`): checks a code without using it. */
  verifyPartner(request: { programId: string; couponCode: string }): Promise<{ coupon: WalletPartnerCoupon | null }>;
  /** Partner key: marks a code as used; the same `partnerReference` replays (`replayed: true`). */
  redeemPartner(request: { programId: string; couponCode: string; partnerReference?: string }, idempotencyKey: string): Promise<{ coupon: WalletPartnerCoupon | null; replayed: boolean }>;
}

/** Quests: an end user's quests and quest progress. */
export class WalletQuests {
  listForEndUser(endUserId: string, filters: { programId: string; language?: string }): Promise<WalletPage>;
  listProgress(filters?: { campaignId?: string; endUserId?: string; status?: string; limit?: number }): Promise<WalletPage>;
}

/** Leaderboards: standings, periods and period standings of a campaign. */
export class WalletLeaderboards {
  get(campaignId: string, filters?: { periodId?: string; endUserId?: string }): Promise<JsonObject>;
  listPeriods(campaignId: string, filters?: { limit?: number }): Promise<WalletPage>;
  listStandings(periodId: string, filters?: { afterRank?: number; limit?: number }): Promise<WalletPage>;
}

/** Campaigns (wallet:campaign:api): templates, versions, status, display, business-funded budget and reports. */
export class WalletCampaigns {
  listTemplates(): Promise<WalletPage>;
  createFromTemplate(request: { templateKey: string; programId: string; name: string; asset: string; rewardQuantity: string; eventTypeCode?: string; minAmountMinor?: string; rewardType?: string; rewardOptions?: JsonObject; payerType?: string; payerAccountRef?: string; totalBudgetMinor?: string; startsAt?: string; endsAt?: string; displayMetadata?: JsonObject; refereeRewardQuantity?: string; bonusQuantity?: string; tierEveryN?: number; basketMatch?: JsonObject; rewardBasketMatch?: JsonObject }): Promise<JsonObject>;
  list(filters?: { programId?: string; kind?: string; merchantId?: string }): Promise<WalletPage>;
  create(request: { programId: string; name: string; asset: string; payerType?: string; payerAccountRef?: string; accrualTiming?: string; accrualDelayDays?: number; startsAt?: string; endsAt?: string; stackable?: boolean; priority?: number; exclusiveGroup?: string; perOperationCapMinor?: string; minTransactionAmountMinor?: string; totalBudgetMinor?: string; perUserCapMinor?: string; displayMetadata?: JsonObject; ruleSet?: JsonObject; calculatorType?: string; calculatorParams?: JsonObject; kind?: string; rewardForm?: string; rewardTransferable?: boolean; rewardExpiryDays?: number; rewardConfig?: JsonObject; rewardLimits?: JsonObject; reviewTimeoutHours?: number; reviewTimeoutAction?: string; budgetAlertPercent?: number; paidRewardOnReversal?: string; rewardType?: string; rewardOptions?: JsonObject; variants?: JsonObject[]; ownerMerchantId?: string; rewardSpendScope?: JsonObject; applyMode?: WalletCampaignApplyModeValue; redemptionChannel?: WalletCouponRedemptionChannelValue; partnerName?: string }): Promise<JsonObject>;
  get(campaignId: string): Promise<JsonObject>;
  copy(campaignId: string, request?: { name?: string; startsAt?: string; endsAt?: string }): Promise<JsonObject>;
  createVersion(campaignId: string, request?: { ruleSet?: JsonObject; calculatorType?: string; calculatorParams?: JsonObject; rewardConfig?: JsonObject; rewardSpendScope?: JsonObject; applyMode?: WalletCampaignApplyModeValue }): Promise<JsonObject>;
  updateVersion(versionId: string, request?: { ruleSet?: JsonObject; calculatorType?: string; calculatorParams?: JsonObject; rewardConfig?: JsonObject; rewardSpendScope?: JsonObject; applyMode?: WalletCampaignApplyModeValue }): Promise<JsonObject>;
  submitVersion(versionId: string): Promise<JsonObject>;
  setStatus(campaignId: string, request: { targetStatus: string }): Promise<JsonObject>;
  /** Resumes a paused campaign on its approved version (not a new go-live). */
  resume(campaignId: string): Promise<JsonObject>;
  updateDisplay(campaignId: string, request: { displayMetadata: JsonObject }): Promise<JsonObject>;
  updateEngagementSettings(campaignId: string, request?: { rewardType?: string; rewardOptions?: JsonObject; variants?: JsonObject[] }): Promise<JsonObject>;
  /** Payment-time use of the campaign's coupons; `minPaymentAmountMinor` only when on. */
  updateCouponPaymentSettings(campaignId: string, request: { usableAtPayment: boolean; minPaymentAmountMinor?: string }): Promise<{ campaign: JsonObject; couponPayment: { usableAtPayment: boolean; minPaymentAmountMinor: string | null } }>;
  requestSponsorActivation(versionId: string): Promise<JsonObject>;
  resendSponsorCode(requestId: string): Promise<JsonObject>;
  confirmSponsorCode(requestId: string, request: { code: string }): Promise<JsonObject>;
  cancelSponsorRequest(requestId: string): Promise<JsonObject>;
  getSponsorBudget(campaignId: string): Promise<JsonObject>;
  increaseSponsorBudget(campaignId: string, request: { newTotalBudgetMinor: string }): Promise<JsonObject>;
  decreaseSponsorBudget(campaignId: string, request: { newTotalBudgetMinor: string }): Promise<JsonObject>;
  getEngagementReport(campaignId: string, filters?: { from?: string; to?: string }): Promise<JsonObject>;
  /** New total budget of a live campaign you fund yourself; approved in the panel by another person. */
  requestBudgetChange(campaignId: string, request: { newBudgetMinor: string; reason: string }): Promise<{ change: WalletCampaignBudgetChange }>;
  listBudgetChanges(campaignId: string, filters?: { status?: WalletCampaignBudgetChangeStatus; limit?: number }): Promise<{ changes: WalletCampaignBudgetChange[] }>;
  getAnnouncement(campaignId: string): Promise<WalletCampaignAnnouncementState>;
  setAnnouncement(campaignId: string, request: WalletCampaignAnnouncementRequest): Promise<WalletCampaignAnnouncementState>;
  removeAnnouncement(campaignId: string): Promise<WalletCampaignAnnouncementState>;
  previewAnnouncement(campaignId: string, request: WalletCampaignAnnouncementRequest): Promise<WalletCampaignAnnouncementPreview>;
}

export type WalletCampaignBudgetChangeStatus = 'PENDING' | 'APPLIED' | 'REJECTED' | 'CANCELLED';
/** A campaign budget change request and its decision; amounts are minor-unit strings. */
export interface WalletCampaignBudgetChange extends JsonObject {
  id: string;
  campaignId: string;
  status: WalletCampaignBudgetChangeStatus | (string & {});
  previousBudgetMinor: string;
  newBudgetMinor: string;
  spentAtRequestMinor: string;
  asset: string;
  reason: string;
  requestedBy: string;
  /** `PANEL` or `API`. */
  requestChannel: string;
  decidedBy: string | null;
  decisionNote: string | null;
  requestedAt: string;
  decidedAt: string | null;
}
export type WalletCampaignAnnouncementChannel = 'IN_APP' | 'EMAIL' | 'SMS';
export type WalletCampaignAnnouncementAudience = 'CAMPAIGN_ELIGIBLE' | 'SEGMENT';
/** Body of `campaigns.setAnnouncement` / `campaigns.previewAnnouncement`. */
export interface WalletCampaignAnnouncementRequest {
  /** 1-3 distinct channels. */
  channels: WalletCampaignAnnouncementChannel[];
  audience: WalletCampaignAnnouncementAudience;
  /** Customer group; required with `audience: 'SEGMENT'`, refused otherwise. */
  segmentId?: string;
  /** 1-160 characters, one line. */
  title: string;
  /** 1-4000 characters; at most 320 with `SMS`. */
  body: string;
  /**
   * Scheduled send time, ISO 8601 with a time zone (e.g. `2027-03-01T09:00:00+03:00`). Omitted or `null`: sent when
   * the campaign first goes live; otherwise at the later of first go-live and `sendAt`. Must be in the future, before
   * the campaign end and at most 365 days after the campaign start. Preview only checks the format.
   */
  sendAt?: string | null;
}
/** Answer of `campaigns.getAnnouncement` / `setAnnouncement` / `removeAnnouncement`. */
export interface WalletCampaignAnnouncementState extends JsonObject {
  /** `status`: `PENDING`, `SENDING`, `SENT`, `SKIPPED`, `CANCELLED`; `sendAt`: ISO time or `null` (on go-live). */
  announcement: JsonObject | null;
  /** Whether the announcement can change now. */
  editable: boolean;
}
/** Answer of `campaigns.previewAnnouncement`; nothing is saved. */
export interface WalletCampaignAnnouncementPreview extends JsonObject {
  recipients: number;
  byChannel: { [channel: string]: number };
  scanned: number;
  /** `true`: the first 50,000 consenting customers were scanned and the total is higher. */
  capped: boolean;
}

// ── Wallet customer session (merchant-vouched) + portal ──────────────────────

export const WalletCustomerSessionRevokeReason: {
  readonly USER_DELETED: 'USER_DELETED';
  readonly WALLET_DETACHED: 'WALLET_DETACHED';
  readonly CREDENTIALS_CHANGED: 'CREDENTIALS_CHANGED';
};
export type WalletCustomerSessionRevokeReasonValue = (typeof WalletCustomerSessionRevokeReason)[keyof typeof WalletCustomerSessionRevokeReason];
export const WalletCustomerSessionDeliveryChannel: { readonly EMAIL: 'EMAIL'; readonly SMS: 'SMS' };
export type WalletCustomerSessionDeliveryChannelValue = (typeof WalletCustomerSessionDeliveryChannel)[keyof typeof WalletCustomerSessionDeliveryChannel];
export const WalletCustomerSessionOtpPurpose: { readonly MERCHANT_LOGIN: 'MERCHANT_LOGIN'; readonly LOGIN: 'LOGIN'; readonly DEVICE_VERIFY: 'DEVICE_VERIFY' };
export type WalletCustomerSessionOtpPurposeValue = (typeof WalletCustomerSessionOtpPurpose)[keyof typeof WalletCustomerSessionOtpPurpose];
export const WalletCustomerEnrollmentStatus: { readonly CREATED: 'CREATED'; readonly ALREADY_ENROLLED: 'ALREADY_ENROLLED'; readonly LINKED_EXISTING: 'LINKED_EXISTING' };
export type WalletCustomerEnrollmentStatusValue = (typeof WalletCustomerEnrollmentStatus)[keyof typeof WalletCustomerEnrollmentStatus];
export const WalletCustomerIdentityStatus: { readonly PENDING_ACTIVATION: 'PENDING_ACTIVATION'; readonly ACTIVE: 'ACTIVE' };
export type WalletCustomerIdentityStatusValue = (typeof WalletCustomerIdentityStatus)[keyof typeof WalletCustomerIdentityStatus];
export const WalletCustomerAttachStatus: { readonly ATTACHED: 'ATTACHED'; readonly ALREADY_ATTACHED: 'ALREADY_ATTACHED' };
export type WalletCustomerAttachStatusValue = (typeof WalletCustomerAttachStatus)[keyof typeof WalletCustomerAttachStatus];
/** The codes the gateway really returns on the customer session routes and portal calls. */
export const WalletCustomerSessionErrorCode: {
  readonly PERMISSION_FORBIDDEN: 'auth.permission.forbidden';
  readonly RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED';
  readonly NOT_FOUND: 'WALLET_NOT_FOUND';
  readonly CONTACT_PINNED: 'WALLET_CUSTOMER_CONTACT_PINNED';
  readonly CONTACT_CONFLICT: 'WALLET_CUSTOMER_CONTACT_CONFLICT';
  readonly ENDUSER_ATTACH_MISMATCH: 'WALLET_ENDUSER_ATTACH_MISMATCH';
  readonly ATTACH_UNCONFIRMED: 'WALLET_CUSTOMER_ATTACH_UNCONFIRMED';
  readonly NOT_ENROLLED: 'WALLET_CUSTOMER_NOT_ENROLLED';
  readonly STATE_INVALID: 'WALLET_STATE_INVALID';
  readonly STORE_NAME_UNAVAILABLE: 'WALLET_STORE_NAME_UNAVAILABLE';
  readonly SESSION_NOT_ISSUED: 'WALLET_CUSTOMER_SESSION_NOT_ISSUED';
  readonly REVOKE_INCOMPLETE: 'WALLET_CUSTOMER_REVOKE_INCOMPLETE';
  readonly SESSION_BINDING_MISMATCH: 'AUTH_SESSION_BINDING_MISMATCH';
  readonly SESSION_BINDING_REQUIRED: 'AUTH_SESSION_BINDING_REQUIRED';
  readonly REFRESH_REUSED: 'AUTH_REFRESH_REUSED';
  readonly REFRESH_INVALID: 'AUTH_REFRESH_INVALID';
  readonly REFRESH_IN_PROGRESS: 'AUTH_REFRESH_IN_PROGRESS';
  readonly SESSION_EXPIRED: 'AUTH_SESSION_EXPIRED';
  readonly CUSTOMER_SESSION_INVALID: 'AUTH_CUSTOMER_SESSION_INVALID';
  readonly CUSTOMER_REAUTH_REQUIRED: 'AUTH_CUSTOMER_REAUTH_REQUIRED';
  readonly DEVICE_REVERIFY_REQUIRED: 'AUTH_DEVICE_REVERIFY_REQUIRED';
  readonly MERCHANT_SESSION_INPUT_INVALID: 'AUTH_MERCHANT_SESSION_INPUT_INVALID';
  readonly MERCHANT_SESSION_UNAVAILABLE: 'AUTH_MERCHANT_SESSION_UNAVAILABLE';
  readonly MERCHANT_SESSION_RATE_LIMITED: 'AUTH_MERCHANT_SESSION_RATE_LIMITED';
  readonly MERCHANT_SESSION_PASSWORD_NOT_EXPECTED: 'AUTH_MERCHANT_SESSION_PASSWORD_NOT_EXPECTED';
  readonly MERCHANT_REVOKE_REASON_INVALID: 'AUTH_MERCHANT_REVOKE_REASON_INVALID';
  readonly CUSTOMER_PHONE_INVALID: 'AUTH_CUSTOMER_PHONE_INVALID';
  readonly CUSTOMER_EMAIL_REQUIRED: 'AUTH_CUSTOMER_EMAIL_REQUIRED';
  readonly CUSTOMER_PASSWORD_REQUIRED: 'AUTH_CUSTOMER_PASSWORD_REQUIRED';
  readonly CUSTOMER_PASSWORD_EXPIRED: 'AUTH_CUSTOMER_PASSWORD_EXPIRED';
  readonly CUSTOMER_OTP_DESTINATION_NOT_VERIFIED: 'AUTH_CUSTOMER_OTP_DESTINATION_NOT_VERIFIED';
  readonly INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS';
  readonly CREDENTIAL_BINDING_MISMATCH: 'AUTH_CREDENTIAL_BINDING_MISMATCH';
  readonly ACCOUNT_NOT_ACTIVE: 'AUTH_ACCOUNT_NOT_ACTIVE';
  readonly ACCOUNT_LOCKED: 'AUTH_ACCOUNT_LOCKED';
  readonly CONTACT_SYNC_PENDING: 'AUTH_CONTACT_SYNC_PENDING';
  readonly OTP_INVALID: 'AUTH_OTP_INVALID';
  readonly OTP_INVALID_INPUT: 'AUTH_OTP_INVALID_INPUT';
  readonly OTP_VERIFY_FAILED: 'AUTH_OTP_VERIFY_FAILED';
  readonly OTP_EXPIRED: 'AUTH_OTP_EXPIRED';
  readonly OTP_NOT_PENDING: 'AUTH_OTP_NOT_PENDING';
  readonly OTP_FRESH_START_REQUIRED: 'AUTH_OTP_FRESH_START_REQUIRED';
  readonly OTP_RESEND_THROTTLED: 'AUTH_OTP_RESEND_THROTTLED';
  readonly OTP_ACCOUNT_LOCKED: 'AUTH_OTP_ACCOUNT_LOCKED';
  readonly OTP_ACCOUNT_UNAVAILABLE: 'AUTH_OTP_ACCOUNT_UNAVAILABLE';
  readonly OTP_DEVICE_UNAVAILABLE: 'AUTH_OTP_DEVICE_UNAVAILABLE';
  readonly OTP_CHANNEL_UNAVAILABLE: 'AUTH_OTP_CHANNEL_UNAVAILABLE';
  readonly SERVICE_UNAVAILABLE: 'AUTH_SERVICE_UNAVAILABLE';
  readonly INTERNAL_ERROR: 'AUTH_INTERNAL_ERROR';
  readonly UPSTREAM_ERROR: 'AUTH_UPSTREAM_ERROR';
  readonly CONTACT_CHANGE_IN_PROGRESS: 'AUTH_CONTACT_CHANGE_IN_PROGRESS';
  readonly CUSTOMER_IDENTITY_NOT_FOUND: 'AUTH_CUSTOMER_IDENTITY_NOT_FOUND';
  readonly PHONE_VERIFICATION_BINDING_INVALID: 'AUTH_CUSTOMER_PHONE_VERIFICATION_BINDING_INVALID';
  readonly PHONE_VERIFICATION_REJECTED: 'AUTH_CUSTOMER_PHONE_VERIFICATION_REJECTED';
  readonly PHONE_VERIFICATION_UNAVAILABLE: 'AUTH_CUSTOMER_PHONE_VERIFICATION_UNAVAILABLE';
};
export type WalletCustomerSessionErrorCodeValue = (typeof WalletCustomerSessionErrorCode)[keyof typeof WalletCustomerSessionErrorCode];
/** 422 password policy refusals of `complete` (`newPassword`); the code is not consumed. */
export const WALLET_CUSTOMER_PASSWORD_POLICY_CODES: readonly string[];

/** `^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$` — the plugin installation id. */
export const WALLET_CLIENT_INSTANCE_ID_PATTERN: RegExp;
/** 2-64 characters, starts with a letter or digit, no `< > { } "` or line break. */
export const WALLET_CLIENT_LABEL_PATTERN: RegExp;
/** `tr`, `en-GB`, … */
export const WALLET_LOCALE_PATTERN: RegExp;
/** 4-10 digits. */
export const WALLET_SESSION_CODE_PATTERN: RegExp;
export const WALLET_CUSTOMER_CONTACT_FIELDS: readonly ['email'];
/** The portal routes `client.wallet.portal()` calls, with their field rules. */
export const WALLET_PORTAL_ROUTES: Readonly<Record<string, WalletRoute & { readonly idempotencyKeyPattern?: RegExp; readonly passThrough?: readonly string[] }>>;

/** The customer the session is for: your program, your customer id, your installation. */
export interface WalletCustomerSessionTarget {
  programId: string;
  /** Your customer id (the end user's `externalCustomerId`), at most 128 characters. */
  externalCustomerId: string;
  /** Your installation id, stable per installation: `WALLET_CLIENT_INSTANCE_ID_PATTERN`. */
  clientInstanceId: string;
}
export interface WalletCustomerSessionStartRequest extends WalletCustomerSessionTarget {
  /** The device name the customer sees, e.g. `Mağaza: example.com` (`WALLET_CLIENT_LABEL_PATTERN`). */
  clientLabel: string;
  /** `tr`, `en-GB`, … */
  locale: string;
  /**
   * The wallet password: required when the customer is ACTIVE (signing in again,
   * or an enrollment that answered `LINKED_EXISTING`); refused while PENDING_ACTIVATION.
   */
  password?: string;
}
export interface WalletCustomerSessionResendRequest extends WalletCustomerSessionTarget {
  challengeId: string;
  locale?: string;
}
export interface WalletCustomerSessionCompleteRequest extends WalletCustomerSessionTarget {
  challengeId: string;
  /** 4-10 digits. */
  code: string;
  /** Required on first activation (`passwordSetupRequired`): the wallet password the customer chooses, 8-256 characters. */
  newPassword?: string;
  locale?: string;
}
export interface WalletCustomerSessionRevokeRequest extends WalletCustomerSessionTarget {
  /** Default `WALLET_DETACHED`. */
  reason?: WalletCustomerSessionRevokeReasonValue;
}
export interface WalletCustomerSessionOptions {
  /** Your customer's IP, sent as `X-Lunixi-End-User-Ip` (a signal only). */
  endUserIp?: string;
}
export interface WalletCustomerSessionChallenge extends JsonObject {
  challengeId: string;
  destinationMasked: string;
  /** Information only: the platform picks the channel. */
  deliveryChannel: WalletCustomerSessionDeliveryChannelValue | (string & {});
  expiresAt: string;
  codeLength: number;
  resendAvailableAt: string | null;
  passwordSetupRequired: boolean;
  otpPurpose: WalletCustomerSessionOtpPurposeValue | (string & {});
}
export interface WalletCustomerSessionTokens extends JsonObject {
  tokenType: 'Bearer';
  /** `at_cust_…` */
  accessToken: string;
  /** `at_custr_…` — single use: every refresh returns a new one. */
  refreshToken: string;
  sessionId: string;
  /** Seconds the access token lives. */
  expiresIn: number;
  /** Epoch seconds. */
  refreshExpiresAt: number;
}
export interface WalletCustomerSessionCompleted extends WalletCustomerSessionTokens {
  authenticated: true;
  activated: boolean;
  customer: { status: string; phoneVerified: boolean; emailVerified: boolean };
}

/** `client.wallet.customerSessions` — permissions `wallet:customer-session:create` and `wallet:enduser:read` (else 403 `auth.permission.forbidden`). */
export class WalletCustomerSessions {
  start(request: WalletCustomerSessionStartRequest, idempotencyKey: string, options?: WalletCustomerSessionOptions): Promise<WalletCustomerSessionChallenge>;
  resend(request: WalletCustomerSessionResendRequest, idempotencyKey?: string, options?: WalletCustomerSessionOptions): Promise<WalletCustomerSessionChallenge>;
  /** Sent once (never retried). 503 → `WalletCustomerSessionNotIssuedError`: start again. */
  complete(request: WalletCustomerSessionCompleteRequest, idempotencyKey?: string, options?: WalletCustomerSessionOptions): Promise<WalletCustomerSessionCompleted>;
  /** Sent once. Prefer `client.wallet.portal()`, which refreshes one at a time per customer. */
  refresh(refreshToken: string, options?: WalletCustomerSessionOptions): Promise<WalletCustomerSessionTokens>;
  /** Idempotent. 503 → `WalletCustomerRevokeIncompleteError`: send the same call again. */
  revoke(request: WalletCustomerSessionRevokeRequest, options?: WalletCustomerSessionOptions): Promise<{ revoked: true } & JsonObject>;
}

/** What the token store keeps per customer. Encrypt the tokens at rest. */
export interface WalletCustomerSessionRecord {
  accessToken: string;
  refreshToken: string;
  sessionId: string | null;
  /** Access token expiry, epoch seconds. */
  expiresAt: number;
  /** Refresh token expiry, epoch seconds. */
  refreshExpiresAt: number;
}
/**
 * Where `client.wallet.portal()` keeps the customer's tokens. Implement
 * `withLock` when several processes share the store: a refresh token sent
 * twice revokes the session (`AUTH_REFRESH_REUSED`).
 */
export interface WalletCustomerTokenStore {
  get(customerKey: string): WalletCustomerSessionRecord | null | Promise<WalletCustomerSessionRecord | null>;
  set(customerKey: string, record: WalletCustomerSessionRecord): void | Promise<void>;
  delete(customerKey: string): void | Promise<void>;
  withLock?<T>(customerKey: string, work: () => Promise<T>): Promise<T>;
}
/** Process-local store (tests, a single process). Not persistent, not encrypted. */
export class InMemoryWalletCustomerTokenStore implements WalletCustomerTokenStore {
  get(customerKey: string): WalletCustomerSessionRecord | null;
  set(customerKey: string, record: WalletCustomerSessionRecord): void;
  delete(customerKey: string): void;
}
export interface WalletPortalOptions {
  /** Names the customer in `tokenStore`, e.g. `${programId}:${externalCustomerId}` (at most 512 characters). */
  customerKey: string;
  tokenStore: WalletCustomerTokenStore;
  /** Refresh when the access token expires within this many seconds (0-600, default 30). */
  refreshSkewSeconds?: number;
  /** The customer's IP (IPv4 or IPv6), sent on every portal call as `X-Lunixi-End-User-Ip` (a signal only). */
  endUserIp?: string;
}

export interface WalletPortalOperationFilters extends WalletPageFilters {
  operationType?: string;
  createdFrom?: string;
  createdTo?: string;
  search?: string;
  /** Up to 12 statuses; sent comma-separated. */
  statuses?: string[];
  walletAccountId?: string;
  status?: string;
}
export interface WalletPortalCardTopupRequest {
  creditWalletAccountId: string;
  amount: WalletAmount;
  currency: string;
  fundingCardId?: string;
  returnUrl?: string;
  buyer?: JsonObject;
  billingAddress?: JsonObject;
  shippingAddress?: JsonObject;
}
export interface WalletPortalW2WQuoteRequest {
  sourceWalletAccountId: string;
  amount: WalletAmount;
  currency: string;
  easyAddressResolutionId?: string;
  destinationWalletNo?: string;
  destinationPhone?: string;
  paymentPurpose?: string;
}
export interface WalletPortalW2WInitiateRequest extends WalletPortalW2WQuoteRequest {
  scheduleVersionId?: string;
  /** `feeQuoteToken` of the quote shown to the customer: holds that fee. */
  feeQuoteToken?: string;
  locale?: string;
}
export interface WalletPortalCompleteRequest {
  integrityHash: string;
  nonce: string;
  otpCode?: string;
  /** From `verifyOperationStepUp()` when the operation asked for a step-up. */
  trustedActionToken?: string;
}
export interface WalletPortalQrPayRequest {
  payload: string;
  sourceWalletAccountId: string;
  /** Static QR only. */
  amount?: WalletAmount;
  locale?: string;
  /** Instant discount quote from `priceQrPay()` (business dynamic QR). */
  priceQuoteId?: string;
}
export interface WalletPortalQrPayCompleteRequest extends WalletPortalCompleteRequest {
  operationId: string;
}
export interface WalletPortalStepUpStarted extends JsonObject {
  requiresOtp: boolean;
  otpPurpose: string;
  otpChallengeId: string;
  otpExpiresAt: string;
  otpCodeLength: number;
  otpResendAvailableAt?: string | null;
  destinationMasked: string;
}
export interface WalletPortalStepUpVerified extends JsonObject {
  operationId: string;
  /** Single use, short-lived. */
  trustedActionToken: string;
  expiresAt: string;
}

/**
 * The customer's own portal routes with a merchant-vouched session
 * (`client.wallet.portal(...)`): Bearer access token + your signature.
 */
export class WalletPortalClient {
  readonly customerKey: string;
  readonly refreshSkewSeconds: number;
  /** Sent on every call as `X-Lunixi-End-User-Ip`. */
  readonly endUserIp: string | undefined;
  saveSession(issued: WalletCustomerSessionTokens): Promise<{ sessionId: string | null; expiresAt: number; refreshExpiresAt: number }>;
  hasSession(): Promise<boolean>;
  /** Deletes the stored tokens only (no gateway call). */
  forgetSession(): Promise<void>;
  getMe(): Promise<JsonObject>;
  getBalances(): Promise<JsonObject>;
  listWallets(): Promise<JsonObject>;
  getLimits(filters?: { operationType?: string; currency?: string }): Promise<JsonObject>;
  getKycLevel(): Promise<JsonObject>;
  listOperations(filters?: WalletPortalOperationFilters): Promise<WalletPage>;
  iterateOperations(filters?: WalletPortalOperationFilters): AsyncGenerator<JsonObject, void, undefined>;
  getOperation(operationId: string): Promise<JsonObject>;
  getOperationReceipt(operationId: string): Promise<JsonObject>;
  startCardTopup(request: WalletPortalCardTopupRequest, idempotencyKey: string): Promise<JsonObject>;
  getTopup(operationId: string): Promise<JsonObject>;
  /** Fee fields: `appliedRuleName`, `feeReason`, `feeQuoteToken` (send it back to `initiateW2W`), `allowance`. */
  quoteW2W(request: WalletPortalW2WQuoteRequest): Promise<WalletPortalFeeDecision & JsonObject>;
  initiateW2W(request: WalletPortalW2WInitiateRequest, idempotencyKey: string): Promise<JsonObject>;
  completeW2W(operationId: string, request: WalletPortalCompleteRequest, idempotencyKey: string): Promise<JsonObject>;
  /** Wallet password + a code bound to the operation. Key: 8-100 of `[A-Za-z0-9_-]`. */
  startOperationStepUp(operationId: string, request: { password: string; locale?: string }, idempotencyKey: string): Promise<WalletPortalStepUpStarted>;
  verifyOperationStepUp(operationId: string, request: { challengeId: string; code: string }): Promise<WalletPortalStepUpVerified>;
  /** Instant discount quote for a business dynamic QR (no key); static QR refused. */
  priceQrPay(request: { payload: string; sourceWalletAccountId: string }): Promise<WalletPriceQuote>;
  payQr(request: WalletPortalQrPayRequest, idempotencyKey: string): Promise<JsonObject>;
  completeQrPay(qrId: string, request: WalletPortalQrPayCompleteRequest, idempotencyKey: string): Promise<JsonObject>;
  mintPaymentCode(currency: string): Promise<JsonObject>;
  revokePaymentCode(): Promise<JsonObject>;
  listLoyaltyPrograms(): Promise<JsonObject>;
  getLoyaltyBalance(loyaltyProgramId: string, options?: { lotLimit?: number }): Promise<JsonObject>;
  getLoyaltyHistory(loyaltyProgramId: string, options?: { limit?: number }): Promise<JsonObject>;
  /** The key (8-128 characters) is sent in the body. */
  redeemLoyaltyPoints(request: { loyaltyProgramId: string; walletAccountId: string; points: string }, idempotencyKey: string): Promise<JsonObject>;
  getCashback(options?: { limit?: number }): Promise<JsonObject>;
  getTier(): Promise<JsonObject>;
  /** SMS code to the identity's phone; `{ phoneVerified: true, phoneVerifiedAt }` when already verified. Key: 16-64 of `[A-Za-z0-9_-]`. */
  startPhoneVerification(request?: { locale?: string }, idempotencyKey?: string): Promise<WalletPortalPhoneVerificationStarted>;
  completePhoneVerification(request: { challengeId: string; code: string }): Promise<{ phoneVerified: true; phoneVerifiedAt: string } & JsonObject>;
  /** Wallet password + a code to the current address. Key: 16-64 of `[A-Za-z0-9_-]` (required). */
  startEmailChange(request: { newEmail: string; password: string; locale?: string }, idempotencyKey: string): Promise<WalletPortalEmailChange>;
  getEmailChange(changeId: string): Promise<WalletPortalEmailChange>;
  resendEmailChange(changeId: string, request?: { locale?: string }): Promise<WalletPortalEmailChange>;
  /** The code sent to the current address (6-10 digits); then a code goes to the new address. */
  verifyCurrentEmailChange(changeId: string, request: { code: string; locale?: string }): Promise<WalletPortalEmailChange>;
  /** The code sent to the new address. `reauthRequired: true` → the stored tokens are deleted (sign in again). */
  completeEmailChange(changeId: string, request: { code: string; locale?: string }): Promise<WalletPortalEmailChange>;
}
/** A wallet e-mail change request (`/api/portal/v1/wallet/auth/email-change`). */
export interface WalletPortalEmailChange extends JsonObject {
  changeId: string;
  phase: 'CURRENT' | 'NEW' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED' | (string & {});
  /** The new address, masked. */
  targetMasked: string;
  /** Where the code of this phase went (current address in `CURRENT`, new one in `NEW`), masked. */
  destinationMasked: string;
  otpChallengeId: string;
  otpExpiresAt: string;
  otpCodeLength: number;
  otpResendAvailableAt: string;
  expiresAt: string;
  /** True once `COMPLETED`: the customer's sessions are ended; sign in again. */
  reauthRequired: boolean;
}
export interface WalletPortalPhoneVerificationStarted extends JsonObject {
  phoneVerified: boolean;
  phoneVerifiedAt?: string;
  challengeId?: string;
  destinationMasked?: string;
  deliveryChannel?: 'SMS' | (string & {});
  expiresAt?: string;
  codeLength?: number;
  resendAvailableAt?: string | null;
}

/** Wallet — `client.wallet`. Every call is signed; amounts are minor-unit digit strings. */
export class WalletClient {
  constructor(api: ApiClient);
  readonly programs: WalletPrograms;
  readonly endUsers: WalletEndUsers;
  readonly wallets: WalletAccounts;
  readonly deposits: WalletDeposits;
  readonly corporate: WalletCorporate;
  readonly fees: WalletFees;
  readonly transfers: WalletTransfers;
  readonly withdrawals: WalletWithdrawals;
  readonly operations: WalletOperations;
  readonly topups: WalletTopups;
  readonly payments: WalletPayments;
  readonly qr: WalletQr;
  readonly bulkPayouts: WalletBulkPayouts;
  readonly rewards: WalletRewards;
  readonly promoCredits: WalletPromoCredits;
  readonly segments: WalletSegments;
  readonly loyalty: WalletLoyalty;
  readonly referrals: WalletReferrals;
  readonly coupons: WalletCoupons;
  readonly quests: WalletQuests;
  readonly leaderboards: WalletLeaderboards;
  readonly campaigns: WalletCampaigns;
  readonly customerSessions: WalletCustomerSessions;
  ping(): Promise<JsonObject>;
  /** The customer's portal routes with the session stored under `customerKey`. */
  portal(options: WalletPortalOptions): WalletPortalClient;
}

// ───────────────────────────── Bank accounts ─────────────────────────────

export const BankConnectionStatus: {
  readonly PENDING_DOCUMENTS: 'PENDING_DOCUMENTS';
  readonly UNDER_REVIEW: 'UNDER_REVIEW';
  readonly PENDING_SETUP: 'PENDING_SETUP';
  readonly ACTIVE: 'ACTIVE';
  readonly DEGRADED: 'DEGRADED';
  readonly SUSPENDED: 'SUSPENDED';
  readonly DISCONNECTED: 'DISCONNECTED';
};
export type BankConnectionStatusValue = (typeof BankConnectionStatus)[keyof typeof BankConnectionStatus];

export const BankAccountStatus: { readonly ACTIVE: 'ACTIVE'; readonly INACTIVE: 'INACTIVE' };
export type BankAccountStatusValue = (typeof BankAccountStatus)[keyof typeof BankAccountStatus];

export const BankTransactionDirection: { readonly CREDIT: 'CREDIT'; readonly DEBIT: 'DEBIT' };
export type BankTransactionDirectionValue = (typeof BankTransactionDirection)[keyof typeof BankTransactionDirection];

export const BankTransactionType: {
  readonly TRANSFER_IN: 'TRANSFER_IN';
  readonly TRANSFER_OUT: 'TRANSFER_OUT';
  readonly INTERNAL_IN: 'INTERNAL_IN';
  readonly INTERNAL_OUT: 'INTERNAL_OUT';
  readonly POS_SETTLEMENT: 'POS_SETTLEMENT';
  readonly POS_SETTLEMENT_REFUND: 'POS_SETTLEMENT_REFUND';
  readonly FEE: 'FEE';
  readonly TAX: 'TAX';
  readonly CASH_IN: 'CASH_IN';
  readonly CASH_OUT: 'CASH_OUT';
  readonly CARD: 'CARD';
  readonly LOAN: 'LOAN';
  readonly FX: 'FX';
  readonly INTEREST: 'INTEREST';
  readonly OTHER: 'OTHER';
};
export type BankTransactionTypeValue = (typeof BankTransactionType)[keyof typeof BankTransactionType];

export const BankAvailability: { readonly AVAILABLE: 'AVAILABLE'; readonly COMING_SOON: 'COMING_SOON' };
export type BankAvailabilityValue = (typeof BankAvailability)[keyof typeof BankAvailability];

/**
 * OUTGOING_TRANSFER / FX_EXCHANGE: the connection can send transfers / exchange currency.
 * Every feature but ACCOUNT_LIST can be turned on or off in the dashboard.
 */
export const BankCapability: {
  readonly ACCOUNT_LIST: 'ACCOUNT_LIST';
  readonly BALANCE: 'BALANCE';
  readonly TRANSACTIONS: 'TRANSACTIONS';
  readonly OUTGOING_TRANSFER: 'OUTGOING_TRANSFER';
  readonly FX_EXCHANGE: 'FX_EXCHANGE';
  /** The bank's merchant (POS) records are read: `bankConnect.posAccounts`. Can be turned off in the dashboard. */
  readonly POS_ACQUIRING: 'POS_ACQUIRING';
};
export type BankCapabilityValue = (typeof BankCapability)[keyof typeof BankCapability];

/** Kind of a bank's provider: the bank's own API, a licensed intermediary or the test bank. */
export const BankProviderKind: { readonly BANK_DIRECT: 'BANK_DIRECT'; readonly AGGREGATOR: 'AGGREGATOR'; readonly SIMULATOR: 'SIMULATOR' };
export type BankProviderKindValue = (typeof BankProviderKind)[keyof typeof BankProviderKind];

/** API: set up online while connecting in the dashboard. MANUAL: set up with the bank, details entered after the connection is opened. */
export const BankOnboardingMode: { readonly MANUAL: 'MANUAL'; readonly API: 'API' };
export type BankOnboardingModeValue = (typeof BankOnboardingMode)[keyof typeof BankOnboardingMode];

/**
 * State of one feature on a connection. ENABLED: in use (listed in `capabilities`). DISABLED: turned
 * off by you. SETUP_REQUIRED: needs more setup. BANK_DENIED: refused by the bank or provider.
 * UNAVAILABLE: the provider does not offer it.
 */
export const BankCapabilityStatus: {
  readonly ENABLED: 'ENABLED';
  readonly DISABLED: 'DISABLED';
  readonly SETUP_REQUIRED: 'SETUP_REQUIRED';
  readonly BANK_DENIED: 'BANK_DENIED';
  readonly UNAVAILABLE: 'UNAVAILABLE';
};
export type BankCapabilityStatusValue = (typeof BankCapabilityStatus)[keyof typeof BankCapabilityStatus];

/** Why a feature is not ENABLED (open set: unknown values may appear). */
export const BankCapabilityStatusReason: {
  readonly MERCHANT_DISABLED: 'merchant_disabled';
  readonly CREDENTIAL_FIELDS: 'credential_fields';
  readonly SIGNING_CERTIFICATE: 'signing_certificate';
  readonly PROVIDER_DENIED: 'provider_denied';
  readonly NOT_SUPPORTED_BY_PROVIDER: 'not_supported_by_provider';
};
export type BankCapabilityStatusReasonValue = (typeof BankCapabilityStatusReason)[keyof typeof BankCapabilityStatusReason];

export const BankSyncStatus: { readonly QUEUED: 'QUEUED'; readonly SCHEDULED: 'SCHEDULED' };
export type BankSyncStatusValue = (typeof BankSyncStatus)[keyof typeof BankSyncStatus];

/** Bank-account webhook event types deliverable to a merchant endpoint. */
export const BankConnectEvents: { readonly TRANSACTION_RECEIVED: 'bank_account.transaction.received' };
export type BankConnectEventType = (typeof BankConnectEvents)[keyof typeof BankConnectEvents];
export const BANK_CONNECT_EVENT_TYPES: readonly BankConnectEventType[];
/** Subscription pattern covering every bank-account event. */
export const BANK_CONNECT_EVENT_PATTERN: 'bank_account.*';

/** Bank-connection webhook events (product BANK_CONNECT). PROVIDER_CHANGED: a connection moved to another provider. */
export const BankConnectionEvents: { readonly PROVIDER_CHANGED: 'bank_connection.provider_changed' };
export type BankConnectionEventType = (typeof BankConnectionEvents)[keyof typeof BankConnectionEvents];
export const BANK_CONNECTION_EVENT_TYPES: readonly BankConnectionEventType[];
/** Subscription pattern covering every bank-connection event. */
export const BANK_CONNECTION_EVENT_PATTERN: 'bank_connection.*';

/** Query filters each list call accepts; any other is refused before sending. */
export const BANK_CONNECT_FILTERS: {
  readonly listBanks: readonly string[];
  readonly listConnections: readonly string[];
  readonly listAccounts: readonly string[];
  readonly listBalances: readonly string[];
  readonly listTransactions: readonly string[];
};

/** The bank a connection, an account or a transaction belongs to. */
export interface BankRef {
  bankId: string;
  /** 4-digit EFT code. */
  eftCode: string;
  name?: string;
}

/** A row of the bank catalogue. A field without a value is left out. */
export interface BankConnectBank {
  bankId: string;
  eftCode: string;
  name: string;
  shortName?: string;
  bic?: string;
  country?: string;
  availability: BankAvailabilityValue;
  /** What the recommended provider offers. Empty when the bank is COMING_SOON. */
  capabilities: BankCapabilityValue[];
  /** Providers the bank can be connected through, the recommended one first. Empty when the bank is COMING_SOON. */
  providers: BankConnectProvider[];
}

/** One provider of a bank. The provider is chosen or changed in the dashboard. */
export interface BankConnectProvider {
  providerCode: string;
  /** Name to show. */
  displayName: string;
  kind?: BankProviderKindValue | string;
  /** What a connection through this provider can offer. */
  capabilities: BankCapabilityValue[];
  onboardingMode?: BankOnboardingModeValue | string;
  recommended: boolean;
}

/** The state of one feature on a connection. */
export interface BankConnectionCapabilityStatus {
  capability: BankCapabilityValue | string;
  status: BankCapabilityStatusValue | string;
  /** Why the feature is not ENABLED; see BankCapabilityStatusReason. */
  reason?: BankCapabilityStatusReasonValue | string;
  /** When the feature entered this state (ISO-8601). */
  since?: string;
}

export interface BankConnection {
  connectionId: string;
  bank: BankRef;
  status: BankConnectionStatusValue;
  /**
   * Short snake_case reason of the status, e.g. `activated`. `provider_migrated`: the provider was
   * changed — the old connection is DISCONNECTED with it and the new one carries it too
   * (`bank_connection.provider_changed`).
   */
  statusReasonCode?: string;
  createdAt?: string;
  activatedAt?: string;
  lastSuccessfulSyncAt?: string;
  accountCount: number;
  /** The connection's provider. */
  providerCode?: string;
  providerDisplayName?: string;
  /** The ENABLED features; OUTGOING_TRANSFER / FX_EXCHANGE enable `transfers` / `fx`. */
  capabilities: BankCapabilityValue[];
  /** The state of each feature, with the reason when it is not ENABLED. */
  capabilityStatus: BankConnectionCapabilityStatus[];
}

/** How current an account's data is: at most one read from the bank per `minSyncIntervalSeconds`. */
export interface BankAccountFreshness {
  lastSuccessfulSyncAt?: string;
  nextSyncAvailableAt?: string;
  minSyncIntervalSeconds: number;
}

export interface BankAccount {
  accountId: string;
  connectionId: string;
  bank: BankRef;
  /** e.g. `TR00 **** **** **** **** **00 00`; the full IBAN is never returned. */
  ibanMasked?: string;
  accountNumberMasked?: string;
  currency: string;
  branchCode?: string;
  branchName?: string;
  /** The bank's product code of the account, e.g. `CARIHSP`. */
  productCode?: string;
  status: BankAccountStatusValue;
  discoveredAt?: string;
  freshness: BankAccountFreshness;
  /** The account name the bank shows. */
  displayName?: string;
  /** The bank's account type text. */
  accountType?: string;
}

/** Latest balance of an account. Integers in minor units; left out when the bank does not report them. */
export interface BankBalance {
  accountId: string;
  currency: string;
  balanceMinor: string;
  availableMinor?: string;
  blockedMinor?: string;
  asOf?: string;
  /** Available balance excluding the overdraft line (when the bank reports it separately). */
  availableWithoutOverdraftMinor?: string;
  /** Unused overdraft line (when the bank reports it). */
  overdraftAvailableMinor?: string;
}

/** A row of the transaction list. `amountMinor` is positive; `direction` gives the sign. */
export interface BankTransaction {
  transactionId: string;
  accountId: string;
  direction: BankTransactionDirectionValue;
  amountMinor: string;
  currency: string;
  bookedAt?: string;
  valueAt?: string;
  canonicalType: BankTransactionTypeValue;
  /** The bank's text as received. */
  description?: string;
  counterpartyNameMasked?: string;
  counterpartyIbanMasked?: string;
  receiptNo?: string;
  /** When Lunixi recorded it; lists are ordered by it, newest first. */
  receivedAt?: string;
  /** Present (true) only when the row reverses an earlier transaction. */
  isReversal?: boolean;
  /** The reversed transaction, when the bank links it. */
  reversalOfTransactionId?: string;
  /** Counterparty bank's EFT code and name, when the bank reports them. */
  counterpartyBankCode?: string;
  counterpartyBankName?: string;
}

/** `getTransaction()`: the row plus the detail fields. */
export interface BankTransactionDetail extends BankTransaction {
  balanceAfterMinor?: string;
  documentNo?: string;
  bank: BankRef;
}

/** Answer of `requestSync()` (HTTP 202). */
export interface BankSyncRequest {
  accountId: string;
  syncStatus: BankSyncStatusValue;
  /** SCHEDULED: when the read runs. */
  scheduledAt?: string;
  lastSuccessfulSyncAt?: string;
  minSyncIntervalSeconds: number;
}

/** The `data` of a `bank_account.transaction.received` webhook. Values the bank did not send are `null`. */
export interface BankAccountTransactionReceivedData {
  transactionId: string;
  accountId: string;
  connectionId: string;
  bankEftCode: string;
  bankName: string;
  direction: BankTransactionDirectionValue;
  amountMinor: string;
  currency: string;
  bookedAt: string;
  valueAt: string | null;
  receivedAt: string;
  canonicalType: BankTransactionTypeValue;
  description: string | null;
  counterpartyNameMasked: string | null;
  counterpartyIbanMasked: string | null;
  receiptNo: string | null;
}

/** How an account of the old connection was matched to the new one. */
export type BankConnectionAccountLinkMatch = 'IBAN' | 'ACCOUNT_NUMBER';

/** An account of the old connection and the same account on the new connection. */
export interface BankConnectionAccountLink {
  fromAccountId: string;
  toAccountId: string;
  matchedBy: BankConnectionAccountLinkMatch | string;
}

/**
 * The `data` of a `bank_connection.provider_changed` webhook: a connection moved to another provider.
 * The old connection (`previousConnectionId`) is DISCONNECTED with the status reason `provider_migrated`;
 * `accountLinks` maps each old account id to the new one. A field without a value is `null`.
 */
export interface BankConnectionProviderChangedData {
  previousConnectionId: string;
  connectionId: string;
  bankEftCode: string;
  bankName: string | null;
  previousProviderCode: string | null;
  providerCode: string;
  providerDisplayName: string | null;
  /** Status of the new connection: ACTIVE, or PENDING_SETUP when it needs more setup in the dashboard. */
  status: BankConnectionStatusValue | string;
  accountLinks: BankConnectionAccountLink[];
  /** ISO-8601. */
  changedAt: string;
}

export interface BankConnectPage<T> {
  items: T[];
  hasMore: boolean;
  /** Opaque — pass back verbatim as `cursor`. */
  nextCursor: string | null;
}

export interface BankConnectPageFilters {
  /** 1–100 (default 25). */
  limit?: number;
  cursor?: string;
}

export interface BankConnectionFilters extends BankConnectPageFilters {
  status?: BankConnectionStatusValue | BankConnectionStatusValue[];
  bankId?: string;
}

export interface BankAccountFilters extends BankConnectPageFilters {
  connectionId?: string;
  bankId?: string;
  /** ISO 4217. */
  currency?: string;
  status?: BankAccountStatusValue;
}

export interface BankBalanceFilters extends BankConnectPageFilters {
  /** Up to 100 account ids; none = every active account of the key's environment. */
  accountId?: string | string[];
  currency?: string;
}

export interface BankTransactionFilters extends BankConnectPageFilters {
  /** Up to 100 account ids; none = every account of the key's environment. */
  accountId?: string | string[];
  /** Bank date, inclusive. ISO-8601 with a time zone. */
  bookedFrom?: string | Date;
  /** Bank date, exclusive; needs `bookedFrom`, at most 92 days after it. */
  bookedTo?: string | Date;
  direction?: BankTransactionDirectionValue;
  /** Minor units, inclusive. */
  minAmountMinor?: string;
  maxAmountMinor?: string;
  canonicalType?: BankTransactionTypeValue | BankTransactionTypeValue[];
}

// ───────────────────────── Bank transfers and exchange ─────────────────────────

export const BankTransferStatus: {
  readonly PENDING_OTP: 'PENDING_OTP';
  readonly SUBMITTED: 'SUBMITTED';
  readonly PROCESSING: 'PROCESSING';
  readonly COMPLETED: 'COMPLETED';
  readonly FAILED: 'FAILED';
  readonly RETURNED: 'RETURNED';
  readonly CANCELED: 'CANCELED';
};
export type BankTransferStatusValue = (typeof BankTransferStatus)[keyof typeof BankTransferStatus];

export const BankTransferRail: {
  readonly INTERNAL: 'INTERNAL';
  readonly INTRABANK: 'INTRABANK';
  readonly FAST: 'FAST';
  readonly EFT: 'EFT';
  readonly UNKNOWN: 'UNKNOWN';
};
export type BankTransferRailValue = (typeof BankTransferRail)[keyof typeof BankTransferRail];

export const BankTransferArrival: { readonly INSTANT: 'INSTANT'; readonly BANK_HOURS: 'BANK_HOURS'; readonly UNKNOWN: 'UNKNOWN' };
export type BankTransferArrivalValue = (typeof BankTransferArrival)[keyof typeof BankTransferArrival];

export const BankFastStatus: {
  readonly ACTIVE: 'ACTIVE';
  readonly NOT_PARTICIPANT: 'NOT_PARTICIPANT';
  readonly OUT_OF_SERVICE: 'OUT_OF_SERVICE';
  readonly UNKNOWN: 'UNKNOWN';
};
export type BankFastStatusValue = (typeof BankFastStatus)[keyof typeof BankFastStatus];

export const BankTransferPreviewNote: {
  readonly OWN_ACCOUNT_INTERNAL: 'own_account_internal';
  readonly OWN_ACCOUNT_OTHER_CONNECTION: 'own_account_other_connection';
  readonly OWN_ACCOUNT_CURRENCY_MISMATCH: 'own_account_currency_mismatch';
  readonly FAST_LIMIT_EXCEEDED: 'fast_limit_exceeded';
  readonly FAST_RECEIVER_NOT_PARTICIPANT: 'fast_receiver_not_participant';
  readonly FAST_RECEIVER_OUT_OF_SERVICE: 'fast_receiver_out_of_service';
  readonly FAST_PARTICIPANTS_UNKNOWN: 'fast_participants_unknown';
  readonly FAST_SENDER_IDENTITY_MISSING: 'fast_sender_identity_missing';
  readonly EFT_LARGE_AMOUNT_DESCRIPTION_REQUIRED: 'eft_large_amount_description_required';
};
export type BankTransferPreviewNoteValue = (typeof BankTransferPreviewNote)[keyof typeof BankTransferPreviewNote];

export const BankTransferInitiatedVia: { readonly PANEL: 'PANEL'; readonly API: 'API' };
export type BankTransferInitiatedViaValue = (typeof BankTransferInitiatedVia)[keyof typeof BankTransferInitiatedVia];

export const BankFxOrderStatus: { readonly SUBMITTED: 'SUBMITTED'; readonly COMPLETED: 'COMPLETED'; readonly FAILED: 'FAILED' };
export type BankFxOrderStatusValue = (typeof BankFxOrderStatus)[keyof typeof BankFxOrderStatus];

export const BankFxRequestedSide: { readonly SOURCE: 'SOURCE'; readonly TARGET: 'TARGET' };
export type BankFxRequestedSideValue = (typeof BankFxRequestedSide)[keyof typeof BankFxRequestedSide];

/** Transfer webhook event types deliverable to a merchant endpoint. */
export const BankTransferEvents: {
  readonly CREATED: 'bank_transfer.created';
  readonly COMPLETED: 'bank_transfer.completed';
  readonly FAILED: 'bank_transfer.failed';
  readonly RETURNED: 'bank_transfer.returned';
};
export type BankTransferEventType = (typeof BankTransferEvents)[keyof typeof BankTransferEvents];
export const BANK_TRANSFER_EVENT_TYPES: readonly BankTransferEventType[];
/** Subscription pattern covering every transfer event. */
export const BANK_TRANSFER_EVENT_PATTERN: 'bank_transfer.*';

export interface BankTransferRoute {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly idempotencyKey: boolean;
  readonly required?: readonly string[];
  readonly optional?: readonly string[];
  readonly query?: readonly string[];
}
/** Transfer and exchange routes: method, path, body and query fields, Idempotency-Key rule. */
export const BANK_TRANSFER_ROUTES: Readonly<Record<
  'listTransferPurposes' | 'createTransfer' | 'listTransfers' | 'getTransfer' | 'listFxRates'
  | 'createFxQuote' | 'createFxOrder' | 'listFxOrders' | 'getFxOrder' | 'previewTransfer'
  | 'listTransferRecipients' | 'createTransferRecipient' | 'updateTransferRecipient' | 'deleteTransferRecipient',
  BankTransferRoute
>>;

/** An outgoing transfer. Unlike the read routes, a field without a value is `null`. */
export interface BankTransfer {
  id: string;
  connectionId: string;
  accountId: string;
  /** `test` or `live`. */
  environment: string;
  status: BankTransferStatusValue;
  rail: BankTransferRailValue | null;
  amountMinor: string;
  currency: string;
  sourceIbanMasked: string | null;
  receiverIbanMasked: string;
  receiverNameMasked: string;
  receiverBankCode: string | null;
  paymentPurpose: string | null;
  description: string | null;
  idempotencyKey: string;
  /** `bank_connect.transfer.*` code when FAILED, RETURNED or CANCELED. */
  failureCode: string | null;
  /** The bank's answer could not be confirmed; Lunixi is checking it. */
  outcomeUnknown: boolean;
  initiatedVia: BankTransferInitiatedViaValue;
  /** `NOT_SCREENED`, `CLEAR`, `POTENTIAL_MATCH` or `ERROR`; informational. */
  sanctionStatus: string;
  /** The outgoing transaction on the account once it is matched (see `getTransaction()`). */
  bankTransactionId: string | null;
  /** The bank's own status text of the transfer. */
  bankState: string | null;
  createdAt: string | null;
  submittedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  returnedAt: string | null;
  canceledAt: string | null;
  /** Dashboard transfers waiting for the e-mail code: when the code expires. */
  otpExpiresAt: string | null;
  /** The route chosen when the transfer was created (same rule as `preview()`). */
  plannedRail?: BankTransferRailValue | null;
  /** `FAST` when the receiving bank definitively rejected FAST and the transfer was resent via EFT. */
  railFallbackFrom?: BankTransferRailValue | null;
  /** The saved recipient used, if any. */
  recipientId?: string | null;
  /** The target account of a transfer between your own accounts. */
  receiverAccountId?: string | null;
}

/** The receiver of a transfer or a preview: exactly one of the three fields. */
export type BankTransferReceiver =
  | { receiverIban: string; recipientId?: never; receiverAccountId?: never }
  | { recipientId: string; receiverIban?: never; receiverAccountId?: never }
  | { receiverAccountId: string; receiverIban?: never; recipientId?: never };

export type BankTransferRequest = BankTransferReceiver & {
  /** Source account (its connection offers OUTGOING_TRANSFER). */
  accountId: string;
  /** 2–140 characters. Required with `receiverIban`; otherwise the saved / account name is used when omitted. */
  receiverName?: string;
  /** Integer > 0, minor units (150075 = 1,500.75 TRY). */
  amountMinor: string;
  /** ISO 4217; default TRY. */
  currency?: string;
  /** A code from `transfers.listPurposes()`; none = the bank's default. */
  paymentPurpose?: string;
  /** At most 140 characters. */
  description?: string;
  /** Add or update the receiver in your saved recipients once the bank accepts the transfer (ignored with `receiverAccountId`). */
  saveRecipient?: { nickname?: string };
};

export type BankTransferPreviewRequest = BankTransferReceiver & {
  accountId: string;
  /** Integer > 0, minor units. */
  amountMinor: string;
  /** ISO 4217; default TRY. */
  currency?: string;
};

/** Route preview: nothing is stored or sent to the bank. */
export interface BankTransferPreview {
  /** UNKNOWN: the bank offers no preview; the transfer can still be sent. */
  rail: BankTransferRailValue;
  arrival: BankTransferArrivalValue;
  receiverBank: { code: string; name: string; logoUrl: string | null } | null;
  receiverIbanMasked: string | null;
  /** Set when the receiver IBAN is one of your active accounts. */
  ownAccount: { accountId: string; maskedIban: string; label: string } | null;
  fastStatus: BankFastStatusValue;
  notes: (BankTransferPreviewNoteValue | string)[];
}

/** A saved recipient. The full IBAN is never returned. */
export interface BankTransferRecipient {
  recipientId: string;
  environment: string;
  ibanMasked: string;
  name: string;
  nickname: string | null;
  bankCode: string | null;
  bankName: string | null;
  bankLogoUrl: string | null;
  lastUsedAt: string | null;
  useCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface BankTransferRecipientRequest {
  /** TR IBAN. */
  iban: string;
  /** 2–140 characters. */
  name: string;
  /** At most 64 characters. */
  nickname?: string;
}

export interface BankTransferRecipientChanges {
  name?: string;
  /** `''` removes the nickname. */
  nickname?: string;
}

export interface BankTransferRecipientFilters extends BankConnectPageFilters {
  /** 1–64 characters: name, nickname or bank name. */
  q?: string;
}

export interface BankTransferCreated {
  transfer: BankTransfer;
  /** Always null for API-key calls (no e-mail code). */
  stepUp: { challengeId: string; expiresAt: string | null; channel: string } | null;
  /** True when the same Idempotency-Key and body answered an existing transfer. */
  replayed: boolean;
}

export interface BankTransferPurpose {
  code: string;
  name: string;
  order: number;
}

export interface BankTransferFilters extends BankConnectPageFilters {
  accountId?: string;
  status?: BankTransferStatusValue | BankTransferStatusValue[];
  /** Inclusive. */
  createdFrom?: string | Date;
  /** Exclusive. */
  createdTo?: string | Date;
}

export interface BankFxRate {
  currency: string;
  pairCurrency: string;
  /** Decimal strings, as the bank sends them. */
  buyRate: string;
  sellRate: string;
  spread: string | null;
  updatedAt: string | null;
}

export interface BankFxRates {
  items: BankFxRate[];
  refreshSeconds: number;
  fetchedAt: string | null;
}

export interface BankFxQuoteRequest {
  /** You sell from this account. */
  sourceAccountId: string;
  /** You buy into this account (same connection, another currency). */
  targetAccountId: string;
  /** Exactly one of the two amounts, minor units of that account's currency. */
  sourceAmountMinor?: string;
  targetAmountMinor?: string;
}

export interface BankFxQuote {
  id: string;
  connectionId: string;
  sourceAccountId: string;
  targetAccountId: string;
  sourceCurrency: string;
  targetCurrency: string;
  sourceAmountMinor: string;
  targetAmountMinor: string;
  requestedSide: BankFxRequestedSideValue;
  /** Decimal string. */
  appliedRate: string;
  taxAmountMinor: string | null;
  /** Use the quote before this time. */
  expiresAt: string | null;
  validForSeconds: number;
  insufficientBalance: boolean;
  belowMinimum: boolean;
  createdAt: string | null;
}

export interface BankFxOrderRequest {
  quoteId: string;
  /** At most 140 characters. */
  description?: string;
}

export interface BankFxOrder {
  id: string;
  quoteId: string;
  connectionId: string;
  sourceAccountId: string;
  targetAccountId: string;
  sourceCurrency: string;
  targetCurrency: string;
  sourceAmountMinor: string;
  targetAmountMinor: string;
  appliedRate: string;
  description: string | null;
  idempotencyKey: string;
  status: BankFxOrderStatusValue;
  /** `bank_connect.fx.*` code when FAILED. */
  failureCode: string | null;
  outcomeUnknown: boolean;
  initiatedVia: BankTransferInitiatedViaValue;
  sourceBalanceAfterMinor: string | null;
  targetBalanceAfterMinor: string | null;
  createdAt: string | null;
  submittedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  /** Dashboard orders only. */
  fxSessionId: string | null;
}

export interface BankFxOrderCreated {
  order: BankFxOrder;
  replayed: boolean;
}

export interface BankFxOrderFilters extends BankConnectPageFilters {
  status?: BankFxOrderStatusValue | BankFxOrderStatusValue[];
}

/** The `data` of a `bank_transfer.*` webhook. Values without a value are `null`. */
export interface BankTransferWebhookData {
  transferId: string;
  connectionId: string;
  accountId: string;
  bankEftCode: string;
  bankName: string;
  status: BankTransferStatusValue;
  rail: BankTransferRailValue | null;
  amountMinor: string;
  currency: string;
  receiverIbanMasked: string;
  receiverNameMasked: string;
  paymentPurpose: string | null;
  description: string | null;
  failureCode: string | null;
  idempotencyKey: string;
  createdAt: string;
  completedAt: string | null;
  failedAt: string | null;
  returnedAt: string | null;
}

/**
 * Outgoing transfers — `client.bankConnect.transfers`. Every call is signed and
 * needs `bank-connect:transfer` and a key with an IP allowlist.
 */
export class BankTransferClient {
  constructor(api: ApiClient);
  listPurposes(connectionId: string): Promise<{ items: BankTransferPurpose[] }>;
  /** Route preview (rail, arrival, receiving bank); stores nothing. */
  preview(request: BankTransferPreviewRequest): Promise<BankTransferPreview>;
  /** HTTP 201. `idempotencyKey` is generated when omitted. */
  create(request: BankTransferRequest, idempotencyKey?: string): Promise<BankTransferCreated>;
  list(filters?: BankTransferFilters): Promise<BankConnectPage<BankTransfer>>;
  iterate(filters?: BankTransferFilters): AsyncGenerator<BankTransfer, void, void>;
  get(transferId: string): Promise<BankTransfer>;
}

/**
 * Saved recipients — `client.bankConnect.transferRecipients`. Same scope and IP
 * allowlist rule as transfers.
 */
export class BankTransferRecipientClient {
  constructor(api: ApiClient);
  list(filters?: BankTransferRecipientFilters): Promise<BankConnectPage<BankTransferRecipient>>;
  iterate(filters?: BankTransferRecipientFilters): AsyncGenerator<BankTransferRecipient, void, void>;
  /** HTTP 201; 409 `bank_connect.transfer.recipient_exists` if the IBAN is already saved. */
  create(request: BankTransferRecipientRequest): Promise<BankTransferRecipient>;
  update(recipientId: string, changes: BankTransferRecipientChanges): Promise<BankTransferRecipient>;
  delete(recipientId: string): Promise<{ deleted: boolean }>;
}

/**
 * Currency exchange between two of your accounts — `client.bankConnect.fx`.
 * Same scope and IP allowlist rule as transfers.
 */
export class BankFxClient {
  constructor(api: ApiClient);
  listRates(connectionId: string): Promise<BankFxRates>;
  /** HTTP 201. */
  createQuote(request: BankFxQuoteRequest): Promise<BankFxQuote>;
  /** HTTP 201. `idempotencyKey` is generated when omitted. */
  createOrder(request: BankFxOrderRequest, idempotencyKey?: string): Promise<BankFxOrderCreated>;
  listOrders(filters?: BankFxOrderFilters): Promise<BankConnectPage<BankFxOrder>>;
  iterateOrders(filters?: BankFxOrderFilters): AsyncGenerator<BankFxOrder, void, void>;
  getOrder(orderId: string): Promise<BankFxOrder>;
}

/**
 * Bank accounts — `client.bankConnect`. Every call is signed. Scopes:
 * `bank-connect:view` (banks, connections, accounts, requestSync),
 * `bank-connect:transactions:view` (balances, transactions) and
 * `bank-connect:transfer` (`transfers`, `fx`).
 */
export class BankConnectClient {
  constructor(api: ApiClient);
  readonly transfers: BankTransferClient;
  readonly fx: BankFxClient;
  /** Saved transfer recipients. */
  readonly transferRecipients: BankTransferRecipientClient;
  /** The bank's merchant (POS) records, on connections with `POS_ACQUIRING`. */
  readonly posAccounts: BankPosClient;
  listBanks(filters?: BankConnectPageFilters): Promise<BankConnectPage<BankConnectBank>>;
  iterateBanks(filters?: BankConnectPageFilters): AsyncGenerator<BankConnectBank, void, void>;
  listConnections(filters?: BankConnectionFilters): Promise<BankConnectPage<BankConnection>>;
  iterateConnections(filters?: BankConnectionFilters): AsyncGenerator<BankConnection, void, void>;
  getConnection(connectionId: string): Promise<BankConnection>;
  listAccounts(filters?: BankAccountFilters): Promise<BankConnectPage<BankAccount>>;
  iterateAccounts(filters?: BankAccountFilters): AsyncGenerator<BankAccount, void, void>;
  getAccount(accountId: string): Promise<BankAccount>;
  /** HTTP 202; 409 `bank_connect.connection.not_active`; 429 `RATE_LIMITED` as a `RateLimitError`. */
  requestSync(accountId: string): Promise<BankSyncRequest>;
  listBalances(filters?: BankBalanceFilters): Promise<BankConnectPage<BankBalance>>;
  iterateBalances(filters?: BankBalanceFilters): AsyncGenerator<BankBalance, void, void>;
  listTransactions(filters?: BankTransactionFilters): Promise<BankConnectPage<BankTransaction>>;
  iterateTransactions(filters?: BankTransactionFilters): AsyncGenerator<BankTransaction, void, void>;
  getTransaction(transactionId: string): Promise<BankTransactionDetail>;
}

// ── POS accounts (the bank's merchant records) ──────────────────────────────

export const BankPosTransactionType: {
  readonly SALE: 'SALE';
  readonly INSTALLMENT_SALE: 'INSTALLMENT_SALE';
  readonly REFUND: 'REFUND';
  readonly VOID: 'VOID';
  readonly PREAUTH_CLOSE: 'PREAUTH_CLOSE';
  readonly BONUS_SALE: 'BONUS_SALE';
  readonly OTHER: 'OTHER';
};
export type BankPosTransactionTypeValue = (typeof BankPosTransactionType)[keyof typeof BankPosTransactionType];

export const BankPosChannel: {
  readonly CARD_PRESENT: 'CARD_PRESENT';
  readonly ECOMMERCE: 'ECOMMERCE';
  readonly MOTO: 'MOTO';
  readonly UNKNOWN: 'UNKNOWN';
};
export type BankPosChannelValue = (typeof BankPosChannel)[keyof typeof BankPosChannel];

export const BankPosTransactionSource: { readonly DAILY: 'DAILY'; readonly END_OF_DAY: 'END_OF_DAY'; readonly FORWARD: 'FORWARD' };
export type BankPosTransactionSourceValue = (typeof BankPosTransactionSource)[keyof typeof BankPosTransactionSource];

export const BankPosRecordStatus: { readonly ACTIVE: 'ACTIVE'; readonly MISSING: 'MISSING' };
export type BankPosRecordStatusValue = (typeof BankPosRecordStatus)[keyof typeof BankPosRecordStatus];

export const BankPosDayStatus: { readonly PENDING: 'PENDING'; readonly COMPLETE: 'COMPLETE'; readonly FAILED: 'FAILED' };
export type BankPosDayStatusValue = (typeof BankPosDayStatus)[keyof typeof BankPosDayStatus];

/** A merchant account at the bank. Amounts are minor-unit strings. */
export interface BankPosAccount {
  acquiringAccountId: string;
  connectionId: string;
  /** `test` or `live`: the key's environment. */
  environment: string;
  bankId: string;
  eftCode: string;
  bankName: string;
  merchantNumber: string;
  name: string | null;
  status: BankPosRecordStatusValue;
  currency: string;
  /** `accountId` of the bank account the POS income goes to; `null` when the bank does not report it. */
  settlementAccountId: string | null;
  terminalCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  lastSyncedAt: string | null;
  todayCount: number;
  todayAmountMinor: string;
}

export interface BankPosTerminal {
  acquiringTerminalId: string;
  acquiringAccountId: string;
  terminalNumber: string;
  name: string | null;
  status: BankPosRecordStatusValue;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
}

export interface BankPosTransaction {
  acquiringTransactionId: string;
  acquiringAccountId: string;
  acquiringTerminalId: string | null;
  terminalNumber: string | null;
  type: BankPosTransactionTypeValue;
  channel: BankPosChannelValue;
  /** Positive for refunds and voids too; the direction comes from `type` / `isReversal`. */
  amountMinor: string;
  currency: string;
  installmentCount: number;
  maskedPan: string | null;
  /** VISA, MASTERCARD, TROY, AMEX. */
  cardBrand: string | null;
  authCode: string | null;
  providerTransactionRef: string | null;
  transactionAt: string;
  batchDate: string | null;
  blockedUntil: string | null;
  valueDate: string | null;
  netAmountMinor: string | null;
  commissionAmountMinor: string | null;
  source: BankPosTransactionSourceValue;
  /** Intraday row; updated in place by the bank's end-of-day record. */
  provisional: boolean;
  isReversal: boolean;
  recordedAt: string | null;
}

/** One value date line of the bank's blocked statement ("to be credited"). */
export interface BankPosStatementLine {
  acquiringStatementLineId: string;
  acquiringAccountId: string;
  /** `null` on an account-level line. */
  acquiringTerminalId: string | null;
  terminalNumber: string | null;
  blockedDate: string;
  valueDate: string;
  description: string | null;
  transactionCount: number;
  grossAmountMinor: string;
  commissionAmountMinor: string;
  serviceFeeMinor: string;
  rewardAmountMinor: string;
  refundAmountMinor: string;
  netAmountMinor: string;
  currency: string;
  updatedAt: string | null;
}

export interface BankPosDaySummary {
  acquiringAccountId: string;
  businessDate: string;
  status: BankPosDayStatusValue;
  attemptCount: number;
  lastErrorCode: string | null;
  saleCount: number;
  saleAmountMinor: string;
  refundCount: number;
  refundAmountMinor: string;
  netAmountMinor: string;
  commissionAmountMinor: string;
  currency: string;
  completedAt: string | null;
}

export interface BankPosSyncRequest {
  acquiringAccountId: string;
  syncStatus: BankSyncStatusValue;
  scheduledAt: string | null;
  /** A waiting request already existed; this one joined it. */
  coalesced: boolean;
}

export interface BankPosAccountFilters extends BankConnectPageFilters {
  connectionId?: string;
}

export interface BankPosTransactionFilters extends BankConnectPageFilters {
  terminalId?: string;
  /** Inclusive; a Date or ISO-8601 with a time zone. At most 92 days before `to`. */
  from?: Date | string;
  /** Exclusive. Without `from`/`to`: the last 30 days. */
  to?: Date | string;
  type?: BankPosTransactionTypeValue | BankPosTransactionTypeValue[];
  /** VISA, MASTERCARD, TROY, AMEX (1–16 letters). */
  cardBrand?: string;
  /** Inclusive, non-negative minor units. */
  minAmountMinor?: string;
  maxAmountMinor?: string;
  /** `true` only intraday rows, `false` only final ones. */
  provisional?: boolean;
}

export interface BankPosStatementFilters extends BankConnectPageFilters {
  terminalId?: string;
  /** Inclusive value date, `YYYY-MM-DD`; default today. */
  from?: string;
  /** Inclusive value date, `YYYY-MM-DD`; default 60 days after today. */
  to?: string;
}

/** POS account webhook events (product BANK_CONNECT). */
export const BankPosEvents: { readonly DAY_CLOSED: 'bank_pos.day_closed' };
export type BankPosEventType = (typeof BankPosEvents)[keyof typeof BankPosEvents];
export const BANK_POS_EVENT_TYPES: readonly BankPosEventType[];
/** Subscription pattern covering every POS account event. */
export const BANK_POS_EVENT_PATTERN: 'bank_pos.*';

/** The `data` of a `bank_pos.day_closed` webhook: a POS account's day closed. */
export interface BankPosDayClosedData {
  acquiringAccountId: string;
  connectionId: string;
  bankEftCode: string;
  bankName: string;
  merchantNumber: string;
  /** `YYYY-MM-DD`, Turkey time. */
  businessDate: string;
  saleCount: number;
  saleAmountMinor: string;
  refundCount: number;
  refundAmountMinor: string;
  netAmountMinor: string;
  commissionAmountMinor: string;
  currency: string;
}

/**
 * POS accounts — `client.bankConnect.posAccounts`. Scopes: `bank-connect:view`
 * (accounts, terminals, requestSync) and `bank-connect:transactions:view`
 * (transactions, statement, day summary).
 */
export class BankPosClient {
  constructor(api: ApiClient);
  listAccounts(filters?: BankPosAccountFilters): Promise<BankConnectPage<BankPosAccount>>;
  iterateAccounts(filters?: BankPosAccountFilters): AsyncGenerator<BankPosAccount, void, void>;
  getAccount(posAccountId: string): Promise<BankPosAccount>;
  listTerminals(posAccountId: string, filters?: BankConnectPageFilters): Promise<BankConnectPage<BankPosTerminal>>;
  iterateTerminals(posAccountId: string, filters?: BankConnectPageFilters): AsyncGenerator<BankPosTerminal, void, void>;
  listTransactions(posAccountId: string, filters?: BankPosTransactionFilters): Promise<BankConnectPage<BankPosTransaction>>;
  iterateTransactions(posAccountId: string, filters?: BankPosTransactionFilters): AsyncGenerator<BankPosTransaction, void, void>;
  listStatement(posAccountId: string, filters?: BankPosStatementFilters): Promise<BankConnectPage<BankPosStatementLine>>;
  iterateStatement(posAccountId: string, filters?: BankPosStatementFilters): AsyncGenerator<BankPosStatementLine, void, void>;
  /** `businessDate` is `YYYY-MM-DD` (Turkey time). */
  getDaySummary(posAccountId: string, businessDate: string): Promise<BankPosDaySummary>;
  requestSync(posAccountId: string): Promise<BankPosSyncRequest>;
}

// ── Sanctions screening ─────────────────────────────────────────────────────

export const SanctionRiskDomain: {
  readonly SANCTIONS: 'sanctions';
  readonly PEP: 'pep';
  readonly RCA: 'rca';
  readonly WANTED: 'wanted';
  readonly REGULATORY: 'regulatory';
  readonly DEBARMENT: 'debarment';
  readonly OWNERSHIP: 'ownership';
  readonly VESSEL: 'vessel';
  readonly SECURITIES: 'securities';
};
export type SanctionRiskDomainValue = (typeof SanctionRiskDomain)[keyof typeof SanctionRiskDomain];

export const SanctionScreenMode: {
  readonly SANCTIONS_ONLY: 'sanctions_only';
  readonly SANCTIONS_PEP: 'sanctions_pep';
  readonly FULL_RISK: 'full_risk';
};
export type SanctionScreenModeValue = (typeof SanctionScreenMode)[keyof typeof SanctionScreenMode];

export const SanctionWalletScreenMode: {
  readonly WALLET_SANCTIONS: 'wallet_sanctions';
  readonly WALLET_RISK: 'wallet_risk';
  readonly WALLET_FULL_AML: 'wallet_full_aml';
};
export type SanctionWalletScreenModeValue = (typeof SanctionWalletScreenMode)[keyof typeof SanctionWalletScreenMode];

export const SanctionSubjectType: { readonly PERSON: 'person'; readonly ORGANIZATION: 'organization' };
export type SanctionSubjectTypeValue = (typeof SanctionSubjectType)[keyof typeof SanctionSubjectType];

export const SanctionCoverageStatus: { readonly COMPLETE: 'COMPLETE'; readonly PARTIAL: 'PARTIAL'; readonly DEGRADED: 'DEGRADED' };
export type SanctionCoverageStatusValue = (typeof SanctionCoverageStatus)[keyof typeof SanctionCoverageStatus];

export const SanctionHitType: { readonly EXACT: 'exact'; readonly PROBABLE: 'probable'; readonly POSSIBLE: 'possible' };
export type SanctionHitTypeValue = (typeof SanctionHitType)[keyof typeof SanctionHitType];

/** Why a screening's coverage is not `COMPLETE`; `JURISDICTION_LISTS_UNAVAILABLE` is informational. */
export const SanctionCoverageReason: {
  readonly NO_APPLICABLE_DOMAIN: 'NO_APPLICABLE_DOMAIN';
  readonly DOMAIN_NOT_PUBLISHED: 'DOMAIN_NOT_PUBLISHED';
  readonly DATASET_NOT_PUBLISHED: 'DATASET_NOT_PUBLISHED';
  readonly JURISDICTION_LISTS_UNAVAILABLE: 'JURISDICTION_LISTS_UNAVAILABLE';
};
export type SanctionCoverageReasonValue = (typeof SanctionCoverageReason)[keyof typeof SanctionCoverageReason];

/** Country risk lists: the FATF call-for-action list (REVIEW), the FATF increased-monitoring list and the EU high-risk third countries (INFO). */
export const SanctionJurisdictionListCode: {
  readonly FATF_CALL_FOR_ACTION: 'FATF_CALL_FOR_ACTION';
  readonly FATF_INCREASED_MONITORING: 'FATF_INCREASED_MONITORING';
  readonly EU_HIGH_RISK_THIRD_COUNTRIES: 'EU_HIGH_RISK_THIRD_COUNTRIES';
};
export type SanctionJurisdictionListCodeValue = (typeof SanctionJurisdictionListCode)[keyof typeof SanctionJurisdictionListCode];

export const SanctionJurisdictionRiskEffect: { readonly REVIEW: 'REVIEW'; readonly INFO: 'INFO'; readonly NONE: 'NONE' };
export type SanctionJurisdictionRiskEffectValue = (typeof SanctionJurisdictionRiskEffect)[keyof typeof SanctionJurisdictionRiskEffect];

export const SanctionJurisdictionRiskStatus: { readonly ASSESSED: 'ASSESSED'; readonly NO_COUNTRY: 'NO_COUNTRY'; readonly UNAVAILABLE: 'UNAVAILABLE' };
export type SanctionJurisdictionRiskStatusValue = (typeof SanctionJurisdictionRiskStatus)[keyof typeof SanctionJurisdictionRiskStatus];

/** `EXACT_HOST`: the listed host itself (score 100); `PARENT_DOMAIN`: a subdomain of a listed host (score 80). */
export const SanctionWebsiteMatchType: { readonly EXACT_HOST: 'EXACT_HOST'; readonly PARENT_DOMAIN: 'PARENT_DOMAIN' };
export type SanctionWebsiteMatchTypeValue = (typeof SanctionWebsiteMatchType)[keyof typeof SanctionWebsiteMatchType];

export const SanctionBatchStatus: {
  readonly DRAFT: 'DRAFT';
  readonly UPLOADED: 'UPLOADED';
  readonly VALIDATING: 'VALIDATING';
  readonly VALIDATED: 'VALIDATED';
  readonly QUEUED: 'QUEUED';
  readonly RUNNING: 'RUNNING';
  readonly REPORTING: 'REPORTING';
  readonly COMPLETED: 'COMPLETED';
  readonly FAILED: 'FAILED';
  readonly CANCELLED: 'CANCELLED';
  readonly ERASED: 'ERASED';
};
export type SanctionBatchStatusValue = (typeof SanctionBatchStatus)[keyof typeof SanctionBatchStatus];

export const SanctionBatchDecision: { readonly BLOCK: 'block'; readonly REVIEW: 'review'; readonly ALLOW: 'allow' };
export type SanctionBatchDecisionValue = (typeof SanctionBatchDecision)[keyof typeof SanctionBatchDecision];

export const SanctionBatchRowStatus: { readonly SCREENED: 'SCREENED'; readonly INVALID: 'INVALID'; readonly ERROR: 'ERROR' };
export type SanctionBatchRowStatusValue = (typeof SanctionBatchRowStatus)[keyof typeof SanctionBatchRowStatus];

export const SanctionBatchTier: { readonly HEADLINE: 'HEADLINE'; readonly OTHER: 'OTHER' };
export type SanctionBatchTierValue = (typeof SanctionBatchTier)[keyof typeof SanctionBatchTier];

/** `pdf` takes the language from `lang`, then `Accept-Language`, then Turkish. */
export const SanctionBatchReportFormat: {
  readonly PDF: 'pdf';
  readonly PDF_TR: 'pdf_tr';
  readonly PDF_EN: 'pdf_en';
  readonly XLSX: 'xlsx';
  readonly CSV: 'csv';
};
export type SanctionBatchReportFormatValue = (typeof SanctionBatchReportFormat)[keyof typeof SanctionBatchReportFormat];

/** Fields a file column can be mapped to; also `identifier:<type>` (at most four). */
export const SanctionBatchMappingField: {
  readonly NAME: 'name';
  readonly SUBJECT_TYPE: 'subjectType';
  readonly DATE_OF_BIRTH: 'dateOfBirth';
  readonly COUNTRY: 'country';
  readonly TCKN: 'tckn';
  readonly VKN: 'vkn';
  readonly PASSPORT: 'passport';
  readonly CUSTOMER_REFERENCE: 'customerReference';
  readonly NATIONALITY: 'nationality';
  readonly RESIDENCE_COUNTRY: 'residenceCountry';
  readonly REGISTRATION_COUNTRY: 'registrationCountry';
};
export type SanctionBatchMappingFieldValue = (typeof SanctionBatchMappingField)[keyof typeof SanctionBatchMappingField] | `identifier:${string}`;

export const SanctionBatchReasonCode: {
  readonly BLOCK_IDENTIFIER_MATCH: 'BLOCK_IDENTIFIER_MATCH';
  readonly BLOCK_EXACT_NAME_DOB: 'BLOCK_EXACT_NAME_DOB';
  readonly REVIEW_EXACT_NAME_UNCONFIRMED: 'REVIEW_EXACT_NAME_UNCONFIRMED';
  readonly REVIEW_SIMILARITY: 'REVIEW_SIMILARITY';
  readonly REVIEW_HIGH_RISK_JURISDICTION: 'REVIEW_HIGH_RISK_JURISDICTION';
  readonly ALLOW_BELOW_THRESHOLD: 'ALLOW_BELOW_THRESHOLD';
};
export type SanctionBatchReasonCodeValue = (typeof SanctionBatchReasonCode)[keyof typeof SanctionBatchReasonCode];

export const SanctionBatchFailureCode: {
  readonly INPUT_UNREADABLE: 'INPUT_UNREADABLE';
  readonly INPUT_LIMIT_EXCEEDED: 'INPUT_LIMIT_EXCEEDED';
  readonly NO_VALID_ROWS: 'NO_VALID_ROWS';
  readonly LIST_STALE: 'LIST_STALE';
  readonly PIN_LOST: 'PIN_LOST';
  readonly COVERAGE_PARTIAL: 'COVERAGE_PARTIAL';
  readonly COVERAGE_DEGRADED_RATE: 'COVERAGE_DEGRADED_RATE';
  readonly ERROR_RATE_EXCEEDED: 'ERROR_RATE_EXCEEDED';
  readonly INVARIANT_BROKEN: 'INVARIANT_BROKEN';
  readonly REPORT_LEAK_BLOCKED: 'REPORT_LEAK_BLOCKED';
  readonly INTERNAL: 'INTERNAL';
};
export type SanctionBatchFailureCodeValue = (typeof SanctionBatchFailureCode)[keyof typeof SanctionBatchFailureCode];

export const SanctionBatchInvalidReason: {
  readonly NAME_EMPTY: 'NAME_EMPTY';
  readonly NAME_TOO_LONG: 'NAME_TOO_LONG';
  readonly SUBJECT_TYPE_INVALID: 'SUBJECT_TYPE_INVALID';
  readonly DOB_INVALID: 'DOB_INVALID';
  readonly COUNTRY_INVALID: 'COUNTRY_INVALID';
  readonly TCKN_INVALID: 'TCKN_INVALID';
  readonly VKN_INVALID: 'VKN_INVALID';
  readonly IDENTIFIER_TOO_SHORT: 'IDENTIFIER_TOO_SHORT';
  readonly IDENTIFIER_TYPE_INVALID: 'IDENTIFIER_TYPE_INVALID';
  readonly TOO_MANY_IDENTIFIERS: 'TOO_MANY_IDENTIFIERS';
  readonly CUSTOMER_REFERENCE_TOO_LONG: 'CUSTOMER_REFERENCE_TOO_LONG';
  readonly ROW_UNREADABLE: 'ROW_UNREADABLE';
};
export type SanctionBatchInvalidReasonValue = (typeof SanctionBatchInvalidReason)[keyof typeof SanctionBatchInvalidReason];

export const SanctionBatchPricingSource: {
  readonly PLAN_UNIT_FEE: 'PLAN_UNIT_FEE';
  readonly UNPRICED: 'UNPRICED';
  readonly UNLIMITED: 'UNLIMITED';
  readonly NO_ACCESS: 'NO_ACCESS';
};
export type SanctionBatchPricingSourceValue = (typeof SanctionBatchPricingSource)[keyof typeof SanctionBatchPricingSource];

/** Sanction webhook event types. */
export const SanctionEvents: {
  readonly MATCH_DETECTED: 'screening.match.detected';
  readonly FALSE_POSITIVE_CLEARED: 'screening.false_positive.cleared';
  readonly MONITORING_ALERT_CREATED: 'ongoing_monitoring.alert.created';
  readonly MONITORING_CLEAR: 'ongoing_monitoring.clear';
  readonly BATCH_SCREENING_COMPLETED: 'sanction.batch_screening.completed';
  readonly BATCH_SCREENING_FAILED: 'sanction.batch_screening.failed';
  readonly BATCH_SCREENING_ERASED: 'sanction.batch_screening.erased';
  readonly MONITORING_JURISDICTION_RISK_FOUND: 'sanction.monitoring.jurisdiction_risk_found';
};
export type SanctionEventValue = (typeof SanctionEvents)[keyof typeof SanctionEvents];

/** `data` of `sanction.monitoring.jurisdiction_risk_found`: a monitored subject's country entered the FATF call-for-action list. */
export interface SanctionJurisdictionRiskFoundData {
  monitoredEntityId: string;
  externalCustomerId?: string;
  subjectName: string;
  /** The subject's fields naming the country: `country`, `nationality`, `residenceCountry`, `registrationCountry`. */
  fields: string[];
  /** ISO 3166-1 alpha-2. */
  country: string;
  listCode: SanctionJurisdictionListCodeValue | string;
  listName: string;
  /** The list's own date (the FATF statement), ISO date. */
  listDate: string | null;
  listVersionId: string;
  screeningRequestId: string;
  detectedAt: string;
  caseId: string | null;
  severity?: 'very_low' | 'low' | 'medium' | 'high' | 'critical';
}

export interface SanctionRoute {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
  /** A screening: an answer that is not `status: "success"` throws instead of being read. */
  readonly screening: boolean;
  /** Sends `X-Actor-Id` (required with an API key). */
  readonly actorId?: boolean;
  /** Sends an `Idempotency-Key`. */
  readonly idempotencyKey?: boolean;
  readonly required?: readonly string[];
  readonly optional?: readonly string[];
  /** At least one of these body fields must be present. */
  readonly anyOf?: readonly string[];
  readonly query?: readonly string[];
}
/** API-key sanction routes: method, path, body and query fields. Single source for the PHP SDK and Postman. */
export const SANCTION_ROUTES: Readonly<Record<
  'screenName' | 'screenWallet' | 'screenWebsite' | 'screenAccount' | 'screenTransaction' | 'screenPublicProcurementBan'
  | 'screenAdverseMedia' | 'evaluateBehavioralAlert' | 'listScreeningHistory' | 'registerMonitoring'
  | 'listMonitoringAlerts' | 'listMonitoredEntities' | 'listMonitoringMatches' | 'getDatasetFreshness'
  | 'searchEntities' | 'getEntityProfile' | 'getEntityGraph' | 'getIndirectExposure'
  | 'getOwnershipAggregation' | 'listBlacklistEntries'
  | 'listCatalog' | 'createBatch' | 'createBatchUploadSession' | 'completeBatchUpload' | 'appendBatchRows'
  | 'setBatchColumnMapping' | 'getBatchValidation' | 'getBatchEstimate' | 'submitBatch' | 'cancelBatch'
  | 'listBatches' | 'getBatch' | 'listBatchResults' | 'getBatchResultRow' | 'getBatchReportUrl'
  | 'eraseBatch' | 'getBatchErasureCertificate',
  SanctionRoute
>>;

/**
 * True only when the screening found nothing and, when it reports coverage,
 * `coverageStatus` is `COMPLETE`. `PARTIAL`, `DEGRADED` or a `null` coverage is
 * never clear.
 */
export function isClearScreening(result: object | null | undefined): boolean;

/** Fields shared by the screenings that read the active list publication. */
export interface SanctionPublicationEvidence {
  /** `null` on a replay of a screening made before list publications. */
  publicationId: string | null;
  publicationRevision: number | null;
  coverageStatus: SanctionCoverageStatusValue | null;
  /** Id of the screening's immutable evidence record. */
  evidenceRef: string | null;
}

export interface SanctionIdentifierInput {
  /** e.g. `passport`, `national_id`, `tax_id`, `mersis_no`. */
  type: string;
  value: string;
}

export interface SanctionScreenNameRequest {
  name: string;
  subjectType?: SanctionSubjectTypeValue;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  /** ISO-8601 date. */
  dateOfBirth?: string;
  identifiers?: SanctionIdentifierInput[];
  /** Narrows the screening; omitted means every risk domain. */
  riskDomains?: SanctionRiskDomainValue[];
  mode?: SanctionScreenModeValue;
  /** Minimum match score, 0–1 (a value above 1 is read as a percentage). */
  threshold?: number;
  customerReference?: string;
  /** Country risk only, ISO 3166-1 alpha-2: a person's nationality. */
  nationality?: string;
  /** Country risk only, ISO 3166-1 alpha-2: a person's country of residence. */
  residenceCountry?: string;
  /** Country risk only, ISO 3166-1 alpha-2: an organization's country of registration. */
  registrationCountry?: string;
}

export interface SanctionListing {
  subList: string;
  label: string;
  program: string;
  reference: string;
  listedOn: string;
}

/** One list a (merged) match appears on. */
export interface SanctionMatchList {
  datasetCode: string;
  displayName: string;
  datasetKind: string;
  /** The list version the screening read. */
  datasetVersionId: string;
  subLists: string[];
  programs: string[];
  /** Records of this list merged into the match. */
  entityIds: string[];
  listings: SanctionListing[];
}

export interface SanctionMatch {
  hitId: string;
  entityId: string;
  matchedName: string;
  /** 0–1. */
  score: number;
  hitType: SanctionHitTypeValue | string;
  listCode: string;
  /** The list of the match's representative record; `lists` has all of them. */
  sourceListName: string;
  recordType: string;
  riskDomains: string[];
  reason: string;
  explanationJson: string;
  explanation: unknown;
  lists: SanctionMatchList[];
}

/** One of the subject's countries compared with the country risk lists. */
export interface SanctionJurisdictionRiskCountry {
  /** The request field that named it: `country`, `nationality`, `residenceCountry` or `registrationCountry`. */
  field: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
}

/** A subject's country on a country risk list (the same country in two fields is two matches). */
export interface SanctionJurisdictionRiskMatch {
  field: string;
  country: string;
  listCode: SanctionJurisdictionListCodeValue | string;
  listName: string;
  effect: Exclude<SanctionJurisdictionRiskEffectValue, 'NONE'> | string;
  subLists: string[];
  listVersionId: string;
  /** The list's own date (FATF statement, EU consolidation), ISO date. */
  listDate: string;
}

/** A country risk list the screening read. */
export interface SanctionJurisdictionRiskList {
  listCode: SanctionJurisdictionListCodeValue | string;
  listName: string;
  authorityName: string;
  effect: Exclude<SanctionJurisdictionRiskEffectValue, 'NONE'> | string;
  /** Empty: the list had no served version; nothing was compared with it. */
  listVersionId: string;
  listDate: string;
  validatedAt: string;
  countryCount: number;
}

/** Country risk assessment of a name screening (`jurisdiction-risk/1`). */
export interface SanctionJurisdictionRisk {
  ruleVersion: string;
  status: SanctionJurisdictionRiskStatusValue | string;
  subjectCountries: SanctionJurisdictionRiskCountry[];
  matches: SanctionJurisdictionRiskMatch[];
  lists: SanctionJurisdictionRiskList[];
  /** The strongest match's effect; `NONE` without a match. */
  effect: SanctionJurisdictionRiskEffectValue | string;
  /** True when the country turned an `allow` into a `review` (`REVIEW_HIGH_RISK_JURISDICTION`). */
  decisionRaised: boolean;
}

export interface SanctionScreenNameResult extends SanctionPublicationEvidence {
  latencyMs: number;
  /** The screening's id (history, report). The envelope's `requestId` is the HTTP request's. */
  screeningRequestId: string | null;
  screenedRiskDomains: string[];
  uncoveredRiskDomains: string[];
  matches: SanctionMatch[];
  /** Which vintage of data was screened; empty when the manifest could not be produced. */
  datasetFreshnessJson: string;
  /** `allow` | `review` | `block`; empty on older replays. */
  decision?: string;
  /** e.g. `REVIEW_HIGH_RISK_JURISDICTION` when only the country made the screening a review. */
  decisionReasonCode?: string;
  coverageReasons?: Array<SanctionCoverageReasonValue | string>;
  /** `null` on screenings made before the country risk lists and on older replays. */
  jurisdictionRisk?: SanctionJurisdictionRisk | null;
}

export interface SanctionScreenWalletRequest {
  walletAddress: string;
  chain?: string;
  mode?: SanctionWalletScreenModeValue;
  customerReference?: string;
}

/** A listed party in the active publication that holds the address. */
export interface SanctionWalletPublicationHit {
  hitId: string;
  entityId: string;
  entityName: string;
  entityType: string;
  hitType: string;
  /** 100 for the sanctions domain, 90 for any other. */
  score: number;
  riskCategory: string;
  riskDomains: string[];
  sourceListName: string;
  lists: SanctionMatchList[];
  entityIds: string[];
  listedAddress: string;
  listedChains: string[];
  caseRule: 'EVM_HEX' | 'BECH32' | 'CASHADDR' | 'CASE_SENSITIVE' | string;
}

/** Your own wallet list, exposure records and crypto intelligence; never list-publication hits. */
export interface SanctionWalletHit {
  hitId: string;
  hitType: string;
  riskCategory: string;
  score: number;
  hopDistance: number;
  taintPercentage: number;
  explanationJson: string;
  explanation: unknown;
}

export interface SanctionScreenWalletResult extends SanctionPublicationEvidence {
  address: string;
  chain: string;
  isSanctioned: boolean;
  riskScore: number;
  riskLevel: string;
  latencyMs: number;
  publicationHits: SanctionWalletPublicationHit[];
  hits: SanctionWalletHit[];
}

/** Options of the name, wallet, website, account, transaction and public procurement ban screenings. */
export interface SanctionScreeningOptions {
  /** Sent as `Idempotency-Key`: 8–120 printable ASCII characters without spaces. Nothing is sent without it. */
  idempotencyKey?: string;
}

export interface SanctionScreenWebsiteRequest {
  /** A URL or a host, at most 2048 characters. */
  website: string;
  customerReference?: string;
}

/** A listed party whose website is the screened one, with every list it is on. */
export interface SanctionWebsitePublicationHit {
  hitId: string;
  entityId: string;
  entityName: string;
  entityType: string;
  hitType: string;
  matchType: SanctionWebsiteMatchTypeValue | string;
  /** 100 for `EXACT_HOST`, 80 for `PARENT_DOMAIN`. */
  score: number;
  riskCategory: string;
  riskDomains: string[];
  lists: SanctionMatchList[];
  entityIds: string[];
  sourceListName: string;
  /** The listed host the screened one matched. */
  listedDomain: string;
}

export interface SanctionScreenWebsiteResult extends SanctionPublicationEvidence {
  /** The screening's id. The envelope's `requestId` is the HTTP request's. */
  screeningRequestId: string | null;
  /** The website as sent. */
  website: string;
  /** The compared host, in canonical form. */
  domain: string;
  matched: boolean;
  riskScore: number;
  /** `review` | `allow`; a website never blocks. */
  decision: 'review' | 'allow' | string;
  hits: SanctionWebsitePublicationHit[];
  latencyMs: number;
}

export interface SanctionScreenAccountRequest {
  accountValue: string;
  /** `iban`, `local_account`, `emoney_wallet`, `fast_alias`. */
  accountScheme: string;
  providerCode?: string;
  productChannel?: string;
  customerReference?: string;
}

export interface SanctionScreenAccountResult {
  normalizedValue: string;
  accountScheme: string;
  isSanctioned: boolean;
  isBlacklisted: boolean;
  riskScore: number;
  riskLevel: string;
  latencyMs: number;
  hits: Array<{ accountId: string; hitType: string; riskScore: number; labelsJson: string; labels: unknown; blacklistReason: string; fraudReportCount: number }>;
}

export interface SanctionTransactionParty {
  name: string;
  role?: string;
  subjectType?: SanctionSubjectTypeValue;
  countryCode?: string;
  customerId?: string;
  dateOfBirth?: string;
  nationalId?: string;
}

export interface SanctionTransactionAccount {
  /** `iban`, `local_account`, `emoney_wallet`, `crypto_wallet`. */
  accountType: string;
  value: string;
  role?: string;
  providerCode?: string;
  chain?: string;
}

/** At least one party or account. */
export interface SanctionScreenTransactionRequest {
  transactionType?: string;
  direction?: string;
  amount?: string;
  currency?: string;
  channel?: string;
  occurredAt?: string;
  parties?: SanctionTransactionParty[];
  accounts?: SanctionTransactionAccount[];
  metadataJson?: string;
}

export interface SanctionScreenTransactionResult {
  decision: string;
  riskScore: number;
  action: string;
  resultsJson: string;
  /** Per-party evidence, coverage and list detail. */
  results: unknown;
  explanations: string[];
  caseRequired: boolean;
  latencyMs: number;
  publicationId: string;
  publicationRevision: number;
  /** The weakest coverage among the parties; empty when no party was screened. */
  coverageStatus: SanctionCoverageStatusValue | '';
}

/** At least one of `entityName`, `tckn`, `vkn`. */
export interface SanctionScreenProcurementBanRequest {
  entityName?: string;
  tckn?: string;
  vkn?: string;
  entityType?: string;
  onlyActive?: boolean;
  limit?: number;
  customerReference?: string;
  productChannel?: string;
}

export interface SanctionProcurementBanHit {
  hitId: string;
  hitType: string;
  eventId: string;
  entityType: string;
  entityName: string;
  decisionType: string;
  decisionNumber: string;
  banScope: string;
  banReason: string;
  banStartDate: string;
  banEndDate: string;
  activeBan: boolean;
  /** `tckn` | `vkn` | `identifier` | `normalized_name` | `name_fuzzy`. */
  matchBasis: string;
  riskScore: number;
  sourceListName: string;
  lists: SanctionMatchList[];
  entityIds: string[];
}

export interface SanctionScreenProcurementBanResult extends SanctionPublicationEvidence {
  matched: boolean;
  riskScore: number;
  decision: string;
  latencyMs: number;
  hits: SanctionProcurementBanHit[];
  screenedRiskDomains: string[];
  /** The debarment lists the screening read. */
  searchedLists: Array<{ datasetCode: string; displayName: string; datasetVersionId: string }>;
  /** Sources expected but absent from the publication (e.g. `TR_PUBLIC_PROCUREMENT_BAN`, `NOT_PUBLISHED`). */
  uncoveredSources: Array<{ datasetCode: string; displayName: string; reason: string }>;
}

export interface SanctionScreenAdverseMediaRequest {
  entityName?: string;
  entityType?: string;
  tckn?: string;
  vkn?: string;
  countryCode?: string;
  limit?: number;
  onlyActive?: boolean;
  customerReference?: string;
  productChannel?: string;
}

export interface SanctionBehavioralAlertRequest {
  subjectReference?: string;
  customerReference?: string;
  productChannel?: string;
  velocityScore?: number;
  unusualPattern?: boolean;
  countryRiskLevel?: string;
  metadataJson?: string;
}

export interface SanctionRegisterMonitoringRequest {
  externalCustomerId: string;
  subjectType?: SanctionSubjectTypeValue;
  /** Sent as `profileJson`. */
  profile?: Record<string, unknown>;
  profileJson?: string;
  frequency?: string;
  riskDomainScope?: SanctionRiskDomainValue[];
}

export interface SanctionPageFilters {
  limit?: number;
  /** Opaque; pass `nextCursor` back verbatim. */
  cursor?: string;
}

export interface SanctionPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Only when the gateway counted (`includeTotal: true`, deny list). */
  totalCount: number | null;
  raw: JsonObject;
}

export interface SanctionScreeningHistoryItem {
  runId: string;
  screeningType: string;
  subject: string;
  status: string;
  decision: string;
  hits: number;
  duration: string;
  createdAt: string;
  source: string;
  summary: string;
  tags: string[];
  timeline: string[];
  requestPayloadJson: string;
  resultJson: string;
}

// ── Bulk screening ──

/** `X-Actor-Id` of a bulk screening write: the person in your organization acting (1–64 chars of letters, digits and `. _ @ + -`). */
export interface SanctionBatchActorOptions {
  actorId: string;
}

export interface SanctionBatchListScope {
  riskDomain?: string;
  listIds?: string[];
  excludeListIds?: string[];
}

export interface SanctionBatchHeadlineGroup {
  id: string;
  labelTr?: string;
  labelEn?: string;
  listIds: string[];
}

export interface SanctionCreateBatchRequest {
  /** At most 120 characters. */
  name: string;
  /** 1–90 days; default 30. */
  retentionDays?: number;
  defaultSubjectType?: SanctionSubjectTypeValue;
  /** `{ riskDomain: 'sanctions' }` or `{ listIds }`, with `excludeListIds`. */
  listScope?: SanctionBatchListScope;
  headlineGroups?: SanctionBatchHeadlineGroup[];
}

export interface SanctionCatalogList {
  listId: string;
  listName: string;
  authority: string;
  country: string;
  riskDomain: string;
  defaultGroup: string;
  inDefaultScope: boolean;
}

export interface SanctionBatchCounts {
  rowCount: number;
  validRowCount: number;
  invalidRowCount: number;
  screenedCount: number;
  blockCount: number;
  reviewCount: number;
  allowCount: number;
  errorCount: number;
  headlineHitRowCount: number;
  otherHitRowCount: number;
  linkedHitCount: number;
  outOfScopeHitCount: number;
}

export interface SanctionBatchScopeList {
  listId: string;
  listName: string;
  authority: string;
  country: string;
  group: string;
  versionLabel: string;
  listDate: string;
  ageDays: number;
}

export interface SanctionBatch {
  batchId: string;
  name: string;
  status: SanctionBatchStatusValue;
  failureCode: SanctionBatchFailureCodeValue | '' | null;
  counts: SanctionBatchCounts;
  progressPercent: number;
  listScope: SanctionBatchListScope;
  headlineGroups: SanctionBatchHeadlineGroup[];
  scope: SanctionBatchScopeList[];
  scopeHash: string;
  profileHash: string;
  profileVersion: string;
  retentionDays: number;
  expiresAt: string;
  estimateRows: number;
  /** Integer string in minor units. */
  estimateAmountMinor: string;
  currency: string;
  createdAt: string;
  submittedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  availableReports: SanctionBatchReportFormatValue[];
  inputSha256: string;
  resultsSha256: string;
  inputSource: 'FILE' | 'API';
  inputColumns: string[];
}

export interface SanctionBatchRowInput {
  name: string;
  /** Omitted: the job's `defaultSubjectType`. */
  subjectType?: SanctionSubjectTypeValue;
  dateOfBirth?: string;
  country?: string;
  identifiers?: SanctionIdentifierInput[];
  customerReference?: string;
  /** Country risk only, ISO 3166-1 alpha-2 (a person). */
  nationality?: string;
  /** Country risk only, ISO 3166-1 alpha-2 (a person). */
  residenceCountry?: string;
  /** Country risk only, ISO 3166-1 alpha-2 (an organization). */
  registrationCountry?: string;
}

export interface SanctionBatchUploadPart {
  partNo: number;
  /** Signed storage URL: PUT exactly `bytes` bytes, without the access token. */
  url: string;
  bytes: number;
  expiresAt: string;
}

export interface SanctionBatchUploadSession {
  uploadId: string;
  partSize: number;
  expiresAt: string;
  parts: SanctionBatchUploadPart[];
}

export interface SanctionBatchUploadResult {
  batch: SanctionBatch;
  columns: string[];
  suggestedMapping: Record<string, string>;
  unmappedColumns: string[];
  warnings: string[];
}

export interface SanctionBatchValidation {
  status: SanctionBatchStatusValue;
  counts: SanctionBatchCounts;
  invalidByReason: Partial<Record<SanctionBatchInvalidReasonValue, number>>;
  /** At most 100; never a value. */
  samples: Array<{ rowNo: number; reason: SanctionBatchInvalidReasonValue }>;
}

export interface SanctionBatchEstimate {
  estimateRows: number;
  /** Integer string in minor units; pass it to `submitBatch()`. */
  estimateAmountMinor: string;
  unitFeeMinor: string | null;
  currency: string;
  pricingSource: SanctionBatchPricingSourceValue;
}

export interface SanctionBatchHitList {
  listId: string;
  listName: string;
  authority: string;
  basis: 'DIRECT' | 'LINKED';
  linkReason: 'IDENTIFIER' | 'CROSS_REFERENCE' | 'NAME_DOB' | '';
  programs: string[];
  subLists: string[];
  listingRef: string;
  listedOn: string;
}

export interface SanctionBatchHit {
  tier: SanctionBatchTierValue;
  groups: string[];
  decision: SanctionBatchDecisionValue;
  reasonCode: SanctionBatchReasonCodeValue;
  score: number;
  hitType: SanctionHitTypeValue | string;
  matchedName: string;
  entityType: string;
  lists: SanctionBatchHitList[];
  confirmations: { identifier: boolean; exactName: boolean; dateOfBirth: boolean; nationality: boolean };
}

export interface SanctionBatchResultRow {
  rowNo: number;
  customerReference: string;
  status: SanctionBatchRowStatusValue;
  invalidReason: SanctionBatchInvalidReasonValue | '';
  decision: SanctionBatchDecisionValue | '';
  reasonCode: SanctionBatchReasonCodeValue | '';
  decisionLabel: string;
  tier: SanctionBatchTierValue | '';
  groups: string[];
  hitCount: number;
  /** Empty in `listBatchResults()`; filled by `getBatchResultRow()`. */
  hits: SanctionBatchHit[];
  /**
   * The row subject's countries on the country risk lists. Only in `getBatchResultRow()` (not in
   * `listBatchResults()`); absent on rows screened before the rule.
   */
  jurisdictionRisk?: SanctionBatchJurisdictionMatch[];
}

/** One of a bulk row's countries on a country risk list. */
export interface SanctionBatchJurisdictionMatch {
  /** `country`, `nationality`, `residenceCountry` or `registrationCountry`; empty on rows screened before the field was recorded. */
  field: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  listCode: SanctionJurisdictionListCodeValue | string;
  listName: string;
  /** `REVIEW`: the row is a review on its own; `INFO`: shown, decides nothing. */
  effect: 'REVIEW' | 'INFO' | string;
  listDate: string | null;
}

export interface SanctionBatchResultFilters extends SanctionPageFilters {
  decision?: SanctionBatchDecisionValue | SanctionBatchDecisionValue[];
  tier?: SanctionBatchTierValue;
  /** A headline group id. */
  group?: string;
  listId?: string;
  basis?: 'LINKED';
  customerReference?: string;
  status?: SanctionBatchRowStatusValue | SanctionBatchRowStatusValue[];
}

export interface SanctionBatchReportUrl {
  /** Signed GET URL, valid for 300 seconds. */
  url: string;
  expiresAt: string;
  sha256: string;
  bytes: number;
  fileName: string;
}

export interface SanctionBatchErasureCertificate extends JsonObject {
  batchId: string;
  erasedAt: string;
  pdfUrl?: string;
}

/** The file of `uploadBatchFile()`: a path, the bytes, or a readable stream. */
export interface SanctionBatchFileUpload {
  file: string | Uint8Array | ArrayBuffer | AsyncIterable<Uint8Array | string>;
  /** Defaults to the path's base name; must end in `.csv` or `.xlsx`. */
  fileName?: string;
  /** Defaults from the extension. */
  contentType?: string;
}

/**
 * Sanctions screening — `client.sanction`. Calls carry the access token of your
 * API key; the key needs `SANCTION_SERVICE` and `sanction:view_results`. A
 * screening that cannot run throws (503 `ServiceUnavailableError`). Bulk
 * screening needs `sanction:batch_screen` (writes, with `actorId`) or
 * `sanction:batch_view` (reads).
 */
export class SanctionClient {
  constructor(api: ApiClient);
  screenName(request: SanctionScreenNameRequest, options?: SanctionScreeningOptions): Promise<SanctionScreenNameResult>;
  screenWallet(request: SanctionScreenWalletRequest, options?: SanctionScreeningOptions): Promise<SanctionScreenWalletResult>;
  screenWebsite(request: SanctionScreenWebsiteRequest, options?: SanctionScreeningOptions): Promise<SanctionScreenWebsiteResult>;
  screenAccount(request: SanctionScreenAccountRequest, options?: SanctionScreeningOptions): Promise<SanctionScreenAccountResult>;
  screenTransaction(request: SanctionScreenTransactionRequest, options?: SanctionScreeningOptions): Promise<SanctionScreenTransactionResult>;
  screenPublicProcurementBan(request: SanctionScreenProcurementBanRequest, options?: SanctionScreeningOptions): Promise<SanctionScreenProcurementBanResult>;
  screenAdverseMedia(request: SanctionScreenAdverseMediaRequest): Promise<JsonObject>;
  evaluateBehavioralAlert(request: SanctionBehavioralAlertRequest): Promise<JsonObject>;
  listScreeningHistory(filters?: SanctionPageFilters): Promise<SanctionPage<SanctionScreeningHistoryItem>>;
  iterateScreeningHistory(filters?: SanctionPageFilters): AsyncGenerator<SanctionScreeningHistoryItem, void, void>;
  registerMonitoring(request: SanctionRegisterMonitoringRequest): Promise<{ monitoredEntityId: string }>;
  listMonitoringAlerts(filters?: SanctionPageFilters & { status?: string; includeTotal?: boolean }): Promise<SanctionPage<JsonObject>>;
  iterateMonitoringAlerts(filters?: SanctionPageFilters & { status?: string }): AsyncGenerator<JsonObject, void, void>;
  listMonitoredEntities(filters?: SanctionPageFilters & { activeOnly?: boolean; includeTotal?: boolean }): Promise<SanctionPage<JsonObject>>;
  iterateMonitoredEntities(filters?: SanctionPageFilters & { activeOnly?: boolean }): AsyncGenerator<JsonObject, void, void>;
  listMonitoringMatches(filters?: SanctionPageFilters & { status?: string }): Promise<SanctionPage<JsonObject>>;
  iterateMonitoringMatches(filters?: SanctionPageFilters & { status?: string }): AsyncGenerator<JsonObject, void, void>;
  getDatasetFreshness(): Promise<{ manifest: unknown }>;
  searchEntities(filters: { q: string; limit?: number }): Promise<{ items: JsonObject[] } & JsonObject>;
  getEntityProfile(entityId: string, options?: { screeningRequestId?: string }): Promise<JsonObject>;
  getEntityGraph(entityId: string, options?: { depth?: number }): Promise<{ nodes: JsonObject[]; edges: JsonObject[] } & JsonObject>;
  getIndirectExposure(entityId: string, options?: { maxDepth?: number; entityIds?: string[] | string }): Promise<JsonObject>;
  getOwnershipAggregation(entityId: string, options?: { depth?: number; entityIds?: string[] | string }): Promise<{ paths: JsonObject[] } & JsonObject>;
  listBlacklistEntries(filters?: SanctionPageFilters): Promise<SanctionPage<JsonObject>>;
  iterateBlacklistEntries(filters?: SanctionPageFilters): AsyncGenerator<JsonObject, void, void>;
  listCatalog(filters?: { riskDomain?: string }): Promise<{ lists: SanctionCatalogList[] }>;
  createBatch(request: SanctionCreateBatchRequest, options: SanctionBatchActorOptions & { idempotencyKey?: string }): Promise<{ batch: SanctionBatch }>;
  appendBatchRows(batchId: string, chunk: { chunkNo: number; rows: SanctionBatchRowInput[] }, options: SanctionBatchActorOptions): Promise<{ accepted: number; rowCount: number }>;
  createBatchUploadSession(batchId: string, file: { fileName: string; contentType: string; bytes: number; sha256: string }, options: SanctionBatchActorOptions): Promise<SanctionBatchUploadSession>;
  completeBatchUpload(batchId: string, upload: { uploadId: string; parts: Array<{ partNo: number; etag: string }> }, options: SanctionBatchActorOptions): Promise<SanctionBatchUploadResult>;
  uploadBatchFile(batchId: string, upload: SanctionBatchFileUpload, options: SanctionBatchActorOptions): Promise<SanctionBatchUploadResult>;
  setBatchColumnMapping(batchId: string, mapping: { mapping: Record<string, SanctionBatchMappingFieldValue>; defaultSubjectType?: SanctionSubjectTypeValue }, options: SanctionBatchActorOptions): Promise<{ batch: SanctionBatch }>;
  getBatchValidation(batchId: string): Promise<SanctionBatchValidation>;
  getBatchEstimate(batchId: string): Promise<SanctionBatchEstimate>;
  submitBatch(batchId: string, estimate: { estimateAmountMinor: string }, options: SanctionBatchActorOptions): Promise<{ batch: SanctionBatch }>;
  cancelBatch(batchId: string, request: { reason?: string }, options: SanctionBatchActorOptions): Promise<{ batch: SanctionBatch; note: string }>;
  listBatches(filters?: SanctionPageFilters & { status?: SanctionBatchStatusValue | SanctionBatchStatusValue[] }): Promise<SanctionPage<SanctionBatch>>;
  iterateBatches(filters?: SanctionPageFilters & { status?: SanctionBatchStatusValue | SanctionBatchStatusValue[] }): AsyncGenerator<SanctionBatch, void, void>;
  getBatch(batchId: string): Promise<{ batch: SanctionBatch }>;
  listBatchResults(batchId: string, filters?: SanctionBatchResultFilters): Promise<SanctionPage<SanctionBatchResultRow>>;
  iterateBatchResults(batchId: string, filters?: SanctionBatchResultFilters): AsyncGenerator<SanctionBatchResultRow, void, void>;
  getBatchResultRow(batchId: string, rowNo: number): Promise<{ row: SanctionBatchResultRow }>;
  getBatchReportUrl(batchId: string, format: SanctionBatchReportFormatValue, options?: { lang?: 'tr' | 'en' }): Promise<SanctionBatchReportUrl>;
  eraseBatch(batchId: string, request: { reason?: string }, options: SanctionBatchActorOptions): Promise<{ certificate: SanctionBatchErasureCertificate }>;
  getBatchErasureCertificate(batchId: string): Promise<{ certificate: SanctionBatchErasureCertificate }>;
}

// ─────────────────────────────── Insurance ───────────────────────────────

export const InsurancePremiumCollectedBy: { readonly MERCHANT: 'MERCHANT'; readonly PROVIDER: 'PROVIDER' };
export type InsurancePremiumCollectedByValue = (typeof InsurancePremiumCollectedBy)[keyof typeof InsurancePremiumCollectedBy];

export const InsuranceQuoteStatus: {
  readonly REQUESTED: 'REQUESTED';
  readonly QUOTED: 'QUOTED';
  readonly EXPIRED: 'EXPIRED';
  readonly REJECTED: 'REJECTED';
  readonly ERROR: 'ERROR';
};
export type InsuranceQuoteStatusValue = (typeof InsuranceQuoteStatus)[keyof typeof InsuranceQuoteStatus];

/** Overall order status, derived from the four axes on every read (not stored). */
export const InsuranceOrderStatus: {
  readonly CREATED: 'CREATED';
  readonly PROCESSING: 'PROCESSING';
  readonly ACTION_REQUIRED: 'ACTION_REQUIRED';
  readonly PARTIALLY_ACTIVE: 'PARTIALLY_ACTIVE';
  readonly ACTIVE: 'ACTIVE';
  readonly FAILED: 'FAILED';
  readonly CANCELLED: 'CANCELLED';
  readonly REFUNDED: 'REFUNDED';
};
export type InsuranceOrderStatusValue = (typeof InsuranceOrderStatus)[keyof typeof InsuranceOrderStatus];

export const InsuranceCollectionStatus: {
  readonly NOT_STARTED: 'NOT_STARTED';
  readonly PENDING: 'PENDING';
  readonly ACTION_REQUIRED: 'ACTION_REQUIRED';
  readonly COLLECTED: 'COLLECTED';
  readonly FAILED: 'FAILED';
  readonly UNKNOWN: 'UNKNOWN';
};
export type InsuranceCollectionStatusValue = (typeof InsuranceCollectionStatus)[keyof typeof InsuranceCollectionStatus];

export const InsurancePolicyStatus: {
  readonly NOT_REQUESTED: 'NOT_REQUESTED';
  readonly PENDING: 'PENDING';
  readonly PARTIALLY_ISSUED: 'PARTIALLY_ISSUED';
  readonly ISSUED: 'ISSUED';
  readonly FAILED_RETRYABLE: 'FAILED_RETRYABLE';
  readonly FAILED_FINAL: 'FAILED_FINAL';
  readonly UNKNOWN: 'UNKNOWN';
  readonly CANCEL_PENDING: 'CANCEL_PENDING';
  readonly CANCELLED: 'CANCELLED';
};
export type InsurancePolicyStatusValue = (typeof InsurancePolicyStatus)[keyof typeof InsurancePolicyStatus];

export const InsuranceRefundStatus: {
  readonly NONE: 'NONE';
  readonly REQUIRED: 'REQUIRED';
  readonly PENDING: 'PENDING';
  readonly REFUNDED: 'REFUNDED';
  readonly FAILED: 'FAILED';
};
export type InsuranceRefundStatusValue = (typeof InsuranceRefundStatus)[keyof typeof InsuranceRefundStatus];

export const InsuranceDocumentStatus: {
  readonly NOT_AVAILABLE: 'NOT_AVAILABLE';
  readonly PENDING: 'PENDING';
  readonly AVAILABLE: 'AVAILABLE';
  readonly FAILED: 'FAILED';
};
export type InsuranceDocumentStatusValue = (typeof InsuranceDocumentStatus)[keyof typeof InsuranceDocumentStatus];

export const InsurancePaymentMode: {
  readonly LUNIXI_PAYMENT: 'LUNIXI_PAYMENT';
  readonly EXTERNAL_PAYMENT: 'EXTERNAL_PAYMENT';
  readonly NO_PAYMENT: 'NO_PAYMENT';
};
export type InsurancePaymentModeValue = (typeof InsurancePaymentMode)[keyof typeof InsurancePaymentMode];

export const InsuranceOrderSurface: {
  readonly MERCHANT_API: 'MERCHANT_API';
  readonly CHECKOUT_FORM: 'CHECKOUT_FORM';
  readonly PANEL: 'PANEL';
};
export type InsuranceOrderSurfaceValue = (typeof InsuranceOrderSurface)[keyof typeof InsuranceOrderSurface];

/** DISTRICT, DEVICE_MODEL, VEHICLE_MODEL, BANK_BRANCH and PET_BREED need `parentCode`; COUNTRY, CITY and BANK take none. */
export const InsuranceReferenceKind: {
  readonly COUNTRY: 'COUNTRY';
  readonly CITY: 'CITY';
  readonly DISTRICT: 'DISTRICT';
  readonly DEVICE_BRAND: 'DEVICE_BRAND';
  readonly DEVICE_MODEL: 'DEVICE_MODEL';
  readonly VEHICLE_BRAND: 'VEHICLE_BRAND';
  readonly VEHICLE_MODEL: 'VEHICLE_MODEL';
  readonly VEHICLE_TYPE: 'VEHICLE_TYPE';
  readonly PRODUCT_CATEGORY: 'PRODUCT_CATEGORY';
  readonly VEHICLE_USAGE: 'VEHICLE_USAGE';
  readonly LIABILITY_LIMIT: 'LIABILITY_LIMIT';
  readonly OCCUPATION: 'OCCUPATION';
  readonly PET_BREED: 'PET_BREED';
  readonly DWELLING_TYPE: 'DWELLING_TYPE';
  readonly DWELLING_FLOOR: 'DWELLING_FLOOR';
  readonly BANK: 'BANK';
  readonly BANK_BRANCH: 'BANK_BRANCH';
  readonly FINANCE_INSTITUTION: 'FINANCE_INSTITUTION';
  readonly MEDICAL_PROCEDURE_COVER: 'MEDICAL_PROCEDURE_COVER';
};
export type InsuranceReferenceKindValue = (typeof InsuranceReferenceKind)[keyof typeof InsuranceReferenceKind];

/**
 * Status of a lead: what Lunixi knows about sending it to the provider.
 * `UNKNOWN` is final (the lead is not sent again); `FAILED` carries `errorCode`.
 */
export const InsuranceLeadStatus: {
  readonly PENDING: 'PENDING';
  readonly SUBMITTED: 'SUBMITTED';
  readonly UNKNOWN: 'UNKNOWN';
  readonly FAILED: 'FAILED';
};
export type InsuranceLeadStatusValue = (typeof InsuranceLeadStatus)[keyof typeof InsuranceLeadStatus];

/** Insurance webhook event types deliverable to a merchant endpoint. */
export const InsuranceEvents: {
  readonly POLICY_ISSUED: 'insurance.policy.issued';
  readonly POLICY_FAILED: 'insurance.policy.failed';
  readonly REFUND_REQUIRED: 'insurance.refund.required';
  readonly POLICY_DOCUMENT_READY: 'insurance.policy.document_ready';
  readonly POLICY_CANCELLED: 'insurance.policy.cancelled';
  readonly REFUND_COMPLETED: 'insurance.refund.completed';
  /** A lead was received by the provider; `data` is `InsuranceLeadWebhookData`. */
  readonly LEAD_SUBMITTED: 'insurance.lead.submitted';
};
export type InsuranceEventType = (typeof InsuranceEvents)[keyof typeof InsuranceEvents];
/** The events about an order; their `data` is `InsuranceWebhookData`. */
export type InsuranceOrderEventType = Exclude<InsuranceEventType, 'insurance.lead.submitted'>;
/** The events about a lead; their `data` is `InsuranceLeadWebhookData`. */
export type InsuranceLeadEventType = Extract<InsuranceEventType, 'insurance.lead.submitted'>;
export const INSURANCE_EVENT_TYPES: readonly InsuranceEventType[];
/** Subscription pattern covering every insurance event. */
export const INSURANCE_EVENT_PATTERN: 'insurance.*';

/** Top-level fields `createQuote()` accepts; any other is refused before sending. */
export const INSURANCE_QUOTE_FIELDS: readonly string[];
/** Top-level fields `createLead()` accepts; any other is refused before sending. */
export const INSURANCE_LEAD_FIELDS: readonly string[];

/** Query filters each read accepts; any other is refused before sending. */
export const INSURANCE_FILTERS: {
  readonly listProducts: readonly string[];
  readonly listReferenceValues: readonly string[];
  readonly listOrders: readonly string[];
  readonly getReconciliationSummary: readonly string[];
  readonly listReconciliationOrders: readonly string[];
  readonly exportReconciliation: readonly string[];
  readonly listLeads: readonly string[];
};

/** Text per language code, e.g. `{ tr: '…', en: '…' }`. */
export type InsuranceLocalizedText = Record<string, string>;

/** The provider connection behind a quote, an order or a policy. Informational; `code` is Lunixi's catalogue code. */
export interface InsuranceProvider {
  code: string;
  name: string;
  logoUrl: string | null;
  connectionId: string;
}

/** The insurance company behind a quote option, apart from the provider that brokers it (`provider`). */
export interface InsuranceUnderwriter {
  /** Lunixi code of the company; the same company from two providers has the same code. */
  code: string;
  name: string;
  logoUrl: string | null;
  /** The company's own information text to show the buyer, if any. */
  disclosureText: string | null;
}

/** Stage at which a field becomes required. */
export type InsuranceFieldStage = 'QUOTE' | 'POLICY';

/** A field required by only some insurance companies, or earlier than the type itself requires it. */
export interface InsuranceFieldRequirement {
  /** `null` when the requirement has no company code. */
  underwriterCode: string | null;
  stage: InsuranceFieldStage;
}

/** An insurance type offered for basket items, or sold without one (`basketItemIds` empty). */
export interface InsuranceProduct {
  /** Lunixi insurance type code, e.g. `TICKET_CANCELLATION`. */
  insuranceType: string;
  /** Name of the type's object in the quote body, e.g. `tickets`. */
  typeObject: string;
  schemaVersion: number;
  /** Basket item ids the type covers. */
  basketItemIds: string[];
  title: InsuranceLocalizedText;
  description: InsuranceLocalizedText;
  /**
   * Field definitions of the type: the live list of what the quote request
   * needs, for every insurance company open to you. A definition may carry
   * `requiredAt` (`InsuranceFieldStage`, required by all of them) and
   * `requiredBy` (`InsuranceFieldRequirement[]`, required only by some or
   * earlier); a company whose required field is missing is left out of the
   * quote (`InsuranceQuoteSet.excludedOptions`).
   */
  fields: JsonObject[];
  /**
   * Values taken from the items' `insuranceContext`, in the shape of the quote
   * body (e.g. `{ tickets: [{ basketItemId, transportMode, departureAt }] }`);
   * no personal data. A field also sent in `insuranceData` is in
   * `providedFields` instead. `{}` when there is nothing to prefill.
   */
  prefill: JsonObject;
  /**
   * The fields sent in the items' `insuranceData`, by path in the quote body
   * (e.g. `insured[0].identityNumber`, `tickets[0].pnr`), each with its value
   * masked; a personal value is never returned in clear. `[]` when none.
   */
  providedFields: InsuranceProvidedField[];
  /**
   * `true` when the prefilled and provided fields together meet what the quote
   * needs, for at least one insurance company open to you: a quote with
   * `paymentIntentId` and no type fields can be priced. The Checkout Form then
   * prices the insurance on its own when it opens.
   */
  quoteReady: boolean;
  /** `insuranceData` that could not be used (not stored, the buyer is asked for it). `[]` when none. */
  insuranceDataIssues: InsuranceDataIssue[];
}

/** A field sent in a basket item's `insuranceData` (`InsuranceProduct.providedFields`). */
export interface InsuranceProvidedField {
  /** Path in the quote body, e.g. `insured[0].birthDate`. */
  path: string;
  /** The value, masked (a personal value is never in clear). */
  masked: unknown;
}

/** Why a basket item's `insuranceData` could not be used (`InsuranceProduct.insuranceDataIssues`); no value. */
export interface InsuranceDataIssue {
  basketItemId: string;
  /** Field path, e.g. `device.imei`; `insuranceData` when the whole object is refused. */
  field: string;
  /** Reason code, e.g. `unknown_field`, `not_applicable`, `no_matching_schema`. */
  reason: string;
}

export interface InsuranceProductList {
  /** Empty when insurance is not offered; not an error. */
  products: InsuranceProduct[];
}

export interface InsuranceReferenceValue {
  code: string;
  label: InsuranceLocalizedText;
  parentCode: string | null;
}

/** `context` of `searchProducts()` and `createQuote()`: the basket items the payment will carry (1–100). */
export interface InsuranceItemsContext {
  items: Array<BasketItem | BasketItemFields>;
}

export interface InsuranceProductSearchRequest {
  currency: string;
  insuranceType?: string;
  context: InsuranceItemsContext;
}

export interface InsuranceProductFilters {
  /** ISO 4217, required. */
  currency: string;
  /** The payment whose recorded basket is read; left out, the types sold without a basket item are listed. */
  paymentIntentId?: string;
  insuranceType?: string;
}

/**
 * Body of `createQuote()`: `paymentIntentId` or `context`, not both; neither
 * for an insurance type sold without a basket item. `policyholder`, `insured`
 * and the type object (`InsuranceProduct.typeObject`, e.g. `tickets` for
 * `TICKET_CANCELLATION`) follow the type's schema; the list of fields is
 * `InsuranceProduct.fields`. Policy-stage fields (e.g. `pnr`, `ticketNumber`,
 * the insured's `email` and `phone`) must be sent here too: there is no later
 * call to add them.
 *
 * The quote starts from the items' `insuranceContext` and `insuranceData`: the
 * data recorded with the payment (`paymentIntentId`) or the `insuranceData` of
 * `context.items` (used for this call only, not stored). Send only what is
 * missing or what you want to change; a field you send wins over the item's.
 * When the products answer says `quoteReady`, `insuranceType`, `currency` and
 * `paymentIntentId` are enough.
 */
export interface InsuranceQuoteRequest {
  insuranceType: string;
  /** 1–1000; the type's current schema when left out. */
  schemaVersion?: number;
  currency: string;
  paymentIntentId?: string;
  context?: InsuranceItemsContext;
  /** At most 128 characters. */
  merchantOrderId?: string;
  policyholder?: JsonObject;
  /** At most 10. */
  insured?: JsonObject[];
  /** `TICKET_CANCELLATION`: at most 10, one per basket item (`basketItemId`). */
  tickets?: JsonObject[];
  /** `HOTEL_CANCELLATION` */
  stay?: JsonObject;
  /** `DEVICE_INSURANCE`, `DEVICE_PROTECTION` */
  device?: JsonObject;
  /** `EXTENDED_WARRANTY` */
  product?: JsonObject;
  /** `ROADSIDE_ASSISTANCE`, `VEHICLE_TAG_PROTECTION`, `MOTOR_GREEN_CARD` */
  vehicle?: JsonObject;
  /** `TRAVEL_HEALTH`, `INBOUND_TRAVEL_HEALTH` */
  trip?: JsonObject;
  /** `MICROMOBILITY_ACCIDENT` */
  rental?: JsonObject;
  /** `MUSICAL_INSTRUMENT_PROTECTION` */
  instrument?: JsonObject;
  /** `EVENT_ACCIDENT` */
  event?: JsonObject;
  /** `PERSONAL_ACCIDENT` (sold without a basket item) */
  accident?: JsonObject;
  /** `MEDICAL_COMPLICATION` */
  procedure?: JsonObject;
  /** `PET_HEALTH` */
  pet?: JsonObject;
  /** `FOREIGN_RESIDENT_HEALTH` (sold without a basket item) */
  residence?: JsonObject;
  /** `ABROAD_STAY_HEALTH` */
  abroadStay?: JsonObject;
}

/**
 * Body of `createLead()`, for an insurance type sold by request only. The
 * fields follow the type's lead schema: `policyholder`, the type object and
 * an optional `note`. There is no amount, currency, basket item or payment.
 */
export interface InsuranceLeadRequest {
  insuranceType: string;
  /** 1–1000; the type's current lead schema when left out. */
  schemaVersion?: number;
  policyholder?: JsonObject;
  /** At most 10. */
  insured?: JsonObject[];
  tickets?: JsonObject[];
  stay?: JsonObject;
  device?: JsonObject;
  product?: JsonObject;
  /** `MOTOR_THIRD_PARTY_LIABILITY`, `MOTOR_COMPREHENSIVE`; the carrying vehicle in `CARGO_TRANSIT` */
  vehicle?: JsonObject;
  trip?: JsonObject;
  rental?: JsonObject;
  instrument?: JsonObject;
  event?: JsonObject;
  accident?: JsonObject;
  procedure?: JsonObject;
  pet?: JsonObject;
  residence?: JsonObject;
  abroadStay?: JsonObject;
  /** `CARGO_TRANSIT` */
  shipment?: JsonObject;
  /** `CARGO_TRANSIT`, optional: the company's tax identity. */
  company?: JsonObject;
  /** Free text, at most 1000 characters. Masked in every answer. */
  note?: string;
}

/** A lead. The provider's name, code and reference are not part of it. */
export interface InsuranceLead {
  /** `insl_…`. */
  leadId: string;
  insuranceType: string;
  schemaVersion: number;
  status: InsuranceLeadStatusValue;
  /** Lunixi error code (`insurance.<area>.<reason>`) of a `FAILED` lead. */
  errorCode: string | null;
  /** The lead as sent, with the personal fields and the note masked (`***`). */
  requestMasked: JsonObject;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InsuranceTerms {
  version: string;
  sha256: string;
}

export interface InsuranceQuoteOption {
  quoteId: string;
  insuranceType: string;
  schemaVersion: number;
  title: string | null;
  /** Minor units. */
  premiumAmount: string;
  currency: string;
  premiumCollectedBy: InsurancePremiumCollectedByValue;
  provider: InsuranceProvider;
  /** Basket item ids the option covers. */
  basketItemIds: string[];
  coverageSummary: string[];
  terms: InsuranceTerms;
  underwriterName: string | null;
  /** The insurance company; `null` when none is reported. */
  underwriter: InsuranceUnderwriter | null;
  expiresAt: string;
  status: InsuranceQuoteStatusValue;
  paymentIntentId: string | null;
  createdAt: string;
}

/**
 * An insurance company the request could not be priced with. Only this option
 * is left out; complete the fields and quote again. No value and no provider
 * code is returned, only field paths.
 */
export interface InsuranceExcludedQuoteOption {
  underwriter: InsuranceUnderwriter | null;
  provider: InsuranceProvider;
  /** Lunixi error code, `insurance.validation.invalid` for missing fields. */
  errorCode: string;
  /** Field paths and reasons, e.g. `{ field: 'insured[0].birthDate', reason: 'required' }`. */
  errors: Array<{ field: string; reason: string }>;
}

export interface InsuranceQuoteSet {
  insuranceType: string;
  schemaVersion: number;
  /** One or more options, each with its own `quoteId` and expiry. */
  options: InsuranceQuoteOption[];
  /** Insurance companies left out of this quote; empty when every one was priced. */
  excludedOptions: InsuranceExcludedQuoteOption[];
}

export interface InsuranceConsent {
  /** The option's `terms.version`, unchanged. */
  termsVersion: string;
  /** The option's `terms.sha256`, unchanged. */
  termsSha256: string;
  /** When the buyer accepted; ISO 8601 with a time zone, not in the future. */
  acceptedAt: string | Date;
}

export interface InsuranceOrderRequest {
  quoteId: string;
  /** Defaults to the quote's; must match it when both are set. */
  merchantOrderId?: string;
  consent: InsuranceConsent;
}

export interface InsuranceOrderPolicy {
  policyId: string;
  basketItemId: string;
  policyNumber: string | null;
  policyStatus: InsurancePolicyStatusValue;
  documentStatus: InsuranceDocumentStatusValue;
}

export interface InsuranceOrder {
  orderId: string;
  quoteId: string;
  insuranceType: string;
  surface: InsuranceOrderSurfaceValue;
  status: InsuranceOrderStatusValue;
  collectionStatus: InsuranceCollectionStatusValue;
  policyStatus: InsurancePolicyStatusValue;
  refundStatus: InsuranceRefundStatusValue;
  documentStatus: InsuranceDocumentStatusValue;
  paymentMode: InsurancePaymentModeValue;
  premiumCollectedBy: InsurancePremiumCollectedByValue;
  /** Minor units. */
  premiumAmount: string;
  currency: string;
  paymentIntentId: string | null;
  merchantOrderId: string | null;
  provider: InsuranceProvider;
  basketItemIds: string[];
  policies: InsuranceOrderPolicy[];
  /** Lunixi error code (`insurance.<area>.<reason>`). */
  errorCode: string | null;
  refundErrorCode: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InsurancePage<T> {
  items: T[];
  hasMore: boolean;
  /** Opaque — pass back verbatim as `cursor`. */
  nextCursor: string | null;
}

export interface InsurancePageFilters {
  /** 1–100. */
  limit?: number;
  cursor?: string;
}

export interface InsuranceReferenceFilters extends InsurancePageFilters {
  /** Province for DISTRICT, brand for DEVICE_MODEL and VEHICLE_MODEL. */
  parentCode?: string;
}

export interface InsuranceOrderFilters extends InsurancePageFilters {
  paymentIntentId?: string;
  merchantOrderId?: string;
}

export interface InsuranceLeadFilters extends InsurancePageFilters {
  insuranceType?: string;
  status?: InsuranceLeadStatusValue;
}

/** A premium you collected outside Lunixi (`confirmPayment()`). */
export interface InsuranceExternalPayment {
  /** 1–128 printable ASCII characters. */
  externalPaymentId: string;
  /** Minor units; must equal the order's premium. */
  paidAmount: string;
  /** Must equal the order's currency. */
  paidCurrency: string;
  /** ISO 8601 with a time zone, not in the future. */
  paidAt: string | Date;
  /** Who took the payment (informational), at most 64 characters. */
  paymentProvider?: string;
}

/** A refund you made outside Lunixi (`refundPremium()`). */
export interface InsuranceExternalRefund {
  externalRefundId: string;
  /** ISO 8601 with a time zone; not in the future, not before the payment. */
  refundedAt: string | Date;
}

export interface InsuranceRefundOptions {
  /** Only for a premium collected outside Lunixi; leave out for a Lunixi payment. */
  externalRefund?: InsuranceExternalRefund;
}

export interface InsuranceReconciliationFilters {
  /** Inclusive, on the order creation time. ISO 8601 with a time zone. */
  from: string | Date;
  /** Exclusive; at most 366 days after `from`. */
  to: string | Date;
  connectionId?: string;
  insuranceType?: string;
  currency?: string;
}

export interface InsuranceReconciliationOrderFilters extends InsuranceReconciliationFilters, InsurancePageFilters {}

export interface InsuranceReconciliationExportFilters extends InsuranceReconciliationFilters {
  /** `nextCursor` of a truncated export. */
  cursor?: string;
}

/** Minor-unit totals of one reconciliation group. In force = ISSUED or CANCEL_PENDING; open refund = REQUIRED, PENDING or FAILED. */
export interface InsuranceReconciliationTotals {
  orderCount: number;
  premiumAmount: string;
  collectedOrderCount: number;
  collectedPremiumAmount: string;
  policyCount: number;
  inForcePolicyCount: number;
  inForcePremiumAmount: string;
  cancelledPolicyCount: number;
  cancelledPremiumAmount: string;
  refundedOrderCount: number;
  refundedPremiumAmount: string;
  refundOpenOrderCount: number;
  refundOpenPremiumAmount: string;
}

export interface InsuranceReconciliationSummary {
  period: { from: string; to: string };
  filters: { connectionId: string | null; insuranceType: string | null; currency: string | null };
  groups: Array<{
    provider: InsuranceProvider;
    currency: string;
    premiumCollectedBy: InsurancePremiumCollectedByValue;
    totals: InsuranceReconciliationTotals;
  }>;
  generatedAt: string;
}

export interface InsuranceReconciliationOrder {
  orderId: string;
  merchantOrderId: string | null;
  paymentIntentId: string | null;
  externalPaymentId: string | null;
  insuranceType: string;
  connectionId: string;
  providerCode: string;
  premiumCollectedBy: InsurancePremiumCollectedByValue;
  paymentMode: InsurancePaymentModeValue;
  premiumAmount: string;
  currency: string;
  collectionStatus: InsuranceCollectionStatusValue;
  policyStatus: InsurancePolicyStatusValue;
  refundStatus: InsuranceRefundStatusValue;
  createdAt: string;
  collectedAt: string | null;
  refundedAt: string | null;
  policies: Array<{
    policyId: string;
    basketItemId: string;
    policyNumber: string | null;
    policyStatus: InsurancePolicyStatusValue;
    premiumAmount: string;
    cancelledAt: string | null;
  }>;
}

/** `exportReconciliation()`: the CSV file and how it ended. */
export interface InsuranceReconciliationExport extends BinaryResponse {
  /** The file was cut at 20000 orders; continue with `nextCursor`. */
  truncated: boolean;
  nextCursor: string | null;
  /** The file ends with the abort line: it is incomplete, request it again. */
  aborted: boolean;
}

/** A policy in an insurance webhook's `data`. */
export interface InsuranceWebhookPolicy {
  policyId: string;
  basketItemId: string;
  policyNumber: string | null;
  policyStatus: InsurancePolicyStatusValue;
  documentStatus: InsuranceDocumentStatusValue;
  /** `getPolicyDocument()` address while the policy is in force, otherwise an empty string. Downloading it is a signed API call. */
  documentUrl: string;
}

/** The `data` of every order `insurance.*` webhook. No other key is delivered; no personal data. */
export interface InsuranceWebhookData {
  /** Same as the envelope's id; dedupe on it. */
  eventId: string;
  eventType: InsuranceOrderEventType;
  merchantId: string;
  insuranceOrderId: string;
  paymentIntentId: string | null;
  merchantOrderId: string | null;
  insuranceType: string;
  premiumCollectedBy: InsurancePremiumCollectedByValue;
  provider: InsuranceProvider;
  status: InsuranceOrderStatusValue;
  collectionStatus: InsuranceCollectionStatusValue;
  policyStatus: InsurancePolicyStatusValue;
  refundStatus: InsuranceRefundStatusValue;
  documentStatus: InsuranceDocumentStatusValue;
  /** Minor units. */
  premiumAmount: string;
  currency: string;
  policies: InsuranceWebhookPolicy[];
  /** Only on `insurance.policy.failed` and `insurance.refund.required`. */
  errorCode?: string | null;
  createdAt: string;
}

/** The lead in an `insurance.lead.*` webhook. No personal data, no note, no provider reference. */
export interface InsuranceWebhookLead {
  leadId: string;
  insuranceType: string;
  schemaVersion: number;
  status: InsuranceLeadStatusValue;
  submittedAt: string | null;
  createdAt: string;
}

/** The `data` of an `insurance.lead.*` webhook. No other key is delivered. */
export interface InsuranceLeadWebhookData {
  /** Same as the envelope's id; dedupe on it. */
  eventId: string;
  eventType: InsuranceLeadEventType;
  merchantId: string;
  lead: InsuranceWebhookLead;
  createdAt: string;
}

/**
 * Insurance — `client.insurance`. Every call is signed; the key needs the
 * INSURANCE_SERVICE product. `createOrder`, `confirmPayment`, `issuePolicy`,
 * `cancelOrder`, `refundPremium` and `createLead` require an `Idempotency-Key` (8–200
 * printable ASCII characters); `createQuote` and `bindPayment` take one
 * optionally.
 */
export class InsuranceClient {
  constructor(api: ApiClient);
  listProducts(filters: InsuranceProductFilters): Promise<InsuranceProductList>;
  searchProducts(request: InsuranceProductSearchRequest): Promise<InsuranceProductList>;
  listReferenceValues(kind: InsuranceReferenceKindValue, filters?: InsuranceReferenceFilters): Promise<InsurancePage<InsuranceReferenceValue>>;
  iterateReferenceValues(kind: InsuranceReferenceKindValue, filters?: InsuranceReferenceFilters): AsyncGenerator<InsuranceReferenceValue, void, void>;
  /** HTTP 201. */
  createQuote(request: InsuranceQuoteRequest, idempotencyKey?: string | null): Promise<InsuranceQuoteSet>;
  getQuote(quoteId: string): Promise<InsuranceQuoteOption>;
  /** HTTP 201. */
  createOrder(request: InsuranceOrderRequest, idempotencyKey: string): Promise<InsuranceOrder>;
  listOrders(filters?: InsuranceOrderFilters): Promise<InsurancePage<InsuranceOrder>>;
  iterateOrders(filters?: InsuranceOrderFilters): AsyncGenerator<InsuranceOrder, void, void>;
  getOrder(orderId: string): Promise<InsuranceOrder>;
  bindPayment(orderId: string, paymentIntentId: string, idempotencyKey?: string | null): Promise<InsuranceOrder>;
  confirmPayment(orderId: string, payment: InsuranceExternalPayment, idempotencyKey: string): Promise<InsuranceOrder>;
  issuePolicy(orderId: string, idempotencyKey: string): Promise<InsuranceOrder>;
  cancelOrder(orderId: string, idempotencyKey: string): Promise<InsuranceOrder>;
  refundPremium(orderId: string, options: InsuranceRefundOptions | undefined, idempotencyKey: string): Promise<InsuranceOrder>;
  /** HTTP 201. */
  createLead(request: InsuranceLeadRequest, idempotencyKey: string): Promise<InsuranceLead>;
  listLeads(filters?: InsuranceLeadFilters): Promise<InsurancePage<InsuranceLead>>;
  iterateLeads(filters?: InsuranceLeadFilters): AsyncGenerator<InsuranceLead, void, void>;
  getLead(leadId: string): Promise<InsuranceLead>;
  /** `application/pdf`. */
  getPolicyDocument(policyId: string): Promise<BinaryResponse>;
  /** `application/pdf`; 412 `insurance.document.not_supported` for a product without a receipt. */
  getPolicyReceipt(policyId: string): Promise<BinaryResponse>;
  /** `application/pdf`; 412 `insurance.document.not_supported` for a product without a certificate. */
  getPolicyCertificate(policyId: string): Promise<BinaryResponse>;
  getReconciliationSummary(filters: InsuranceReconciliationFilters): Promise<InsuranceReconciliationSummary>;
  listReconciliationOrders(filters: InsuranceReconciliationOrderFilters): Promise<InsurancePage<InsuranceReconciliationOrder>>;
  iterateReconciliationOrders(filters: InsuranceReconciliationOrderFilters): AsyncGenerator<InsuranceReconciliationOrder, void, void>;
  /** `text/csv; charset=utf-8`. */
  exportReconciliation(filters: InsuranceReconciliationExportFilters): Promise<InsuranceReconciliationExport>;
  /** `consent` for `createOrder()` from a quote option's `terms`. */
  static consentFromQuote(option: Pick<InsuranceQuoteOption, 'terms'>, acceptedAt: string | Date): InsuranceConsent & { acceptedAt: string };
  /** The premium basket item (`id` = orderId, VIRTUAL, `price` = premium) of a MERCHANT-collected order. */
  static premiumBasketItem(
    order: Pick<InsuranceOrder, 'orderId' | 'premiumAmount' | 'premiumCollectedBy'>,
    fields: { name: string; category1: string; category2?: string },
  ): BasketItem;
}

// ───────────────────────────── Physical POS ─────────────────────────────

export declare const PhysicalPosPaymentOperation: {
  readonly SALE: 'SALE';
  readonly PREAUTH_OPEN: 'PREAUTH_OPEN';
  readonly REFUND_UNMATCHED: 'REFUND_UNMATCHED';
  readonly VOID: 'VOID';
  readonly REFUND: 'REFUND';
  readonly PREAUTH_CLOSE: 'PREAUTH_CLOSE';
  readonly PREAUTH_CANCEL: 'PREAUTH_CANCEL';
};
export type PhysicalPosRootOperationValue = 'SALE' | 'PREAUTH_OPEN' | 'REFUND_UNMATCHED';
export type PhysicalPosReversalOperationValue = 'VOID' | 'REFUND' | 'PREAUTH_CLOSE' | 'PREAUTH_CANCEL';
/** Open set on the wire: a value the SDK does not list may appear. */
export type PhysicalPosPaymentOperationValue = PhysicalPosRootOperationValue | PhysicalPosReversalOperationValue | (string & {});

export declare const PhysicalPosPaymentStatus: {
  readonly NOT_STARTED: 'NOT_STARTED';
  readonly IN_PROGRESS: 'IN_PROGRESS';
  readonly APPROVED: 'APPROVED';
  readonly PARTIALLY_APPROVED: 'PARTIALLY_APPROVED';
  readonly DECLINED: 'DECLINED';
  readonly CANCELLED: 'CANCELLED';
  readonly EXPIRED: 'EXPIRED';
  readonly FAILED: 'FAILED';
  readonly UNKNOWN: 'UNKNOWN';
  readonly MANUAL_REVIEW: 'MANUAL_REVIEW';
};
export type PhysicalPosPaymentStatusValue = (typeof PhysicalPosPaymentStatus)[keyof typeof PhysicalPosPaymentStatus] | (string & {});

export declare const PhysicalPosReversalStatus: {
  readonly NONE: 'NONE';
  readonly PARTIALLY_REFUNDED: 'PARTIALLY_REFUNDED';
  readonly REFUNDED: 'REFUNDED';
  readonly VOIDED: 'VOIDED';
  readonly PREAUTH_CLOSED: 'PREAUTH_CLOSED';
  readonly PREAUTH_CANCELLED: 'PREAUTH_CANCELLED';
  readonly PREAUTH_EXPIRED: 'PREAUTH_EXPIRED';
};
export type PhysicalPosReversalStatusValue = (typeof PhysicalPosReversalStatus)[keyof typeof PhysicalPosReversalStatus] | (string & {});

export declare const PhysicalPosEvents: {
  readonly PAYMENT_APPROVED: 'physical_pos.payment.approved';
  readonly PAYMENT_PARTIALLY_APPROVED: 'physical_pos.payment.partially_approved';
  readonly PAYMENT_DECLINED: 'physical_pos.payment.declined';
  readonly PAYMENT_CANCELLED: 'physical_pos.payment.cancelled';
  readonly PAYMENT_EXPIRED: 'physical_pos.payment.expired';
  readonly PAYMENT_FAILED: 'physical_pos.payment.failed';
  readonly PAYMENT_UNKNOWN: 'physical_pos.payment.unknown';
  readonly PAYMENT_MANUAL_REVIEW: 'physical_pos.payment.manual_review';
  /** A sale made directly on the device (`origin: "DEVICE_DIRECT"`), recorded already approved. */
  readonly PAYMENT_DEVICE_SALE: 'physical_pos.payment.device_sale';
  readonly FISCAL_DOCUMENT_ISSUED: 'physical_pos.fiscal_document.issued';
  readonly FISCAL_DOCUMENT_FAILED: 'physical_pos.fiscal_document.failed';
  readonly FISCAL_DOCUMENT_CANCELLED: 'physical_pos.fiscal_document.cancelled';
  readonly FISCAL_DOCUMENT_ACTION_REQUIRED: 'physical_pos.fiscal_document.action_required';
  /** The device's end-of-day result was recorded (any source); `data` is `PhysicalPosSettlementCompletedWebhookData`. */
  readonly SETTLEMENT_COMPLETED: 'physical_pos.settlement.completed';
  /** A scheduled end-of-day could not finish in its window; `PhysicalPosSettlementFailedWebhookData`. */
  readonly SETTLEMENT_FAILED: 'physical_pos.settlement.failed';
  /** No end-of-day result within the policy's threshold; `PhysicalPosSettlementOverdueWebhookData`. */
  readonly SETTLEMENT_OVERDUE: 'physical_pos.settlement.overdue';
  /** A scheduled end-of-day was skipped for a reason you can fix; `PhysicalPosSettlementSkippedWebhookData`. */
  readonly SETTLEMENT_SKIPPED: 'physical_pos.settlement.skipped';
};
export type PhysicalPosEventType = (typeof PhysicalPosEvents)[keyof typeof PhysicalPosEvents];
export declare const PHYSICAL_POS_EVENT_PATTERN: 'physical_pos.*';
export declare const PHYSICAL_POS_EVENT_TYPES: readonly PhysicalPosEventType[];
/** Field kinds per request (`string`, `int`, `bool`, `strings`, `rowVersion`, …; `*` required, `?` nullable). */
export declare const PHYSICAL_POS_REQUEST_FIELDS: Readonly<Record<string, Readonly<Record<string, string>>>>;
/** Query parameters per route. */
export declare const PHYSICAL_POS_FILTERS: Readonly<Record<string, readonly string[]>>;

/** Exactly one form: `{ deviceId }`, `{ vendorCode, serialNumber }` or `{ externalRef }` (the device's own reference). */
export interface PhysicalPosPaymentTarget {
  deviceId?: string;
  /** PAVO, CASTLES or PLUSPAY; required with `serialNumber`. */
  vendorCode?: string;
  serialNumber?: string;
  externalRef?: string;
}

/** Sale line. Price includes all taxes; the tax breakdown is computed by Lunixi from `taxGroupCode`. */
export interface PhysicalPosSaleItem {
  /** 1…500, starting at 1 without gaps. */
  lineNo: number;
  name: string;
  /** Quantity × 1000 (1.5 kg = 1500). */
  quantityMilli: number;
  /** GİB unit code (C62, KGM, LTR …). */
  unitCode: string;
  unitPriceMinor: string;
  /** Lunixi tax group (KDV20, KDV10, KDV1, KDV0_350 …). */
  taxGroupCode: string;
  /** ROUND_HALF_UP(quantityMilli × unitPriceMinor / 1000); Σ lineTotalMinor = amountMinor. */
  lineTotalMinor: string;
  /** GTIN-8/12/13/14 with a valid check digit. */
  barcode?: string | null;
}

/**
 * Starts a payment. There is no card field: the card is read on the device.
 * Amounts are canonical integer strings in minor units (kuruş for TRY).
 */
export interface PhysicalPosCreatePaymentRequest {
  operation: PhysicalPosRootOperationValue | (string & {});
  target: PhysicalPosPaymentTarget;
  amountMinor: string;
  currency: string;
  /** null / 0 = single payment; 2–36 (SALE only). */
  installmentCount?: number | null;
  /** Default CARD; `MEAL_CARD` for a provider-collected meal card. */
  instrument?: 'CARD' | 'MEAL_CARD' | (string & {}) | null;
  /** ≤ 128 printable ASCII characters without spaces. */
  merchantReference?: string | null;
  allowDuplicateReference?: boolean;
  /** 5–30 seconds (default 30). */
  startTimeoutSeconds?: number | null;
  /** Explicit bank row (`listTerminalAcquirers()` row id); left out, the device chooses. */
  terminalAcquirerId?: string | null;
  /** SALE only; leave out for a sale without items. */
  items?: PhysicalPosSaleItem[];
  /**
   * Provider-collected cards (MEAL_CARD) only, required there: `INSTRUMENT_READ` — the
   * device reads the card; `CODE_DISPLAY` — the device shows the provider's QR / short code.
   * Leave out for CARD.
   */
  interaction?: 'INSTRUMENT_READ' | 'CODE_DISPLAY' | (string & {}) | null;
  /**
   * Provider-collected cards only: explicit provider row (`listTerminalProviders()` row id).
   * Left out, the terminal's single active row for the method is used (several → 422).
   */
  terminalProviderId?: string | null;
}

export interface PhysicalPosRefundItem {
  lineNo: number;
  quantityMilli: number;
  /** Optional confirmation; must equal the line amount derived by Lunixi. */
  amountMinor?: string;
}

export interface PhysicalPosReversalRequest {
  operation: PhysicalPosReversalOperationValue | (string & {});
  /** Required for REFUND (without items) and PREAUTH_CLOSE; leave out for VOID and PREAUTH_CANCEL. */
  amountMinor?: string;
  /** The original payment's currency. */
  currency: string;
  merchantReference?: string | null;
  startTimeoutSeconds?: number | null;
  /** REFUND only: refund on another device of yours. */
  target?: PhysicalPosPaymentTarget | null;
  /** REFUND only: item based refund. */
  items?: PhysicalPosRefundItem[];
}

export interface PhysicalPosTender {
  tenderStatus: string;
  /** First 6 + last 4, or last 4 only. */
  cardMasked: string | null;
  cardBrand: string | null;
  entryMode: string | null;
  acquirerCode: string | null;
  authCode: string | null;
  rrn: string | null;
}

export interface PhysicalPosItemTax {
  taxType: string;
  taxMode: string;
  rateBp: number | null;
  unitAmountMinor: string | null;
  baseMinor: string;
  amountMinor: string;
  reasonCode: string | null;
  refundedAmountMinor: string;
  reservedAmountMinor: string;
}

export interface PhysicalPosPaymentItem {
  lineNo: number;
  name: string;
  quantityMilli: number;
  unitCode: string;
  unitPriceMinor: string;
  taxGroupCode: string;
  lineTotalMinor: string;
  netMinor: string;
  refundedQuantityMilli: number;
  refundedMinor: string;
  reservedQuantityMilli: number;
  reservedMinor: string;
  /** NONE / PARTIAL / FULL — approved item based refunds only; money truth is the root's `reversedMinor`. */
  refundStatus: string;
  taxes: PhysicalPosItemTax[];
  barcode: string | null;
}

export interface PhysicalPosRefundItemView {
  lineNo: number;
  name: string;
  unitCode: string;
  unitPriceMinor: string;
  taxGroupCode: string;
  quantityMilli: number;
  amountMinor: string;
  netMinor: string;
  taxes: Array<{ taxType: string; baseMinor: string; amountMinor: string }>;
}

export interface PhysicalPosPayment {
  paymentId: string;
  rootPaymentId: string;
  /** null = root payment. */
  originalPaymentId: string | null;
  origin: 'API' | 'DEVICE_DIRECT' | (string & {});
  operation: PhysicalPosPaymentOperationValue;
  paymentStatus: PhysicalPosPaymentStatusValue;
  /** Open set; decide on `paymentStatus`. */
  statusReason: string | null;
  outcomeConflict: boolean;
  /** Under manual review and resolvable in the panel. */
  resolvable: boolean;
  deviceId: string;
  logicalTerminalId: string | null;
  terminalAcquirerId: string | null;
  channel: string;
  vendorReference: string | null;
  amountMinor: string;
  approvedAmountMinor: string | null;
  currency: string;
  installmentCount: number | null;
  instrument: string;
  merchantReference: string | null;
  reversedMinor: string;
  capturedMinor: string;
  reversalReservedMinor: string;
  pendingReversalId: string | null;
  reversalStatus: PhysicalPosReversalStatusValue;
  expiresAt: string | null;
  resultDeadlineAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  rowVersion: number;
  historySeq: number;
  tender: PhysicalPosTender | null;
  /** Filled by `getPayment()` only. */
  items: PhysicalPosPaymentItem[];
  /** Filled by `getPayment()` only, for an item based refund. */
  refundItems: PhysicalPosRefundItemView[];
}

/** 202 = accepted (new), 200 = replay of the same key and body (current view). */
export interface PhysicalPosPaymentWriteResult {
  payment: PhysicalPosPayment;
  replayed: boolean;
  statusCode: number;
  /** The key sent — retry an unknown outcome with it. */
  idempotencyKey: string;
}

export interface PhysicalPosPage<T> {
  items: T[];
  hasMore: boolean;
  /** Opaque — pass back verbatim as `cursor`. */
  nextCursor: string | null;
  /** Only with `includeTotal: true` on entity lists. */
  totalCount: number | null;
}

export interface PhysicalPosPageFilters {
  /** 1–100 (default 25). */
  limit?: number;
  cursor?: string;
}

export interface PhysicalPosPaymentFilters extends PhysicalPosPageFilters {
  deviceId?: string;
  paymentStatus?: string;
  /** ISO-8601 UTC ending with Z (default now − 31 days; window ≤ 93 days). A Date is sent as `toISOString()`. */
  createdFrom?: string | Date;
  createdTo?: string | Date;
  /** Exact match. */
  merchantReference?: string;
}

export interface PhysicalPosTransactionFilters extends PhysicalPosPaymentFilters {
  storeId?: string;
  registerId?: string;
  amountFromMinor?: string;
  amountToMinor?: string;
  origin?: 'API' | 'DEVICE_DIRECT' | (string & {});
  operation?: PhysicalPosRootOperationValue | (string & {});
}

export interface PhysicalPosAmbiguousFilters extends PhysicalPosPageFilters {
  deviceId?: string;
  /** UNKNOWN or MANUAL_REVIEW. */
  paymentStatus?: string;
}

export interface PhysicalPosTransactionTree {
  root: PhysicalPosPayment;
  /** Oldest first, at most 50. */
  children: PhysicalPosPayment[];
  childrenTruncated: boolean;
  itemSummary: { lineCount: number; refundStatus: string; refundedMinor: string };
  storeId: string | null;
  registerId: string | null;
}

export interface PhysicalPosTimelineEntry {
  kind: 'PAYMENT' | 'COMMAND' | 'FISCAL_DOCUMENT' | (string & {});
  paymentId: string;
  commandId: string | null;
  commandType: string | null;
  seq: number;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  reasonCode: string | null;
  source: string;
  actorType: string;
  evidenceStrength: string;
  occurredAt: string | null;
  recordedAt: string;
}

export interface PhysicalPosTransactionDetail {
  requestedPaymentId: string;
  root: PhysicalPosPayment;
  children: PhysicalPosPayment[];
  /** Oldest first; the newest 500 rows. */
  timeline: PhysicalPosTimelineEntry[];
  timelineTruncated: boolean;
  childrenTruncated: boolean;
  storeId: string | null;
  registerId: string | null;
}

export interface PhysicalPosReportFilters {
  /**
   * Business day YYYY-MM-DD (Europe/Istanbul), inclusive. A Date is sent as its own
   * local calendar day (no conversion to Europe/Istanbul); pass the string to be exact.
   */
  dateFrom?: string | Date;
  dateTo?: string | Date;
  deviceId?: string;
  storeId?: string;
}

export interface PhysicalPosSalesSummaryFilters extends PhysicalPosReportFilters {
  groupBy?: 'DAY' | 'STORE' | 'DEVICE' | 'INSTRUMENT';
}

export interface PhysicalPosSalesSummary {
  environment: string;
  dateFrom: string;
  dateTo: string;
  groupBy: string;
  rows: Array<{
    /** Day, store id (null = unassigned device), device id or instrument. */
    groupKey: string | null;
    currency: string;
    saleCount: number;
    saleMinor: string;
    refundCount: number;
    refundMinor: string;
    voidCount: number;
    voidMinor: string;
    netMinor: string;
    ambiguousCount: number;
  }>;
}

export interface PhysicalPosAmountTotals {
  saleCount: number;
  saleMinor: string;
  refundCount: number;
  refundMinor: string;
  voidCount: number;
  voidMinor: string;
}

export interface PhysicalPosTaxSummary {
  environment: string;
  dateFrom: string;
  dateTo: string;
  rows: Array<{
    taxType: string;
    /** null = fixed amount tax. */
    rateBp: number | null;
    currency: string;
    saleBaseMinor: string;
    saleTaxMinor: string;
    refundBaseMinor: string;
    refundTaxMinor: string;
    voidBaseMinor: string;
    voidTaxMinor: string;
    netBaseMinor: string;
    netTaxMinor: string;
  }>;
  amountTotals: Array<PhysicalPosAmountTotals & { currency: string; scope: 'ITEMIZED' | 'ITEMLESS' | (string & {}); netMinor: string }>;
}

export interface PhysicalPosSettlementFilters extends PhysicalPosPageFilters {
  deviceId?: string;
  lineStatus?: 'MATCHED' | 'MISMATCH' | 'UNMAPPED';
  createdFrom?: string | Date;
  createdTo?: string | Date;
}

export type PhysicalPosSettlementRunSource = 'MANUAL_API' | 'MANUAL_PANEL' | 'SCHEDULED';
export type PhysicalPosSettlementRunStatus = 'PENDING' | 'STARTED' | 'SKIPPED' | 'FAILED';

export interface PhysicalPosSettlementRunFilters extends PhysicalPosPageFilters {
  deviceId?: string;
  source?: PhysicalPosSettlementRunSource | (string & {});
  runStatus?: PhysicalPosSettlementRunStatus | (string & {});
  /** ISO-8601 UTC ending with Z (run creation; default now − 31 days). A Date is sent as `toISOString()`. */
  createdFrom?: string | Date;
  /** Default now + 5 minutes. */
  createdTo?: string | Date;
  /** Fills `totalCount` (ask on the first page only). */
  includeTotal?: boolean;
}

/** An end-of-day run started by Lunixi (manual or scheduled). The device's result lines are in `listSettlements()`. */
export interface PhysicalPosSettlementRun {
  runId: string;
  deviceId: string;
  environment: string;
  source: PhysicalPosSettlementRunSource | (string & {});
  runStatus: PhysicalPosSettlementRunStatus | (string & {});
  reason: string | null;
  businessDate: string | null;
  commandId: string | null;
  commandStatus: string | null;
  deliveryPath: string | null;
  resultState: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  windowEndsAt: string | null;
  resultLineCount: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PhysicalPosSettlementStartResult = PhysicalPosKeyedResult<{ run: PhysicalPosSettlementRun; replayed: boolean }>;

export type PhysicalPosSettlementMode = 'MANUAL' | 'SCHEDULED' | 'DEVICE_AUTO';
export type PhysicalPosSettlementWeekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';

/** The full setting of one policy level (a lower level replaces the one above it entirely). */
export interface PhysicalPosSettlementPolicyRequest {
  mode: PhysicalPosSettlementMode | (string & {});
  /** `HH:mm` (24h) — required for SCHEDULED, not allowed otherwise. */
  scheduleTime?: string;
  /** IANA time zone (default Europe/Istanbul). */
  timeZone?: string;
  /** SCHEDULED only; empty = every day. */
  scheduleDays?: Array<PhysicalPosSettlementWeekday | (string & {})>;
  /** SCHEDULED only; 5–720 (default 120). */
  retryWindowMinutes?: number;
  /** SCHEDULED only; 1–120 (default 15). */
  retryIntervalMinutes?: number;
  /** SCHEDULED only; default RETRY_IN_WINDOW. */
  offlineBehavior?: 'RETRY_IN_WINDOW' | 'ALERT_IMMEDIATELY' | (string & {});
  /** 1–168; alert when no result was recorded for this many hours. Leave out to disable. */
  overdueAlertHours?: number;
  /** The policy's `rowVersion` you read; leave out for last write wins. */
  expectedRowVersion?: number;
}

export interface PhysicalPosSettlementPolicy {
  scopeType: 'ACCOUNT' | 'STORE' | 'DEVICE' | (string & {});
  storeId: string | null;
  deviceId: string | null;
  /** false: no policy stored at this level (the level inherits; the account defaults to MANUAL). */
  active: boolean;
  mode: PhysicalPosSettlementMode | (string & {});
  scheduleTime: string | null;
  timeZone: string;
  scheduleDays: string[];
  retryWindowMinutes: number | null;
  retryIntervalMinutes: number | null;
  offlineBehavior: string | null;
  overdueAlertHours: number | null;
  rowVersion: number;
  updatedAt: string | null;
}

export interface PhysicalPosEffectiveSettlementPolicy {
  deviceId: string;
  /** The level the policy comes from. */
  sourceScopeType: 'ACCOUNT' | 'STORE' | 'DEVICE' | (string & {});
  policy: PhysicalPosSettlementPolicy;
  serverSettlementSupported: boolean;
  deviceAutoSupported: boolean;
  nextScheduledAt: string | null;
  lastSettlementAt: string | null;
  overdue: boolean;
  /** e.g. `SCHEDULED_UNSUPPORTED`: SCHEDULED, but the device cannot take end-of-day from the server. */
  scheduleWarning: string | null;
}

export interface PhysicalPosSettlementLine {
  /** End-of-day taken with a Lunixi command: the command id; `null` for one started on the device. */
  commandId: string | null;
  /** End-of-day started on the device: the device's end-of-day id; `null` for one taken with a command. */
  settlementRef: string | null;
  /** The device's line number (may have gaps). */
  lineNo: number;
  deviceId: string;
  acquirerCode: string | null;
  /** The bank code the device reported, as is (also on `UNMAPPED` lines). */
  acquirerRefRaw: string | null;
  /** The bank's display name; `null` when the bank was not recognised. */
  acquirerName: string | null;
  /** The device's current display name. */
  deviceName: string | null;
  batchNo: string | null;
  bankTerminalNumber: string | null;
  currency: string;
  lineStatus: string;
  reported: PhysicalPosAmountTotals;
  system: PhysicalPosAmountTotals;
  /** Reported − system; may be negative. */
  difference: PhysicalPosAmountTotals;
  periodFrom: string;
  periodTo: string;
  deviceClosedAt: string | null;
  recordedAt: string;
}

/** The original payment of a reversal event. */
export interface PhysicalPosWebhookOriginal {
  /** The root payment (same as `rootPaymentId`). */
  paymentId: string;
  /** `API` (started through the API or panel) or `DEVICE_DIRECT` (made on the device). */
  origin: 'API' | 'DEVICE_DIRECT' | (string & {});
}

/** `physical_pos.payment.*` payload. Amounts are STRINGS in minor units. */
export interface PhysicalPosPaymentWebhookData {
  paymentId: string;
  rootPaymentId: string;
  /** On a reversal (void, refund, pre-authorisation close / cancel) the original payment; `null` on a root. */
  original: PhysicalPosWebhookOriginal | null;
  operation: string;
  paymentStatus: string;
  statusReason: string | null;
  amountMinor: string;
  approvedAmountMinor: string | null;
  currency: string;
  installmentCount: number | null;
  deviceId: string;
  merchantReference: string | null;
  tender: { cardMasked: string | null; cardBrand: string | null; entryMode: string | null } | null;
  historySeq: number;
  /** `MERCHANT` when resolved in the panel. */
  resolvedBy: 'MERCHANT' | null;
  /** Only on a payment started from a device cashier session (register mode); the key is absent otherwise. No name. */
  cashier?: PhysicalPosWebhookCashier;
}

/** The cashier of a payment event (no name or personal data). */
export interface PhysicalPosWebhookCashier {
  cashierId: string;
  cashierCode: string;
}

/** Counts are numbers, `*Minor` amounts are strings. */
export interface PhysicalPosSettlementWebhookTotals {
  saleCount: number;
  saleMinor: string;
  refundCount: number;
  refundMinor: string;
  voidCount: number;
  voidMinor: string;
}

/** `physical_pos.settlement.completed` payload. */
export interface PhysicalPosSettlementCompletedWebhookData {
  settlementId: string;
  /** `null` for an end-of-day started on the device. */
  runId: string | null;
  deviceId: string;
  source: 'MANUAL_API' | 'MANUAL_PANEL' | 'SCHEDULED' | 'DEVICE' | (string & {});
  late: boolean;
  periodFrom: string;
  periodTo: string;
  deviceClosedAt: string | null;
  recordedAt: string;
  lineCount: number;
  mismatchedLineCount: number;
  unmappedLineCount: number;
  lines: Array<{
    lineNo: number;
    /** `null` on an `UNMAPPED` line. */
    acquirerCode: string | null;
    currency: string;
    lineStatus: 'MATCHED' | 'MISMATCH' | 'UNMAPPED' | (string & {});
    reported: PhysicalPosSettlementWebhookTotals;
    system: PhysicalPosSettlementWebhookTotals;
  }>;
}

/** `physical_pos.settlement.failed` payload (scheduled runs only). */
export interface PhysicalPosSettlementFailedWebhookData {
  runId: string;
  deviceId: string;
  source: 'SCHEDULED';
  /** `YYYY-MM-DD`. */
  businessDate: string;
  reason: 'WINDOW_EXPIRED' | 'DEVICE_OFFLINE' | 'DEVICE_BUSY' | 'PRESENCE_UNAVAILABLE' | 'COMMAND_REJECTED'
    | 'COMMAND_EXPIRED' | 'INTERNAL_ERROR' | 'RESULT_MISSING' | (string & {});
  attemptCount: number;
  windowEndsAt: string;
  failedAt: string;
}

/** `physical_pos.settlement.overdue` payload. */
export interface PhysicalPosSettlementOverdueWebhookData {
  deviceId: string;
  businessDate: string;
  thresholdHours: number;
  settlementMode: 'MANUAL' | 'SCHEDULED' | 'DEVICE_AUTO' | (string & {});
  detectedAt: string;
}

/** `physical_pos.settlement.skipped` payload. */
export interface PhysicalPosSettlementSkippedWebhookData {
  runId: string;
  deviceId: string;
  businessDate: string;
  reason: 'SETTLEMENT_UNSUPPORTED' | 'DEVICE_NOT_ACTIVE' | (string & {});
  skippedAt: string;
}

/**
 * `physical_pos.payment.device_sale` payload: a sale made directly on the device. Same fields as a
 * payment event (`operation` `SALE`, `paymentStatus` `APPROVED`, `original` / `merchantReference` /
 * `statusReason` `null`, `historySeq` 1) plus its source and the device's sale time.
 */
export interface PhysicalPosDeviceSaleWebhookData extends PhysicalPosPaymentWebhookData {
  origin: 'DEVICE_DIRECT';
  /** When the sale was made on the device (ISO-8601 UTC, ms); can be earlier than `createdAt`. */
  deviceOccurredAt: string;
}

export interface PhysicalPosWebhookEvent<TData = JsonObject> {
  id: string | null;
  type: string;
  category: 'payment' | 'fiscal_document' | 'settlement' | 'other';
  environment: string | null;
  createdAt: string | null;
  /** Increases per payment; ignore an event not newer than the last one applied. */
  historySeq: number | null;
  /** `data.original` when it carries `paymentId` and `origin`; `null` on a root payment. */
  original: PhysicalPosWebhookOriginal | null;
  /** `data.cashier` when it carries `cashierId` and `cashierCode`; `null` without a cashier session. */
  cashier: PhysicalPosWebhookCashier | null;
  /** `true` for `physical_pos.payment.device_sale`. */
  isDeviceSale: boolean;
  data: TData;
  raw: JsonObject;
}

/**
 * Verifies the signature with `WebhookVerifier` and reads the `physical_pos.*` event
 * (`data`, or `payloadJson`). Pass the exact raw body, the headers and your secret
 * (or a `WebhookVerifier`); a decoded envelope is never accepted.
 */
export function parsePhysicalPosWebhookEvent(
  rawBody: string | Buffer,
  headers: Record<string, string | string[] | undefined>,
  secretOrVerifier: string | WebhookVerifier,
  options?: WebhookVerifierOptions,
): PhysicalPosWebhookEvent;

/** 5xx codes after which nothing was written (the payment did not start). */
export declare const PHYSICAL_POS_NOT_STARTED_CODES: readonly string[];

export class PhysicalPosClient {
  constructor(api: ApiClient);
  /** A new `Idempotency-Key` (UUID v4); store it with your order before calling. */
  static newIdempotencyKey(): string;
  /**
   * 202 new / 200 replay. `idempotencyKey` is required: store it first, and after
   * `PhysicalPosOutcomeUnknownError` call again with the SAME key.
   */
  createPayment(request: PhysicalPosCreatePaymentRequest, idempotencyKey: string): Promise<PhysicalPosPaymentWriteResult>;
  createReversal(paymentId: string, request: PhysicalPosReversalRequest, idempotencyKey: string): Promise<PhysicalPosPaymentWriteResult>;
  /** 200; cancelled only when `paymentStatus` is EXPIRED with MERCHANT_CANCELLED_BEFORE_DISPATCH. */
  cancelPayment(paymentId: string, idempotencyKey?: string | null): Promise<PhysicalPosPaymentWriteResult>;
  getPayment(paymentId: string): Promise<PhysicalPosPayment>;
  listPayments(filters?: PhysicalPosPaymentFilters): Promise<PhysicalPosPage<PhysicalPosPayment>>;
  iteratePayments(filters?: PhysicalPosPaymentFilters): AsyncGenerator<PhysicalPosPayment, void, void>;
  listTransactions(filters?: PhysicalPosTransactionFilters): Promise<PhysicalPosPage<PhysicalPosTransactionTree>>;
  iterateTransactions(filters?: PhysicalPosTransactionFilters): AsyncGenerator<PhysicalPosTransactionTree, void, void>;
  getTransaction(paymentId: string): Promise<PhysicalPosTransactionDetail>;
  listAmbiguousPayments(filters?: PhysicalPosAmbiguousFilters): Promise<PhysicalPosPage<PhysicalPosPayment>>;
  iterateAmbiguousPayments(filters?: PhysicalPosAmbiguousFilters): AsyncGenerator<PhysicalPosPayment, void, void>;
  getSalesSummary(filters?: PhysicalPosSalesSummaryFilters): Promise<PhysicalPosSalesSummary>;
  getTaxSummary(filters?: PhysicalPosReportFilters): Promise<PhysicalPosTaxSummary>;
  listSettlements(filters?: PhysicalPosSettlementFilters): Promise<PhysicalPosPage<PhysicalPosSettlementLine>>;
  iterateSettlements(filters?: PhysicalPosSettlementFilters): AsyncGenerator<PhysicalPosSettlementLine, void, void>;
  /** `physical_pos:payments`; 202 new / 200 replay. `null` key → a new UUID (returned as `idempotencyKey`). */
  startSettlement(deviceId: string, idempotencyKey?: string | null): Promise<PhysicalPosSettlementStartResult>;
  listSettlementRuns(filters?: PhysicalPosSettlementRunFilters): Promise<PhysicalPosPage<PhysicalPosSettlementRun>>;
  iterateSettlementRuns(filters?: PhysicalPosSettlementRunFilters): AsyncGenerator<PhysicalPosSettlementRun, void, void>;
  getSettlementRun(runId: string): Promise<PhysicalPosSettlementRun>;
  static parseWebhookEvent(
    rawBody: string | Buffer,
    headers: Record<string, string | string[] | undefined>,
    secretOrVerifier: string | WebhookVerifier,
    options?: WebhookVerifierOptions,
  ): PhysicalPosWebhookEvent;
}

// Management

export interface PhysicalPosImage {
  assetId: string;
  url: string;
}

export interface PhysicalPosStore {
  id: string;
  code: string;
  name: string;
  city: string | null;
  district: string | null;
  addressLine: string | null;
  timezone: string;
  storeStatus: 'ACTIVE' | 'ARCHIVED' | (string & {});
  externalRef: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalPosStoreListItem extends PhysicalPosStore {
  /** Active registers. */
  registerCount: number;
}

export interface PhysicalPosRegister {
  id: string;
  storeId: string;
  code: string;
  name: string;
  registerStatus: 'ACTIVE' | 'ARCHIVED' | (string & {});
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalPosAuditEvent {
  id: string;
  action: string;
  actorType: string;
  actorId: string;
  reasonCode: string | null;
  changes: Record<string, string | number | boolean | null>;
  requestId: string | null;
  createdAt: string;
}

export interface PhysicalPosTerminalAuditEvent {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actorType: string;
  actorId: string;
  reasonCode: string | null;
  changes: JsonObject;
  environment: string | null;
  createdAt: string;
}

export interface PhysicalPosTerminal {
  id: string;
  terminalCode: string;
  displayName: string;
  environment: string;
  vendorCode: string | null;
  virtualSerial: string | null;
  vendorTerminalRef: string | null;
  ownershipStatus: string;
  terminalStatus: 'ACTIVE' | 'SUSPENDED' | 'CLOSED' | (string & {});
  linkedDevice: {
    linkId: string;
    deviceId: string;
    displayName: string | null;
    serialNumber: string;
    lifecycleStatus: string;
    linkedAt: string;
  } | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface PhysicalPosTerminalDetail extends PhysicalPosTerminal {
  verifiedAt: string | null;
  verifiedVia: string | null;
  verificationEvidence: Array<{
    evidenceId: string;
    evidenceType: string;
    strength: string;
    deviceId: string | null;
    deviceKeyId: string | null;
    createdAt: string;
    revokedAt: string | null;
    revokeReason: string | null;
  }>;
}

export interface PhysicalPosTerminalAcquirer {
  /** Pass as `terminalAcquirerId` to choose this bank row for a payment. */
  id: string;
  terminalId: string;
  environment: string;
  vendorAcquirerRef: string;
  acquirerCode: string | null;
  acquirerDisplayName: string | null;
  mappingStatus: string;
  merchantNumber: string;
  terminalNumber: string;
  label: string | null;
  currencies: string[];
  verificationStatus: string;
  source: string;
  acquirerStatus: string;
  lastSyncedAt: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
}

/** A payment-provider row of a terminal (e.g. a meal card provider's merchant / terminal / product code). */
export interface PhysicalPosTerminalProvider {
  /** Pass as `terminalProviderId` to choose this provider row for a payment. */
  id: string;
  terminalId: string;
  environment: string;
  providerCode: string;
  vendorAccountId: string;
  merchantCode: string;
  terminalCode: string;
  productCode: string | null;
  label: string | null;
  providerStatus: 'ACTIVE' | 'DISABLED' | (string & {});
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalPosDeviceLink {
  id: string;
  terminalId: string;
  deviceId: string;
  validFrom: string;
  validTo: string | null;
  reasonCode: string;
  createdByType: string;
  createdById: string;
  createdAt: string;
}

export interface PhysicalPosRef {
  id: string;
  code: string;
  name: string;
}

export interface PhysicalPosDeviceSummary {
  id: string;
  displayName: string | null;
  vendorCode: string;
  modelId: string;
  modelDisplayName: string;
  modelImage: PhysicalPosImage | null;
  vendorFallbackImage: PhysicalPosImage | null;
  deviceType: string;
  formFactor: string;
  serialNumber: string;
  environment: string;
  lifecycleStatus: string;
  ownershipStatus: string;
  integrationChannel: string;
  appMode: string | null;
  store: PhysicalPosRef | null;
  register: PhysicalPosRef | null;
  logicalTerminal: { id: string; code: string } | null;
  createdAt: string;
}

export interface PhysicalPosDevice extends PhysicalPosDeviceSummary {
  vendorDeviceRef: string;
  channelVariant: string | null;
  externalRef: string | null;
  hardwareManufacturer: string | null;
  hardwareModel: string | null;
  verifiedAt: string | null;
  verifiedVia: string | null;
  vendorAccount: { id: string; label: string } | null;
  firstActivatedAt: string | null;
  retiredAt: string | null;
  source: string;
  fieldSources: Record<string, string>;
  drift: Array<{ field: string; source: string; observedAt: string }>;
  activeKey: { keyId: string; activatedAt: string; enrolledVia: string | null; fingerprint: string | null } | null;
  openActivationCode: { expiresAt: string } | null;
  rowVersion: number;
  updatedAt: string;
  /** Connection status and readiness for payment; filled in on `getDevice()` only, `null` in write results. */
  presence: PhysicalPosDevicePresence | null;
}

/**
 * Why a device is not ready for payment. Device-side reasons (`NEVER_SEEN`, `DISCONNECTED`, `STALE`,
 * `APP_UNHEALTHY`, `PAYMENT_APP_UNREACHABLE`) give `409 physical_pos.payment.device_offline` when a
 * payment starts; the others mean Lunixi cannot verify the status (`503 physical_pos.presence.unavailable`).
 * Open set.
 */
export type PhysicalPosNotReadyReason =
  | 'NEVER_SEEN'
  | 'DISCONNECTED'
  | 'STALE'
  | 'APP_UNHEALTHY'
  | 'PAYMENT_APP_UNREACHABLE'
  | 'WARMING_UP'
  | 'PRESENCE_DISABLED'
  | 'LINK_NOT_CONFIGURED'
  | 'LINK_DOWN'
  | 'STORE_UNAVAILABLE'
  | 'RECORD_LOST'
  | 'TENANT_MISMATCH'
  | (string & {});

/** `device.presence` — the device's status at the moment of the request. */
export interface PhysicalPosDevicePresence {
  connectionState: 'ONLINE' | 'OFFLINE' | 'UNKNOWN' | (string & {});
  lastSeenAt: string | null;
  stateChangedAt: string | null;
  /** `WILL` (connection dropped), `GOODBYE` (closed by the device) or `TIMEOUT` (no signal in time). */
  offlineReason: 'WILL' | 'GOODBYE' | 'TIMEOUT' | (string & {}) | null;
  appVersion: string | null;
  appHealthy: boolean | null;
  paymentAppReachable: boolean | null;
  /** Ready as far as the connection and the apps on the device are concerned. */
  readyForPayment: boolean;
  notReadyReason: PhysicalPosNotReadyReason | null;
  /** `LIVE`, `DB_FALLBACK` (last recorded status) or `NONE`. */
  source: 'LIVE' | 'DB_FALLBACK' | 'NONE' | (string & {});
  wakePaths: string[];
  /** A payment is running on the device; `null` when it could not be read. */
  busy: boolean | null;
}

export interface PhysicalPosDeviceAssignment {
  id: string;
  deviceId: string;
  store: PhysicalPosRef | null;
  register: PhysicalPosRef | null;
  validFrom: string;
  validTo: string | null;
  reasonCode: string;
  createdByType: string;
  createdById: string;
  createdAt: string;
}

export interface PhysicalPosOverview {
  stores: { active: number; archived: number };
  registers: { active: number; archived: number };
  terminals: { environment: string; open: number; closed: number };
  devices: {
    environment: string;
    total: number;
    active: number;
    pending: number;
    suspended: number;
    maintenance: number;
    retired: number;
    unverified: number;
  } | null;
  transactions: null;
  generatedAt: string;
}

export interface PhysicalPosVendor {
  code: string;
  displayName: string;
  status: string;
  fallbackImage: PhysicalPosImage | null;
}

export interface PhysicalPosDeviceModel {
  id: string;
  vendorCode: string;
  modelCode: string;
  displayName: string;
  deviceType: string;
  formFactor: string;
  fiscalCapable: boolean;
  status: string;
  image: PhysicalPosImage | null;
  vendorFallbackImage: PhysicalPosImage | null;
}

export interface PhysicalPosCatalogAcquirer {
  acquirerCode: string;
  displayName: string;
}

/** A write that takes an `Idempotency-Key` (201 new / 200 replay on create routes). */
export type PhysicalPosKeyedResult<T> = T & { statusCode: number; idempotencyKey: string };

export interface PhysicalPosEntityListFilters extends PhysicalPosPageFilters {
  /** Fills `totalCount` (filtered count; ask on the first page only). */
  includeTotal?: boolean;
}

export interface PhysicalPosStatusChangeRequest {
  rowVersion: number;
  /** Closed set checked by the gateway. */
  reasonCode: string;
}

export interface PhysicalPosCreateStoreRequest {
  code: string;
  name: string;
  city?: string;
  district?: string;
  addressLine?: string;
  timezone?: string;
  externalRef?: string;
}

export interface PhysicalPosUpdateStoreRequest {
  rowVersion: number;
  name?: string;
  city?: string | null;
  district?: string | null;
  addressLine?: string | null;
  timezone?: string;
  externalRef?: string | null;
}

export interface PhysicalPosCreateTerminalRequest {
  code: string;
  displayName: string;
  vendorCode?: string;
  virtualSerial?: string;
  vendorTerminalRef?: string;
}

export interface PhysicalPosAddTerminalAcquirerRequest {
  vendorAcquirerRef: string;
  merchantNumber: string;
  terminalNumber: string;
  label?: string;
  currencies: string[];
}

export interface PhysicalPosUpdateTerminalAcquirerRequest {
  rowVersion: number;
  label?: string | null;
  currencies?: string[];
  status?: string;
}

export interface PhysicalPosAddTerminalProviderRequest {
  /** Payment-provider vendor account (same environment); the provider comes from it. */
  vendorAccountId: string;
  merchantCode: string;
  terminalCode: string;
  /** Required by some providers (Metropol ProductId). */
  productCode?: string;
  label?: string;
}

export interface PhysicalPosUpdateTerminalProviderRequest {
  rowVersion: number;
  /** `null` clears the label. */
  label?: string | null;
  status?: 'ACTIVE' | 'DISABLED' | (string & {});
}

export interface PhysicalPosCreateDeviceRequest {
  vendorCode: string;
  deviceModelId: string;
  serialNumber: string;
  displayName?: string;
  externalRef?: string;
  storeId?: string;
  registerId?: string;
  integrationChannel: string;
  channelVariant?: string;
  appMode?: string;
}

export interface PhysicalPosUpdateDeviceRequest {
  rowVersion: number;
  displayName?: string | null;
  externalRef?: string | null;
  integrationChannel?: string;
  channelVariant?: string | null;
  appMode?: string | null;
}

export interface PhysicalPosDeviceFilters extends PhysicalPosEntityListFilters {
  storeId?: string;
  registerId?: string;
  vendorCode?: string;
  deviceModelId?: string;
  deviceType?: string;
  lifecycleStatus?: string;
  ownershipStatus?: string;
  integrationChannel?: string;
  /** Prefix of serial number, display name or external reference. */
  q?: string;
}

/** A device identity key (fingerprint only; the public key is never returned). */
export interface PhysicalPosDeviceKey {
  /** `pdk_` + 24 base64url characters (not a UUID). */
  keyId: string;
  algorithm: 'ED25519' | string;
  keyStatus: 'ACTIVE' | 'SUPERSEDED' | 'REVOKED' | string;
  enrolledVia: 'PAIRING' | 'ACTIVATION_CODE' | 'ROTATION' | string;
  /** Short fingerprint `XXXX-XXXX`. */
  fingerprint: string;
  lineageRootKeyId: string;
  rotatedFromKeyId: string | null;
  activatedAt: string;
  supersededAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  rowVersion: number;
}

export type PhysicalPosDeviceKeyRevokeReason =
  | 'DEVICE_LOST' | 'DEVICE_STOLEN' | 'KEY_COMPROMISED' | 'DEVICE_REPLACED' | 'MERCHANT_REQUEST' | 'OTHER';
export type PhysicalPosEnrollmentRevertReason = 'NOT_MY_DEVICE' | 'SUSPECTED_PHISHING' | 'WRONG_DEVICE' | 'OTHER';
export type PhysicalPosActivationCodeRevokeReason = 'MERCHANT_REVOKED' | 'DEVICE_LOST' | 'DEVICE_STOLEN' | 'OTHER';

/** Answer of a key revocation or enrollment revert. */
export interface PhysicalPosDeviceKeyWriteResult {
  key: PhysicalPosDeviceKey;
  /** The device's lifecycle status after the write. */
  lifecycleStatus: string;
  replayed: boolean;
}

export interface PhysicalPosActivationCodeRevocation {
  deviceId: string;
  revokedAt: string;
  revokeReason: string;
}

export class PhysicalPosManagementClient {
  constructor(api: ApiClient);
  getOverview(): Promise<PhysicalPosOverview>;
  listVendors(): Promise<PhysicalPosVendor[]>;
  listDeviceModels(filters?: { vendorCode?: string; deviceType?: string; status?: string }): Promise<PhysicalPosDeviceModel[]>;
  listAcquirers(): Promise<PhysicalPosCatalogAcquirer[]>;

  listStores(filters?: PhysicalPosEntityListFilters & { status?: string; q?: string }): Promise<PhysicalPosPage<PhysicalPosStoreListItem>>;
  iterateStores(filters?: PhysicalPosEntityListFilters & { status?: string; q?: string }): AsyncGenerator<PhysicalPosStoreListItem, void, void>;
  createStore(request: PhysicalPosCreateStoreRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ store: PhysicalPosStore; replayed: boolean }>>;
  getStore(storeId: string): Promise<{ store: PhysicalPosStore; registerSummary: { activeCount: number; archivedCount: number }; assignedDeviceCount: number }>;
  updateStore(storeId: string, request: PhysicalPosUpdateStoreRequest): Promise<PhysicalPosStore>;
  archiveStore(storeId: string, request: PhysicalPosStatusChangeRequest): Promise<{ store: PhysicalPosStore; archivedRegisterCount: number }>;
  restoreStore(storeId: string, request: PhysicalPosStatusChangeRequest): Promise<PhysicalPosStore>;
  listStoreAudit(storeId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosAuditEvent>>;
  iterateStoreAudit(storeId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosAuditEvent, void, void>;

  listRegisters(storeId: string, filters?: PhysicalPosEntityListFilters & { status?: string }): Promise<PhysicalPosPage<PhysicalPosRegister>>;
  iterateRegisters(storeId: string, filters?: PhysicalPosEntityListFilters & { status?: string }): AsyncGenerator<PhysicalPosRegister, void, void>;
  createRegister(storeId: string, request: { code: string; name: string }, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ register: PhysicalPosRegister; replayed: boolean }>>;
  updateRegister(registerId: string, request: { rowVersion: number; name?: string }): Promise<PhysicalPosRegister>;
  archiveRegister(registerId: string, request: PhysicalPosStatusChangeRequest): Promise<PhysicalPosRegister>;
  restoreRegister(registerId: string, request: PhysicalPosStatusChangeRequest): Promise<PhysicalPosRegister>;
  listRegisterAudit(registerId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosAuditEvent>>;
  iterateRegisterAudit(registerId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosAuditEvent, void, void>;

  listTerminals(filters?: PhysicalPosEntityListFilters & { status?: string; q?: string }): Promise<PhysicalPosPage<PhysicalPosTerminal>>;
  iterateTerminals(filters?: PhysicalPosEntityListFilters & { status?: string; q?: string }): AsyncGenerator<PhysicalPosTerminal, void, void>;
  createTerminal(request: PhysicalPosCreateTerminalRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ terminal: PhysicalPosTerminal; replayed: boolean }>>;
  getTerminal(terminalId: string): Promise<{ terminal: PhysicalPosTerminalDetail; acquirers: { items: PhysicalPosTerminalAcquirer[]; pageInfo: { hasMore: boolean; nextCursor: string | null; totalCount: number | null } } }>;
  updateTerminal(terminalId: string, request: { rowVersion: number; displayName?: string; vendorCode?: string }): Promise<PhysicalPosTerminal>;
  closeTerminal(terminalId: string, request: PhysicalPosStatusChangeRequest): Promise<PhysicalPosTerminal>;
  listTerminalAcquirers(terminalId: string, filters?: PhysicalPosEntityListFilters): Promise<PhysicalPosPage<PhysicalPosTerminalAcquirer>>;
  iterateTerminalAcquirers(terminalId: string, filters?: PhysicalPosEntityListFilters): AsyncGenerator<PhysicalPosTerminalAcquirer, void, void>;
  addTerminalAcquirer(terminalId: string, request: PhysicalPosAddTerminalAcquirerRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ acquirer: PhysicalPosTerminalAcquirer; replayed: boolean }>>;
  updateTerminalAcquirer(terminalAcquirerId: string, request: PhysicalPosUpdateTerminalAcquirerRequest): Promise<PhysicalPosTerminalAcquirer>;
  listTerminalProviders(terminalId: string, filters?: PhysicalPosEntityListFilters): Promise<PhysicalPosPage<PhysicalPosTerminalProvider>>;
  iterateTerminalProviders(terminalId: string, filters?: PhysicalPosEntityListFilters): AsyncGenerator<PhysicalPosTerminalProvider, void, void>;
  addTerminalProvider(terminalId: string, request: PhysicalPosAddTerminalProviderRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ provider: PhysicalPosTerminalProvider; replayed: boolean }>>;
  updateTerminalProvider(terminalProviderId: string, request: PhysicalPosUpdateTerminalProviderRequest): Promise<PhysicalPosTerminalProvider>;
  changeTerminalDevice(terminalId: string, request: { rowVersion: number; deviceId: string; reasonCode: string }): Promise<{ terminal: PhysicalPosTerminal; link: PhysicalPosDeviceLink }>;
  closeTerminalDeviceLink(terminalId: string, request: PhysicalPosStatusChangeRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ terminal: PhysicalPosTerminal; link: PhysicalPosDeviceLink | null; replayed: boolean }>>;
  listTerminalLinks(terminalId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosDeviceLink>>;
  iterateTerminalLinks(terminalId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosDeviceLink, void, void>;
  listTerminalAudit(terminalId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosTerminalAuditEvent>>;
  iterateTerminalAudit(terminalId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosTerminalAuditEvent, void, void>;

  listDevices(filters?: PhysicalPosDeviceFilters): Promise<PhysicalPosPage<PhysicalPosDeviceSummary>>;
  iterateDevices(filters?: PhysicalPosDeviceFilters): AsyncGenerator<PhysicalPosDeviceSummary, void, void>;
  createDevice(request: PhysicalPosCreateDeviceRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ device: PhysicalPosDevice; replayed: boolean }>>;
  getDevice(deviceId: string): Promise<PhysicalPosDevice>;
  updateDevice(deviceId: string, request: PhysicalPosUpdateDeviceRequest): Promise<PhysicalPosDevice>;
  assignDevice(deviceId: string, request: { rowVersion: number; storeId: string; registerId?: string | null; reasonCode: string }): Promise<{ device: PhysicalPosDevice; assignment: PhysicalPosDeviceAssignment; previousAssignmentId: string | null }>;
  closeDeviceAssignment(deviceId: string, request: PhysicalPosStatusChangeRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ device: PhysicalPosDevice; closedAssignment: PhysicalPosDeviceAssignment | null; replayed: boolean }>>;
  changeDeviceLifecycle(deviceId: string, request: { rowVersion: number; target: 'ACTIVE' | 'SUSPENDED' | 'MAINTENANCE'; reasonCode: string }): Promise<PhysicalPosDevice>;
  retireDevice(deviceId: string, request: PhysicalPosStatusChangeRequest, idempotencyKey?: string | null): Promise<PhysicalPosKeyedResult<{ device: PhysicalPosDevice; replayed: boolean }>>;
  listDeviceAssignments(deviceId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosDeviceAssignment>>;
  iterateDeviceAssignments(deviceId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosDeviceAssignment, void, void>;
  listDeviceAudit(deviceId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosAuditEvent>>;
  iterateDeviceAudit(deviceId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosAuditEvent, void, void>;

  /** `physical_pos:view`. */
  listDeviceKeys(deviceId: string, filters?: PhysicalPosPageFilters): Promise<PhysicalPosPage<PhysicalPosDeviceKey>>;
  iterateDeviceKeys(deviceId: string, filters?: PhysicalPosPageFilters): AsyncGenerator<PhysicalPosDeviceKey, void, void>;
  /** `physical_pos:identity`; `rowVersion` is the key's. */
  revokeDeviceKey(deviceId: string, keyId: string, request: { rowVersion: number; reasonCode: PhysicalPosDeviceKeyRevokeReason | string }): Promise<PhysicalPosDeviceKeyWriteResult>;
  /** `physical_pos:identity`; revokes the key and suspends the device. */
  revertDeviceEnrollment(deviceId: string, keyId: string, request: { reasonCode: PhysicalPosEnrollmentRevertReason | string }): Promise<PhysicalPosDeviceKeyWriteResult>;
  /** `physical_pos:identity`. */
  revokeActivationCode(deviceId: string, request: { reasonCode: PhysicalPosActivationCodeRevokeReason | string }): Promise<PhysicalPosActivationCodeRevocation>;

  /** End-of-day policy: reads `physical_pos:view`, writes `physical_pos:manage`. */
  getAccountSettlementPolicy(): Promise<PhysicalPosSettlementPolicy>;
  setAccountSettlementPolicy(request: PhysicalPosSettlementPolicyRequest): Promise<PhysicalPosSettlementPolicy>;
  /** Resets the account level to MANUAL. */
  clearAccountSettlementPolicy(expectedRowVersion?: number | null): Promise<PhysicalPosSettlementPolicy>;
  getStoreSettlementPolicy(storeId: string): Promise<PhysicalPosSettlementPolicy>;
  setStoreSettlementPolicy(storeId: string, request: PhysicalPosSettlementPolicyRequest): Promise<PhysicalPosSettlementPolicy>;
  /** Removes the store override (its devices inherit the account level). */
  clearStoreSettlementPolicy(storeId: string, expectedRowVersion?: number | null): Promise<PhysicalPosSettlementPolicy>;
  getDeviceSettlementPolicy(deviceId: string): Promise<PhysicalPosSettlementPolicy>;
  setDeviceSettlementPolicy(deviceId: string, request: PhysicalPosSettlementPolicyRequest): Promise<PhysicalPosSettlementPolicy>;
  /** Removes the device override (it inherits its store / account policy). */
  clearDeviceSettlementPolicy(deviceId: string, expectedRowVersion?: number | null): Promise<PhysicalPosSettlementPolicy>;
  getEffectiveSettlementPolicy(deviceId: string): Promise<PhysicalPosEffectiveSettlementPolicy>;
}
// ── Route tables (subscriptions, KYC, identity, marketplace) ────────────────

/** One gateway route as the SDK sends it; checked before anything leaves the process. */
export interface ProductRoute {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path template; `:name` segments are filled from arguments. */
  readonly path: string;
  /** Sent with the per-request Ed25519 signature. */
  readonly stepUp: boolean;
  /** The `Idempotency-Key` header: required, accepted, or not taken. */
  readonly idempotencyKey: 'required' | 'optional' | 'none';
  readonly required?: readonly string[];
  readonly optional?: readonly string[];
  /** The body is an object the gateway validates (no SDK field list). */
  readonly free?: boolean;
  /** An empty body is sent as no body. */
  readonly optionalBody?: boolean;
  readonly query?: readonly string[];
  /** Any scalar filter is passed on. */
  readonly anyQuery?: boolean;
}

/** A list answer: `items` plus the opaque cursor to send back. */
export interface ProductPage<T = JsonObject> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Only when the gateway reports it. */
  totalCount: number | null;
  raw: unknown;
}

// ── Subscriptions ───────────────────────────────────────────────────────────

export const SubscriptionStatus: {
  readonly PENDING: 'PENDING';
  readonly TRIALING: 'TRIALING';
  readonly ACTIVE: 'ACTIVE';
  readonly PAST_DUE: 'PAST_DUE';
  readonly UNPAID: 'UNPAID';
  readonly PAUSED: 'PAUSED';
  readonly UPGRADED: 'UPGRADED';
  readonly DOWNGRADED: 'DOWNGRADED';
  readonly CANCELED: 'CANCELED';
  readonly EXPIRED: 'EXPIRED';
};
export type SubscriptionStatusValue = (typeof SubscriptionStatus)[keyof typeof SubscriptionStatus];
/** `TRIALING`, `ACTIVE`, `PAST_DUE`: the subscription may be billed. */
export const SUBSCRIPTION_ACTIVE_STATES: readonly SubscriptionStatusValue[];
/** `UPGRADED`, `DOWNGRADED`, `CANCELED`, `EXPIRED`. */
export const SUBSCRIPTION_TERMINAL_STATES: readonly SubscriptionStatusValue[];

export const SubscriptionInvoiceStatus: {
  readonly DRAFT: 'DRAFT';
  readonly OPEN: 'OPEN';
  readonly PAID: 'PAID';
  readonly UNCOLLECTIBLE: 'UNCOLLECTIBLE';
  readonly VOID: 'VOID';
};
export type SubscriptionInvoiceStatusValue = (typeof SubscriptionInvoiceStatus)[keyof typeof SubscriptionInvoiceStatus];

export const SubscriptionCollectionMethod: { readonly AUTO_CHARGE: 'AUTO_CHARGE'; readonly SEND_INVOICE: 'SEND_INVOICE'; readonly MANUAL: 'MANUAL' };
export type SubscriptionCollectionMethodValue = (typeof SubscriptionCollectionMethod)[keyof typeof SubscriptionCollectionMethod];

export const SubscriptionBillingFrequency: { readonly DAILY: 'DAILY'; readonly WEEKLY: 'WEEKLY'; readonly MONTHLY: 'MONTHLY'; readonly YEARLY: 'YEARLY' };
export type SubscriptionBillingFrequencyValue = (typeof SubscriptionBillingFrequency)[keyof typeof SubscriptionBillingFrequency];

export const SubscriptionCardVerificationMode: { readonly NONE: 'NONE'; readonly ON_ADD: 'ON_ADD'; readonly FIRST_CHARGE: 'FIRST_CHARGE' };
export type SubscriptionCardVerificationModeValue = (typeof SubscriptionCardVerificationMode)[keyof typeof SubscriptionCardVerificationMode];

export const SubscriptionPlanChangeBehavior: { readonly IMMEDIATE: 'IMMEDIATE'; readonly NEXT_PERIOD: 'NEXT_PERIOD' };
export type SubscriptionPlanChangeBehaviorValue = (typeof SubscriptionPlanChangeBehavior)[keyof typeof SubscriptionPlanChangeBehavior];

export const SubscriptionPortalSdkMode: { readonly FULL: 'FULL'; readonly HEADLESS: 'HEADLESS'; readonly HYBRID: 'HYBRID' };
export type SubscriptionPortalSdkModeValue = (typeof SubscriptionPortalSdkMode)[keyof typeof SubscriptionPortalSdkMode];

export const SUBSCRIPTION_PORTAL_HOSTED_BASE: 'https://portal.lunixi.com';

export const SubscriptionEvents: {
  readonly CREATED: 'subscription.created';
  readonly ACTIVATED: 'subscription.activated';
  readonly TRIAL_WILL_END: 'subscription.trial_will_end';
  readonly PAUSED: 'subscription.paused';
  readonly RESUMED: 'subscription.resumed';
  readonly CANCEL_SCHEDULED: 'subscription.cancel_scheduled';
  readonly CANCELED: 'subscription.canceled';
  readonly UPGRADED: 'subscription.upgraded';
  readonly DOWNGRADED: 'subscription.downgraded';
  readonly PLAN_CHANGE_SCHEDULED: 'subscription.plan_change_scheduled';
  readonly PENDING_CHANGE_APPLIED: 'subscription.pending_change_applied';
  readonly PAYMENT_CARD_SWAPPED: 'subscription.payment_card_swapped';
  readonly PAYMENT_METHOD_LOST: 'subscription.payment_method_lost';
  /** A charge stopped because of the routing pin; `SubscriptionRoutingPinBlockedData`. */
  readonly ROUTING_PIN_BLOCKED: 'subscription.routing_pin_blocked';
  readonly INVOICE_CREATED: 'invoice.created';
  readonly INVOICE_PAID: 'invoice.paid';
  readonly INVOICE_PAYMENT_FAILED: 'invoice.payment_failed';
  readonly INVOICE_VOIDED: 'invoice.voided';
  readonly CARD_ADDED: 'card.added';
  readonly CARD_SET_DEFAULT: 'card.set_default';
  readonly CARD_UPDATED: 'card.updated';
  readonly CARD_DEACTIVATED: 'card.deactivated';
  readonly CARD_EXPIRING_SOON: 'card.expiring_soon';
  readonly CARD_EXPIRED: 'card.expired';
};
export type SubscriptionEventType = (typeof SubscriptionEvents)[keyof typeof SubscriptionEvents];
export const SUBSCRIPTION_EVENT_TYPES: readonly SubscriptionEventType[];
export const SUBSCRIPTION_BILLING_RULE_FIELDS: readonly ['frequency', 'interval', 'byMonthDay', 'byWeekDay', 'timezone', 'lastDayOfMonthFix', 'count'];
export const SUBSCRIPTION_ROUTING_FIELDS: readonly ['requested', 'blocked'];
export const SUBSCRIPTION_ROUTING_BLOCK_FIELDS: readonly ['code', 'reason', 'at'];
export const SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS: readonly ['subscriptionId', 'invoiceId', 'routing', 'code', 'reason', 'blockedAt'];

export type SubscriptionOperation =
  | 'create' | 'get' | 'list' | 'cancel' | 'pause' | 'resume' | 'changePlan' | 'updateRouting' | 'auditLogs'
  | 'plans.create' | 'plans.get' | 'plans.list' | 'plans.update' | 'plans.archive' | 'plans.translations' | 'plans.upsertTranslation'
  | 'customers.upsert' | 'customers.get' | 'customers.getByExternalId' | 'customers.list' | 'customers.creditBalance' | 'customers.adjustCredit' | 'customers.archive'
  | 'cards.add' | 'cards.get' | 'cards.list' | 'cards.setDefault' | 'cards.deactivate' | 'cards.verify' | 'cards.update'
  | 'invoices.list' | 'invoices.get' | 'invoices.void' | 'invoices.retryCharge'
  | 'portal.createSdkSession' | 'portal.createPortalLink' | 'portal.listLinks' | 'portal.getLink' | 'portal.updateLink' | 'portal.revokeLink'
  | 'portal.linkActivity' | 'portal.sendInvite' | 'portal.getSettings' | 'portal.updateSettings'
  | 'products.create' | 'products.list' | 'products.get' | 'products.update' | 'products.archive' | 'products.translations' | 'products.upsertTranslation'
  | 'features.create' | 'features.list' | 'features.get' | 'features.update' | 'features.delete' | 'features.translations' | 'features.upsertTranslation'
  | 'addons.create' | 'addons.list' | 'addons.update' | 'addons.deactivate'
  | 'usage.record' | 'usage.checkEntitlement';
/** Every subscription route: method, path, `Idempotency-Key` rule, body and query fields. */
export const SUBSCRIPTION_ROUTES: Readonly<Record<SubscriptionOperation, ProductRoute>>;

/** True while the subscription (or its status) may be billed. */
export function isSubscriptionActive(subscription: Subscription | string | null | undefined): boolean;
export function isSubscriptionTerminal(subscription: Subscription | string | null | undefined): boolean;
/** `<base>/?token=<token>` of a hosted portal link. */
export function subscriptionPortalUrl(link: SubscriptionPortalLink | string, base?: string): string;

/** Subscription lists: send `nextPageToken` back as `pageToken`. */
export interface SubscriptionPage<T = JsonObject> {
  items: T[];
  nextPageToken: string | null;
  hasMore: boolean;
  pageSize: number;
  totalCount: number | null;
  raw: unknown;
}
export interface SubscriptionCursorFilters {
  pageSize?: number;
  pageToken?: string;
}

export interface SubscriptionCreateRequest {
  customerId: string;
  planId: string;
  /** Or pass it as the second argument; sent in the header and the body. */
  idempotencyKey?: string;
  paymentCardId?: string;
  paymentMethodId?: string;
  collectionMethod?: SubscriptionCollectionMethodValue;
  priceUpdatePolicy?: string;
  entitlementPolicy?: string;
  billingTimezone?: string;
  /** ISO-8601; the subscription is `PENDING` until then. */
  startsAt?: string;
  /** Charge on the next billing tick instead of the first occurrence. */
  chargeOnCreate?: boolean;
  billingCycleAnchorOverride?: string;
  skipTrial?: boolean;
  metadata?: JsonObject;
  /**
   * Stored on the subscription and sent with every period charge and retry.
   * No 3D Secure step on these charges: a `STRICT` target that cannot charge
   * without it answers 422 `payment.routing.pin_not_eligible`.
   */
  routing?: RoutingPin;
}

/** `routing` of a subscription with a pin (`SUBSCRIPTION_ROUTING_FIELDS`). */
export interface SubscriptionRouting {
  /** The pin; a field not given is `null`. */
  requested: { providerCode: string | null; credentialId: string | null; mode: RoutingPinModeValue };
  /** Set while charges are stopped by the pin; `null` otherwise. */
  blocked: SubscriptionRoutingBlock | null;
}

/** `routing.blocked` (`SUBSCRIPTION_ROUTING_BLOCK_FIELDS`). */
export interface SubscriptionRoutingBlock {
  /** The `payment.routing.*` error code. */
  code: RoutingPinErrorCodeValue | string;
  reason: RoutingPinReasonValue | string | null;
  /** ISO-8601. */
  at: string | null;
}

/** `data` of `subscription.routing_pin_blocked` (`SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS`). */
export interface SubscriptionRoutingPinBlockedData {
  subscriptionId: string;
  invoiceId: string;
  routing: { providerCode: string | null; credentialId: string | null; mode: RoutingPinModeValue } | null;
  code: RoutingPinErrorCodeValue | string;
  reason: RoutingPinReasonValue | string | null;
  /** ISO-8601. */
  blockedAt: string | null;
  [key: string]: unknown;
}

export interface Subscription extends JsonObject {
  id: string;
  referenceCode?: string;
  merchantId?: string;
  customerId: string;
  planId: string;
  planVersion?: number;
  status: SubscriptionStatusValue | string;
  /** Price snapshot in minor units. */
  priceSnapshotAmount?: string;
  priceSnapshotCurrency?: string;
  collectionMethod?: SubscriptionCollectionMethodValue | string;
  billingTimezone?: string;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  nextBillingAt?: string | null;
  trialStart?: string | null;
  trialEnd?: string | null;
  pausedAt?: string | null;
  canceledAt?: string | null;
  cancelEffectiveAt?: string | null;
  cancelAtPeriodEnd?: boolean;
  dunningStep?: number;
  pendingChangeType?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Only on a subscription with a pin. */
  routing?: SubscriptionRouting;
}

export interface SubscriptionChangePlanRequest {
  newPlanId: string;
  behavior?: SubscriptionPlanChangeBehaviorValue;
  reason?: string;
  idempotencyKey?: string;
}

export interface SubscriptionBillingRule {
  frequency: SubscriptionBillingFrequencyValue;
  /** Default 1. */
  interval?: number;
  /** Days of month, 1–31. */
  byMonthDay?: number[];
  /** MO, TU, WE, TH, FR, SA, SU. */
  byWeekDay?: string[];
  timezone?: string;
  lastDayOfMonthFix?: boolean;
  /** Number of occurrences (0 = unlimited). */
  count?: number;
}

export interface SubscriptionPlanCreateRequest {
  productId: string;
  code: string;
  name: string;
  /** Minor units (`"9900"`); `"0"` for a free plan. */
  price: string;
  currency: string;
  billing: SubscriptionBillingRule;
  description?: string;
  trialPeriodDays?: number;
  maxDunningAttempts?: number;
  dunningScheduleDays?: number[];
  gracePeriodDays?: number;
  metadata?: JsonObject;
}

export interface SubscriptionPlan extends JsonObject {
  id: string;
  referenceCode?: string;
  productId: string;
  code: string;
  name: string;
  description?: string;
  /** Minor units. */
  price: string;
  currency: string;
  trialPeriodDays?: number;
  billing?: SubscriptionBillingRule & JsonObject;
  isActive?: boolean;
  version?: number;
}

export const SubscriptionCustomerErrorCode: {
  readonly FIELD_REQUIRED: 'subscription.customer.field_required';
  readonly FIELD_INVALID: 'subscription.customer.field_invalid';
};

/**
 * `PUT /subscriptions/customers`. Renewals and collection attempts take the
 * buyer from this record, so the identity, contact and billing address are
 * required (400 `subscription.customer.field_required`).
 */
export interface SubscriptionCustomerUpsertRequest {
  /** Your own customer key. */
  externalId: string;
  name: string;
  surname: string;
  email: string;
  gsmNumber: string;
  /** Turkish ID number or passport number. */
  identityNumber: string;
  billingAddress: string;
  billingCity: string;
  billingCountry: string;
  billingZipCode: string;
  /** Defaults to the customer's full name. */
  billingContactName?: string;
  shippingContactName?: string;
  shippingAddress?: string;
  shippingCity?: string;
  shippingCountry?: string;
  shippingZipCode?: string;
}

export interface SubscriptionCustomer extends JsonObject {
  id: string;
  externalId: string;
  email?: string;
  name?: string;
  defaultPaymentCardId?: string | null;
}

/** A saved card from the checkout SDK's token; never a card number or security code. */
export interface SubscriptionCardAddRequest {
  customerId: string;
  paymentMethodToken: string;
  brand?: string;
  last4?: string;
  bin?: string;
  expireMonth?: number;
  expireYear?: number;
  cardholderName?: string;
  isDefault?: boolean;
  nickname?: string;
  verificationMode?: SubscriptionCardVerificationModeValue;
  supportedCurrencies?: string[];
}

export interface SubscriptionCard extends JsonObject {
  id: string;
  customerId: string;
  brand?: string;
  last4?: string;
  expireMonth?: number;
  expireYear?: number;
  isDefault?: boolean;
  isActive?: boolean;
  nickname?: string;
}

export interface SubscriptionInvoice extends JsonObject {
  id: string;
  referenceCode?: string;
  invoiceNumber?: string;
  subscriptionId: string;
  status: SubscriptionInvoiceStatusValue | string;
  currency: string;
  /** Minor units. */
  totalAmount?: string;
  subtotalAmount?: string;
  taxAmount?: string;
  amountPaid?: string;
  attemptCount?: number;
  paymentIntentId?: string | null;
  paymentErrorCode?: string;
  invoicePdfUrl?: string | null;
  billingPeriodStart?: string | null;
  billingPeriodEnd?: string | null;
}

/** Hand `portalToken`, `sessionProof`, `proofNonce` and `proofExpiresAt` to the browser portal SDK. */
export interface SubscriptionPortalSession extends JsonObject {
  portalToken: string;
  sessionProof: string;
  proofNonce: string;
  proofExpiresAt?: string | null;
}

export interface SubscriptionPortalLink extends JsonObject {
  id: string;
  /** Opens the hosted portal (`subscriptionPortalUrl(link)`). */
  token: string;
  customerId: string;
  status?: string;
  expiresAt?: string | null;
}

export class SubscriptionPlans {
  constructor(api: ApiClient);
  create(request: SubscriptionPlanCreateRequest, idempotencyKey?: string | null): Promise<SubscriptionPlan>;
  get(planId: string): Promise<SubscriptionPlan>;
  list(filters?: SubscriptionCursorFilters & { productId?: string; includeArchived?: boolean }): Promise<SubscriptionPage<SubscriptionPlan>>;
  update(planId: string, changes: JsonObject): Promise<SubscriptionPlan>;
  archive(planId: string): Promise<SubscriptionPlan>;
  translations(planId: string): Promise<JsonObject>;
  upsertTranslation(planId: string, locale: string, translation: JsonObject): Promise<JsonObject>;
}

export class SubscriptionCustomers {
  constructor(api: ApiClient);
  upsert(request: SubscriptionCustomerUpsertRequest, idempotencyKey?: string | null): Promise<SubscriptionCustomer>;
  get(customerId: string): Promise<SubscriptionCustomer>;
  getByExternalId(externalId: string): Promise<SubscriptionCustomer>;
  list(filters?: SubscriptionCursorFilters & { search?: string; includeArchived?: boolean }): Promise<SubscriptionPage<SubscriptionCustomer>>;
  creditBalance(customerId: string): Promise<JsonObject>;
  /** `{ amountMinor, currency, reason, type, … }`; `amountMinor` is a minor-unit string. */
  adjustCredit(customerId: string, adjustment: JsonObject): Promise<JsonObject>;
  archive(customerId: string): Promise<SubscriptionCustomer>;
}

export class SubscriptionCards {
  constructor(api: ApiClient);
  add(request: SubscriptionCardAddRequest, idempotencyKey?: string | null): Promise<SubscriptionCard>;
  get(cardId: string): Promise<SubscriptionCard>;
  list(customerId: string, options?: SubscriptionCursorFilters & { includeInactive?: boolean }): Promise<SubscriptionPage<SubscriptionCard>>;
  setDefault(cardId: string): Promise<SubscriptionCard>;
  deactivate(cardId: string, reason?: string | null): Promise<SubscriptionCard>;
  verify(cardId: string, options?: JsonObject): Promise<SubscriptionCard>;
  update(cardId: string, changes: JsonObject): Promise<SubscriptionCard>;
}

export class SubscriptionInvoices {
  constructor(api: ApiClient);
  list(filters?: SubscriptionCursorFilters & { subscriptionId?: string; status?: SubscriptionInvoiceStatusValue | string }): Promise<SubscriptionPage<SubscriptionInvoice>>;
  get(invoiceId: string): Promise<SubscriptionInvoice>;
  void(invoiceId: string, reason?: string | null): Promise<SubscriptionInvoice>;
  retryCharge(invoiceId: string, idempotencyKey?: string | null): Promise<SubscriptionInvoice>;
}

export class SubscriptionPortal {
  constructor(api: ApiClient);
  /** `origin` must be allow-listed for the portal. */
  createSdkSession(customerId: string, origin: string, options?: { sdkMode?: SubscriptionPortalSdkModeValue; portalLinkId?: string }): Promise<SubscriptionPortalSession>;
  createPortalLink(customerId: string, options?: JsonObject): Promise<SubscriptionPortalLink>;
  listLinks(filters?: { customerId?: string; status?: string; limit?: number }): Promise<ProductPage<SubscriptionPortalLink>>;
  getLink(linkId: string): Promise<SubscriptionPortalLink>;
  updateLink(linkId: string, changes: JsonObject): Promise<SubscriptionPortalLink>;
  revokeLink(linkId: string, reason?: string | null): Promise<JsonObject>;
  linkActivity(linkId: string): Promise<JsonObject>;
  sendInvite(invite: JsonObject): Promise<JsonObject>;
  getSettings(): Promise<JsonObject>;
  updateSettings(settings: JsonObject): Promise<JsonObject>;
}

export class SubscriptionProducts {
  constructor(api: ApiClient);
  create(product: JsonObject): Promise<JsonObject>;
  list(filters?: { limit?: number; cursor?: string; active?: boolean }): Promise<ProductPage>;
  get(productId: string): Promise<JsonObject>;
  update(productId: string, changes: JsonObject): Promise<JsonObject>;
  archive(productId: string): Promise<JsonObject>;
  translations(productId: string): Promise<JsonObject>;
  upsertTranslation(productId: string, locale: string, translation: JsonObject): Promise<JsonObject>;
}

export class SubscriptionFeatures {
  constructor(api: ApiClient);
  create(feature: JsonObject): Promise<JsonObject>;
  list(filters?: Record<string, string | number | boolean>): Promise<ProductPage>;
  get(featureId: string): Promise<JsonObject>;
  update(featureId: string, changes: JsonObject): Promise<JsonObject>;
  delete(featureId: string): Promise<JsonObject>;
  translations(featureId: string): Promise<JsonObject>;
  upsertTranslation(featureId: string, locale: string, translation: JsonObject): Promise<JsonObject>;
}

export class SubscriptionAddons {
  constructor(api: ApiClient);
  create(addon: JsonObject): Promise<JsonObject>;
  list(filters?: Record<string, string | number | boolean>): Promise<ProductPage>;
  update(addonId: string, changes: JsonObject): Promise<JsonObject>;
  deactivate(addonId: string): Promise<JsonObject>;
}

export class SubscriptionUsage {
  constructor(api: ApiClient);
  record(usage: JsonObject): Promise<JsonObject>;
  checkEntitlement(check: JsonObject): Promise<JsonObject>;
}

/** Subscriptions (`/api/v1/subscriptions/*`), bearer-only. */
export class SubscriptionsClient {
  constructor(api: ApiClient);
  readonly plans: SubscriptionPlans;
  readonly customers: SubscriptionCustomers;
  readonly cards: SubscriptionCards;
  readonly invoices: SubscriptionInvoices;
  readonly portal: SubscriptionPortal;
  readonly products: SubscriptionProducts;
  readonly features: SubscriptionFeatures;
  readonly addons: SubscriptionAddons;
  readonly usage: SubscriptionUsage;
  /** The `Idempotency-Key` is required: the argument or `request.idempotencyKey`. */
  create(request: SubscriptionCreateRequest, idempotencyKey?: string | null): Promise<Subscription>;
  get(subscriptionId: string): Promise<Subscription>;
  list(filters?: SubscriptionCursorFilters & { customerId?: string; status?: SubscriptionStatusValue | string }): Promise<SubscriptionPage<Subscription>>;
  cancel(subscriptionId: string, options?: { atPeriodEnd?: boolean; reason?: string }): Promise<Subscription>;
  /** `resumeAt`: ISO-8601. */
  pause(subscriptionId: string, resumeAt?: string | null): Promise<Subscription>;
  resume(subscriptionId: string): Promise<Subscription>;
  changePlan(subscriptionId: string, request: SubscriptionChangePlanRequest, idempotencyKey?: string | null): Promise<Subscription>;
  /** `POST …/subscriptions/:id/routing`: a new pin, or `null` to remove it. `reason` ≤ 500 characters. */
  updateRouting(subscriptionId: string, routing: RoutingPin | null, options?: { reason?: string }): Promise<Subscription>;
  auditLogs(subscriptionId: string, filters?: { limit?: number; pageToken?: string }): Promise<SubscriptionPage>;
}

// ── KYC / KYB / evidence ────────────────────────────────────────────────────

export const KycSessionType: { readonly KYC: 'KYC'; readonly KYB: 'KYB'; readonly EVIDENCE: 'EVIDENCE' };
export type KycSessionTypeValue = (typeof KycSessionType)[keyof typeof KycSessionType];

export const KycSessionStatus: {
  readonly CREATED: 'CREATED';
  readonly INITIATED: 'INITIATED';
  readonly DOCUMENT_SUBMITTED: 'DOCUMENT_SUBMITTED';
  readonly PROCESSING: 'PROCESSING';
  readonly AWAITING_PROVIDER_CALLBACK: 'AWAITING_PROVIDER_CALLBACK';
  readonly AWAITING_ADDITIONAL_DOCUMENT: 'AWAITING_ADDITIONAL_DOCUMENT';
  readonly AWAITING_USER_ACTION: 'AWAITING_USER_ACTION';
  readonly UNDER_REVIEW: 'UNDER_REVIEW';
  readonly PENDING_ADDITIONAL_INFO: 'PENDING_ADDITIONAL_INFO';
  readonly RESCREEN_REQUIRED: 'RESCREEN_REQUIRED';
  readonly REOPENED: 'REOPENED';
  readonly APPROVED: 'APPROVED';
  readonly REJECTED: 'REJECTED';
  readonly MANUAL_REVIEW: 'MANUAL_REVIEW';
  readonly EXPIRED: 'EXPIRED';
  readonly ABANDONED: 'ABANDONED';
  readonly CANCELLED: 'CANCELLED';
};
export type KycSessionStatusValue = (typeof KycSessionStatus)[keyof typeof KycSessionStatus];
export const KYC_SESSION_TERMINAL_STATES: readonly KycSessionStatusValue[];

export const KycEvidencePurpose: {
  readonly IDENTITY_VERIFICATION: 'IDENTITY_VERIFICATION';
  readonly BUSINESS_VERIFICATION: 'BUSINESS_VERIFICATION';
  readonly PROOF_OF_FUNDS: 'PROOF_OF_FUNDS';
  readonly PROOF_OF_ADDRESS: 'PROOF_OF_ADDRESS';
  readonly SOURCE_OF_FUNDS: 'SOURCE_OF_FUNDS';
  readonly SOURCE_OF_WEALTH: 'SOURCE_OF_WEALTH';
  readonly TRANSACTION_EVIDENCE: 'TRANSACTION_EVIDENCE';
  readonly CARD_OWNERSHIP: 'CARD_OWNERSHIP';
  readonly PAYMENT_METHOD_OWNERSHIP: 'PAYMENT_METHOD_OWNERSHIP';
  readonly PAYOUT_EVIDENCE: 'PAYOUT_EVIDENCE';
  readonly MERCHANT_ONBOARDING: 'MERCHANT_ONBOARDING';
};
export type KycEvidencePurposeValue = (typeof KycEvidencePurpose)[keyof typeof KycEvidencePurpose];

export const KycAssuranceLevel: { readonly NONE: 'NONE'; readonly NOT_PERFORMED: 'NOT_PERFORMED'; readonly LOW: 'LOW'; readonly SUBSTANTIAL: 'SUBSTANTIAL'; readonly HIGH: 'HIGH' };
export type KycAssuranceLevelValue = (typeof KycAssuranceLevel)[keyof typeof KycAssuranceLevel];

/** Keys of `session.decision.assuranceSnapshot.achieved`. */
export const KycAssuranceDomain: {
  readonly IDENTITY: 'identity_evidence_strength';
  readonly DOCUMENT: 'document_authenticity_level';
  readonly BIOMETRIC: 'possession_biometric_binding';
  readonly AUTHORITATIVE: 'authoritative_source_level';
  readonly ADDRESS: 'address_assurance';
  readonly AML: 'aml_freshness';
  readonly HUMAN_REVIEW: 'human_review_level';
};
export type KycAssuranceDomainValue = (typeof KycAssuranceDomain)[keyof typeof KycAssuranceDomain];

export const KycEvents: {
  readonly SESSION_CREATED: 'kyc.session.created';
  readonly SESSION_INITIATED: 'kyc.session.initiated';
  readonly SESSION_EXPIRED: 'kyc.session.expired';
  readonly SESSION_ABANDONED: 'kyc.session.abandoned';
  readonly SESSION_CANCELLED: 'kyc.session.cancelled';
  readonly DOCUMENT_RECEIVED: 'kyc.document.received';
  readonly DOCUMENT_REJECTED: 'kyc.document.rejected';
  readonly LIVENESS_COMPLETED: 'kyc.liveness.completed';
  readonly PROCESSING_STARTED: 'kyc.processing.started';
  readonly MANUAL_REVIEW_REQUIRED: 'kyc.manual_review.required';
  readonly APPROVED: 'kyc.approved';
  readonly REJECTED: 'kyc.rejected';
  readonly RESCREEN_REQUIRED: 'kyc.rescreen.required';
  readonly KYB_SESSION_CREATED: 'kyb.session.created';
  readonly KYB_COMPANY_VERIFIED: 'kyb.company.verified';
  readonly KYB_COMPANY_NOT_FOUND: 'kyb.company.not_found';
  readonly KYB_UBO_PENDING: 'kyb.ubo.pending';
  readonly KYB_RELATED_KYC_REQUIRED: 'kyb.related_kyc.required';
  readonly KYB_RELATED_KYC_COMPLETED: 'kyb.related_kyc.completed';
  readonly KYB_MANUAL_REVIEW_REQUIRED: 'kyb.manual_review.required';
  readonly KYB_APPROVED: 'kyb.approved';
  readonly KYB_REJECTED: 'kyb.rejected';
  readonly SCREENING_MATCH_DETECTED: 'screening.match.detected';
  readonly SCREENING_FALSE_POSITIVE_CLEARED: 'screening.false_positive.cleared';
  readonly MONITORING_ALERT_CREATED: 'ongoing_monitoring.alert.created';
};
export type KycEventType = (typeof KycEvents)[keyof typeof KycEvents];
export const KYC_EVENT_TYPES: readonly KycEventType[];
export const KYC_SESSION_TTL_MAX_MINUTES: 1440;

export type KycOperation =
  | 'createSession' | 'getSession' | 'listSessions' | 'setJurisdiction' | 'setPrimaryDocument' | 'uploadDocument'
  | 'timeline' | 'submit' | 'manualReview' | 'evidenceRequest' | 'merchantPolicy' | 'updateMerchantPolicy'
  | 'rotateWebhookSecret' | 'webhookOutbox' | 'retryWebhookEvent' | 'erasureRequests';
export const KYC_ROUTES: Readonly<Record<KycOperation, ProductRoute>>;

/** Case-insensitive. */
export function isKycSessionTerminal(status: string | null | undefined): boolean;
/** `HIGH` 3, `SUBSTANTIAL` 2, `LOW` 1, anything else 0. */
export function kycAssuranceRank(level: string | null | undefined): number;
/** True when `achieved` meets or exceeds `required`. */
export function kycAssuranceMeets(achieved: string | null | undefined, required: string | null | undefined): boolean;

export interface KycCreateSessionRequest {
  /** Your subject id. */
  subjectId: string;
  sessionType: KycSessionTypeValue;
  /** Your own customer id, echoed on every webhook. */
  externalCustomerId?: string;
  /** `provided`, `collect` or `anonymous`. */
  customerMode?: string;
  /** Sent as `customer` with `customerType: 'PERSON'` (firstName, lastName, email, dob, nationalId…). */
  person?: JsonObject;
  /** Sent as `customer` with `customerType: 'COMPANY'` (companyName, registrationNumber, registrationCountry). */
  company?: JsonObject;
  customer?: JsonObject;
  jurisdiction?: string;
  requiredDocumentTypes?: string[];
  primaryDocumentType?: string;
  evidencePurpose?: KycEvidencePurposeValue | string;
  /** 1–1440. */
  ttlMinutes?: number;
  /** Sent as `evidenceContextJson`. */
  metadata?: JsonObject;
  evidenceContextJson?: string;
  idempotencyKey?: string;
}

export interface KycSessionDecision extends JsonObject {
  finalDisposition?: string;
  machineDecision?: string;
  riskLevel?: string;
  explanationSummary?: string;
  assuranceSnapshot?: { achieved?: Partial<Record<KycAssuranceDomainValue, KycAssuranceLevelValue | string>> & { meetsProfile?: boolean; limitations?: string[] } } & JsonObject;
}

/** `{ session, capturePolicy, verificationRequirements, … }`; no personal data. */
export interface KycSessionResult extends JsonObject {
  session?: {
    sessionId: string;
    status: KycSessionStatusValue | string;
    sessionType: KycSessionTypeValue | string;
    merchantId?: string;
    externalCustomerId?: string;
    jurisdiction?: string;
    decision?: KycSessionDecision | null;
    expiresAt?: string | null;
  } & JsonObject;
  capturePolicy?: JsonObject;
}

export interface KycUploadDocumentRequest {
  documentType: string;
  /** The image; never put in an error message. */
  fileBase64: string;
  mimeType: string;
  /** `FRONT` or `BACK`. */
  side?: string;
  jurisdiction?: string;
  metadataJson?: string;
  idempotencyKey?: string;
}

/** KYC / KYB / evidence sessions (`/api/v1/kyc/*`), bearer-only. */
export class KycClient {
  constructor(api: ApiClient);
  createSession(request: KycCreateSessionRequest, idempotencyKey?: string | null): Promise<KycSessionResult>;
  getSession(sessionId: string): Promise<KycSessionResult>;
  /** Only `limit` and `cursor` (`pageSize` / `pageToken` read as the same); anything else throws. */
  listSessions(filters?: { limit?: number; cursor?: string; pageSize?: number; pageToken?: string }): Promise<ProductPage>;
  setJurisdiction(sessionId: string, jurisdiction: string): Promise<KycSessionResult>;
  /** `PASSPORT`, `NATIONAL_ID`, `DRIVERS_LICENSE` or `RESIDENCE_PERMIT`. */
  setPrimaryDocument(sessionId: string, documentType: string): Promise<KycSessionResult>;
  uploadDocument(sessionId: string, document: KycUploadDocumentRequest): Promise<KycSessionResult>;
  timeline(sessionId: string): Promise<JsonObject>;
  submit(sessionId: string): Promise<KycSessionResult>;
  manualReview(sessionId: string, options?: { reasonCode?: string; reasonDetail?: string }): Promise<KycSessionResult>;
  evidenceRequest(request: KycCreateSessionRequest, idempotencyKey?: string | null): Promise<KycSessionResult>;
  merchantPolicy(): Promise<JsonObject>;
  updateMerchantPolicy(policy: JsonObject): Promise<JsonObject>;
  rotateWebhookSecret(): Promise<JsonObject>;
  webhookOutbox(filters?: { limit?: number; status?: string }): Promise<ProductPage>;
  retryWebhookEvent(eventId: string): Promise<JsonObject>;
  erasureRequests(filters?: { limit?: number; status?: string }): Promise<ProductPage>;
}

// ── Identity signals ────────────────────────────────────────────────────────

export const IDENTITY_ANALYZE_FIELDS: readonly string[];
export type IdentityOperation =
  | 'analyzeSync' | 'analyze' | 'accountLinks' | 'getSession' | 'relatedSessions' | 'timeline' | 'topSources' | 'listSessions'
  | 'verifyAgent' | 'commitAgentReservation' | 'confirmAgentReservation' | 'releaseAgentReservation'
  | 'createAgentReservationConfirmationChallenge'
  | 'listAgentVerifications' | 'getAgentVerification' | 'getAgentPolicy'
  | 'createAgentMandate' | 'createAgentMandateConfirmationChallenge' | 'getAgentMandate' | 'listAgentMandates'
  | 'listAgentMandateReservations' | 'revokeAgentMandate'
  | 'registerAgentConfirmationKey' | 'listAgentConfirmationKeys' | 'revokeAgentConfirmationKey';
export const IDENTITY_ROUTES: Readonly<Record<IdentityOperation, ProductRoute>>;

export interface IdentityAnalyzeRequest {
  /** With `subjectId`. */
  subjectType?: string;
  subjectId?: string;
  productContext?: string;
  integrationMode?: string;
  /** email, phoneNumber, fullName, … */
  customer?: JsonObject;
  /** deviceId / fingerprintId, ipAddress, userAgent, … */
  device?: JsonObject;
  session?: JsonObject;
  /** origin, referrer, entryPoint. */
  source?: JsonObject;
  /** accountId, accountKey, counterpartyAccountId: links the result across accounts. */
  account?: JsonObject;
  metadata?: JsonObject;
  /**
   * Interaction context, forwarded as given. `telemetry.agentSignals` carries the trace the Web SDK returns from
   * `Lunixi.identity.agentSignals.snapshot()` when your server requests the analysis.
   */
  telemetry?: JsonObject;
  paymentId?: string;
  /**
   * Replay-protection nonce, 1-200 characters. Without it the SDK generates a
   * random one per call; every attempt of the call sends the same nonce.
   * A nonce reused with a different body is refused (`identity.analysis.nonce_reuse`).
   */
  requestNonce?: string;
}

/** Signals, not a verdict. */
export interface IdentityAnalysis extends JsonObject {
  traceId: string;
  /** `queued`, `processing`, `completed` or `failed`. */
  analysisStatus?: string;
  riskFlags?: string[];
  reasonCodes?: string[];
  sameActorProbability?: number;
  sameDeviceProbability?: number;
  confidenceScore?: number;
  identitySnapshot?: { decisionGrade?: boolean } & JsonObject;
}

export interface IdentityAccountLinks extends JsonObject {
  totalLinkedSessions?: number;
  /** Other accounts on the device (hashed; the current one excluded). */
  linkedAccounts?: string[];
  linkedTrials?: string[];
  sessions?: Array<{ linkReasons?: string[] } & JsonObject>;
}

/** True when at least `threshold` accounts (the current one counted) share the device. Default 2. */
export function isIdentityDeviceShared(accountLinks: IdentityAccountLinks | null | undefined, threshold?: number): boolean;
export function identityLinkReasons(accountLinks: IdentityAccountLinks | null | undefined): string[];

/** Identity signals (`/api/v1/identity/*`), bearer-only. */
export class IdentityClient {
  constructor(api: ApiClient);
  analyzeSync(request: IdentityAnalyzeRequest): Promise<IdentityAnalysis>;
  analyze(request: IdentityAnalyzeRequest): Promise<IdentityAnalysis>;
  accountLinks(traceId: string): Promise<IdentityAccountLinks>;
  getSession(traceId: string): Promise<JsonObject>;
  relatedSessions(traceId: string, limit?: number | null): Promise<JsonObject>;
  timeline(traceId: string): Promise<JsonObject>;
  topSources(filters?: { days?: number; limit?: number }): Promise<JsonObject>;
  listSessions(filters?: { fingerprintId?: string; deviceId?: string; paymentId?: string; limit?: number }): Promise<ProductPage>;
  /** Agent verification without a browser (`/api/v1/identity/agents/verify`). */
  readonly agents: IdentityAgentsClient;
  /** Agent mandates (`/api/v1/identity/agent-mandates`). */
  readonly agentMandates: IdentityAgentMandatesClient;
  /** Passkeys your users confirm mandates and holds with (`/api/v1/identity/agent-confirmation-keys`). */
  readonly agentConfirmationKeys: IdentityAgentConfirmationKeysClient;
}

// ── Identity: agent verification and agent mandates ─────────────────────────

export const IDENTITY_AGENT_VERIFY_FIELDS: readonly string[];
export const IDENTITY_AGENT_VERIFY_CONTEXT_FIELDS: readonly string[];
export const IDENTITY_AGENT_MANDATE_CREATE_FIELDS: readonly string[];
/** One entry of a mandate's `actions` (`requireBodyBound` overrides `integrity.requireBodyBound` for the action). */
export const IDENTITY_AGENT_MANDATE_ACTION_FIELDS: readonly string[];
/** `integrity` of a mandate: `requireBodyBound`. */
export const IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS: readonly string[];
/** Body of `agents.commitReservation` (`currency`, `action`, `recipientRef`, `agentKeyId` checked only when sent). */
export const IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS: readonly string[];
/** Optional body of `agents.createReservationConfirmationChallenge`: `recipientDisplay`. */
export const IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS: readonly string[];
/** `recipientDisplay`: at most 128 characters. */
export const IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH: 128;
/** `recipientDisplay`: at most 6 digits (masked). */
export const IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS: 6;
/** Members of a reservation confirmation challenge's `context`, server order. */
export const IDENTITY_AGENT_CONFIRMATION_CONTEXT_FIELDS: readonly string[];
export const IDENTITY_AGENT_CONFIRMATION_CONTEXT_TYPE: 'agent_confirmation_context';
/** The `context.v` `verifyConfirmationChallenge` accepts. */
export const IDENTITY_AGENT_CONFIRMATION_CONTEXT_VERSION: 1;
/** Members of a reservation confirmation challenge's `statement`. */
export const IDENTITY_AGENT_CONFIRMATION_STATEMENT_FIELDS: readonly string[];
export const IDENTITY_AGENT_RESERVATION_RELEASE_FIELDS: readonly string[];
/** Body of `agents.confirmReservation`: `confirmation`, `idempotencyKey`. */
export const IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS: readonly string[];
/** Body of `agents.openSession`. */
export const IDENTITY_AGENT_SESSION_OPEN_FIELDS: readonly string[];
/** `context` of `agents.openSession`: `toolName`. */
export const IDENTITY_AGENT_SESSION_OPEN_CONTEXT_FIELDS: readonly string[];
/** Body of `agents.introspectSession`: `sessionToken`, `agentProof`. */
export const IDENTITY_AGENT_SESSION_INTROSPECT_FIELDS: readonly string[];
/** Body of `agents.refreshSession`: `idempotencyKey`, `ttlSeconds`. */
export const IDENTITY_AGENT_SESSION_REFRESH_FIELDS: readonly string[];
/** Body of `agents.endSession`: `endReason`. */
export const IDENTITY_AGENT_SESSION_END_FIELDS: readonly string[];
/** Stored status of an agent session (`status` filter of `agentMandates.listSessions`). */
export const IDENTITY_AGENT_SESSION_STATUSES: readonly IdentityAgentSessionStatus[];
/** `session.status` of `introspectSession` and of `verify` with `sessionToken` (adds `not_found`). */
export const IDENTITY_AGENT_SESSION_LOOKUP_STATUSES: readonly IdentityAgentSessionLookupStatus[];
export const IDENTITY_AGENT_SESSION_END_REASONS: readonly IdentityAgentSessionEndReason[];
/** `endReason` accepted by `agents.endSession`. */
export const IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS: readonly IdentityAgentSessionRequestedEndReason[];
export const IDENTITY_AGENT_SESSION_BINDINGS: readonly IdentityAgentSessionBinding[];
/** `agentProof.httpSignature` of `agents.verify`. */
export const IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS: readonly string[];
/** `confirmation` (passkey assertion) of `agentMandates.create` and `agents.commitReservation`. */
export const IDENTITY_AGENT_CONFIRMATION_FIELDS: readonly string[];
export const IDENTITY_AGENT_CONFIRMATION_KEY_REGISTER_FIELDS: readonly string[];
/** Public JWK members accepted by `agentConfirmationKeys.register`. */
export const IDENTITY_AGENT_CONFIRMATION_KEY_PUBLIC_KEY_FIELDS: readonly string[];
export const IDENTITY_AGENT_CONFIRMATION_ALGORITHMS: readonly IdentityAgentConfirmationAlgorithm[];
export const IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES: readonly IdentityAgentConfirmationKeyStatus[];
export const IDENTITY_AGENT_CONFIRMATION_REASON_CODES: readonly IdentityAgentConfirmationReasonCode[];
export const IDENTITY_AGENT_RECOMMENDATION_DECISIONS: readonly IdentityAgentRecommendationDecision[];
export const IDENTITY_AGENT_RECOMMENDATION_REASON_CODES: readonly IdentityAgentRecommendationReasonCode[];
export const IDENTITY_AGENT_POLICY_PRESETS: readonly IdentityAgentPolicyPreset[];
export const IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS: readonly IdentityAgentContentDigestAlgorithm[];
/** `agent.reasonCodes` when a signature covering the body could not be bound to it. */
export const IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES: readonly IdentityAgentContentDigestReasonCode[];
/** Version of the action catalog the constants describe. */
export const IDENTITY_AGENT_ACTION_CATALOG_VERSION: 2;
/** The 14 product families of the action catalog, server order (`auth` since version 2). */
export const IDENTITY_AGENT_ACTION_FAMILIES: readonly IdentityAgentActionFamily[];
/** The 76 action codes of catalog version 2 (`<family>.<type>`), server order. Not closed: `custom:<name>` is accepted too. */
export const IDENTITY_AGENT_ACTIONS: readonly string[];
export const IDENTITY_AGENT_ACTION_NATURES: readonly IdentityAgentActionNature[];
export const IDENTITY_AGENT_ACTION_LIMIT_FORMS: readonly IdentityAgentActionLimitForm[];
export const IDENTITY_AGENT_ACTION_RISKS: readonly IdentityAgentActionRisk[];
export const IDENTITY_AGENT_RESERVATION_OUTCOMES: readonly IdentityAgentReservationOutcome[];
export const IDENTITY_AGENT_RESERVATION_STATUSES: readonly IdentityAgentReservationStatus[];
/** `releaseReason` of a hold (`mandate_revoked`: the mandate or an ancestor was revoked). */
export const IDENTITY_AGENT_RESERVATION_RELEASE_REASONS: readonly IdentityAgentReservationReleaseReason[];
/** `include` values of `agents.verify`: `trust`, `agentHistory`. */
export const IDENTITY_AGENT_VERIFY_INCLUDE_VALUES: readonly IdentityAgentVerifyInclude[];
/** Members of `trust` (`include: ['trust']`). */
export const IDENTITY_AGENT_TRUST_FIELDS: readonly string[];
export const IDENTITY_AGENT_TRUST_PUBLISHER_STATES: readonly IdentityAgentTrustPublisherState[];
/** `trust.session.status`: a lookup status, `not_presented`, or `active` / `not_opened` when opening a session. */
export const IDENTITY_AGENT_TRUST_SESSION_STATUSES: readonly string[];
/** Members of `agentHistory` (`include: ['agentHistory']`). */
export const IDENTITY_AGENT_HISTORY_FIELDS: readonly string[];
/** Members of the `agents.getIssuerHistory` answer. */
export const IDENTITY_AGENT_ISSUER_HISTORY_FIELDS: readonly string[];
/** Members of a mandate's `limits`. */
export const IDENTITY_AGENT_MANDATE_LIMITS_FIELDS: readonly string[];
/** Members of a mandate's `delegation`: `allowed`, `maxDepth`. */
export const IDENTITY_AGENT_MANDATE_DELEGATION_FIELDS: readonly string[];
export const IDENTITY_AGENT_DELEGATION_MIN_DEPTH: 1;
export const IDENTITY_AGENT_DELEGATION_MAX_DEPTH: 3;
/** Body of `agentMandates.createDelegation`. */
export const IDENTITY_AGENT_DELEGATION_CREATE_FIELDS: readonly string[];
/** `details.reason` of `identity.agent_mandate.delegation_refused`. */
export const IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS: readonly IdentityAgentDelegationRefusalReason[];
/** Members of one link of `agentMandates.getChain`. */
export const IDENTITY_AGENT_MANDATE_CHAIN_LINK_FIELDS: readonly string[];
/** Body of `agentMandates.revokeAll`. */
export const IDENTITY_AGENT_REVOKE_ALL_FIELDS: readonly string[];
/** Body of `agentMandates.search`: `subjectRef`, `status`, `issuerId`, `limit`, `cursor`. */
export const IDENTITY_AGENT_MANDATE_SEARCH_FIELDS: readonly string[];
export const IDENTITY_AGENT_REVOKE_ALL_SELECTORS: readonly ('subject' | 'issuer')[];
/** Members of the `agentMandates.revokeAll` answer. */
export const IDENTITY_AGENT_REVOKE_ALL_RESULT_FIELDS: readonly string[];
export const IDENTITY_AGENT_REVOKE_ALL_BATCH_LIMIT: 500;
/** Body of `agents.setEmergencyStop`. */
export const IDENTITY_AGENT_EMERGENCY_STOP_FIELDS: readonly string[];
/** Body of `agents.addEndpointDomain`. */
export const IDENTITY_AGENT_ENDPOINT_DOMAIN_FIELDS: readonly string[];
export const IDENTITY_AGENT_ENDPOINT_DOMAIN_MAX: 50;
/** `details.reason` of `identity.agent_endpoint_domain.invalid_input`. */
export const IDENTITY_AGENT_ENDPOINT_DOMAIN_REJECTIONS: readonly string[];
export const IDENTITY_AGENT_PUBLISHER_DIRECTORY_STATUSES: readonly ('listed' | 'suspended')[];
/** Members of one publisher directory entry. */
export const IDENTITY_AGENT_PUBLISHER_DIRECTORY_ENTRY_FIELDS: readonly string[];

/**
 * `"sha256:" + lowercase hex` of SHA-256 over the canonical JSON (RFC 8785,
 * integers only) of `value`. Throws `ConfigurationError` for a fraction, a
 * number beyond ±9007199254740991, NaN / Infinity, `undefined`, a bigint and
 * any object that is not a plain object or an array: pass amounts and decimals
 * as strings.
 */
export function argumentsDigest(value: unknown): string;
/** The canonical JSON text `argumentsDigest` hashes. */
export function canonicalArgumentsJson(value: unknown): string;
/**
 * The digest of a request body in `Content-Digest` syntax, one member:
 * `sha-256=:<base64 of SHA-256 over the body bytes>:` (or `sha-512`). A string
 * is hashed as UTF-8; bytes as they are. Anything else throws
 * `ConfigurationError`. Send it as `agentProof.httpSignature.bodyDigest`.
 */
export function contentDigest(body: string | Uint8Array | ArrayBuffer | ArrayBufferView, algorithm?: IdentityAgentContentDigestAlgorithm): string;
/**
 * `contextDigest` of a reservation confirmation context: lowercase hex of
 * SHA-256 over its canonical JSON (the canonical JSON of `argumentsDigest`).
 * Throws `ConfigurationError` for a value that is not a plain object.
 */
export function confirmationContextDigest(context: IdentityAgentConfirmationContext | Record<string, unknown>): string;
/**
 * `base64url(SHA-256(serverNonce bytes || contextDigest bytes))`. Throws
 * `ConfigurationError` when `serverNonce` is not the base64url of 32 bytes or
 * `contextDigest` not 64 lowercase hex characters.
 */
export function deriveConfirmationChallenge(serverNonce: string, contextDigest: string): string;
/** The public JWK `passkeyPublicKeyFromSpki` returns: only the members Lunixi accepts for the algorithm. */
export type PasskeyPublicJwk =
  | { readonly kty: 'EC'; readonly crv: 'P-256'; readonly x: string; readonly y: string }
  | { readonly kty: 'OKP'; readonly crv: 'Ed25519'; readonly x: string }
  | { readonly kty: 'RSA'; readonly n: string; readonly e: string };
/** Spread into `identity.agentConfirmationKeys.register` next to `subject`, `credentialId` and `rpId`. */
export interface PasskeyRegistrationKey {
  readonly publicKey: PasskeyPublicJwk;
  readonly algorithm: IdentityAgentConfirmationAlgorithm;
}
/**
 * The `publicKey` (public JWK) and `algorithm` of `identity.agentConfirmationKeys.register` from what the browser
 * returns at passkey registration: `spki` = `AuthenticatorAttestationResponse.getPublicKey()` (DER
 * SubjectPublicKeyInfo; base64url or bytes), `coseAlgorithm` = `getPublicKeyAlgorithm()`. Accepted: -7 (ES256, EC
 * P-256), -8 (EdDSA, Ed25519), -257 (RS256, RSA of at least 2048 bits). Any other algorithm, a key that does not
 * match it, input that is not SPKI and private key material throw `ConfigurationError` (never with key bytes).
 * No CBOR attestation object is parsed; Lunixi does not check attestation.
 */
export function passkeyPublicKeyFromSpki(spki: string | Uint8Array | ArrayBuffer | ArrayBufferView, coseAlgorithm: number): PasskeyRegistrationKey;
/**
 * True when `challenge` is derived from `serverNonce` and the digest of
 * `context`, and `contextDigest` (when present) is that digest; compared in
 * constant time. Malformed members, a context with an unknown `typ` / `v`, or
 * an answer without `serverNonce` / `context` answer false. Throws
 * `ConfigurationError` only when `answer` is not an object. It does not say
 * the context is the one you expected: compare it with your own call too.
 */
export function verifyConfirmationChallenge(answer: {
  serverNonce?: string;
  context?: IdentityAgentConfirmationContext | Record<string, unknown>;
  contextDigest?: string;
  challenge?: string;
}): boolean;
export const IDENTITY_AGENT_SURFACES: readonly IdentityAgentSurface[];
export const IDENTITY_AGENT_PRODUCT_CONTEXTS: readonly IdentityAgentProductContext[];
export const IDENTITY_AGENT_CLASSIFICATIONS: readonly IdentityAgentClassification[];
export const IDENTITY_AGENT_MANDATE_EVIDENCE_STATUSES: readonly IdentityAgentMandateEvidenceStatus[];
export const IDENTITY_AGENT_MANDATE_STATUSES: readonly IdentityAgentMandateStatus[];
export const IDENTITY_AGENT_MANDATE_REASON_CODES: readonly IdentityAgentMandateReasonCode[];
export const IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS: readonly IdentityAgentConsumptionSkipReason[];
export const IdentityAgentErrorCode: {
  readonly VERIFY_INVALID_INPUT: 'identity.agent_verify.invalid_input';
  readonly VERIFY_PROOF_TYPE_UNSUPPORTED: 'identity.agent_verify.proof_type_unsupported';
  readonly VERIFY_IDEMPOTENCY_CONFLICT: 'identity.agent_verify.idempotency_conflict';
  readonly VERIFY_IN_PROGRESS: 'identity.agent_verify.in_progress';
  readonly VERIFY_VERIFICATION_UNAVAILABLE: 'identity.agent_verify.verification_unavailable';
  readonly VERIFY_SIGNING_UNAVAILABLE: 'identity.agent_verify.signing_unavailable';
  readonly VERIFY_IDEMPOTENCY_UNAVAILABLE: 'identity.agent_verify.idempotency_unavailable';
  readonly VERIFY_CONSUMPTION_UNCERTAIN: 'identity.agent_verify.consumption_uncertain';
  readonly VERIFY_MERCHANT_DOMAINS_UNAVAILABLE: 'identity.agent_verify.merchant_domains_unavailable';
  readonly VERIFY_RESERVATION_UNCERTAIN: 'identity.agent_verify.reservation_uncertain';
  readonly MANDATE_INVALID_INPUT: 'identity.agent_mandate.invalid_input';
  readonly MANDATE_NOT_FOUND: 'identity.agent_mandate.not_found';
  readonly MANDATE_IDEMPOTENCY_CONFLICT: 'identity.agent_mandate.idempotency_conflict';
  readonly VERIFY_POLICY_UNAVAILABLE: 'identity.agent_verify.policy_unavailable';
  readonly MANDATE_CONFIRMATION_INVALID: 'identity.agent_mandate.confirmation_invalid';
  readonly MANDATE_INVALID_CURSOR: 'identity.agent_mandate.invalid_cursor';
  readonly MANDATE_INVALID_STATUS_FILTER: 'identity.agent_mandate.invalid_status_filter';
  readonly RESERVATION_NOT_FOUND: 'identity.agent_mandate.reservation_not_found';
  readonly RESERVATION_NOT_OPEN: 'identity.agent_mandate.reservation_not_open';
  readonly RECEIPT_NOT_FOUND: 'identity.agent_mandate.receipt_not_found';
  readonly CONFIRMATION_KEY_INVALID_INPUT: 'identity.agent_confirmation_key.invalid_input';
  readonly CONFIRMATION_KEY_ALREADY_REGISTERED: 'identity.agent_confirmation_key.already_registered';
  readonly CONFIRMATION_KEY_RP_ID_NOT_REGISTERED: 'identity.agent_confirmation_key.rp_id_not_registered';
  readonly CONFIRMATION_KEY_NOT_FOUND: 'identity.agent_confirmation_key.not_found';
  readonly CONFIRMATION_KEY_INVALID_CURSOR: 'identity.agent_confirmation_key.invalid_cursor';
  readonly CONFIRMATION_KEY_INVALID_STATUS_FILTER: 'identity.agent_confirmation_key.invalid_status_filter';
  readonly VERIFICATION_INVALID_FILTER: 'identity.agent_verification.invalid_filter';
  readonly VERIFICATION_INVALID_CURSOR: 'identity.agent_verification.invalid_cursor';
  readonly VERIFICATION_NOT_FOUND: 'identity.agent_verification.not_found';
  readonly SESSION_INVALID_INPUT: 'identity.agent_session.invalid_input';
  readonly SESSION_INVALID_PAYLOAD: 'identity.agent_session.invalid_payload';
  readonly SESSION_INVALID_TOKEN: 'identity.agent_session.invalid_token';
  readonly SESSION_NOT_FOUND: 'identity.agent_session.not_found';
  readonly SESSION_UNAVAILABLE: 'identity.agent_session.unavailable';
  readonly SESSION_INVALID_CURSOR: 'identity.agent_session.invalid_cursor';
  readonly SESSION_INVALID_STATUS_FILTER: 'identity.agent_session.invalid_status_filter';
  readonly MANDATE_DELEGATION_REFUSED: 'identity.agent_mandate.delegation_refused';
  readonly POLICY_INVALID_INPUT: 'identity.agent_policy.invalid_input';
  readonly HISTORY_INVALID_INPUT: 'identity.agent_history.invalid_input';
  readonly HISTORY_ISSUER_NOT_FOUND: 'identity.agent_history.issuer_not_found';
  readonly REGISTRY_INVALID_INPUT: 'identity.agent_registry.invalid_input';
  readonly ENDPOINT_DOMAIN_INVALID_INPUT: 'identity.agent_endpoint_domain.invalid_input';
  readonly ENDPOINT_DOMAIN_LIMIT_REACHED: 'identity.agent_endpoint_domain.limit_reached';
  readonly ENDPOINT_DOMAIN_NOT_FOUND: 'identity.agent_endpoint_domain.not_found';
  readonly PUBLISHER_DIRECTORY_INVALID_INPUT: 'identity.agent_publisher_directory.invalid_input';
  readonly PUBLISHER_DIRECTORY_NOT_FOUND: 'identity.agent_publisher_directory.not_found';
  readonly PUBLISHER_DIRECTORY_NOT_ENABLED: 'identity.agent_publisher_directory.not_enabled';
  readonly PUBLISHER_DIRECTORY_ENTRY_SUSPENDED: 'identity.agent_publisher_directory.entry_suspended';
  readonly PUBLISHER_DIRECTORY_ISSUER_CONFLICT: 'identity.agent_publisher_directory.issuer_conflict';
};
export type IdentityAgentErrorCodeValue = (typeof IdentityAgentErrorCode)[keyof typeof IdentityAgentErrorCode];

export type IdentityAgentSurface = 'api' | 'mcp';
export type IdentityAgentProductContext =
  | 'live_session' | 'payment_form' | 'hosted_payment_form' | 'kyc' | 'direct_api' | 'manual_review' | 'simulation';
/** `none` = no agent proof (not "a human"). `verification_failed` is an answer, not an error. */
export type IdentityAgentClassification =
  | 'none' | 'suspected_agent' | 'declared_unverified' | 'verified_agent' | 'verification_failed';
export type IdentityAgentMandateEvidenceStatus =
  | 'none' | 'valid' | 'exceeded' | 'expired' | 'revoked' | 'mismatch' | 'not_yet_valid';
export type IdentityAgentMandateStatus = 'active' | 'revoked' | 'exhausted' | 'expired';
export type IdentityAgentMandateReasonCode =
  | 'subject_mismatch' | 'revoked' | 'expired' | 'not_yet_valid' | 'exhausted' | 'agent_mismatch' | 'context_not_allowed'
  | 'recipient_not_allowed' | 'currency_mismatch' | 'per_transaction_limit' | 'count_limit' | 'total_limit' | 'not_found'
  | 'action_not_allowed' | 'tool_not_allowed' | 'audience_mismatch' | 'amount_missing' | 'data_scope_not_allowed'
  | 'instrument_not_allowed' | 'institution_not_allowed' | 'action_per_transaction_limit' | 'action_count_limit'
  | 'action_total_limit' | 'velocity_amount_limit' | 'velocity_count_limit' | 'confirmation_required' | 'body_not_bound'
  | 'agent_operations_suspended' | 'issuer_inactive' | 'parent_not_active' | 'amount_not_allowed';
export type IdentityAgentConsumptionSkipReason =
  | 'consume_not_requested' | 'mandate_not_provided' | 'agent_not_verified' | 'subject_ref_missing' | 'replay_unprotected'
  | 'session_not_active' | 'session_binding_mismatch' | 'session_limit' | 'catalog_version_unsupported'
  | 'agent_operations_suspended';
export type IdentityAgentActionFamily =
  | 'account' | 'transfer' | 'payee' | 'card' | 'payment' | 'wallet' | 'loan' | 'investment' | 'insurance' | 'open_banking'
  | 'commercial' | 'profile' | 'support' | 'auth';
export type IdentityAgentActionNature = 'money_movement' | 'commitment' | 'setting_change' | 'data_read' | 'access';
export type IdentityAgentActionLimitForm = 'amount' | 'count' | 'data_scope' | 'allow_list';
export type IdentityAgentActionRisk = 'low' | 'medium' | 'high';
export type IdentityAgentReservationOutcome =
  | 'committed' | 'released' | 'reservation_expired' | 'reservation_committed' | 'reservation_released'
  | 'amount_mismatch' | 'arguments_mismatch' | 'confirmation_required' | 'confirmation_invalid' | 'confirmed'
  | 'currency_mismatch' | 'action_mismatch' | 'recipient_mismatch' | 'agent_key_mismatch'
  | 'agent_operations_suspended' | 'issuer_inactive' | 'parent_not_active';
export type IdentityAgentReservationReleaseReason = 'requested' | 'expired' | 'subject_erased' | 'mandate_revoked';
export type IdentityAgentVerifyInclude = 'trust' | 'agentHistory';
export type IdentityAgentTrustPublisherState = 'verified' | 'unverified' | 'failed';
export type IdentityAgentDelegationRefusalReason =
  | 'not_subset' | 'exceeds_parent' | 'looser_than_parent' | 'currency_mismatch' | 'before_parent' | 'after_parent'
  | 'differs_from_parent' | 'not_allowed' | 'exceeds_max_depth' | 'same_issuer' | 'subject_mismatch' | 'parent_not_active'
  | 'agent_operations_suspended' | 'issuer_inactive' | 'issuer_not_registered' | 'issuer_mismatch' | 'not_supported';
export type IdentityAgentReservationStatus = 'reserved' | 'committed' | 'released' | 'expired' | 'rejected';
export type IdentityAgentConfirmationAlgorithm = 'ES256' | 'RS256' | 'EdDSA';
export type IdentityAgentConfirmationKeyStatus = 'active' | 'revoked';
export type IdentityAgentConfirmationReasonCode =
  | 'challenge_not_found' | 'challenge_used' | 'challenge_expired' | 'challenge_purpose_mismatch' | 'challenge_binding_mismatch'
  | 'key_not_found' | 'key_revoked' | 'client_data_malformed' | 'client_data_type_mismatch' | 'client_data_challenge_mismatch'
  | 'origin_not_allowed' | 'authenticator_data_malformed' | 'rp_id_hash_mismatch' | 'user_not_present' | 'user_not_verified'
  | 'signature_invalid' | 'sign_count_regressed';
export type IdentityAgentRecommendationDecision = 'allow' | 'deny' | 'require_confirmation';
export type IdentityAgentRecommendationReasonCode =
  | 'agent_proof_failed' | 'agent_proof_missing' | 'mandate_not_provided' | 'mandate_refused' | 'confirmation_required'
  | 'session_not_active' | 'session_binding_mismatch' | 'body_not_bound' | 'agent_operations_suspended';
export type IdentityAgentSessionStatus = 'active' | 'ended' | 'expired';
export type IdentityAgentSessionLookupStatus = IdentityAgentSessionStatus | 'not_found';
export type IdentityAgentSessionEndReason =
  | 'logout' | 'mandate_revoked' | 'subject_erased' | 'expired' | 'idle_timeout' | 'ended_by_merchant';
export type IdentityAgentSessionRequestedEndReason = 'logout' | 'ended_by_merchant';
/** Whether the agent that signed this call opened the session. */
export type IdentityAgentSessionBinding = 'matched' | 'issuer_mismatch' | 'key_mismatch' | 'proof_failed' | 'proof_missing';
export type IdentityAgentPolicyPreset = 'strict' | 'balanced' | 'observe';
export type IdentityAgentContentDigestAlgorithm = 'sha-256' | 'sha-512';
export type IdentityAgentContentDigestReasonCode =
  | 'signature_content_digest_missing' | 'signature_content_digest_malformed' | 'signature_content_digest_algorithm_unsupported'
  | 'signature_body_digest_missing' | 'signature_body_digest_malformed' | 'signature_content_digest_algorithm_mismatch'
  | 'signature_content_digest_mismatch';

/**
 * The user's passkey assertion (`navigator.credentials.get` on your page),
 * base64url members. The SDK checks the shape and the sizes; the server
 * verifies it.
 */
export interface IdentityAgentConfirmation {
  type: 'webauthn';
  /** The `challengeId` of the challenge the assertion answers. */
  challengeId: string;
  /** `rawId`, at most 1364 characters. */
  credentialId: string;
  /** `response.clientDataJSON`, at most 4096 characters. */
  clientDataJSON: string;
  /** `response.authenticatorData`, at most 2048 characters. */
  authenticatorData: string;
  /** `response.signature`, at most 1024 characters. */
  signature: string;
}

/** A single-use challenge (5 minutes) for the passkey prompt. */
export interface IdentityAgentConfirmationChallenge {
  challengeId: string;
  /**
   * base64url (32 bytes): pass it to the passkey prompt as is. Random for a
   * mandate; for a hold derived as `base64url(SHA-256(serverNonce bytes ||
   * contextDigest bytes))` (`verifyConfirmationChallenge`).
   */
  challenge: string;
  purpose: 'mandate_create' | 'reservation_commit' | string;
  expiresAt: string;
  /** Hold only: 32 random bytes, base64url. */
  serverNonce?: string;
  /** Hold only: SHA-256 (64 lowercase hex) of the canonical JSON of `context`. */
  contextDigest?: string;
  /** Hold only: what the challenge is bound to. */
  context?: IdentityAgentConfirmationContext;
  /** Hold only: show it to the user exactly as returned BEFORE the passkey prompt. */
  statement?: IdentityAgentConfirmationStatement;
}

/** The context a hold's confirmation challenge is derived from (`recipientHash` only when the hold carries a recipient). */
export interface IdentityAgentConfirmationContext {
  typ: 'agent_confirmation_context';
  v: 1;
  mandateId: string;
  reservationId: string;
  action: string | null;
  /** Minor-unit integer string, or null for an action without an amount. */
  amount: string | null;
  currency: string | null;
  /** Keyed hash of the hold's recipient reference (never the reference itself). */
  recipientHash?: string;
  argumentsDigest: string | null;
  /** The verified agent publisher. */
  agentIssuerId: string;
  /** The key that signed the hold's agent call, or null. */
  agentKeyId: string | null;
  /** The hold's expiry (ISO 8601, milliseconds, `Z`). */
  expiresAt: string;
}

/**
 * What the user confirms: show it exactly as returned before the passkey
 * prompt. `recipient` only when you sent `recipientDisplay` (not stored).
 */
export interface IdentityAgentConfirmationStatement {
  action: string | null;
  amount: string | null;
  currency: string | null;
  recipient?: string;
  agentPublisher: string;
}

/** Options of `agents.createReservationConfirmationChallenge`. */
export interface IdentityAgentReservationChallengeOptions {
  /** The recipient as you show it, masked by you: 1-128 characters, at most 6 digits. Returned in `statement.recipient`; not stored. */
  recipientDisplay?: string;
}

/** The transaction receipt content (`receiptDigest` = SHA-256 hex of its canonical JSON). No raw signature, recipient or credential. */
export interface IdentityAgentTransactionReceipt {
  typ: 'agent_transaction_receipt';
  v: 1;
  merchantId: string;
  mandateId: string;
  reservationId: string;
  agentVerification: {
    verificationId: string | null;
    issuerId: string | null;
    keyId: string | null;
    bodyBound: boolean | null;
    /** `sha256:` + hex of the `Signature` header (never the signature). */
    signatureDigest: string | null;
  };
  reservation: {
    action: string | null;
    toolName: string | null;
    amount: string | null;
    currency: string | null;
    recipientHash: string | null;
    argumentsDigest: string | null;
    reservedAt: string;
    expiresAt: string;
  };
  confirmation: null | {
    method: 'passkey';
    credentialIdHash: string | null;
    challengeId: string | null;
    challenge: string | null;
    contextDigest: string | null;
    statementDigest: string | null;
    confirmedAt: string | null;
  };
  committedAt: string;
  /** Only for a delegated mandate's commit: the chain from the root to this mandate. */
  chain?: Array<{ mandateId: string; depth: number }>;
}

/** Answer of `agents.getReservationReceipt`. */
export interface IdentityAgentReservationReceipt {
  reservationId: string;
  mandateId: string;
  /** Null after the customer's data was erased (the digest and the times stay). */
  receipt: IdentityAgentTransactionReceipt | null;
  receiptDigest: string;
  /** Null when the receipt could not be signed. */
  signingAlg: string | null;
  /** True only for an asymmetric signature; `receiptJws` and `signingKid` are then present. */
  verifiable: boolean;
  receiptJws?: string;
  signingKid?: string;
  createdAt: string;
  /** Only when the customer's data was erased. */
  subjectErasedAt?: string;
}

/** The server's advice about one agent call, from the agent policy you chose in the panel. Not a payment or fraud decision. */
export interface IdentityAgentRecommendation {
  decision: IdentityAgentRecommendationDecision | string;
  /** Empty for `allow`; `mandate_refused` is followed by the mandate's own reason. */
  reasonCodes: string[];
  policy: IdentityAgentPolicyPreset | string;
  policyVersion: number;
  /** `observe` only: what `strict` would have recommended. */
  wouldDecide?: IdentityAgentRecommendationDecision | string;
  wouldDecideReasonCodes?: string[];
}

/** The agent's HTTP message signature, forwarded exactly as it reached your server. */
export interface IdentityAgentHttpSignature {
  /** `Signature` header. */
  signature?: string;
  /** `Signature-Input` header. */
  signatureInput?: string;
  /** `Signature-Agent` header. */
  signatureAgent?: string;
  /** Request method (`POST`). */
  method: string;
  /** The host the agent addressed (`shop.example.com`); checked against your registered origins. */
  authority: string;
  /** Request path starting with `/` (a query in it is split off by the server). */
  path: string;
  /** Raw query string without the leading `?`. */
  query?: string;
  /** The request's `Content-Digest` header, as received (at most 8192 characters). Required when the signature covers it. */
  contentDigest?: string;
  /** Your digest of the body you received, one member (`contentDigest(body)`): `sha-256=:…:` or `sha-512=:…:`. The raw body is never sent. */
  bodyDigest?: string;
}

export interface IdentityAgentVerifyRequest {
  /** Only an HTTP message signature; `{}` means no proof. `botTrust` is refused before sending. */
  agentProof?: { httpSignature?: IdentityAgentHttpSignature };
  surface: IdentityAgentSurface;
  /** 8-128 of `A-Z a-z 0-9 . _ : -`. The same key returns the first answer (`replayed: true`). */
  idempotencyKey: string;
  /** UUID of a mandate; needs `amount` and `currency` unless `action` is given. */
  mandateId?: string;
  /** Minor-unit integer string (`"12500"`). */
  amount?: string;
  currency?: string;
  /** Your customer id (stored only as a keyed hash); required for a debit. */
  subjectRef?: string;
  context?: IdentityAgentVerifyContext;
  /** Debit the mandate (only for a verified agent with `subjectRef` and a replay-protected signature). Not with `reserve`. */
  consume?: boolean;
  /** Hold the amount or count instead of debiting it; answer carries `mandateReservation`. Not with `consume`. */
  reserve?: boolean;
  /** Lifetime of the hold in seconds, 10-900 (default 300). Only with `reserve: true`. */
  reserveTtlSeconds?: number;
  /** What the agent is about to do: `<family>.<type>` (`transfer.fast`) or `custom:<name>`. */
  action?: string;
  /** `sha256:` + 64 lowercase hex, from `argumentsDigest(toolArguments)`. */
  argumentsDigest?: string;
  /**
   * The agent session token (`ags_` + 43 base64url characters) the agent presented. The answer then carries
   * `session`; the mandate is debited or held only for an active session opened by the agent that signed this call.
   */
  sessionToken?: string;
  /** Optional answer blocks: `trust` and / or `agentHistory`, each once. Without it the answer is unchanged. */
  include?: IdentityAgentVerifyInclude[];
}

/** Two counts of one window. */
export interface IdentityAgentHistoryCounts {
  verifications: number;
  failedProofs: number;
}

/** `agentHistory` of `agents.verify`: facts about the publisher at your account (this call excluded). Not a score. */
export interface IdentityAgentHistorySummary {
  issuerId: string;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  last24h: IdentityAgentHistoryCounts;
  last30d: IdentityAgentHistoryCounts;
  /** True when the 30-day window held more than the newest 10,000 verifications counted. */
  windowCapped: boolean;
}

/** Answer of `agents.getIssuerHistory`. */
export interface IdentityAgentIssuerHistory extends IdentityAgentHistorySummary {
  keyId: string | null;
  /** Mandate refusals by reason. */
  mandateRefusals: { last24h: Record<string, number>; last30d: Record<string, number> };
  invalidConfirmations: { last24h: number; last30d: number };
  /** Ended agent sessions by end reason. */
  sessionsEnded: { last24h: Record<string, number>; last30d: Record<string, number> };
  computedAt: string;
}

/** `trust` of `agents.verify`: separate layers, never a score. Verified is not the same as trusted. */
export interface IdentityAgentTrustLayers {
  publisher: IdentityAgentTrustPublisherState | string;
  /** `{ status: 'not_presented' }` when no `sessionToken` was sent. */
  session: { status: string; binding?: IdentityAgentSessionBinding | string };
  bodyBound: boolean;
  /** The mandate was confirmed with the user's passkey when created (not a confirmation of this call). */
  userConfirmed: boolean;
  history: { firstSeenAt: string | null; verifications30d: number; failedProofs30d: number } | null;
}

export interface IdentityAgentVerifyContext {
  toolName?: string;
  productContext?: IdentityAgentProductContext;
  recipientRef?: string;
  /** Data scope: your reference of the account the action reads. */
  accountRef?: string;
  /** Data scope: how many days back, 0-3660. */
  lookbackDays?: number;
  /** Allow-list: your reference of the instrument. */
  instrumentRef?: string;
  /** Allow-list: your reference of the institution. */
  institutionRef?: string;
}

export interface IdentityAgentMandateEvidence {
  status: IdentityAgentMandateEvidenceStatus | string;
  /** True when the mandate was confirmed by the user's passkey when it was created (not a confirmation of this call). */
  userConfirmed: boolean;
  reason?: IdentityAgentMandateReasonCode | string;
  /** Present (true) only when the mandate asks for the user's confirmation of this action or amount. Evidence, not a decision. */
  confirmationRequired?: true;
}

/** The `agent` block. Evidence, not a decision. */
export interface IdentityAgentEvidence {
  classification: IdentityAgentClassification | string;
  declaredBy: 'none' | 'signature' | 'bot_trust' | 'browser' | 'user_agent' | string;
  family?: string;
  /** Empty without a browser. */
  inputModes: string[];
  /** `not_measured` without a browser. */
  humanEvidence: 'present' | 'partial' | 'absent' | 'not_measured' | string;
  mandate: IdentityAgentMandateEvidence;
  evidence: string[];
  reasonCodes: string[];
  observations: string[];
}

export interface IdentityAgentMandateConsumption {
  requested: boolean;
  performed: boolean;
  skippedReason?: IdentityAgentConsumptionSkipReason | string;
  /** `allowed`, a reason code, or `not_found`. */
  outcome?: 'allowed' | IdentityAgentMandateReasonCode | string;
  replayed?: boolean;
  status?: IdentityAgentMandateStatus | string;
  /** Minor-unit integer string. */
  remainingTotal?: string;
  /** A delegated mandate's refusal: the mandate that refused (itself or an ancestor; id only). */
  refusedByMandateId?: string;
}

/**
 * The signed evidence (JWS). Returned only for an asymmetric signature
 * (`verifiable: true`); otherwise `verifiable: false` with `alg`, or
 * `reason: 'signing_unavailable'` when signing failed after the mandate was
 * debited.
 */
export type IdentityAgentProof =
  | { verifiable: true; token: string; alg: string; kid?: string }
  | { verifiable: false; alg: string }
  | { verifiable: false; reason: 'signing_unavailable' };

/** Present only when the request had `reserve: true`. */
export interface IdentityAgentMandateReservation {
  requested: true;
  performed: boolean;
  skippedReason?: IdentityAgentConsumptionSkipReason | string;
  /** `allowed`, a reason code, or `not_found`. */
  outcome?: 'allowed' | IdentityAgentMandateReasonCode | string;
  /** Only when the hold was made; send it to `commitReservation` / `releaseReservation`. */
  reservationId?: string;
  expiresAt?: string;
  reservationStatus?: IdentityAgentReservationStatus | string;
  replayed?: boolean;
  status?: IdentityAgentMandateStatus | string;
  /** Minor-unit integer string: total minus committed minus open holds. */
  availableTotal?: string;
  /** A delegated mandate's refusal: the mandate that refused (itself or an ancestor; id only). */
  refusedByMandateId?: string;
}

/** Present only when the request had `action`. */
export interface IdentityAgentActionEvidence {
  code: string;
  family?: IdentityAgentActionFamily | string;
  custom: boolean;
  nature: IdentityAgentActionNature | string;
  limitForms: Array<IdentityAgentActionLimitForm | string>;
  risk: IdentityAgentActionRisk | string;
  reversible: boolean;
  catalogVersion: number;
}

export interface IdentityAgentVerification {
  verificationId: string;
  /** Read later through the fraud decision path. */
  snapshotId: string;
  surface: IdentityAgentSurface;
  agent: IdentityAgentEvidence;
  mandateConsumption: IdentityAgentMandateConsumption;
  mandateReservation?: IdentityAgentMandateReservation;
  action?: IdentityAgentActionEvidence;
  proof: IdentityAgentProof;
  /**
   * True when the agent's verified signature covers `content-digest` and that
   * digest equals your `bodyDigest`: the body you received is the one the
   * agent signed. A mandate with `integrity.requireBodyBound` (or an action
   * with `requireBodyBound`) is neither debited nor held when it is not true
   * (`body_not_bound`). Missing in answers of older gateways.
   */
  bodyBound?: boolean;
  /** Only with `bodyBound: true`. */
  bodyDigestAlgorithm?: IdentityAgentContentDigestAlgorithm | string;
  /** Only when you chose an agent policy in the panel. Advice; your own rule decides and Lunixi never acts on it. */
  recommendation?: IdentityAgentRecommendation;
  computedAt: string;
  expiresAt: string;
  /** True when the same `idempotencyKey` was answered before (the content is the first answer). */
  replayed: boolean;
  /** Only when the request had `sessionToken`. `binding` is absent when `status` is `not_found`. */
  session?: IdentityAgentVerificationSessionEvidence;
  /** Only with `include: ['trust']`. */
  trust?: IdentityAgentTrustLayers;
  /** Only with `include: ['agentHistory']`; null when the publisher is not known. */
  agentHistory?: IdentityAgentHistorySummary | null;
}

/** `session` of `agents.verify` with `sessionToken`. */
export interface IdentityAgentVerificationSessionEvidence {
  status: IdentityAgentSessionLookupStatus | string;
  binding?: IdentityAgentSessionBinding | string;
}

export interface IdentityAgentSessionOpenRequest {
  /** The signature of the agent's login request (replay-protected), as for `verify`. */
  agentProof: { httpSignature?: IdentityAgentHttpSignature };
  surface: IdentityAgentSurface;
  /** A mandate of catalog version 2 that allows `auth.login`. */
  mandateId: string;
  /** Your customer id; must match the mandate's subject. Stored only as a keyed hash. */
  subjectRef: string;
  /** 8-128 of `A-Z a-z 0-9 . _ : -`. The same key returns the same session (without the token). */
  idempotencyKey: string;
  /** Session lifetime in seconds, 60-86400 (default 900); never past the mandate's validity. */
  ttlSeconds?: number;
  /** Idle timeout in seconds, 60-3600; renewed on every valid use. */
  idleTimeoutSeconds?: number;
  context?: { toolName?: string };
}

/**
 * `session` of `agents.openSession`. Let the agent in only when `opened` is true. `token` is a secret returned once
 * (`tokenReturned: true`); a replay of the same `idempotencyKey` has no `token` (`tokenReturned: false`).
 */
export type IdentityAgentSessionOpenSummary =
  | {
    opened: true;
    id: string;
    mandateId: string;
    token?: string;
    tokenReturned: boolean;
    expiresAt: string;
    idleExpiresAt: string | null;
  }
  | { opened: false; reason: IdentityAgentConsumptionSkipReason | IdentityAgentMandateReasonCode | string };

/** Answer of `agents.openSession`: the verification evidence plus `session`. */
export interface IdentityAgentSessionOpening extends Omit<IdentityAgentVerification, 'session'> {
  session: IdentityAgentSessionOpenSummary;
}

/** Answer of `agents.introspectSession`. With `status: 'not_found'` only `status` is present. */
export interface IdentityAgentSessionIntrospection {
  session: {
    status: IdentityAgentSessionLookupStatus | string;
    id?: string;
    mandateId?: string;
    expiresAt?: string;
    idleExpiresAt?: string | null;
    endReason?: IdentityAgentSessionEndReason | string;
    /** Only when `agentProof` was sent and the session was found. */
    binding?: IdentityAgentSessionBinding | string;
  };
  recommendation?: IdentityAgentRecommendation;
  checkedAt: string;
}

/** An agent session as listed and returned by refresh / end. Never carries the token. */
export interface IdentityAgentSession {
  id: string;
  mandateId: string;
  status: IdentityAgentSessionStatus | string;
  endReason: IdentityAgentSessionEndReason | string | null;
  agent: { issuerId: string; keyId: string | null };
  createdAt: string;
  expiresAt: string;
  idleExpiresAt: string | null;
  lastSeenAt: string | null;
  endedAt: string | null;
  endedBy: string | null;
  /** The opening verification (`agv_…`). */
  verificationId: string;
  subjectErased: boolean;
}

/** Answer of `agents.refreshSession`. `refreshed: false` is an answer, not an error. */
export interface IdentityAgentSessionRefresh {
  refreshed: boolean;
  replayed: boolean;
  /** `session_not_active` or a mandate reason. */
  reason?: string;
  session: IdentityAgentSession;
}

/** Answer of `agents.endSession`. `ended: false` when the session was already over. */
export interface IdentityAgentSessionEnd {
  ended: boolean;
  session: IdentityAgentSession;
}

/** Answer of `commitReservation` / `releaseReservation`. `applied: false` is an answer, not an error. */
export interface IdentityAgentReservationStep {
  mandateId: string;
  reservationId: string;
  outcome: IdentityAgentReservationOutcome | string;
  applied: boolean;
  replayed: boolean;
  reservationStatus: IdentityAgentReservationStatus | string;
  releaseReason?: IdentityAgentReservationReleaseReason | string;
  status: IdentityAgentMandateStatus | string;
  /** Minor-unit integer strings. */
  consumedTotal: string;
  consumedCount: number;
  availableTotal: string;
  /** Present (true) when the hold asks for the user's confirmation. */
  confirmationRequired?: true;
  /** Whether a verified user confirmation is recorded on the hold (by `confirmReservation` or a commit with `confirmation`). Every step answer carries it. */
  userConfirmed: boolean;
  /** With `outcome: 'confirmation_invalid'`: why the confirmation was not accepted. */
  confirmationReason?: IdentityAgentConfirmationReasonCode | string;
  /** A delegated mandate's refusal: the mandate that refused (itself or an ancestor; id only). */
  refusedByMandateId?: string;
}

/** One hold of `agentMandates.listReservations`. */
export interface IdentityAgentMandateReservationItem {
  id: string;
  /** An open hold past its expiry reads `expired`. */
  status: IdentityAgentReservationStatus | string;
  releaseReason: IdentityAgentReservationReleaseReason | string | null;
  action: string | null;
  toolName: string | null;
  /** Minor-unit integer string; null for an action without an amount. */
  amount: string | null;
  currency: string | null;
  confirmationRequired: boolean;
  userConfirmed: boolean;
  createdAt: string;
  expiresAt: string;
  committedAt: string | null;
  releasedAt: string | null;
  /** Only on an ancestor's mirror row: the delegated mandate the use came from (not committed or released directly). */
  delegatedFromMandateId?: string;
}

/** The durable record of one agent verification. No signature headers, customer references or digests of them. */
export interface IdentityAgentVerificationRecord {
  verificationId: string;
  snapshotId: string;
  surface: IdentityAgentSurface | string;
  createdAt: string;
  computedAt: string;
  classification: IdentityAgentClassification | string;
  declaredBy: string;
  verificationOutcome: string;
  verificationPath: string | null;
  agent: { issuerId: string | null; actorId: string | null; keyId: string | null; family: string | null };
  reasonCodes: string[];
  proofPresent: boolean;
  signatureVerified: boolean;
  replayProtected: boolean;
  bodyBound: boolean;
  bodyDigestAlgorithm: IdentityAgentContentDigestAlgorithm | string | null;
  toolName: string | null;
  productContext: string;
  action: string | null;
  argumentsDigest: string | null;
  /** Minor-unit integer string. */
  amount: string | null;
  currency: string | null;
  mandate: { mandateId: string | null; status: string; reason: string | null; confirmationRequired: boolean };
  consumption: { requested: boolean; performed: boolean; outcome: string | null; skippedReason: string | null };
  reservation: { requested: boolean; performed: boolean; outcome: string | null; skippedReason: string | null; reservationId: string | null };
  /** Null when no agent policy was chosen at the time. `wouldDecide*` only under `observe`. */
  recommendation: {
    decision: IdentityAgentRecommendationDecision | string;
    reasonCodes: string[];
    policy: IdentityAgentPolicyPreset | string;
    policyVersion: number;
    wouldDecide: IdentityAgentRecommendationDecision | string | null;
    wouldDecideReasonCodes: string[] | null;
  } | null;
  subjectErased: boolean;
  /** The agent session of this verification (opening or a call with `sessionToken`); null otherwise. */
  sessionId?: string | null;
}

export interface IdentityAgentVerificationFilters {
  /** 1-100, default 25. */
  limit?: number;
  cursor?: string;
  classification?: IdentityAgentClassification;
  mandateId?: string;
  action?: string;
  recommendation?: IdentityAgentRecommendationDecision;
  /** An agent session id: its opening verification and every verification made with it. */
  sessionId?: string;
  /** ISO 8601 or `Date`, inclusive. */
  createdFrom?: string | Date;
  createdTo?: string | Date;
}

export interface IdentityAgentPolicyEntry {
  preset: IdentityAgentPolicyPreset | string;
  version: number;
  changedBy: string;
  changedAt: string;
}

/** `policy` is null when none was chosen (then `verify` answers without a recommendation). */
export interface IdentityAgentPolicy {
  policy: IdentityAgentPolicyEntry | null;
  /** Newest first. */
  history: IdentityAgentPolicyEntry[];
}

/** One change of the emergency stop. */
export interface IdentityAgentEmergencyStopChange {
  suspended: boolean;
  version: number;
  changedBy: string;
  changedAt: string;
  reason: string | null;
}

/** The emergency stop of your account. Never changed: `suspended: false`, the other members null, `history` empty. */
export interface IdentityAgentEmergencyStop {
  suspended: boolean;
  version: number | null;
  changedBy: string | null;
  changedAt: string | null;
  reason: string | null;
  /** Newest first. */
  history: IdentityAgentEmergencyStopChange[];
  /** Only in the answer of `setEmergencyStop`: false when it already was in that state. */
  changed?: boolean;
}

export interface IdentityAgentEmergencyStopRequest {
  suspended: boolean;
  /** At most 256 characters; required when `suspended` is true. */
  reason?: string;
}

export interface IdentityAgentEndpointDomain {
  id: string;
  /** Lower case `host[:port]`. */
  domain: string;
  createdBy: string;
  createdAt: string;
}

export interface IdentityAgentPublisherDirectoryEntry {
  directoryId: string;
  displayName: string;
  issuerId: string;
  signatureAgent: string;
  keyDirectoryUrl: string;
  status: 'listed' | 'suspended' | string;
  /** True when your account enabled it and the entry is listed. */
  enabled: boolean;
  /** The status of your account's publisher row, or null when never enabled. */
  issuerStatus: string | null;
  updatedAt: string;
}

/** `client.identity.agents`. */
export class IdentityAgentsClient {
  constructor(api: ApiClient);
  /** Evidence only; an unverified agent is an answer, not an error. */
  verify(request: IdentityAgentVerifyRequest): Promise<IdentityAgentVerification>;
  /** Confirms a hold of `verify({ reserve: true })`. Not found throws `ApiError` 404 `identity.agent_mandate.reservation_not_found`. */
  commitReservation(
    reservationId: string,
    options: {
      amount?: string;
      argumentsDigest?: string;
      idempotencyKey: string;
      /** The user's passkey assertion, when the hold asks for one and was not confirmed with `confirmReservation`. */
      confirmation?: IdentityAgentConfirmation;
      /** Checked only when sent: must be the hold's currency (`currency_mismatch` otherwise; the hold stays open). */
      currency?: string;
      /** Checked only when sent: must be the hold's action (`action_mismatch`). */
      action?: string;
      /** Your recipient reference; hashed by the server and compared with the hold's (`recipient_mismatch`). Not stored. */
      recipientRef?: string;
      /** The `keyid` of the agent call that runs the tool; must be the key that signed the hold (`agent_key_mismatch`). */
      agentKeyId?: string;
    },
  ): Promise<IdentityAgentReservationStep>;
  /** Gives a hold back; a confirmed hold is never given back. */
  releaseReservation(reservationId: string, options: { idempotencyKey: string }): Promise<IdentityAgentReservationStep>;
  /**
   * Verifies the user's passkey confirmation of an open hold before your tool runs and records it; the hold stays
   * open (commit it without an assertion, or release it). `outcome`: `confirmed` (an already confirmed hold answers
   * `confirmed` with `applied: false`), `confirmation_invalid`, `reservation_expired`, `reservation_committed`,
   * `reservation_released`. Not found throws `ApiError` 404 `identity.agent_mandate.reservation_not_found`.
   */
  confirmReservation(
    reservationId: string,
    options: { confirmation: IdentityAgentConfirmation; idempotencyKey: string },
  ): Promise<IdentityAgentReservationStep>;
  /**
   * A single-use challenge bound to this open hold, with `serverNonce`, `contextDigest`, `context` and `statement`.
   * Show `statement` exactly as returned before the passkey prompt. `recipientDisplay` (masked, at most 6 digits) is
   * refused before sending otherwise. 404 `reservation_not_found`, 409 `reservation_not_open`.
   */
  createReservationConfirmationChallenge(
    reservationId: string,
    options?: IdentityAgentReservationChallengeOptions,
  ): Promise<IdentityAgentConfirmationChallenge>;
  /**
   * The transaction receipt of a committed hold. 404 `identity.agent_mandate.reservation_not_found`, or
   * `identity.agent_mandate.receipt_not_found` when the hold has no receipt (not committed).
   */
  getReservationReceipt(reservationId: string): Promise<IdentityAgentReservationReceipt>;
  /** The durable record of your agent verifications, newest first. */
  listVerifications(filters?: IdentityAgentVerificationFilters): Promise<ProductPage<IdentityAgentVerificationRecord>>;
  /** Not found throws `ApiError` 404 `identity.agent_verification.not_found`. */
  getVerification(verificationId: string): Promise<IdentityAgentVerificationRecord>;
  /** The agent policy chosen in the panel. Read only. */
  getPolicy(): Promise<IdentityAgentPolicy>;
  /**
   * Opens an agent session (the agent logs in with the user's mandate). Gate on `session.opened === true`. The token
   * is a secret returned once: keep it server-side, never log it or put it in a URL.
   */
  openSession(request: IdentityAgentSessionOpenRequest): Promise<IdentityAgentSessionOpening>;
  /** Is the session still valid (and, with `agentProof`, was it opened by this agent)? An unknown token answers `not_found`. */
  introspectSession(request: {
    sessionToken: string;
    agentProof?: { httpSignature?: IdentityAgentHttpSignature };
  }): Promise<IdentityAgentSessionIntrospection>;
  /** Extends an active session; the token does not change. Not found throws `ApiError` 404 `identity.agent_session.not_found`. */
  refreshSession(sessionId: string, options: { idempotencyKey: string; ttlSeconds?: number }): Promise<IdentityAgentSessionRefresh>;
  /** Ends a session at once (idempotent). Not found throws `ApiError` 404 `identity.agent_session.not_found`. */
  endSession(sessionId: string, options?: { endReason?: IdentityAgentSessionRequestedEndReason }): Promise<IdentityAgentSessionEnd>;
  /** The agent emergency stop of your account. */
  getEmergencyStop(): Promise<IdentityAgentEmergencyStop>;
  /**
   * Turns the emergency stop on (`reason` required) or off. While on: no agent debit, hold, confirmation, commit,
   * session open or refresh (`agent_operations_suspended`); verify, ending sessions, revoking and releasing still work.
   */
  setEmergencyStop(request: IdentityAgentEmergencyStopRequest): Promise<IdentityAgentEmergencyStop>;
  /** Facts about one registered publisher, not a score. 404 `identity.agent_history.issuer_not_found`. */
  getIssuerHistory(issuerId: string, options?: { keyId?: string }): Promise<IdentityAgentIssuerHistory>;
  listEndpointDomains(): Promise<{ items: IdentityAgentEndpointDomain[]; maxItems: number }>;
  /** `added: false` when already registered; 409 `identity.agent_endpoint_domain.limit_reached` past 50. */
  addEndpointDomain(request: { domain: string }): Promise<{ added: boolean; domain: IdentityAgentEndpointDomain }>;
  /** 404 `identity.agent_endpoint_domain.not_found`. */
  removeEndpointDomain(domainId: string): Promise<{ removed: true; domain: IdentityAgentEndpointDomain }>;
  listPublisherDirectory(): Promise<{ items: IdentityAgentPublisherDirectoryEntry[] }>;
  /** 404 `…not_found`, 409 `…entry_suspended` / `…issuer_conflict` (`identity.agent_publisher_directory.*`). */
  enablePublisherDirectoryEntry(directoryId: string): Promise<{ changed: boolean; entry: IdentityAgentPublisherDirectoryEntry }>;
  /** 404 `identity.agent_publisher_directory.not_enabled`. */
  disablePublisherDirectoryEntry(directoryId: string): Promise<{ changed: boolean; directoryId: string }>;
}

export interface IdentityAgentMandateActionRule {
  /** `<family>.<type>` or `custom:<name>`. */
  code: string;
  /** Only for an action outside the catalog; otherwise the server uses the most cautious attributes. */
  attributes?: {
    nature?: IdentityAgentActionNature;
    /** 1-4 entries. */
    limitForms?: IdentityAgentActionLimitForm[];
    risk?: IdentityAgentActionRisk;
    reversible?: boolean;
  };
  /** Amounts are minor-unit integer strings in the mandate currency. */
  limits?: {
    perTransactionMax?: string;
    totalMax?: string;
    /** 1-1,000,000. */
    maxCount?: number;
    /** At least one member; `accountRefs` 1-50, `lookbackDays` 1-3660. */
    dataScope?: { accountRefs?: string[]; lookbackDays?: number };
    /** At least one member; each list 1-50 references. */
    allowList?: { recipientRefs?: string[]; instrumentRefs?: string[]; institutionRefs?: string[] };
  };
  /** The evidence asks for user confirmation for this action. */
  requiresConfirmation?: boolean;
  /** The agent's signature must cover the request body for this action (overrides `integrity.requireBodyBound`). */
  requireBodyBound?: boolean;
}

/** `integrity` of a mandate. */
export interface IdentityAgentMandateIntegrity {
  /** True: no debit and no hold for an agent call whose signature does not cover the request body (`body_not_bound`). */
  requireBodyBound: boolean;
}

export interface IdentityAgentMandateVelocityRule {
  /** Sliding window in seconds, 60-2,678,400. */
  windowSeconds: number;
  /** Minor-unit integer string. At least one of `maxAmount` / `maxCount`. */
  maxAmount?: string;
  maxCount?: number;
}

export interface IdentityAgentMandateCreateRequest {
  /** Only your own customer id; stored as a keyed hash. */
  subject: { type: 'account'; id: string };
  /** The publisher's agent. `actorId` is not accepted: a mandate is granted to the publisher's agent. */
  agent: { issuerId: string };
  /**
   * Minor-unit integer strings; `perTransactionMax` ≤ `totalMax`; the three money members go together. They (or
   * `limits`) may be left out only when `actions` lists catalog actions that carry no amount (a no-money mandate).
   * `maxCount` 1-1,000,000.
   */
  limits?: { perTransactionMax?: string; totalMax?: string; currency?: string; maxCount?: number };
  scope?: { productContexts?: IdentityAgentProductContext[]; recipientRefs?: string[] };
  /** ISO 8601; default now. */
  validFrom?: string | Date;
  /** ISO 8601; at most 366 days after `validFrom`. */
  validUntil: string | Date;
  /** 1-50 allowed action types, each code once. Without it every action is covered as before. */
  actions?: IdentityAgentMandateActionRule[];
  /** 1-50 allowed tool names. */
  tools?: string[];
  /** The host the agent's request must reach (at most 260 characters). */
  audience?: string;
  /** 1-5 limits per time window, each window once. */
  velocity?: IdentityAgentMandateVelocityRule[];
  /** Minor-unit integer string (`"0"` allowed): above it the evidence asks for user confirmation. */
  confirmationAbove?: string;
  /** Without it the mandate asks for nothing (an action can still ask with `requireBodyBound`). */
  integrity?: IdentityAgentMandateIntegrity;
  /** Lets the mandate's agent delegate (`createDelegation`). `maxDepth` 1-3 with `allowed: true`, none with `false`. */
  delegation?: IdentityAgentMandateDelegation;
  /** The user's passkey assertion for a challenge of `createConfirmationChallenge` made with the same body. */
  confirmation?: IdentityAgentConfirmation;
}

export interface IdentityAgentMandateDelegation {
  allowed: boolean;
  /** 1-3: the deepest the chain may go (the root is depth 0). */
  maxDepth?: number;
}

/** Body of `agentMandates.createDelegation`: the create body without `confirmation`, plus the delegating agent's proof. */
export interface IdentityAgentDelegationRequest extends Omit<IdentityAgentMandateCreateRequest, 'confirmation'> {
  /** The delegating agent's HTTP message signature (it must be the parent's publisher). */
  agentProof: { httpSignature: IdentityAgentHttpSignature };
  /** 8-128 of `A-Z a-z 0-9 . _ : -`. The same key and body return the first delegated mandate (`replayed: true`). */
  idempotencyKey: string;
}

/** One link of `agentMandates.getChain`. */
export interface IdentityAgentMandateChainLink {
  id: string;
  depth: number;
  status: IdentityAgentMandateStatus | string;
  agentIssuerId: string;
  delegatedByIssuerId: string | null;
  validUntil: string;
}

export interface IdentityAgentMandateChain {
  mandateId: string;
  depth: number;
  /** Root first. */
  ancestors: IdentityAgentMandateChainLink[];
  /** The direct delegated mandates. */
  children: IdentityAgentMandateChainLink[];
  childrenHasMore: boolean;
}

export interface IdentityAgentRevokeAllRequest {
  /** Exactly one of `subjectRef` (your customer id; hashed, never stored) and `issuerId`. */
  subjectRef?: string;
  issuerId?: string;
  reason?: string;
}

export interface IdentityAgentMandateSearchRequest {
  /** Required: your customer id. Sent in the body, never in a URL; not stored by Lunixi. */
  subjectRef: string;
  status?: IdentityAgentMandateStatus;
  /** Only the mandates granted to this agent publisher. */
  issuerId?: string;
  /** 1-100. */
  limit?: number;
  /** `nextCursor` of the previous page, with the same request. */
  cursor?: string;
}

/** Answer of `agentMandates.revokeAll`. Call again with the same request while `hasMore` is true. */
export interface IdentityAgentRevokeAllResult {
  selector: 'subject' | 'issuer';
  mandatesRevoked: number;
  alreadyRevoked: number;
  reservationsReleased: number;
  sessionsEnded: number;
  processed: number;
  hasMore: boolean;
  batchLimit: number;
}

export interface IdentityAgentMandate {
  id: string;
  status: IdentityAgentMandateStatus | string;
  /** `hash` is null after the customer's data was erased (the mandate is then revoked). */
  subject: { type: string; hash: string | null };
  /** Only when the customer's data was erased. */
  subjectErasedAt?: string;
  /** `actorId` may be present (non-null) on mandates created before `agent.actorId` was removed from creation. */
  agent: { issuerId: string; actorId: string | null };
  /** The money members are null for a no-money mandate (every use with an amount is refused, `amount_not_allowed`). */
  limits: { perTransactionMax: string | null; totalMax: string | null; currency: string | null; maxCount: number | null };
  scope: { productContexts: string[] | null; recipientHashes: string[] | null };
  usage: { consumedTotal: string; consumedCount: number; remainingTotal: string };
  validFrom: string;
  validUntil: string;
  /** `confirmedAt` and `credentialIdHash` (a keyed hash, never the credential id) only when `confirmed` is true. */
  userConfirmation: { method: 'none' | 'passkey' | string; confirmed: boolean; confirmedAt?: string; credentialIdHash?: string };
  /** SHA-256 (hex) of the signed content. */
  documentDigest: string;
  signingAlg: string;
  /** True only for an asymmetric signature; then `documentJws` and `signingKid` are present. */
  documentVerifiable: boolean;
  documentJws?: string;
  signingKid?: string;
  createdBy: string;
  createdAt: string;
  revokedAt: string | null;
  /** The fields below are present only when the mandate has them. References come back as keyed hashes. */
  actions?: JsonObject[];
  tools?: string[];
  audience?: string;
  velocity?: IdentityAgentMandateVelocityRule[];
  confirmationAbove?: string;
  actionCatalogVersion?: number;
  /** Per action code: `{ consumedTotal, consumedCount }`. */
  actionUsage?: Record<string, { consumedTotal: string; consumedCount: number }>;
  /** Only when the mandate was created with `integrity`. */
  integrity?: IdentityAgentMandateIntegrity;
  /** Only when the mandate was created with `delegation`. */
  delegation?: IdentityAgentMandateDelegation;
  /** Only on a delegated mandate (depth > 0). */
  parentMandateId?: string;
  rootMandateId?: string;
  depth?: number;
  delegatedByIssuerId?: string;
  /** Only in the answer of `createDelegation`. */
  replayed?: boolean;
}

/** `client.identity.agentMandates`. A missing (or another merchant's) mandate throws `ApiError` `identity.agent_mandate.not_found`. */
export class IdentityAgentMandatesClient {
  constructor(api: ApiClient);
  /** A confirmation that is not accepted throws `ApiError` 400 `identity.agent_mandate.confirmation_invalid`. */
  create(request: IdentityAgentMandateCreateRequest): Promise<IdentityAgentMandate>;
  /** A single-use challenge bound to the create body you are about to send (`confirmation` is not sent). */
  createConfirmationChallenge(createRequest: IdentityAgentMandateCreateRequest): Promise<IdentityAgentConfirmationChallenge>;
  get(mandateId: string): Promise<IdentityAgentMandate>;
  /** Newest first; keyset cursor. */
  list(filters?: { limit?: number; cursor?: string; status?: IdentityAgentMandateStatus; parentMandateId?: string }): Promise<ProductPage<IdentityAgentMandate>>;
  iterate(filters?: { limit?: number; cursor?: string; status?: IdentityAgentMandateStatus; parentMandateId?: string }): AsyncGenerator<IdentityAgentMandate, void, unknown>;
  /** Every mandate of one customer (delegated mandates of the same customer included), newest first; keyset cursor. */
  search(request: IdentityAgentMandateSearchRequest): Promise<ProductPage<IdentityAgentMandate>>;
  /** Also releases the mandate's open holds and revokes its delegated mandates. */
  revoke(mandateId: string, options?: { reason?: string }): Promise<IdentityAgentMandate>;
  /** Every mandate of one customer or one publisher; at most 500 per call (repeat while `hasMore`). */
  revokeAll(request: IdentityAgentRevokeAllRequest): Promise<IdentityAgentRevokeAllResult>;
  /** A delegated mandate. A broken rule throws `ApiError` 400 `identity.agent_mandate.delegation_refused` (`details.field`, `details.reason`). */
  createDelegation(mandateId: string, request: IdentityAgentDelegationRequest): Promise<IdentityAgentMandate>;
  /** Ancestors (root first) and direct delegated mandates. */
  getChain(mandateId: string): Promise<IdentityAgentMandateChain>;
  /** The holds of a mandate, newest first. */
  listReservations(
    mandateId: string,
    filters?: { limit?: number; cursor?: string; status?: 'reserved' | 'committed' | 'released' | 'expired' },
  ): Promise<ProductPage<IdentityAgentMandateReservationItem>>;
  /** The agent sessions of a mandate, newest first (never the token). */
  listSessions(
    mandateId: string,
    filters?: { limit?: number; cursor?: string; status?: IdentityAgentSessionStatus },
  ): Promise<ProductPage<IdentityAgentSession>>;
}

/** A public JWK. Private members are refused. */
export interface IdentityAgentConfirmationPublicKey {
  kty: 'EC' | 'RSA' | 'OKP';
  crv?: 'P-256' | 'Ed25519';
  x?: string;
  y?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: 'sig';
  kid?: string;
}

export interface IdentityAgentConfirmationKeyRegisterRequest {
  subject: { type: 'account'; id: string };
  /** The passkey's raw id, base64url. */
  credentialId: string;
  /** ES256: EC P-256 `x`/`y`; RS256: RSA `n`/`e`; EdDSA: OKP Ed25519 `x`. */
  publicKey: IdentityAgentConfirmationPublicKey;
  algorithm: IdentityAgentConfirmationAlgorithm;
  /** The domain the passkey belongs to; one of your registered domains. */
  rpId: string;
}

/** A registered key. The public key and the raw credential id are never returned. */
export interface IdentityAgentConfirmationKey {
  id: string;
  status: IdentityAgentConfirmationKeyStatus | string;
  /** `hash` and `credentialIdHash` are null after the customer's data was erased. */
  subject: { type: string; hash: string | null };
  credentialIdHash: string | null;
  algorithm: IdentityAgentConfirmationAlgorithm | string;
  rpId: string;
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** `client.identity.agentConfirmationKeys`. Another merchant's key answers as not found. */
export class IdentityAgentConfirmationKeysClient {
  constructor(api: ApiClient);
  /** 409 `already_registered`, 400 `rp_id_not_registered`. */
  register(request: IdentityAgentConfirmationKeyRegisterRequest): Promise<IdentityAgentConfirmationKey>;
  /** The customer id travels in the body, never in the URL. */
  list(request: {
    subject: { type: 'account'; id: string };
    status?: IdentityAgentConfirmationKeyStatus;
    limit?: number;
    cursor?: string;
  }): Promise<ProductPage<IdentityAgentConfirmationKey>>;
  /** Idempotent. Not found throws `ApiError` 404 `identity.agent_confirmation_key.not_found`. */
  revoke(keyId: string): Promise<IdentityAgentConfirmationKey>;
}

// ── Agent guard (MCP tool handlers) ─────────────────────────────────────────

export type AgentGuardOutcome = 'allow' | 'deny' | 'require_confirmation';
export const AGENT_GUARD_OUTCOMES: readonly AgentGuardOutcome[];

export interface AgentGuardDecisionValue {
  readonly outcome: AgentGuardOutcome;
  /** The first reason code, or null. */
  readonly reason?: string | null;
  /** Every reason code (empty for allow). */
  readonly reasonCodes?: readonly string[];
  /** Set by the observe policy: what strict would have decided. */
  readonly observed?: { readonly outcome: AgentGuardOutcome; readonly reasonCodes: readonly string[] };
}

export const AgentGuardDecision: {
  allow(): AgentGuardDecisionValue;
  deny(reasons?: string | readonly string[]): AgentGuardDecisionValue;
  requireConfirmation(reasons?: string | readonly string[]): AgentGuardDecisionValue;
};

export interface AgentProof {
  transport: 'http' | 'stdio';
  httpSignature: IdentityAgentHttpSignature | null;
  /**
   * The raw request body the body digest was computed over (`streamableHttpProofExtractor({ rawBody })` returns it).
   * `createAgentGate` parses the signed tool arguments from it when the answer says `bodyBound: true`. Never sent
   * or logged.
   */
  rawBody?: string | Uint8Array | ArrayBuffer | ArrayBufferView | null;
}

/** Whether the arguments the tool receives are the ones in the body the agent signed. */
export type AgentArgumentsBodyCheck = 'matched' | 'mismatch' | 'not_available';

export interface AgentGuardMandate {
  mandateId?: string;
  /** Minor-unit integer string. */
  amount?: string;
  currency?: string;
  subjectRef?: string;
  recipientRef?: string;
  /** Debit the mandate during verification (before your policy runs). Default false. */
  consume?: boolean;
}

/** What the policy sees. */
export interface AgentGuardEvidence {
  /** The `agents.verify` answer; null when it failed and `onVerifyError` is `allow`. */
  readonly verification: IdentityAgentVerification | null;
  readonly verifyError: { statusCode: number; code: string | null } | null;
  readonly transport: 'http' | 'stdio';
  readonly proofPresented: boolean;
  readonly mandate: { mandateId: string; amount?: string; currency?: string; consumeRequested: boolean } | null;
  readonly idempotencyKey: string;
}

export interface AgentGuardContext {
  evidence: AgentGuardEvidence;
  idempotencyKey: string;
}

export interface AgentGuardOptions<Args = unknown, Ctx = unknown, Rejected = never> {
  identity: LunixiClient | IdentityClient | IdentityAgentsClient;
  extractProof(callContext: Ctx): AgentProof | Promise<AgentProof>;
  /** The same for a retry of the same call, different for another call. */
  callId(callContext: Ctx, args: Args): string | Promise<string>;
  /** Your rule. Required: there is no default. */
  policy(evidence: AgentGuardEvidence, callContext: Ctx): AgentGuardDecisionValue | Promise<AgentGuardDecisionValue>;
  resolveMandate?(callContext: Ctx, args: Args): AgentGuardMandate | null | Promise<AgentGuardMandate | null>;
  /** Default `deny`. `allow` still runs the policy, with `verification: null`. */
  onVerifyError?: 'deny' | 'allow';
  surface?: IdentityAgentSurface;
  toolName?: string;
  productContext?: IdentityAgentProductContext;
  /** Return a value instead of throwing `AgentGuardRejectedError`. */
  onReject?(error: AgentGuardRejectedError, args: Args, callContext: Ctx): Rejected | Promise<Rejected>;
}

export class AgentGuardRejectedError extends LunixiError {
  readonly outcome: 'deny' | 'require_confirmation';
  /** The policy's reason, or `verify_unavailable` / `verify_rejected`. */
  readonly reason: string | null;
  /** Every reason code; `reason` is the first. */
  readonly reasonCodes: readonly string[];
  /** `withAgentGuard`: what the policy saw. `guardAgentTool`: the verification and the tool's mapping (no argument values). */
  readonly evidence: AgentGuardEvidence | AgentToolRejectionEvidence | null;
}

export interface AgentToolRejectionEvidence {
  readonly verification: IdentityAgentVerification | null;
  readonly toolName: string;
  readonly action: string;
  readonly kind: AgentToolKind;
  /** The mapping field of an unusable tool argument (`arguments_invalid`), never its value. */
  readonly argumentField: string | null;
}

/** @deprecated Use `guardAgentTool`: it holds the mandate until your tool succeeded and ships ready policies. */
export function withAgentGuard<Args = unknown, Ctx = unknown, Result = unknown, Rejected = never>(
  handler: (args: Args, callContext: Ctx, guard: AgentGuardContext) => Result | Promise<Result>,
  options: AgentGuardOptions<Args, Ctx, Rejected>,
): (args: Args, callContext: Ctx) => Promise<Result | Rejected>;

export function agentGuardIdempotencyKey(input: { toolName?: string | null; callId: string; args: unknown }): string;

export interface AgentGuardHttpRequest {
  method: string;
  /** Origin-form (`/mcp?x=1`) or absolute URL. */
  url?: string;
  path?: string;
  headers: Record<string, string | string[] | undefined> | { get(name: string): string | null | undefined };
}

export function streamableHttpProofExtractor<Ctx = { request?: AgentGuardHttpRequest }>(options?: {
  request?: (callContext: Ctx) => AgentGuardHttpRequest | null | undefined;
  /** The host the agent addressed, when a proxy rewrites `Host`. */
  authority?: string;
  /**
   * The request body exactly as received (synchronously), or null. With a
   * `Content-Digest` header, `bodyDigest` is computed from it.
   */
  rawBody?: (callContext: Ctx) => string | Uint8Array | ArrayBuffer | null | undefined;
}): (callContext: Ctx) => AgentProof;

/** stdio has no HTTP layer: the proof is always null. */
export function stdioProofExtractor(): (callContext?: unknown) => AgentProof;

// ── Agent guard v2: tool mappings, ready policies, gate ─────────────────────

export type AgentToolKind = 'money_movement' | 'commitment' | 'setting_change' | 'data_read';
export const AGENT_TOOL_KINDS: readonly AgentToolKind[];
export const AGENT_TOOL_AMOUNT_FORMATS: readonly ['minor', 'decimal'];

/** A dotted path into the tool arguments (`'amount'`, `'payment.amount'`, `'lines.0.amount'`) or a function. */
export type AgentToolAccessor<Args = any, Ctx = any> = string | ((args: Args, callContext: Ctx) => unknown);

export interface AgentToolMappingSpec<Args = any, Ctx = any> {
  /** Sent as the verification context; checked against the mandate's `tools`. */
  toolName: string;
  /** `<family>.<type>` (`IDENTITY_AGENT_ACTIONS`) or `custom:<name>`. */
  action: string;
  /** Stated by you; the SDK has no per-code table. */
  kind: AgentToolKind;
  amount?: AgentToolAccessor<Args, Ctx>;
  /** `minor` (default): a canonical minor-unit string. `decimal`: a decimal string converted exactly with the currency's exponent. */
  amountFormat?: 'minor' | 'decimal';
  currency?: AgentToolAccessor<Args, Ctx>;
  recipientRef?: AgentToolAccessor<Args, Ctx>;
  accountRef?: AgentToolAccessor<Args, Ctx>;
  instrumentRef?: AgentToolAccessor<Args, Ctx>;
  institutionRef?: AgentToolAccessor<Args, Ctx>;
  lookbackDays?: AgentToolAccessor<Args, Ctx>;
  /** Your customer id; prefer a function reading your own session. */
  subjectRef?: AgentToolAccessor<Args, Ctx>;
  mandateId?: AgentToolAccessor<Args, Ctx>;
  productContext?: IdentityAgentProductContext;
}

/** A checked, frozen mapping. */
export type AgentToolMapping<Args = any, Ctx = any> = Readonly<AgentToolMappingSpec<Args, Ctx> & { amountFormat: 'minor' | 'decimal' }>;

/** One tool call read through its mapping (null: not there). */
export interface AgentToolCall {
  readonly toolName: string;
  readonly action: string;
  readonly kind: AgentToolKind;
  readonly productContext: IdentityAgentProductContext | null;
  /** Minor-unit integer string. */
  readonly amount: string | null;
  readonly currency: string | null;
  readonly recipientRef: string | null;
  readonly accountRef: string | null;
  readonly instrumentRef: string | null;
  readonly institutionRef: string | null;
  readonly lookbackDays: number | null;
  readonly subjectRef: string | null;
  readonly mandateId: string | null;
}

/** A tool argument the agent sent cannot be used; the guard refuses the call with `arguments_invalid`. */
export class AgentGuardArgumentError extends LunixiError {
  /** The mapping field (`amount`, `currency`, …), never the value. */
  readonly field: string;
}

export function defineAgentToolMapping<Args = any, Ctx = any>(spec: AgentToolMappingSpec<Args, Ctx>): AgentToolMapping<Args, Ctx>;
export function extendAgentToolMapping<Args = any, Ctx = any>(
  base: AgentToolMapping, overrides: Partial<AgentToolMappingSpec<Args, Ctx>>,
): AgentToolMapping<Args, Ctx>;
export function isAgentToolMapping(value: unknown): value is AgentToolMapping;
export function readAgentToolCall(mapping: AgentToolMapping, args: unknown, callContext?: unknown): Promise<AgentToolCall>;
/** Exact minor units from a minor-unit or decimal string; throws `AgentGuardArgumentError` (field `amount`). */
export function toMinorAmount(value: unknown, currency: string, format?: 'minor' | 'decimal'): string;

/** `client.payments.createIntent`: `amount`, `currency`. Action `payment.card`. */
export const paymentToolMapping: AgentToolMapping;
/** `client.wallet.payments.request`: `amount`, `currency`. Action `payment.wallet`. */
export const walletPaymentToolMapping: AgentToolMapping;
/** `client.wallet.transfers.initiateW2W`: `amount`, `currency`, `destinationWalletNo` / `destinationPhone`, `sourceWalletAccountId`. Action `wallet.transfer`. */
export const walletTransferToolMapping: AgentToolMapping;
/** `client.wallet.transfers.initiateW2Iban`: `amount`, `currency`, `iban`, `sourceWalletAccountId`. Action `wallet.withdraw_iban`. */
export const walletIbanPayoutToolMapping: AgentToolMapping;
/** `client.wallet.topups.startCard`: `amount`, `currency`, `creditWalletAccountId`. Action `wallet.top_up`. */
export const walletTopUpToolMapping: AgentToolMapping;
/** `client.payments.refund`: `amount`, plus a `currency` argument of your tool. Action `custom:payment_refund`. */
export const refundToolMapping: AgentToolMapping;

type AgentToolTemplateSpec<K extends keyof AgentToolMappingSpec> =
  Omit<AgentToolMappingSpec, 'kind' | 'action' | K> & Required<Pick<AgentToolMappingSpec, K>> & {
    action?: string;
    kind?: AgentToolKind;
  };

/** Default action `transfer.fast`, kind `money_movement`. */
export function bankTransferToolTemplate(spec: AgentToolTemplateSpec<'toolName' | 'amount' | 'currency' | 'recipientRef'>): AgentToolMapping;
/** Default action `card.usage_settings_change`, kind `setting_change`. */
export function cardSettingToolTemplate(spec: AgentToolTemplateSpec<'toolName' | 'instrumentRef'>): AgentToolMapping;
/** Default action `loan.drawdown`, kind `commitment`. */
export function loanToolTemplate(spec: AgentToolTemplateSpec<'toolName' | 'amount' | 'currency'>): AgentToolMapping;
/** Default action `investment.fund_trade`, kind `money_movement`. */
export function investmentOrderToolTemplate(spec: AgentToolTemplateSpec<'toolName' | 'amount' | 'currency' | 'instrumentRef'>): AgentToolMapping;
/** Default action `account.transactions_read`, kind `data_read`. */
export function accountReadToolTemplate(spec: AgentToolTemplateSpec<'toolName' | 'accountRef'>): AgentToolMapping;

/** The hold made for one call. `held` is true only while it is open. */
export interface AgentGuardReservation {
  readonly requested: boolean;
  readonly held: boolean;
  readonly reservationId: string | null;
  readonly expiresAt: string | null;
  readonly skippedReason: IdentityAgentConsumptionSkipReason | string | null;
  readonly outcome: string | null;
  readonly status: IdentityAgentReservationStatus | string | null;
}

/** What a policy sees. */
export interface AgentPolicyContext {
  readonly verification: IdentityAgentVerification;
  readonly call: AgentToolCall;
  readonly reservation: AgentGuardReservation;
  readonly transport: 'http' | 'stdio';
  readonly proofPresented: boolean;
  /** The server's recommendation (only when you chose an agent policy in the panel), else null. Read only; the ready policies do not use it. */
  readonly recommendation: Readonly<IdentityAgentRecommendation> | null;
  /**
   * Only with the gate's `session` option: the session evidence of this call (`{ status, binding }`) when a token was
   * sent, else null. A call reaches the policy only with an active, matched session.
   */
  readonly session?: Readonly<IdentityAgentVerificationSessionEvidence> | null;
  /** `matched` or `not_available` (a mismatch is refused before the policy runs). */
  readonly argumentsBodyCheck: AgentArgumentsBodyCheck;
  /** Only with the gate's `include: ['trust']`: the trust layers of the verify answer, else null. Verified is not the same as trusted. */
  readonly trust?: IdentityAgentTrustLayers | null;
  /** Only with the gate's `include: ['agentHistory']`: facts about the publisher at your account (not a score), else null. */
  readonly agentHistory?: IdentityAgentHistorySummary | null;
}

/** What `onConfirmationRequired` sees: the policy context, the decision and the hold to confirm. */
export interface AgentConfirmationContext extends AgentPolicyContext {
  readonly decision: AgentGuardDecisionValue;
  /** The hold the user confirms: ask `identity.agents.createReservationConfirmationChallenge(reservationId)`. */
  readonly reservationId: string;
  /**
   * Only with the gate's `confirmationChallenge` option: the challenge the gate fetched and checked
   * (`verifyConfirmationChallenge`, context of this hold and call). Pass `challenge.challenge` to the passkey prompt.
   */
  readonly challenge?: Readonly<IdentityAgentConfirmationChallenge>;
  /**
   * Only with the gate's `confirmationChallenge` option: show it to the user exactly as returned BEFORE the passkey
   * prompt (null when the answer had none).
   */
  readonly statement?: Readonly<IdentityAgentConfirmationStatement> | null;
}

export type AgentGuardPolicy = (ctx: AgentPolicyContext) => AgentGuardDecisionValue | Promise<AgentGuardDecisionValue>;
export type AgentGuardPolicyName = 'strict' | 'balanced' | 'observe';

export const AgentGuardReasonCode: {
  readonly AGENT_PROOF_MISSING: 'agent_proof_missing';
  readonly AGENT_VERIFICATION_FAILED: 'agent_verification_failed';
  readonly AGENT_NOT_VERIFIED: 'agent_not_verified';
  readonly MANDATE_MISSING: 'mandate_missing';
  readonly MANDATE_NOT_FOUND: 'mandate_not_found';
  readonly RESERVATION_NOT_HELD: 'reservation_not_held';
  readonly CONFIRMATION_REQUIRED: 'confirmation_required';
  readonly CONFIRMATION_INVALID: 'confirmation_invalid';
  readonly CONFIRMATION_UNSETTLED: 'confirmation_unsettled';
  readonly ARGUMENTS_INVALID: 'arguments_invalid';
  readonly VERIFY_UNAVAILABLE: 'verify_unavailable';
  readonly VERIFY_REJECTED: 'verify_rejected';
  readonly SESSION_MISSING: 'session_missing';
  readonly SESSION_NOT_ACTIVE: 'session_not_active';
  readonly SESSION_BINDING_MISMATCH: 'session_binding_mismatch';
  readonly BODY_NOT_BOUND: 'body_not_bound';
  readonly ARGUMENTS_BODY_MISMATCH: 'arguments_body_mismatch';
  readonly CONFIRMATION_CHALLENGE_MISMATCH: 'confirmation_challenge_mismatch';
  /** The server says your emergency stop is on: refused before any policy (never failed open). */
  readonly AGENT_OPERATIONS_SUSPENDED: 'agent_operations_suspended';
  /** The publisher of the mandate (or of an ancestor) is inactive at your account: refused before any policy. */
  readonly ISSUER_INACTIVE: 'issuer_inactive';
  /** An ancestor of a delegated mandate is not active: refused before any policy. */
  readonly PARENT_NOT_ACTIVE: 'parent_not_active';
};

export function strictAgentPolicy(ctx: AgentPolicyContext): AgentGuardDecisionValue;
export function balancedAgentPolicy(ctx: AgentPolicyContext): AgentGuardDecisionValue;
export function observeAgentPolicy(ctx: AgentPolicyContext): AgentGuardDecisionValue;
export const agentGuardPolicies: Readonly<Record<AgentGuardPolicyName, AgentGuardPolicy>>;

export interface AgentGuardCallKeys {
  /** `agk2_` + 64 hex: reuse it for what your tool starts. */
  readonly call: string;
  readonly verify: string;
  readonly confirm: string;
  readonly commit: string;
  readonly release: string;
}
export function agentGuardCallKeys(input: { toolName: string; requestId: string; argumentsDigest: string }): AgentGuardCallKeys;

export const AgentGuardAuditEvent: {
  readonly DECISION: 'decision';
  readonly CONFIRMED: 'confirmed';
  readonly CONFIRM_FAILED: 'confirm_failed';
  readonly COMMITTED: 'committed';
  readonly COMMIT_FAILED: 'commit_failed';
  readonly RELEASED: 'released';
  readonly RELEASE_FAILED: 'release_failed';
};
export const AGENT_GUARD_FAIL_OPEN_KINDS: readonly ['data_read'];

/** An audit event: ids, decision, reason codes and timings; never argument values, references or signature headers. */
export interface AgentGuardAuditRecord {
  readonly event: 'decision' | 'confirmed' | 'confirm_failed' | 'committed' | 'commit_failed' | 'released' | 'release_failed';
  readonly toolName: string;
  readonly action: string;
  readonly kind: AgentToolKind;
  readonly policy: AgentGuardPolicyName | 'custom';
  /** The call's `agk2_` key (null when the arguments could not be digested). */
  readonly callKey: string | null;
  readonly verificationId: string | null;
  readonly reservationId: string | null;
  /** `decision`: the final outcome. `committed` / `released` / `*_failed`: the server's step outcome, when there was an answer. */
  readonly outcome?: string | null;
  readonly reasonCodes?: readonly string[];
  readonly observed?: { readonly outcome: AgentGuardOutcome; readonly reasonCodes: readonly string[] };
  readonly failedOpen?: true;
  readonly confirmed?: true;
  readonly replayed?: boolean;
  readonly reservationHeld?: boolean;
  readonly argumentField?: string;
  /** `decision`, only with the `session` option: never the token. */
  readonly session?: AgentGateSessionState;
  /** `decision`: whether the arguments are the signed ones (never the body or the arguments). */
  readonly argumentsBodyCheck?: AgentArgumentsBodyCheck;
  /** `decision`, only with the `include` option and when the answer had history: counts only (no publisher id, no timestamps). */
  readonly agentHistory?: {
    readonly last24h?: { readonly verifications?: number; readonly failedProofs?: number };
    readonly last30d?: { readonly verifications?: number; readonly failedProofs?: number };
  };
  /** `released` / `release_failed`. */
  readonly cause?: 'denied' | 'confirmation_missing' | 'tool_failed' | 'abandoned';
  /** `confirm_failed` / `commit_failed` with outcome `confirmation_invalid`: why the confirmation was not accepted. */
  readonly confirmationReason?: string;
  readonly attempts?: number;
  readonly error?: { readonly statusCode: number; readonly code: string | null };
  readonly timings: Readonly<Record<string, number>>;
}

export interface AgentGateOptions<Args = any, Ctx = any> {
  identity: LunixiClient | IdentityClient | IdentityAgentsClient;
  mapping: AgentToolMapping<Args, Ctx>;
  /** Required: there is no default. */
  policy: AgentGuardPolicyName | AgentGuardPolicy;
  /** The same for a retry of the same call (for example your order reference). */
  requestId(callContext: Ctx, args: Args): string | Promise<string>;
  /** Default `streamableHttpProofExtractor()`. */
  extractProof?(callContext: Ctx): AgentProof | Promise<AgentProof>;
  surface?: IdentityAgentSurface;
  /** 10-900; the server default when not given. */
  reserveTtlSeconds?: number;
  /** Allow these kinds while the verification is unavailable. Only `data_read`. Default none (fail closed). */
  failOpenFor?: ReadonlyArray<'data_read'>;
  /**
   * Called when the policy asks for the user's confirmation and the call holds
   * the mandate. Return the user's passkey assertion for a challenge of
   * `identity.agents.createReservationConfirmationChallenge(ctx.reservationId)`,
   * or null to refuse. It is sent with `agents.confirmReservation` before your
   * tool runs; the tool runs only when the answer is `confirmed`. The hold is then
   * committed after the tool succeeded, or released when it failed.
   */
  onConfirmationRequired?(ctx: AgentConfirmationContext):
    IdentityAgentConfirmation | null | undefined | Promise<IdentityAgentConfirmation | null | undefined>;
  onAudit?(event: AgentGuardAuditRecord): void | Promise<void>;
  /** 1-5, default 3 (only network, timeout, 5xx and 429 are retried). */
  commitAttempts?: number;
  /** 0-5000, default 200 (multiplied by the attempt number). */
  commitRetryDelayMs?: number;
  /**
   * Agent sessions: `token` returns the session token the agent presented (`ags_…`); it is sent as `sessionToken` in
   * the same verify call. A session that is not active (`session_not_active`) or was not opened by the agent that
   * signed the call (`session_binding_mismatch`) is refused before the policy runs and nothing is held; with
   * `required: true` a call without a token is refused before verifying (`session_missing`). With a token in play
   * `failOpenFor` does not apply. Without this option the gate behaves as before.
   */
  session?: {
    token(callContext: Ctx, args: Args): string | null | undefined | Promise<string | null | undefined>;
    required?: boolean;
  };
  /**
   * `true`: a call whose verify answer does not say `bodyBound: true` is refused before the policy runs
   * (`body_not_bound`; the hold is released). `'auto'`: the same under the `strict` preset for a money movement or a
   * commitment. `false` or not given: no such check (as before).
   */
  requireBodyBound?: boolean | 'auto';
  /**
   * The gate fetches the hold's challenge (with `recipientDisplay` when the function returns one), checks it and
   * passes it to `onConfirmationRequired` as `ctx.challenge` and `ctx.statement`. A challenge that cannot be fetched
   * refuses the call (`confirmation_unsettled`), one that does not match the call refuses it
   * (`confirmation_challenge_mismatch`). Not given: the hook fetches the challenge itself (as before).
   */
  confirmationChallenge?: true | {
    recipientDisplay?(callContext: Ctx, args: Args): string | null | undefined | Promise<string | null | undefined>;
  };
  /**
   * Sent as `include` in the verify call: the policy context then carries `trust` / `agentHistory` (null when the
   * answer has none) and the decision event the history counts. Distinct values, at least one. Not given: as before.
   */
  include?: ReadonlyArray<IdentityAgentVerifyInclude>;
}

/** The session state of one call (never the token). */
export interface AgentGateSessionState {
  readonly presented: boolean;
  readonly status: IdentityAgentSessionLookupStatus | string | null;
  readonly binding: IdentityAgentSessionBinding | string | null;
}

export interface AgentGateCommitResult {
  /** `confirmation_rejected`: the server answered `confirmation_required` or `confirmation_invalid` (the hold stays open until it expires). */
  readonly status: 'committed' | 'commit_failed' | 'confirmation_rejected' | 'not_held';
  readonly attempts: number;
  readonly outcome?: string | null;
  readonly confirmationReason?: string | null;
  readonly error?: { readonly statusCode: number; readonly code: string | null };
}

export interface AgentGateReleaseResult {
  readonly status: 'released' | 'not_released' | 'release_failed' | 'not_held';
  readonly outcome?: string | null;
  readonly error?: { readonly statusCode: number; readonly code: string | null };
}

export interface AgentGateHandle {
  readonly outcome: AgentGuardOutcome;
  readonly reason: string | null;
  readonly reasonCodes: readonly string[];
  readonly observed: { readonly outcome: AgentGuardOutcome; readonly reasonCodes: readonly string[] } | null;
  /** Allowed without evidence because the verification was unavailable (`failOpenFor`). */
  readonly failedOpen: boolean;
  /** Allowed after the server accepted the confirmation `onConfirmationRequired` returned (`confirmReservation` answered `confirmed`). */
  readonly confirmed: boolean;
  readonly verification: IdentityAgentVerification | null;
  readonly verifyError: { readonly statusCode: number; readonly code: string | null } | null;
  readonly call: AgentToolCall | null;
  readonly transport: 'http' | 'stdio' | null;
  readonly reservation: AgentGuardReservation;
  readonly keys: AgentGuardCallKeys | null;
  readonly argumentError: { readonly field: string } | null;
  /** `mismatch` refuses the call (`arguments_body_mismatch`); `not_available` when there was no signed body to compare. */
  readonly argumentsBodyCheck: AgentArgumentsBodyCheck;
  /** Only with the `session` option. */
  readonly session?: AgentGateSessionState | null;
  /** Only for an allowed call; never throws for an API failure. */
  commit(): Promise<AgentGateCommitResult>;
  /** Never throws for an API failure; the hold expires by itself. */
  release(cause?: 'denied' | 'confirmation_missing' | 'tool_failed' | 'abandoned'): Promise<AgentGateReleaseResult>;
}

export interface AgentGate<Args = any, Ctx = any> {
  begin(args: Args, callContext: Ctx): Promise<AgentGateHandle>;
  readonly mapping: AgentToolMapping<Args, Ctx>;
  readonly policy: AgentGuardPolicyName | 'custom';
}

export function createAgentGate<Args = any, Ctx = any>(options: AgentGateOptions<Args, Ctx>): AgentGate<Args, Ctx>;

export interface AgentToolGuardContext {
  /** Reuse it as the idempotency key of what your tool starts. */
  readonly idempotencyKey: string;
  readonly verification: IdentityAgentVerification | null;
  readonly call: AgentToolCall;
  readonly reasonCodes: readonly string[];
  readonly confirmed: boolean;
  /**
   * The hold this call commits after your handler succeeded, or null when nothing is held (no mandate, failed open).
   * Keep it with your own record of the operation: `identity.agents.getReservationReceipt(reservationId)` returns the
   * signed receipt once the hold is committed.
   */
  readonly reservationId: string | null;
  /** The verify answer's id (`agv_…`), or null when the call failed open. */
  readonly verificationId: string | null;
  /** The mandate the mapping named for this call, or null. */
  readonly mandateId: string | null;
  /** Only with the `session` option: `{ presented, status, binding }` (never the token); null otherwise. */
  readonly session: AgentGateSessionState | null;
}

export interface GuardAgentToolOptions<Args = any, Ctx = any, Rejected = never> extends AgentGateOptions<Args, Ctx> {
  /** Return a value instead of throwing `AgentGuardRejectedError`. */
  onReject?(error: AgentGuardRejectedError, args: Args, callContext: Ctx): Rejected | Promise<Rejected>;
}

export function guardAgentTool<Args = any, Ctx = any, Result = unknown, Rejected = never>(
  handler: (args: Args, callContext: Ctx, guard: AgentToolGuardContext) => Result | Promise<Result>,
  options: GuardAgentToolOptions<Args, Ctx, Rejected>,
): (args: Args, callContext: Ctx) => Promise<Result | Rejected>;

// ── Agent MCP gate (proxy in front of an MCP server) ────────────────────────

/** `{ header }`, `{ argument }` (dotted path), `{ meta }` (a `_meta` key), or a function in a .js configuration. */
export type AgentMcpGateSource =
  | { header: string }
  | { argument: string }
  | { meta: string }
  | ((args: any, callContext: AgentMcpGateCallContext) => unknown);

export interface AgentMcpGateCallContext {
  readonly request: { readonly method: string; readonly url: string; readonly headers: Record<string, string | string[] | undefined> };
  readonly authority: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly meta: Record<string, unknown>;
  readonly sessionId: string | null;
  readonly rpcId: string | number;
}

export type AgentMcpGateEnvReference = { fromEnv: string };

export interface AgentMcpGateToolConfig {
  action: string;
  kind: AgentToolKind;
  amount?: string | AgentMcpGateSource;
  amountFormat?: 'minor' | 'decimal';
  currency?: string | AgentMcpGateSource;
  recipientRef?: string | AgentMcpGateSource;
  accountRef?: string | AgentMcpGateSource;
  instrumentRef?: string | AgentMcpGateSource;
  institutionRef?: string | AgentMcpGateSource;
  lookbackDays?: string | AgentMcpGateSource;
  productContext?: string;
  subjectRef?: AgentMcpGateSource | AgentMcpGateSource[];
  mandateId?: AgentMcpGateSource | AgentMcpGateSource[];
}

export interface AgentMcpGateConfig {
  listen: { host?: string; port: number; path?: string };
  publicAuthority: string | string[];
  trustedProxy?: { addresses: string[]; hostHeader?: string };
  allowedOrigins?: string[];
  upstream:
    | { type: 'http'; url: string; headers?: Record<string, AgentMcpGateEnvReference>; allowPlainHttp?: boolean }
    | { type: 'stdio'; command: string; args?: string[]; cwd?: string; env?: Record<string, AgentMcpGateEnvReference>; inheritEnv?: string[]; stderr?: 'inherit' | 'ignore' };
  policy: AgentGuardPolicyName | AgentGuardPolicy;
  failOpenFor?: Array<'data_read'>;
  reserveTtlSeconds?: number;
  customer?: { subjectRef?: AgentMcpGateSource | AgentMcpGateSource[]; mandateId?: AgentMcpGateSource | AgentMcpGateSource[] };
  requestId?: AgentMcpGateSource;
  tools: Record<string, AgentMcpGateToolConfig>;
  filterToolsList?: boolean;
  forwardRequestHeaders?: string[];
  forwardResponseHeaders?: string[];
  timeouts?: Partial<Record<'headersMs' | 'requestMs' | 'keepAliveMs' | 'upstreamHeadersMs' | 'toolCallMs' | 'verifyMs' | 'shutdownMs', number>>;
  limits?: Partial<Record<'maxBodyBytes' | 'maxHeaderBytes' | 'maxResultBytes', number>>;
  /**
   * Agent sessions: the token is read from `header` (default `lunixi-agent-session`) and sent with the verification of
   * the call. Never logged, never forwarded to the upstream. `required` default false.
   */
  session?: { header?: string; required?: boolean };
  /**
   * `true`: refuse every tool call whose verification does not say `bodyBound: true`; `'auto'`: the same under the
   * strict policy for money movements and commitments. Not given: as before.
   */
  requireBodyBound?: boolean | 'auto';
}

export interface AgentMcpGateRuntime {
  /** A LunixiClient (or client.identity / client.identity.agents). Default: built from LUNIXI_* variables. */
  identity?: unknown;
  env?: Record<string, string | undefined>;
  writeLog?(line: string): void;
  onFatal?(event: { reason: 'upstream_exited'; code: number | null; signal: string | null }): void;
}

export interface AgentMcpGate {
  listen(): Promise<{ host: string; port: number; path: string }>;
  close(): Promise<void>;
  handleRequest(req: import('http').IncomingMessage, res: import('http').ServerResponse): Promise<void>;
  readonly settings: unknown;
}

export function createAgentMcpGate(config: AgentMcpGateConfig, runtime?: AgentMcpGateRuntime): AgentMcpGate;
export function loadAgentMcpGateConfig(file: string): AgentMcpGateConfig;
export function checkAgentMcpGateConfig(config: AgentMcpGateConfig): unknown;
export function describeAgentMcpGate(settings: unknown, env?: Record<string, string | undefined>): string;
export class AgentMcpGateConfigError extends ConfigurationError {
  readonly issues: ReadonlyArray<{ readonly field: string; readonly problem: string }>;
}
export const AgentMcpGateReasonCode: {
  readonly TOOL_NOT_MAPPED: 'tool_not_mapped';
  readonly REQUEST_ID_MISSING: 'request_id_missing';
  readonly REQUEST_ID_INVALID: 'request_id_invalid';
  readonly DUPLICATE_CALL: 'duplicate_call';
  readonly TASK_NOT_SUPPORTED: 'task_augmentation_not_supported';
  readonly OUTCOME_UNKNOWN: 'outcome_unknown';
  readonly GATE_ERROR: 'gate_error';
};

// ── Marketplace (sub-dealers) ───────────────────────────────────────────────

export const MarketplaceDealerStatus: {
  readonly DRAFT: 'DRAFT';
  readonly PENDING_KYC: 'PENDING_KYC';
  readonly ACTIVE: 'ACTIVE';
  readonly SUSPENDED: 'SUSPENDED';
  readonly HOLD: 'HOLD';
  readonly CLOSED: 'CLOSED';
};
export type MarketplaceDealerStatusValue = (typeof MarketplaceDealerStatus)[keyof typeof MarketplaceDealerStatus];
export const MarketplaceDealerType: { readonly LEGAL_ENTITY: 'LEGAL_ENTITY'; readonly INDIVIDUAL: 'INDIVIDUAL' };
export type MarketplaceDealerTypeValue = (typeof MarketplaceDealerType)[keyof typeof MarketplaceDealerType];
export const MarketplaceMultiSellerPolicy: { readonly ALL_OR_NOTHING: 'ALL_OR_NOTHING'; readonly PARTIAL_ALLOWED: 'PARTIAL_ALLOWED' };
export type MarketplaceMultiSellerPolicyValue = (typeof MarketplaceMultiSellerPolicy)[keyof typeof MarketplaceMultiSellerPolicy];
export const MARKETPLACE_DEALER_ONBOARDING_HOSTED_BASE: 'https://altbayi.lunixi.com';
export const MARKETPLACE_SELLER_FIELDS: readonly ['subDealerId', 'amountMinor', 'scenario'];
export const MARKETPLACE_CHARGE_REQUIRED_FIELDS: readonly ['amount', 'currency', 'orderId', 'card', 'buyer', 'billingAddress', 'basketItems'];

export type MarketplaceOperation =
  | 'createCheckoutIntent' | 'chargeMarketplaceCard2d' | 'chargeMarketplaceCard3d'
  | 'createDealer' | 'bulkCreateDealers' | 'listDealers' | 'getDealer' | 'updateDealerStatus' | 'onboardingToken'
  | 'dealerApplication' | 'submitDealerApplication' | 'setDealerTerms' | 'signDealerContract' | 'activateDealer' | 'recordDealerKycResult'
  | 'payoutLedger' | 'transactions' | 'commissionRules' | 'upsertCommissionRule' | 'previewCommissionRule' | 'resolveCommission'
  | 'createPayout' | 'markPayoutPaid' | 'bulkMarkPayoutsPaid' | 'auditLog' | 'verifyAuditLog';
export const MARKETPLACE_ROUTES: Readonly<Record<MarketplaceOperation, ProductRoute>>;

/** The answer's `url`, else `<base>/m/<token>`. */
export function marketplaceOnboardingUrl(link: { url?: string; token?: string } | null | undefined, base?: string): string;

/** One seller leg: the aggregate amount of one sub-dealer. */
export interface MarketplaceSellerLeg {
  subDealerId: string;
  /** Positive minor-unit string; the legs add up to `amount`. */
  amountMinor: string;
  /** Commission scenario override. */
  scenario?: JsonObject;
}

/** A split card charge body (PCI DSS SAQ-D): the commercial context is required. */
export interface MarketplaceCardChargeRequest {
  /** Basket total, positive minor-unit string, without the installment fee. */
  amount: string;
  currency: string;
  orderId: string;
  card: CardDetails | JsonObject;
  buyer: Buyer | JsonObject;
  billingAddress: Address | JsonObject;
  basketItems: Array<BasketItem | JsonObject>;
  shippingAddress?: Address | JsonObject;
  installment?: number;
  installmentQuoteToken?: string;
  callbackUrl?: string;
  /** `true` holds the amount (`AUTHORIZED`); a boolean only. */
  preauth?: boolean;
  [field: string]: unknown;
}

export interface MarketplaceCreateDealerRequest {
  legalName: string;
  taxId?: string;
  dealerType?: MarketplaceDealerTypeValue;
  categoryCode?: string;
  email?: string;
  /** Your own reference for reconciliation. */
  externalRef?: string;
}

export interface MarketplaceDealer extends JsonObject {
  id: string;
  legalName?: string;
  status: MarketplaceDealerStatusValue | string;
  onboardingStage?: string;
  dealerType?: MarketplaceDealerTypeValue | string;
  externalRef?: string;
}

export interface MarketplaceOnboardingLink extends JsonObject {
  token: string;
  url?: string;
}

/** Marketplace: split charges, sub-dealers, commissions, payouts, audit log. */
export class MarketplaceClient {
  constructor(api: ApiClient);
  /** Signed; throws `ApiError` when the answer has neither a token nor a form. */
  createCheckoutIntent(request: CreateIntentRequest | JsonObject, sellers: MarketplaceSellerLeg[], multiSellerPolicy?: MarketplaceMultiSellerPolicyValue, idempotencyKey?: string | null): Promise<CheckoutIntent | CheckoutIntentEnvelope>;
  /** Raw body (sellers and policy included); `threeDS` picks `/3d` over `/2d`. Signed. */
  chargeMarketplaceCard(payload: JsonObject, threeDS?: boolean, idempotencyKey?: string | null): Promise<JsonObject>;
  chargeMarketplaceCard2d(request: MarketplaceCardChargeRequest, sellers: MarketplaceSellerLeg[], multiSellerPolicy?: MarketplaceMultiSellerPolicyValue, idempotencyKey?: string | null): Promise<JsonObject>;
  chargeMarketplaceCard3d(request: MarketplaceCardChargeRequest, sellers: MarketplaceSellerLeg[], multiSellerPolicy?: MarketplaceMultiSellerPolicyValue, idempotencyKey?: string | null): Promise<JsonObject>;
  createDealer(request: MarketplaceCreateDealerRequest): Promise<MarketplaceDealer>;
  bulkCreateDealers(dealers: Array<MarketplaceCreateDealerRequest | JsonObject>): Promise<JsonObject>;
  listDealers(filters?: { status?: MarketplaceDealerStatusValue | string; search?: string; limit?: number; offset?: number }): Promise<ProductPage<MarketplaceDealer>>;
  getDealer(dealerId: string): Promise<MarketplaceDealer>;
  updateDealerStatus(dealerId: string, status: MarketplaceDealerStatusValue): Promise<MarketplaceDealer>;
  onboardingToken(dealerId: string): Promise<MarketplaceOnboardingLink>;
  dealerApplication(dealerId: string): Promise<JsonObject>;
  submitDealerApplication(dealerId: string, payload?: JsonObject): Promise<JsonObject>;
  setDealerTerms(dealerId: string, payload: JsonObject): Promise<JsonObject>;
  signDealerContract(dealerId: string, payload?: JsonObject): Promise<JsonObject>;
  activateDealer(dealerId: string): Promise<JsonObject>;
  recordDealerKycResult(dealerId: string, payload: JsonObject): Promise<JsonObject>;
  payoutLedger(filters?: { status?: string; subDealerId?: string; days?: number; limit?: number }): Promise<ProductPage>;
  transactions(filters?: { status?: string; subDealerId?: string; limit?: number }): Promise<ProductPage>;
  commissionRules(filters?: { limit?: number }): Promise<ProductPage>;
  upsertCommissionRule(rule: JsonObject): Promise<JsonObject>;
  previewCommissionRule(rule: JsonObject): Promise<JsonObject>;
  resolveCommission(subDealerId: string, options?: { categoryCode?: string; mtdVolumeMinor?: string }): Promise<JsonObject>;
  /** `{ subDealerId, amountMinor, currency, reference?, … }`; `amountMinor` a positive minor-unit string. */
  createPayout(payload: JsonObject): Promise<JsonObject>;
  markPayoutPaid(payoutId: string, payload?: JsonObject): Promise<JsonObject>;
  bulkMarkPayoutsPaid(payoutIds: string[], extra?: JsonObject): Promise<JsonObject>;
  auditLog(filters?: { limit?: number; type?: string }): Promise<ProductPage>;
  verifyAuditLog(): Promise<JsonObject>;
}

/** Convert exact decimal text to canonical minor units using the currency exponent. */
export function decimalToMinor(value: string, currency: string): string;

// ───────────────────────────── Refund to wallet ─────────────────────────────

/** `payments.refundToWallet()` body (only these members; the gateway rejects others). */
export interface RefundToWalletRequest {
  /** Positive minor-unit string; omit to refund the remaining refundable amount. */
  amount?: string;
  reason?: string;
  /** Your wallet program; omit when you run a single program. */
  programId?: string;
  /** Your own id of the buyer: a STRONG match inside the program (without it only the order's phone is tried, a WEAK match). */
  customerId?: string;
}
/** `payments.refundToWalletEligibility()` body. */
export interface RefundToWalletEligibilityRequest {
  customerId?: string;
  programId?: string;
}
export const REFUND_TO_WALLET_FIELDS: readonly ['amount', 'reason', 'programId', 'customerId'];
export const REFUND_TO_WALLET_ELIGIBILITY_FIELDS: readonly ['customerId', 'programId'];
export const RefundToWalletMatchStrength: { readonly STRONG: 'STRONG'; readonly WEAK: 'WEAK'; readonly NONE: 'NONE' };
export type RefundToWalletMatchStrengthValue = (typeof RefundToWalletMatchStrength)[keyof typeof RefundToWalletMatchStrength];
export const RefundToWalletMatchedBy: { readonly CUSTOMER_ID: 'CUSTOMER_ID'; readonly PHONE: 'PHONE'; readonly NONE: 'NONE' };
export const RefundToWalletEligibilityReason: {
  readonly MATCHED: 'MATCHED';
  readonly NO_CANDIDATE: 'NO_CANDIDATE';
  readonly NOT_FOUND: 'NOT_FOUND';
  readonly LOOKUP_UNAVAILABLE: 'LOOKUP_UNAVAILABLE';
  readonly MARKETPLACE_EXCLUDED: 'MARKETPLACE_EXCLUDED';
  readonly WALLET_REQUIRES_LIVE_PAYMENT: 'WALLET_REQUIRES_LIVE_PAYMENT';
};
/** A payment paid with the wallet is refunded only in full: a partial `refund()` is answered with this code. */
export const WALLET_PARTIAL_REFUND_UNSUPPORTED: 'payment.refund.wallet_partial_unsupported';
/** Answer of `refundToWalletEligibility()` (`data`). */
export interface RefundToWalletEligibility extends JsonObject {
  /** True only when a wallet user was found; it does not move money. */
  eligible: boolean;
  matchedBy: 'CUSTOMER_ID' | 'PHONE' | 'NONE' | (string & {});
  matchStrength: RefundToWalletMatchStrengthValue | (string & {});
  /** The candidate wallet holder, masked. */
  maskedTarget: string;
  /** Always `CARD`: the refund goes to the card unless `refundToWallet()` is called. */
  defaultDestination: 'CARD' | (string & {});
  reason: (typeof RefundToWalletEligibilityReason)[keyof typeof RefundToWalletEligibilityReason] | (string & {});
}
