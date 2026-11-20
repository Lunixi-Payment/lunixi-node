'use strict';

const { CreateIntentRequest } = require('../../src');
const { sampleClient, idempotencyKey, sampleBuyer, sampleBillingAddress, sampleShippingAddress, sampleBasketItems, print } = require('../_common/bootstrap');

(async () => {
  const amount = "10050";
  const orderId = `ORD-CHECKOUT-${Date.now()}`;
  const request = new CreateIntentRequest(amount, 'TRY', orderId)
    .withCallbackUrl('https://merchant.example/payment/callback')
    .withPaymentChannel('WEB')
    .withPaymentGroup('PRODUCT')
    .withBuyer(sampleBuyer())
    .withBillingAddress(sampleBillingAddress())
    .withShippingAddress(sampleShippingAddress())
    .withBasketItems(sampleBasketItems(amount))
    // The form offers at most 3 installments for this order. For a product
    // sold in a single payment only (for example gold), use withEnabledInstallments([1]).
    .withEnabledInstallments([1, 2, 3])
    .withSettings({
      paymentMethods: ['card'],
      threeD: { mode: 'auto', forceAmountMinor: '500000' },
      buyerProtection: { enabled: false },
    });

  print(await sampleClient().payments.createIntent(request, idempotencyKey('checkout')));
})();
