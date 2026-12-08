'use strict';

/*
 * `passkeyPublicKeyFromSpki`: the registration fields of a user's passkey
 * from the SubjectPublicKeyInfo bytes and the COSE algorithm a browser
 * returns (`getPublicKey()`, `getPublicKeyAlgorithm()`). The SPKI vectors
 * were generated once with Node's crypto and are public test values only;
 * private material for the refusals is generated at run time and never
 * written down.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { passkeyPublicKeyFromSpki, ConfigurationError } = require('../src');
const { toConfirmationKeyRegisterBody } = require('../src/identity/agent-request');

const ES256_SPKI = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEvVNN5vhVq4m196-BvzQt1suAX1Ixj_qJxkJUEz0vxM-WDZ5ETuVkf0OiIIMQS1mr5lEJQ8JZZwVVk93JVcoxOA';
const ES256_JWK = Object.freeze({
  kty: 'EC',
  crv: 'P-256',
  x: 'vVNN5vhVq4m196-BvzQt1suAX1Ixj_qJxkJUEz0vxM8',
  y: 'lg2eRE7lZH9DoiCDEEtZq-ZRCUPCWWcFVZPdyVXKMTg',
});
const EDDSA_SPKI = 'MCowBQYDK2VwAyEAEj5M3suxd0fiw6t8a5gAaXy_gCCxf9azkK9D_Rc_-nA';
const EDDSA_JWK = Object.freeze({ kty: 'OKP', crv: 'Ed25519', x: 'Ej5M3suxd0fiw6t8a5gAaXy_gCCxf9azkK9D_Rc_-nA' });
const RS256_SPKI = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlCk5D3veUyJstuxaS_bpL3OGR1YX_pmb-YQ97HQYt8ghmCJ2FSzvCRwRWv6P4S-8nc2jDWLBH_plOmShjSELw6lmVBUyoMTvGHtswwjQWLjhZug_6YXo4wzLDQYeRAwLMt2iUYeRH-hFkeycuMukIa2BJmCcYgkPnk9BAnp40tnfEOO_bhEIAI7fo4H-WSODw2f636P4QFg4VUfHeb3DVR-U_ZqGz4dw7Efd57_ZzhxKCV-I6ZeMtY3pj7Yrgjt-9bbUbUiycFRXTn0ce-OeNHvQe_oFc2PwVut2QexPZlicY5mHCvo8SoSRcjUrzdx_ATkqca1efeuQeoTatkfE8QIDAQAB';
const RS256_JWK = Object.freeze({
  kty: 'RSA',
  n: 'lCk5D3veUyJstuxaS_bpL3OGR1YX_pmb-YQ97HQYt8ghmCJ2FSzvCRwRWv6P4S-8nc2jDWLBH_plOmShjSELw6lmVBUyoMTvGHtswwjQWLjhZug_6YXo4wzLDQYeRAwLMt2iUYeRH-hFkeycuMukIa2BJmCcYgkPnk9BAnp40tnfEOO_bhEIAI7fo4H-WSODw2f636P4QFg4VUfHeb3DVR-U_ZqGz4dw7Efd57_ZzhxKCV-I6ZeMtY3pj7Yrgjt-9bbUbUiycFRXTn0ce-OeNHvQe_oFc2PwVut2QexPZlicY5mHCvo8SoSRcjUrzdx_ATkqca1efeuQeoTatkfE8Q',
  e: 'AQAB',
});
// Keys Lunixi does not accept: EC P-384, Ed448, RSA-1024, RSA-PSS.
const P384_SPKI = 'MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAEA7vt915OZ7X49_9NKMPcahv5lasBDO2Cj6qQr8cp6ogOCfsFtf1ycSEviH4SUf4W6YY9yjhHxCtBfMnKbsogpt0kxl_a6pckrRF9-ydvZ4zkPHhShpMUtQj2ZHsprLYf';
const ED448_SPKI = 'MEMwBQYDK2VxAzoAtvKjvBUyQZoRorXRqZqXaq75oklqzRC6uPaW4WgMImllaur4pjcqrtqFWRJips7Efs8uzU4XOzcA';
const RSA1024_SPKI = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC37F7PEDoJn6TbDwAHlzEebkxwmCrXuELUIZt8uWzyBZI1Wm-YZjQoaQh4sL7O3R79wLGyCYWSzahNXwUCJX83_HV0GZNV9EQF1HagwYs-ieXBCKHlzJFKQ7WZBGBtwAEY9ebWoZSmP2jEFTOpXPIsKjaaZ7Lf4cA6ZucSSUDDnwIDAQAB';
const RSA_PSS_SPKI = 'MIIBIDALBgkqhkiG9w0BAQoDggEPADCCAQoCggEBAMogilsswMHLv6Qu1w7YBtxyKjvL9Jkp0M5iollqs087Umc8Vgb9b82vLLWv31opb5991E2iRMKnF3WMG9VKNao4aHW_hr7dlLMWokyD7tZkRVLBWi43lOv6erRFxwlKaEHrpBtvIz4kBOzXpBB17iB6v-vOORpHjgZAfNqSMmXbRlsrKrHYMm7G3OD-mAefYp2aSxd1uOpvRaPUlDZ-Qq-g_nObfCR_EatGwc5pBhQRt-jJT0gvoD1qXMiMIYFaYJ1nh9eg1vNKP4Ead-XNjFxGA1qyKDub9nMeRFJi4X0m_xpW_WJwsMBQ_DpQOk1FrZ54L_FyG4a6-RGw9tOuiHUCAwEAAQ';

const asBytes = (spki) => Buffer.from(spki, 'base64url');

/** A refusal: `ConfigurationError` whose message carries none of the input. */
function refuses(input, cose, pattern) {
  assert.throws(() => passkeyPublicKeyFromSpki(input, cose), (error) => {
    assert.ok(error instanceof ConfigurationError, error.message);
    assert.match(error.message, pattern);
    if (typeof input === 'string' && input.length > 16) assert.ok(!error.message.includes(input.slice(8, 40)), 'the message carries no key bytes');
    return true;
  });
}

