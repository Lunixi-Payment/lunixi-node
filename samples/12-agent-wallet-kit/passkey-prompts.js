'use strict';

/*
 * PASSKEY HOOK. The sample cannot run a browser passkey prompt; this is the
 * place where it plugs in.
 *
 * When an agent's call needs the user's confirmation, the guard has already
 * fetched and checked a challenge for the hold. `ask()` parks it here: your
 * wallet app shows `statement` exactly as returned, runs
 * `navigator.credentials.get({ publicKey: { challenge: base64url → bytes,
 * allowCredentials, userVerification: 'required' } })` and posts the
 * assertion to `POST /me/confirmations/:promptId` (my-agents.js). That is
 * where the browser assertion arrives; `ask()` then returns it to the guard,
 * which sends it to Lunixi (`agents.confirmReservation`) before your tool runs.
 *
 * Without an answer before `timeoutMs` (keep it under the hold's lifetime,
 * 300 s by default) the guard gets null and refuses the call
 * (`confirmation_required`); the hold is given back.
 */

const crypto = require('node:crypto');

function createPasskeyPrompts({ timeoutMs = 120000 } = {}) {
  /** promptId → { userId, challenge, statement, expiresAt, settle } */
  const open = new Map();

  function settle(promptId, value) {
    const prompt = open.get(promptId);
    if (!prompt) return false;
    open.delete(promptId);
    prompt.settle(value);
    return true;
  }

  return {
    /** Called by the guard's `onConfirmationRequired`; resolves to the assertion or null. */
    ask({ userId, challenge, statement }) {
      const promptId = crypto.randomUUID();
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(promptId, null), timeoutMs);
        open.set(promptId, {
          userId,
          challenge,
          statement,
          expiresAt: new Date(Date.now() + timeoutMs).toISOString(),
          settle: (value) => { clearTimeout(timer); resolve(value); },
        });
      });
    },

    /** The prompts waiting for this user (the wallet app polls or gets a push). */
    pendingFor(userId) {
      return [...open.entries()]
        .filter(([, prompt]) => prompt.userId === userId)
        .map(([promptId, prompt]) => ({ promptId, challenge: prompt.challenge, statement: prompt.statement, expiresAt: prompt.expiresAt }));
    },

    /** The browser assertion arrives here: `{ credentialId, clientDataJSON, authenticatorData, signature }` (base64url). */
    answer(promptId, userId, assertion) {
      const prompt = open.get(promptId);
      if (!prompt || prompt.userId !== userId) return false;
      return settle(promptId, assertion);
    },

    decline(promptId, userId) {
      const prompt = open.get(promptId);
      if (!prompt || prompt.userId !== userId) return false;
      return settle(promptId, null);
    },
  };
}

/** The four members of a WebAuthn assertion, as base64url strings (the SDK checks shape and size). */
function assertionOf(body) {
  if (!body || typeof body !== 'object') return null;
  const { credentialId, clientDataJSON, authenticatorData, signature } = body;
  const fields = [credentialId, clientDataJSON, authenticatorData, signature];
  return fields.every((value) => typeof value === 'string' && value !== '')
    ? { credentialId, clientDataJSON, authenticatorData, signature }
    : null;
}

module.exports = { createPasskeyPrompts, assertionOf };
