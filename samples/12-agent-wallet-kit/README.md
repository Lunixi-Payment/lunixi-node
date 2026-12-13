# Agent wallet kit

[Türkçe](README.tr.md)

For a company that runs its own wallet and wants its users' AI agents to log in
and act in that wallet. The wallet, its money and its users are yours; Lunixi
verifies the agent, records what the user allowed (the mandate), holds and
commits the amounts against it, and keeps the evidence. The sample uses the
Lunixi SDK only for that; its wallet is its own in-memory ledger
(`wallet-store.js`), not Lunixi's wallet product.

Every user id, account, wallet number, IBAN, host and amount in it is made up.

## Files

| File | What it does |
|---|---|
| `wallet-mandate.js` | The mandate request: actions `auth.login`, `auth.token_refresh`, `account.balance_read`, `wallet.transfer`, `wallet.withdraw_iban`, `wallet.top_up`, limits, a daily velocity limit, `confirmationAbove`, `integrity.requireBodyBound: true`, `audience` |
| `consent.js` | `POST /me/agents/passkeys` (register the user's passkey), `POST /me/agents/consents` (challenge for the mandate), `POST /me/agents/consents/:consentId` (the browser assertion arrives, the mandate is created) |
| `agent-login.js` | `POST /agent/login` (`identity.agents.openSession`), `POST /agent/refresh`, `POST /agent/logout` (`endSession`) |
| `agent-mcp.js`, `wallet-tools.js` | `POST /mcp`: the tools `wallet_balance`, `wallet_transfer`, `wallet_iban_payout`, `wallet_top_up` behind `guardAgentTool` |
| `passkey-prompts.js` | The passkey hook of the tools: where the statement waits for the user and where the assertion comes back |
| `my-agents.js` | The user's agents, open sessions, log one out, revoke one, remove all; the user's pending confirmations |
| `browser-screens.js` | `POST /me/screens/check`: the wallet's own web screens send the Web SDK's interaction trace (`Lunixi.identity.agentSignals.snapshot()`), the server forwards it in `telemetry.agentSignals` of `identity.analyzeSync`; the answer's `agent` block says whether an agent drove the page |
| `operator.js` | Emergency stop on / off, receipt of a committed hold, a user's agent operations |
| `agent-records.js` | What the wallet keeps: mandate → user (for the agent login), session token hash → session, operation → reservation |
| `app.js`, `server.js`, `http-helpers.js`, `agent-proof.js` | Wiring; `server.js` runs it with two made-up users |

## Run

```bash
npm install express          # next to the SDK; the SDK itself does not depend on it
cp samples/.env.example samples/.env   # LUNIXI_KEY_ID and your private key, WALLET_PUBLIC_HOST, WALLET_RP_ID
node samples/12-agent-wallet-kit/server.js
```

The API key is read like in the other samples (`LUNIXI_KEY_ID`,
`LUNIXI_PRIVATE_KEY_PATH` or `LUNIXI_PRIVATE_KEY`). `server.js` "logs in" users
and operators from the `x-sample-user` / `x-sample-operator` headers so that the
endpoints can be tried; it refuses to start with `NODE_ENV=production`. Replace
it with your wallet's own login before anything else.

## Order of calls

1. **Passkey** (once per user device). Your page runs `navigator.credentials.create`
   and posts `{ credentialId, spki, coseAlgorithm }` (base64url of `rawId`,
   base64url of `response.getPublicKey()`, `response.getPublicKeyAlgorithm()`)
   to `POST /me/agents/passkeys`; the server turns them into the JWK with
   `passkeyPublicKeyFromSpki` and calls `identity.agentConfirmationKeys.register`.
2. **Consent.** The user picks the agent (its publisher id) in your consent
   screen. `POST /me/agents/consents { issuerId, validDays }` builds the
   mandate request and asks `identity.agentMandates.createConfirmationChallenge`
   for that exact body. Show the user what the request allows (`allows`,
   `limits`, `confirmationAbove`, `validUntil`), run `navigator.credentials.get`
   with `challenge`, post the assertion to `POST /me/agents/consents/:consentId`
   → `identity.agentMandates.create` with `confirmation`. Give the returned
   `mandateId` to the agent (for example in your redirect back to the publisher).
3. **Agent login.** The agent signs `POST /agent/login { mandateId, loginId }`.
   The wallet reads the signature (`streamableHttpProofExtractor`), takes the
   user from its own consent record and calls `identity.agents.openSession`.
   The agent is let in only when `session.opened` is true; the token is
   returned once, in the response body only, and the wallet keeps only its
   SHA-256 with the session id. A retry with the same `loginId` does not return
   the token again (409): log in with a new `loginId`.
4. **Tools.** The agent calls `POST /mcp` (`tools/call`), signed, with the
   session token in the `Agent-Session` header. The guard (`policy: 'strict'`,
   `session: { token, required: true }`, `requireBodyBound: 'auto'`,
   `include: ['trust', 'agentHistory']`) verifies the agent and its session,
   holds the amount on the mandate, asks the user when needed, runs your wallet
   function with `guard.idempotencyKey` as its idempotency key and commits the
   hold, or gives it back when your function threw. Your function keeps
   `guard.reservationId` (the hold this call commits) with its wallet
   operation, for a dispute later.
5. **Confirmation.** Above `confirmationAbove` (and for every IBAN payout) the
   guard fetches the hold's challenge (`confirmationChallenge` with a masked
   recipient) and calls `onConfirmationRequired`. The sample parks the
   `statement` for the user (`GET /me/confirmations`); your app shows it
   exactly as returned, runs the passkey prompt and posts the assertion to
   `POST /me/confirmations/:promptId`. Without an answer in 120 seconds the
   call is refused (`confirmation_required`) and the hold is given back.
