'use strict';

/*
 * The "allow this agent" step. Your consent screen (yours to build: which
 * agent, what it may do, until when) calls these endpoints after your own
 * user login.
 *
 *   1. POST /me/agents/passkeys            once per device: register the user's passkey
 *   2. POST /me/agents/consents            the mandate request + a passkey challenge
 *   3. POST /me/agents/consents/:consentId the browser's assertion → the mandate is created
 *
 * Step 1 takes what YOUR registration ceremony (`navigator.credentials.create`)
 * returned: `credentialId` = base64url(credential.rawId), `spki` =
 * base64url(credential.response.getPublicKey()) and `coseAlgorithm` =
 * credential.response.getPublicKeyAlgorithm(). `passkeyPublicKeyFromSpki`
 * turns the last two into the JWK and algorithm Lunixi registers (ES256,
 * EdDSA or RS256; anything else is refused before sending). Check your own
 * registration challenge before this call; Lunixi does not verify
 * attestation. Steps 2-3 are the passkey hook of the consent: between them
 * your page runs `navigator.credentials.get` with `challenge` and posts the
 * assertion.
 */

const crypto = require('node:crypto');
const express = require('express');
const { passkeyPublicKeyFromSpki, ConfigurationError } = require('../../src');
const { walletMandateRequest, MAX_VALID_DAYS } = require('./wallet-mandate');
const { assertionOf } = require('./passkey-prompts');
const { route, reply } = require('./http-helpers');

const AGENT_ISSUER = /^[A-Za-z0-9._:/@-]{1,128}$/;

function createConsentRouter({ lunixi, records, publicHost, rpId }) {
  const router = express.Router();
  /** consentId → { userId, request, challengeId, expiresAt } (in memory; 5 minutes like the challenge) */
  const pending = new Map();

  router.post('/passkeys', route(async (req, res) => {
    const { credentialId, spki, coseAlgorithm } = req.body ?? {};
    let passkey;
    try {
      passkey = passkeyPublicKeyFromSpki(spki, coseAlgorithm);
    } catch (error) {
      if (error instanceof ConfigurationError) return reply(res, 400, { code: 'passkey_unsupported' });
      throw error;
    }
    const key = await lunixi.identity.agentConfirmationKeys.register({
      subject: { type: 'account', id: req.userId },
      credentialId,
      rpId,
      ...passkey,
    });
    reply(res, 201, { keyId: key.id, status: key.status });
  }));

  router.post('/consents', route(async (req, res) => {
    const { issuerId, validDays } = req.body ?? {};
    if (typeof issuerId !== 'string' || !AGENT_ISSUER.test(issuerId)) return reply(res, 400, { code: 'agent_invalid' });
    const days = validDays ?? 30;
    if (!Number.isInteger(days) || days < 1 || days > MAX_VALID_DAYS) return reply(res, 400, { code: 'valid_days_invalid' });
    const request = walletMandateRequest({ userId: req.userId, issuerId, validDays: days, publicHost });
    // Bound to this exact body: `create` below sends the same object.
    const challenge = await lunixi.identity.agentMandates.createConfirmationChallenge(request);
    const consentId = crypto.randomUUID();
    pending.set(consentId, { userId: req.userId, request, challengeId: challenge.challengeId, expiresAt: Date.parse(challenge.expiresAt) });
    // Show the user what they allow (from `request`, not from the agent), then run the passkey prompt with `challenge`.
    reply(res, 201, {
      consentId,
      challenge: challenge.challenge,
      expiresAt: challenge.expiresAt,
      allows: request.actions.map((action) => action.code),
      limits: request.limits,
      confirmationAbove: request.confirmationAbove,
      validUntil: request.validUntil,
    });
  }));

  router.post('/consents/:consentId', route(async (req, res) => {
    const consent = pending.get(req.params.consentId);
    if (!consent || consent.userId !== req.userId) return reply(res, 404, { code: 'consent_not_found' });
    pending.delete(req.params.consentId);
    if (Date.now() > consent.expiresAt) return reply(res, 410, { code: 'consent_expired' });
    // ← The browser assertion arrives here.
    const assertion = assertionOf(req.body);
    if (!assertion) return reply(res, 400, { code: 'assertion_invalid' });

    const mandate = await lunixi.identity.agentMandates.create({
      ...consent.request,
      confirmation: { type: 'webauthn', challengeId: consent.challengeId, ...assertion },
    });
    records.addMandate(req.userId, mandate.id);
    // Hand `mandateId` to the agent (for example in your redirect back to the
    // publisher); the agent logs in with it at POST /agent/login.
    reply(res, 201, { mandateId: mandate.id, status: mandate.status, validUntil: mandate.validUntil, confirmed: mandate.userConfirmation.confirmed });
  }));

  return router;
}

module.exports = { createConsentRouter };
