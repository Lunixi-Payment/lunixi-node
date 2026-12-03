'use strict';
const { ConfigurationError } = require('../errors');
const { minor, requireSupportedCurrency } = require('../money');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function rewardSelection(selectionId, amountMinor) {
  if (!UUID.test(selectionId)) throw new ConfigurationError('selectionId must be a reward selection UUID.');
  return { selectionId, amountMinor: minor(amountMinor, 'amountMinor', { positive: true }) };
}
function assertRewardSelection(body) {
  if (body.cardRewardSelection === undefined) return;
  const value = body.cardRewardSelection;
  if (!object(value) || Object.keys(value).some(key => !['selectionId', 'amountMinor'].includes(key)))
    throw new ConfigurationError('cardRewardSelection requires selectionId and amountMinor.');
  rewardSelection(value.selectionId, value.amountMinor);
  if ((body.paymentMethod || 'CARD') !== 'CARD' || body.force3D === true || body.preauth === true
      || !object(body.card) || !body.card.cardNumber || body.cardToken
      || ['cardToken', 'cardUserKey', 'consumerToken', 'secureCardToken', 'publicCardStorageToken', 'cardSave'].some(key => body.card[key]))
    throw new ConfigurationError('Reward selection requires a new card and a 2D sale without card storage.');
}
function cardRewardsRequest(body, query = false) {
  const allowed = ['orderId', 'amount', 'currency', 'installment', 'installmentQuoteToken',
    ...(query ? ['optionId', 'card', 'emailAddress', 'ipAddress'] : [])];
  if (!object(body) || Object.keys(body).some(key => !allowed.includes(key))) throw new ConfigurationError('Unknown card reward request field.');
  if (typeof body.orderId !== 'string' || !body.orderId.trim() || body.orderId.length > 128) throw new ConfigurationError('orderId is required.');
  minor(body.amount, 'amount', { positive: true }); requireSupportedCurrency(body.currency);
  if (body.installment !== undefined && (!Number.isInteger(body.installment) || body.installment < 1 || body.installment > 36))
    throw new ConfigurationError('installment must be between 1 and 36.');
  if (body.installment > 1 && !body.installmentQuoteToken) throw new ConfigurationError('An installment quote token is required.');
  if (query && (!/^opt1_[A-Za-z0-9_-]{43}$/.test(body.optionId) || !object(body.card)
      || !body.card.cardNumber || !body.card.expireMonth || !body.card.expireYear || !body.emailAddress || !body.ipAddress))
    throw new ConfigurationError('Reward query requires an option, new card, emailAddress and ipAddress.');
  return { ...body };
}
module.exports = { rewardSelection, assertRewardSelection, cardRewardsRequest };
