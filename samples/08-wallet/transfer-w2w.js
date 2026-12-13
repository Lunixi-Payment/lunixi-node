'use strict';

/**
 * Wallet-to-wallet transfer in three calls:
 *
 *   1. quote     — fee, tax and total charge; whether the balance is enough;
 *                  the fee rule applied (`appliedRuleName`), the remaining free
 *                  allowance (`allowance`) and a signed `feeQuoteToken`
 *   2. initiate  — with that `feeQuoteToken`: reserves the limit, returns
 *                  operationId + integrityHash + nonce and whether an OTP was
 *                  sent to the end user. If the fee changed since the quote the
 *                  start is refused and no money moves: show the new quote and
 *                  start again (new LUNIXI_WALLET_TRANSFER_ID) once the customer
 *                  agreed to the new fee — never retry silently.
 *   3. complete  — commits with the same integrityHash/nonce (+ the OTP)
 *
 * `endUserId` is the end user the money belongs to; the source account must be
 * theirs (otherwise 404 `WALLET_NOT_FOUND`). Each money call has its own
 * Idempotency-Key — derive it from your own transfer id so a retry repeats the
 * same operation rather than sending twice.
 *
 * Set LUNIXI_WALLET_OTP_CODE when the initiate answer says `otpRequired: true`
 * (run initiate, read the SMS, then run again with the code and
 * LUNIXI_WALLET_FEE_QUOTE_TOKEN set to the printed token: the same key and body
 * replay initiate and go on to complete).
 *
 * The API key needs `wallet:operation:intervene`.
 */

const { isWalletFeeRequoteRequired } = require('../../src');
const { sampleClient, requiredEnv, env, print } = require('../_common/bootstrap');

(async () => {
  const wallet = sampleClient().wallet;
  const transferId = env('LUNIXI_WALLET_TRANSFER_ID', 'tr-0001');
  const transfer = {
    endUserId: requiredEnv('LUNIXI_WALLET_END_USER_ID'),
    sourceWalletAccountId: requiredEnv('LUNIXI_WALLET_ACCOUNT_ID'),
    destinationWalletNo: requiredEnv('LUNIXI_WALLET_DESTINATION_NO'),
    amount: env('LUNIXI_WALLET_AMOUNT', '12550'),
    currency: 'TRY',
  };

  // The fee the customer agreed to: the quote's signed token (kept for a re-run).
  let feeQuoteToken = env('LUNIXI_WALLET_FEE_QUOTE_TOKEN');
  if (!feeQuoteToken) {
    const quote = await wallet.transfers.quoteW2W(transfer);
    print({
      fee: quote.feeTotal,
      tax: quote.taxTotal,
      total: quote.totalCharge,
      appliedRuleName: quote.appliedRuleName,
      allowance: quote.allowance,
      feeQuoteToken: quote.feeQuoteToken,
    });
    if (!quote.sufficientBalance) return;
    feeQuoteToken = quote.feeQuoteToken;
  }

  let started;
  try {
    started = await wallet.transfers.initiateW2W(
      { ...transfer, ...(feeQuoteToken ? { feeQuoteToken } : {}), otpChannel: 'SMS' },
      `w2w-init-${transferId}`,
    );
  } catch (error) {
    if (!isWalletFeeRequoteRequired(error.code, error.message)) throw error;
    // The fee changed before the start; nothing moved. Show the new fee.
    print({ feeChanged: true, newQuote: await wallet.transfers.quoteW2W(transfer) });
    return;
  }
  print({ started });

  const otpCode = env('LUNIXI_WALLET_OTP_CODE');
  if (started.otpRequired && !otpCode) return;

  const done = await wallet.transfers.completeW2W(started.operationId, {
    endUserId: transfer.endUserId,
    integrityHash: started.integrityHash,
    nonce: started.nonce,
    ...(otpCode ? { otpCode } : {}),
  }, `w2w-complete-${transferId}`);
  print({ done });
})();
