'use strict';

const crypto = require('crypto');
const { ConfigurationError } = require('../errors');

/**
 * `passkeyPublicKeyFromSpki(spki, coseAlgorithm)`: the `publicKey` and
 * `algorithm` fields of `identity.agentConfirmationKeys.register` from what a
 * browser returns at passkey registration:
 *
 *   const response = credential.response;            // AuthenticatorAttestationResponse
 *   response.getPublicKey();                           // SubjectPublicKeyInfo (DER) bytes → spki
 *   response.getPublicKeyAlgorithm();                  // COSE algorithm number → coseAlgorithm
 *
 * `spki` is those bytes as a base64url string, a `Buffer`, a `Uint8Array`
 * (or another typed array) or an `ArrayBuffer`. The answer is
 * `{ publicKey, algorithm }`: a public JWK with only the members Lunixi
 * accepts and the algorithm name.
 *
 *   COSE -7   → ES256: EC P-256        `{ kty: 'EC', crv: 'P-256', x, y }`
 *   COSE -8   → EdDSA: OKP Ed25519     `{ kty: 'OKP', crv: 'Ed25519', x }`
 *   COSE -257 → RS256: RSA, 2048 bits or more (members at most 700 characters,
 *               about 4096 bits)     `{ kty: 'RSA', n, e }`
 *
 * Any other algorithm, a key that does not match the algorithm (another
 * curve, Ed448, RSA-PSS), a key that is not a DER SubjectPublicKeyInfo and
 * private key material (a `KeyObject`, a PEM or PKCS#8 text) throw
 * `ConfigurationError`. The messages never contain key bytes. The function
 * does not parse a CBOR `attestationObject` and checks no attestation:
 * Lunixi does not verify attestation.
 */

// COSE algorithm numbers (IANA "COSE Algorithms") the identity service accepts.
const COSE_ALGORITHMS = Object.freeze({ '-7': 'ES256', '-8': 'EdDSA', '-257': 'RS256' });
const BASE64URL = /^[A-Za-z0-9_-]+$/;
// RSA-4096 SubjectPublicKeyInfo is 550 bytes; anything far larger is not a key Lunixi accepts.
const MAX_SPKI_BYTES = 2048;
// Upper bound of one JWK member at Lunixi (base64url characters).
const MAX_JWK_MEMBER = 700;
const RSA_MIN_MODULUS_BITS = 2048;
const PRIVATE_TEXT = /PRIVATE KEY/;

function fail(message) {
  return new ConfigurationError(`passkeyPublicKeyFromSpki: ${message}`);
}

function spkiBytes(spki) {
  if (spki instanceof crypto.KeyObject) {
    throw fail(spki.type === 'private'
      ? 'private key material is refused; pass the public key bytes of getPublicKey().'
      : 'pass the public key bytes of getPublicKey() (base64url or bytes), not a KeyObject.');
  }
  if (typeof spki === 'string') {
    if (PRIVATE_TEXT.test(spki)) throw fail('private key material is refused; pass the public key bytes of getPublicKey().');
    if (spki.length === 0 || spki.length > Math.ceil((MAX_SPKI_BYTES * 4) / 3) || !BASE64URL.test(spki)) {
      throw fail('spki must be the base64url (no padding) of the bytes getPublicKey() returned.');
    }
    const decoded = Buffer.from(spki, 'base64url');
    if (decoded.length === 0 || decoded.toString('base64url') !== spki) {
      throw fail('spki must be the base64url (no padding) of the bytes getPublicKey() returned.');
    }
    return decoded;
  }
  let bytes;
  if (spki instanceof Uint8Array) bytes = spki;
  else if (spki instanceof ArrayBuffer) bytes = new Uint8Array(spki);
  else if (ArrayBuffer.isView(spki)) bytes = new Uint8Array(spki.buffer, spki.byteOffset, spki.byteLength);
  else throw fail('spki must be the bytes getPublicKey() returned: a base64url string, Buffer, Uint8Array or ArrayBuffer.');
  if (bytes.length === 0 || bytes.length > MAX_SPKI_BYTES) throw fail(`spki must be 1-${MAX_SPKI_BYTES} bytes.`);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function algorithmOf(coseAlgorithm) {
  if (!Number.isInteger(coseAlgorithm)) {
    throw fail('coseAlgorithm must be the integer getPublicKeyAlgorithm() returned (-7, -8 or -257).');
  }
  const algorithm = COSE_ALGORITHMS[String(coseAlgorithm)];
  if (!algorithm) {
    throw fail(`COSE algorithm ${coseAlgorithm} is not accepted by Lunixi; accepted: -7 (ES256), -8 (EdDSA), -257 (RS256). `
      + 'List only these in pubKeyCredParams.');
  }
  return algorithm;
}

function member(jwk, name) {
  const value = jwk[name];
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_JWK_MEMBER || !BASE64URL.test(value)) {
    throw fail(`the key's ${name} is longer than Lunixi accepts (at most ${MAX_JWK_MEMBER} base64url characters).`);
  }
  return value;
}

function passkeyPublicKeyFromSpki(spki, coseAlgorithm) {
  const algorithm = algorithmOf(coseAlgorithm);
  const der = spkiBytes(spki);
  let key;
  try {
    key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    throw fail('spki is not a DER SubjectPublicKeyInfo public key.');
  }
  const type = key.asymmetricKeyType;
  const details = key.asymmetricKeyDetails ?? {};
  let jwk;
  if (algorithm === 'ES256') {
    if (type !== 'ec' || details.namedCurve !== 'prime256v1') throw fail('COSE -7 (ES256) needs an EC P-256 key; this key is of another type or curve.');
    jwk = key.export({ format: 'jwk' });
    return Object.freeze({
      publicKey: Object.freeze({ kty: 'EC', crv: 'P-256', x: member(jwk, 'x'), y: member(jwk, 'y') }),
      algorithm,
    });
  }
  if (algorithm === 'EdDSA') {
    if (type !== 'ed25519') throw fail('COSE -8 (EdDSA) needs an Ed25519 key; this key is of another type (Ed448 is not accepted).');
    jwk = key.export({ format: 'jwk' });
    return Object.freeze({ publicKey: Object.freeze({ kty: 'OKP', crv: 'Ed25519', x: member(jwk, 'x') }), algorithm });
  }
  if (type !== 'rsa') throw fail('COSE -257 (RS256) needs an RSA (PKCS#1 v1.5) key; this key is of another type (RSA-PSS is not accepted).');
  if ((details.modulusLength ?? 0) < RSA_MIN_MODULUS_BITS) throw fail(`COSE -257 (RS256) needs an RSA key of at least ${RSA_MIN_MODULUS_BITS} bits.`);
  jwk = key.export({ format: 'jwk' });
  return Object.freeze({ publicKey: Object.freeze({ kty: 'RSA', n: member(jwk, 'n'), e: member(jwk, 'e') }), algorithm });
}

module.exports = { passkeyPublicKeyFromSpki };
