'use strict';

const { listPaymentConnectionsQuery } = require('./routing-pin-values');

const BASE = '/api/v1/payments/connections';

/**
 * Your payment provider connections (`client.payments.connections`): the
 * accounts a payment can be pinned to with `routing.credentialId`.
 *
 * Call it when you set up your integration, not before each payment: a
 * connection's `credentialId` does not change for its lifetime, so keep it in
 * your configuration (for example one connection for blocked settlement and
 * one for next-day settlement). A pin with `routing.providerCode` only needs
 * no listing at all.
 */
class PaymentConnectionsClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * `GET /payments/connections` (signed, server only). `data.connections[]`:
   * `credentialId`, `providerCode` (the code to send in `routing`),
   * `providerName`, `displayName` (the name you gave the connection),
   * `paymentMethods[]`, `environment` (`LIVE` | `TEST`), `status` (`ACTIVE` |
   * `MAINTENANCE` | `INACTIVE`), `supports2D`, `supports3DS`, `installment`,
   * `currencies[]`, ordered by `providerCode`, then `displayName`. Connections
   * in maintenance and inactive ones are listed too; deleted ones are not.
   * Secrets and provider-side account numbers are never returned.
   *
   * `{ paymentMethod }` lists the connections of that method only (`QR` is
   * sent as `QR_CODE`); an unknown code is a 400 `payment.method.unknown`.
   */
  async list(options = undefined) {
    const query = listPaymentConnectionsQuery(options);
    return this.api.request('GET', BASE, null, query ? { stepUp: true, query } : { stepUp: true });
  }
}

module.exports = { PaymentConnectionsClient };
