const { test } = require('node:test');
const assert = require('node:assert');
const {
  signedSymmetryDiff,
  cosineDistance,
  fewShotProbability,
  blendProbability,
  MIN_BANK_PER_LABEL,
} = require('../scoring.js');

// ── signedSymmetryDiff ──────────────────────────────────────
test('signedSymmetryDiff is positive when right side denser', () => {
  assert.ok(signedSymmetryDiff(0.1, 0.3) > 0);
});
test('signedSymmetryDiff is negative when left side denser', () => {
  assert.ok(signedSymmetryDiff(0.3, 0.1) < 0);
});
test('signedSymmetryDiff is zero when balanced', () => {
  assert.strictEqual(signedSymmetryDiff(0.2, 0.2), 0);
});

// ── cosineDistance ───────────────────────────────────────────
test('cosineDistance is 0 for identical vectors', () => {
  assert.strictEqual(cosineDistance([1, 0, 0], [1, 0, 0]), 0);
});
test('cosineDistance is 2 for opposite vectors', () => {
  assert.strictEqual(cosineDistance([1, 0], [-1, 0]), 2);
});
test('cosineDistance throws RangeError on mismatched lengths', () => {
  assert.throws(() => cosineDistance([1, 0], [1, 0, 0]), RangeError);
});

// ── fewShotProbability ───────────────────────────────────────
test('returns zero weight and correct counts when bank is empty', () => {
  const r = fewShotProbability([1, 0], []);
  assert.deepStrictEqual(r, { score: 0, weight: 0, doorCount: 0, normalCount: 0 });
});
test('returns zero weight when one label is below MIN_BANK_PER_LABEL, but counts are accurate', () => {
  const confirmed = [
    ...Array(MIN_BANK_PER_LABEL).fill({ label: 'door', embedding: [1, 0] }),
    { label: 'normal', embedding: [0, 1] }, // only 1, below MIN_BANK_PER_LABEL
  ];
  const r = fewShotProbability([1, 0], confirmed);
  assert.strictEqual(r.weight, 0);
  assert.strictEqual(r.doorCount, MIN_BANK_PER_LABEL);
  assert.strictEqual(r.normalCount, 1);
});
test('nonzero weight once both labels clear the minimum', () => {
  const confirmed = [
    ...Array(MIN_BANK_PER_LABEL).fill({ label: 'door', embedding: [1, 0] }),
    ...Array(MIN_BANK_PER_LABEL).fill({ label: 'normal', embedding: [0, 1] }),
  ];
  const r = fewShotProbability([1, 0], confirmed);
  assert.ok(r.weight > 0);
  assert.ok(r.score > 0.5); // nearest neighbors are the 'door' vectors
});

// ── blendProbability ─────────────────────────────────────────
test('returns pixelProbability unchanged when weight is 0', () => {
  assert.strictEqual(blendProbability(0.42, { score: 1, weight: 0 }), 0.42);
});
test('blends toward fewShot score when weight is nonzero', () => {
  const r = blendProbability(0.2, { score: 0.9, weight: 0.3 });
  assert.ok(r > 0.2 && r < 0.9);
});
test('clamps to [0,1]', () => {
  assert.ok(blendProbability(0.95, { score: 1, weight: 0.3 }) <= 1);
});