6. **Refresh and logout.** `POST /agent/refresh` checks with
   `introspectSession` (and the agent's signature) that the session is active
   and was opened by this agent, then calls `refreshSession`.
   `POST /agent/logout` calls `endSession`.
7. **My agents.** `GET /me/agents` lists the user's mandates
   (`agentMandates.search({ subjectRef })`: the user id goes in the request
   body, never in a URL; page by page while `hasMore`) and their active sessions
   (`agentMandates.listSessions`). The user can end a session
   (`endSession`, `ended_by_merchant`), revoke a mandate (`revoke`: its holds
   are released and its sessions end) or remove every agent permission
   (`agentMandates.revokeAll({ subjectRef })`, repeated while `hasMore`).
8. **Operations.** `PUT /ops/agents/emergency-stop` turns all agent money
   movement off for your account at once (`setEmergencyStop`; a reason is
   required to turn it on). For a dispute, `GET /ops/agents/users/:userId/operations`
   gives the reservation id of an agent operation and
   `GET /ops/agents/receipts/:reservationId` returns its signed receipt
   (`getReservationReceipt`).

## What you still build

- Your wallet's own user login and operator login (`authenticateUser`,
  `authenticateOperator` in `app.js`), CSRF protection for the `/me` routes and
  rate limits on `/agent` and `/mcp`.
- The consent screen: which agent publishers you offer, how you show the
  limits, and how you hand the `mandateId` back to the agent.
- The passkey ceremonies in the browser: registration (`navigator.credentials.create`,
  with your own registration challenge) and assertion (`navigator.credentials.get`), plus
  the way the user learns that a confirmation is waiting (push, in-app banner).
- Your ledger in place of `wallet-store.js` (the same rules: the account
  belongs to the user, canonical minor-unit amounts, one operation per
  idempotency key) and durable storage in place of `agent-records.js` and
  `passkey-prompts.js`.

## Go-live checklist

- [ ] The agent publishers you accept are registered and enabled for your account, and your public host is in your agent endpoint domains.
- [ ] `WALLET_PUBLIC_HOST` is the host agents call (the mandate's `audience` and the signature's authority); `WALLET_RP_ID` is the passkey domain registered for your account.
- [ ] The header login of `server.js` is gone; `/me` and `/ops` sit behind your real login, with CSRF protection.
- [ ] Session tokens are never logged, stored in clear, put in a URL or sent back after the login answer; only their hash is kept.
- [ ] The raw request body reaches the guard exactly as received (`express.json({ verify })` or your framework's equivalent) and no middleware rewrites the JSON before it.
- [ ] Your ledger uses `guard.idempotencyKey` as the idempotency key of every money movement.
- [ ] The mandate limits, `confirmationAbove` and the velocity limit are yours, not the sample's.
- [ ] The confirmation prompt shows `statement` verbatim and times out before the hold expires.
- [ ] Audit lines carry only event, tool, outcome, reason codes and history counts; ship them to your log pipeline.
- [ ] An operator can turn the emergency stop on and knows where to find a receipt.
- [ ] "Remove all agent permissions" is reachable from the user's settings.
