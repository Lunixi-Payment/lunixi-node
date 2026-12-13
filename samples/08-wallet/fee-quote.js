'use strict';

/**
 * Fee quote for one customer: what a movement would cost and why.
 *
 * With `endUserId` the fee rules of the program apply to this customer (the
 * first rule that matches wins; otherwise the default fee schedule). The answer
 * says which rule applied (`appliedRuleName`: the name given in the panel, fine
 * to show the customer), how (`resultKind`: TARIFF, OWN_FEE, DISCOUNT, FREE,
 * ALLOWANCE, or NO_TARIFF when the program has no fee schedule), what the
 * default fee would have been (`tariffFee`) and the customer's remaining free
 * allowance (`allowance`: unit COUNT or AMOUNT, period, limit, remaining).
 *
 * Send `feeQuoteToken` back when starting the operation (see transfer-w2w.js):
 * it holds this fee for 10 minutes, and the start is refused if the fee changed.
 *
 * The API key needs `wallet:fee:manage`.
 */

const { WalletFeeOperationType, WalletFeeRail } = require('../../src');
const { sampleClient, requiredEnv, env, print } = require('../_common/bootstrap');

(async () => {
  const wallet = sampleClient().wallet;
  const quote = await wallet.fees.quote({
    programId: requiredEnv('LUNIXI_WALLET_PROGRAM_ID'),
    operationType: env('LUNIXI_WALLET_FEE_OPERATION', WalletFeeOperationType.W2IBAN_WITHDRAW),
    currency: 'TRY',
    amount: env('LUNIXI_WALLET_AMOUNT', '50000'),
    endUserId: requiredEnv('LUNIXI_WALLET_END_USER_ID'),
    rail: env('LUNIXI_WALLET_RAIL', WalletFeeRail.FAST),
  });
  print({
    fee: quote.feeAmount,
    tax: quote.taxTotal,
    total: quote.totalCharge,
    clamp: quote.clamp,
    appliedRuleName: quote.appliedRuleName,
    resultKind: quote.resultKind,
    tariffFee: quote.tariffFee,
    allowance: quote.allowance,
    feeQuoteToken: quote.feeQuoteToken,
  });
})();
