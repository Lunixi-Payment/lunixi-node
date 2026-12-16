'use strict';

/**
 * A dynamic merchant QR for one amount, saved as an SVG file.
 *
 * Static QR codes carry no amount (the payer types it); dynamic ones require it
 * and expire after `expiresInSeconds`. A merchant dynamic QR also requires the
 * basket (`basketItems`, prices adding up to `amount`): it is kept with the QR
 * and shown to the buyer before paying.
 *
 * The API key needs `wallet:qr:manage`.
 */

const fs = require('node:fs');
const { sampleClient, env, print } = require('../_common/bootstrap');
const { WalletQrType } = require('../../src');

(async () => {
  const wallet = sampleClient().wallet;
  const orderRef = env('LUNIXI_WALLET_ORDER_REF', 'ord-0001');

  const qr = await wallet.qr.create({
    qrType: WalletQrType.MERCHANT_DYNAMIC,
    currency: 'TRY',
    amount: '4990',
    expiresInSeconds: 600,
    metadata: { orderRef },
    basketItems: [
      { id: 'WATER-05', name: 'Spring Water 0.5 L', price: '1500', category1: 'Food', itemType: 'PHYSICAL', quantity: '2', unitPrice: '750' },
      { id: 'TOAST-01', name: 'Cheese Toast', price: '3490', category1: 'Food', itemType: 'PHYSICAL', vatRate: '10' },
    ],
  }, `wallet-qr-${orderRef}`);

  const image = await wallet.qr.image(qr.id, { format: 'svg', scale: 6 });
  const file = env('LUNIXI_WALLET_QR_FILE', `./wallet-qr-${orderRef}.svg`);
  fs.writeFileSync(file, image.data);
  print({ id: qr.id, status: qr.status, file, contentType: image.contentType });
})();
