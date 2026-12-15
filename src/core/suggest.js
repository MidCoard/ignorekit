'use strict';

/**
 * Compute a simple edit-distance score between two strings.
 * Returns the number of single-character edits (insert/delete/substitute)
 * needed to transform a into b. Used for "did you mean?" suggestions.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const temp = dp[i];
      dp[i] = a[i - 1] === b[j - 1]
        ? prev
        : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = temp;
    }
  }
  return dp[m];
}

/**
 * Find the closest match for an unknown ID among known candidates.
 * Returns the best candidate if within a reasonable edit-distance threshold,
 * or null if nothing is close enough.
 * @param {string} id - The unknown ID the user provided
 * @param {string[]} candidates - Known valid IDs
 * @returns {string|null}
 */
function suggestSimilar(id, candidates, threshold = Math.max(2, Math.floor(id.length / 2))) {
  if (candidates.length === 0) return null;
  let best = null;
  let bestDist = Infinity;
  for (const candidate of candidates) {
    if (Math.abs(id.length - candidate.length) > threshold) continue;
    const dist = editDistance(id, candidate);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return bestDist <= threshold ? best : null;
}

module.exports = { suggestSimilar };
