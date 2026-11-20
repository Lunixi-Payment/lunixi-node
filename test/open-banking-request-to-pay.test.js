'use strict';

// Request to Pay (Ödeme İste) under OPEN_BANKING: the openBanking block carries the buyer's
// IBAN and full name instead of a bankCode; the answer is an APP_APPROVAL action.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DirectMethodPaymentRequest,
  PaymentMethod,
  PaymentActionType,
  MethodInputFieldType,
} = require('../src');

test('the IBAN field type and the APP_APPROVAL action type are exposed', () => {
  assert.equal(MethodInputFieldType.IBAN, 'IBAN');
  assert.equal(PaymentActionType.APP_APPROVAL, 'APP_APPROVAL');
});

test('request to pay sends iban and fullName in the openBanking block, without bankCode', () => {
  const body = new DirectMethodPaymentRequest('250000', 'TRY', 'ORD-RTP-1')
    .withMethodFields(PaymentMethod.OPEN_BANKING, 'MISYON', {
      iban: 'TR60 0006 2012 3456 7890 1234 56',
      fullName: 'Ayşe Yılmaz',
    })
    .toJSON();

  assert.deepEqual(body.openBanking, {
    providerCode: 'MISYON',
    iban: 'TR60 0006 2012 3456 7890 1234 56',
    fullName: 'Ayşe Yılmaz',
  });
  assert.equal(body.paymentMethod, 'OPEN_BANKING');
});
