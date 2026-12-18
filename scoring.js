// LIMINAL — scoring.js
// Pure, dependency-free scoring/matching logic shared between the app
// (via <script src>) and the Node test suite (via require()). No DOM,
// no IndexedDB, no TensorFlow — just numbers in, numbers out, so it's
// testable without a browser.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LiminalScoring = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN_BANK_PER_LABEL = 3;
  const SWING_CONFIDENCE_THRESHOLD = 0.08;

  function clamp(x) {
    return Math.max(0, Math.min(1, x));
  }

  // Signed version of the pixel pipeline's existing symmetry-break
  // calculation (index.html's `symBreak`), but preserving sign instead
  // of taking Math.abs. Positive → right half has denser edges than left.
  function signedSymmetryDiff(lD, rD) {
    return (rD - lD) / (Math.max(lD, rD) + 1e-6);
  }

  function cosineDistance(a, b) {
    if (a.length !== b.length) {
      throw new RangeError('cosineDistance: vectors must be the same length');
    }
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    const similarity = denom === 0 ? 0 : dot / denom;
    return 1 - similarity;
  }

  function fewShotProbability(embedding, confirmed) {
    const doorCount = confirmed.filter(c => c.label === 'door').length;
    const normalCount = confirmed.filter(c => c.label === 'normal').length;

    if (doorCount < MIN_BANK_PER_LABEL || normalCount < MIN_BANK_PER_LABEL) {
      return { score: 0, weight: 0, doorCount, normalCount };
    }

    const ranked = confirmed
      .map(c => ({ label: c.label, distance: cosineDistance(embedding, c.embedding) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3);

    const doorNeighbors = ranked.filter(r => r.label === 'door').length;
    const score = doorNeighbors / ranked.length;
    const weight = Math.min(confirmed.length / 20, 1) * 0.3;

    return { score, weight, doorCount, normalCount };
  }

  function blendProbability(pixelProbability, fewShot) {
    if (fewShot.weight === 0) return pixelProbability;
    return clamp(pixelProbability * (1 - fewShot.weight) + fewShot.score * fewShot.weight);
  }

  return {
    signedSymmetryDiff,
    cosineDistance,
    fewShotProbability,
    blendProbability,
    MIN_BANK_PER_LABEL,
    SWING_CONFIDENCE_THRESHOLD,
  };
});
