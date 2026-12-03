# Card rewards

Use the reward-options and reward-query methods of the payments client. These are signed server-side reads; query results do not reserve a balance. Send money as string minor units, for example `"10000"` for TRY 100.

Attach the selected `cardRewardSelection` (`selectionId`, `amountMinor`) to the existing direct payment or an eligible new-card split leg. Keep the full order or leg amount unchanged. Reuse the query's order, card, currency, installment and quote. Reuse the payment's idempotency key when retrying the same request.

The checkout displays this flow under **Points / Gift vouchers**. It does not add a points control to the ordinary card form. A non-card voucher uses its own method fields.

A selection expires and is scoped to the merchant and environment. A 2D-only reward selection cannot be changed into a 3D Secure payment or preauthorization. An unknown payment outcome must be checked using the existing payment ID; do not create a new charge.

The optional `cardRewardAllocation` response separates the requested amounts from the provider-confirmed original-sale amounts. Missing `actual` is unknown, never zero. A refund does not imply that points were restored in the original proportions.

For request examples and the current contract, see [Card rewards](https://docs.lunixi.com/en/payments/card-rewards).

## SDK methods

- `listCardRewards(request)`
- `queryCardRewards(request)`
- `withCardRewardSelection(selectionId, amountMinor)`

A split leg carries `cardRewardSelection` in the existing split request body. It does not create a separate points payment.