test('ES256 (COSE -7): an EC P-256 SPKI becomes { kty, crv, x, y } and algorithm ES256', () => {
  for (const input of [ES256_SPKI, asBytes(ES256_SPKI), new Uint8Array(asBytes(ES256_SPKI)), new Uint8Array(asBytes(ES256_SPKI)).buffer]) {
    const answer = passkeyPublicKeyFromSpki(input, -7);
    assert.deepEqual({ ...answer }, { publicKey: ES256_JWK, algorithm: 'ES256' });
    assert.deepEqual(Object.keys(answer.publicKey), ['kty', 'crv', 'x', 'y']);
    assert.ok(Object.isFrozen(answer) && Object.isFrozen(answer.publicKey));
  }
});

test('EdDSA (COSE -8): an Ed25519 SPKI becomes { kty, crv, x } and algorithm EdDSA', () => {
  assert.deepEqual({ ...passkeyPublicKeyFromSpki(EDDSA_SPKI, -8) }, { publicKey: EDDSA_JWK, algorithm: 'EdDSA' });
});

test('RS256 (COSE -257): an RSA-2048 SPKI becomes { kty, n, e } and algorithm RS256', () => {
  assert.deepEqual({ ...passkeyPublicKeyFromSpki(asBytes(RS256_SPKI), -257) }, { publicKey: RS256_JWK, algorithm: 'RS256' });
});

test('the answer is what Node itself exports for the key, and it is accepted by agentConfirmationKeys.register', () => {
  for (const [spki, cose] of [[ES256_SPKI, -7], [EDDSA_SPKI, -8], [RS256_SPKI, -257]]) {
    const node = crypto.createPublicKey({ key: asBytes(spki), format: 'der', type: 'spki' }).export({ format: 'jwk' });
    const { publicKey } = passkeyPublicKeyFromSpki(spki, cose);
    assert.deepEqual({ ...publicKey }, node);
    assert.equal('d' in publicKey, false);
    const fields = passkeyPublicKeyFromSpki(spki, cose);
    const body = toConfirmationKeyRegisterBody({
      subject: { type: 'account', id: 'customer-test-1' }, credentialId: 'Y3JlZGVudGlhbC10ZXN0LTE', rpId: 'wallet.example.com', ...fields,
    });
    assert.deepEqual(body.publicKey, { ...fields.publicKey });
    assert.equal(body.algorithm, fields.algorithm);
  }
});

test('refused: algorithms Lunixi does not accept, and a key that does not match the algorithm', () => {
  for (const cose of [-35, -36, -37, -258, -259, 1, 0]) refuses(ES256_SPKI, cose, /is not accepted by Lunixi; accepted: -7 \(ES256\), -8 \(EdDSA\), -257 \(RS256\)/);
  for (const cose of ['-7', 'ES256', -7.5, null, undefined]) refuses(ES256_SPKI, cose, /coseAlgorithm must be the integer getPublicKeyAlgorithm\(\) returned/);
  refuses(P384_SPKI, -7, /needs an EC P-256 key/);
  refuses(RS256_SPKI, -7, /needs an EC P-256 key/);
  refuses(ED448_SPKI, -8, /needs an Ed25519 key/);
  refuses(ES256_SPKI, -8, /needs an Ed25519 key/);
  refuses(RSA_PSS_SPKI, -257, /needs an RSA \(PKCS#1 v1.5\) key/);
  refuses(EDDSA_SPKI, -257, /needs an RSA \(PKCS#1 v1.5\) key/);
  refuses(RSA1024_SPKI, -257, /at least 2048 bits/);
});

test('refused: input that is not SPKI bytes, and private key material', () => {
  for (const input of ['', 'not base64url!', `${ES256_SPKI}=`, 'A', 'a'.repeat(4000), 42, null, undefined, {}, [1, 2]]) {
    refuses(input, -7, /spki must be/);
  }
  refuses(Buffer.alloc(0), -7, /spki must be 1-2048 bytes/);
  refuses(Buffer.alloc(3000), -7, /spki must be 1-2048 bytes/);
  refuses(Buffer.from('not a key'), -7, /is not a DER SubjectPublicKeyInfo public key/);
  // Generated here, never written down.
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  refuses(privateKey, -7, /private key material is refused/);
  refuses(publicKey, -7, /not a KeyObject/);
  refuses(privateKey.export({ format: 'pem', type: 'pkcs8' }), -7, /private key material is refused/);
  refuses(privateKey.export({ format: 'der', type: 'pkcs8' }), -7, /is not a DER SubjectPublicKeyInfo public key/);
  refuses(privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'), -7, /is not a DER SubjectPublicKeyInfo public key/);
});

test('an RSA key whose modulus is longer than Lunixi accepts is refused', () => {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 4608 });
  refuses(publicKey.export({ format: 'der', type: 'spki' }), -257, /n is longer than Lunixi accepts/);
});
