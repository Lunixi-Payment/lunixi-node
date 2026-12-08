'use strict';

/*
 * Shared vectors of the `argumentsDigest` helper:
 * contracts/vectors/identity-arguments-digest.json at the repository root.
 * Every SDK must reproduce each `vectors[].digest` and refuse each `rejected[].json`.
 * The package checkout on its own carries no contracts/ folder; the test is skipped there.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { argumentsDigest, canonicalArgumentsJson, ConfigurationError } = require('../src');

const VECTORS = path.join(__dirname, '..', '..', 'contracts', 'vectors', 'identity-arguments-digest.json');
const present = fs.existsSync(VECTORS);
const suite = present ? JSON.parse(fs.readFileSync(VECTORS, 'utf8')) : { vectors: [], rejected: [], equivalent: [] };

test('the vector file was read', { skip: !present && 'contracts/ is not in this checkout' }, () => {
  assert.ok(suite.vectors.length >= 10);
  assert.ok(suite.rejected.length >= 3);
});

for (const vector of suite.vectors) {
  test(`argumentsDigest vector: ${vector.name}`, () => {
    assert.equal(canonicalArgumentsJson(vector.value), vector.canonical);
    assert.equal(argumentsDigest(vector.value), vector.digest);
  });
}

for (const equivalent of suite.equivalent || []) {
  test(`argumentsDigest equivalent: ${equivalent.name}`, () => {
    const value = JSON.parse(equivalent.json);
    assert.equal(canonicalArgumentsJson(value), equivalent.canonical);
    assert.equal(argumentsDigest(value), equivalent.digest);
  });
}

test('argumentsDigest: -0 is 0 and a whole number is an integer', () => {
  assert.equal(canonicalArgumentsJson({ m: -0, n: 1e3 }), '{"m":0,"n":1000}');
  assert.equal(canonicalArgumentsJson([-0]), '[0]');
  assert.equal(argumentsDigest({ n: -0 }), argumentsDigest({ n: 0 }));
});

for (const rejected of suite.rejected) {
  test(`argumentsDigest refuses: ${rejected.name}`, () => {
    assert.throws(() => argumentsDigest(JSON.parse(rejected.json)),
      (error) => error instanceof ConfigurationError && /pass amounts and decimals as strings/.test(error.message));
  });
}
