'use strict';

/*
 * Runs the wallet kit with an in-memory wallet. Needs Express
 * (`npm install express` next to the SDK) and the API key of the other
 * samples (LUNIXI_KEY_ID, LUNIXI_PRIVATE_KEY_PATH or LUNIXI_PRIVATE_KEY in
 * the environment or samples/.env).
 *
 *   WALLET_PUBLIC_HOST=wallet.example.com WALLET_RP_ID=wallet.example.com \
 *     node samples/12-agent-wallet-kit/server.js
 *
 * The users, accounts and balances are made up. SAMPLE ONLY: the user and
 * operator "login" below reads a header; replace it with your wallet's own
 * session before anything else. It refuses to start with NODE_ENV=production.
 */

const { sampleClient, env } = require('../_common/bootstrap');
const { createWalletStore } = require('./wallet-store');
const { createAgentRecords } = require('./agent-records');
const { createPasskeyPrompts } = require('./passkey-prompts');
const { createWalletKitApp } = require('./app');

function sampleWallet() {
  const wallet = createWalletStore();
  wallet.openAccount({ userId: 'wallet-user-1001', accountId: 'wa_1001_try', walletNo: '5000100010010001', balance: '750000' });
  wallet.openAccount({ userId: 'wallet-user-2002', accountId: 'wa_2002_try', walletNo: '5000200020020002', balance: '10000' });
  return wallet;
}

function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('The header login of this sample is not for production.');
  const app = createWalletKitApp({
    lunixi: sampleClient(),
    wallet: sampleWallet(),
    records: createAgentRecords(),
    prompts: createPasskeyPrompts(),
    publicHost: env('WALLET_PUBLIC_HOST', 'wallet.example.com'),
    rpId: env('WALLET_RP_ID', 'wallet.example.com'),
    // SAMPLE ONLY: replace with your wallet's login.
    authenticateUser: (req) => req.get('x-sample-user') || null,
    authenticateOperator: (req) => req.get('x-sample-operator') === 'yes',
    log: (line) => console.log(line),
  });
  const port = Number(env('PORT', '3012'));
  app.listen(port, () => console.log(`wallet kit sample on :${port}`));
}

if (require.main === module) main();

module.exports = { sampleWallet };
