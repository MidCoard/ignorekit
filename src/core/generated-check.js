'use strict';

const fs = require('fs');
const { parseSignificantLines } = require('./text');
const { checkSize } = require('./json');

// Limit the longest common subsequence table to 4 MiB. For larger changes,
// report the whole differing block without attempting quadratic work.
const MAX_CELLS = 1024 * 1024;

function writeChanges(before, after, offset, stdout) {
  const rows = before.length + 1;
  const cols = after.length + 1;
  const cells = rows * cols;
  const lengths = cells <= MAX_CELLS && before.length && after.length
    ? new Uint32Array(cells) : null;

  if (lengths) {
    for (let i = before.length - 1; i >= 0; i--) {
      for (let j = after.length - 1; j >= 0; j--) {
        const k = i * cols + j;
        lengths[k] = before[i] === after[j]
          ? lengths[k + cols + 1] + 1
          : Math.max(lengths[k + cols], lengths[k + 1]);
      }
    }
  }

  let i = 0;
  let j = 0;
  let inChange = false;
  while (i < before.length || j < after.length) {
    if (lengths && before[i] === after[j]) {
      i++;
      j++;
      inChange = false;
      continue;
    }
    if (!inChange) {
      stdout.write(`@@ current rule ${offset + i + 1}, generated rule ${offset + j + 1} @@\n`);
      inChange = true;
    }
    const k = i * cols + j;
    if (i < before.length && (j === after.length || !lengths || lengths[k + cols] >= lengths[k + 1])) {
      stdout.write(`- ${before[i++]}\n`);
    } else {
      stdout.write(`+ ${after[j++]}\n`);
    }
  }
}

// Compare ordered rules, including repetitions: negation precedence depends on order.
function checkGenerated(outputPath, content, stdout, { diffOnly = false } = {}) {
  let existing;
  try {
    checkSize(outputPath);
    existing = fs.readFileSync(outputPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const before = parseSignificantLines(existing || '');
  const after = parseSignificantLines(content);
  const changed = printRuleDiff(before, after, stdout, outputPath, { missing: existing === undefined });
  if (!changed || diffOnly) return { exitCode: 0 };
  stdout.write('Review the changes, then rerun generate without --check to update the file.\n');
  return { exitCode: 1 };
}

function printRuleDiff(before, after, stdout, outputPath, { missing = false, adoption = false } = {}) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  if (!missing && start === before.length && start === after.length) {
    stdout.write(`${adoption ? 'No rule changes' : 'Up to date'}: ${outputPath}\n`);
    return false;
  }
  const label = adoption ? 'Proposed changes' : 'Out of date';
  stdout.write(`${missing ? 'Missing' : label}: ${outputPath}\n`);
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  if (endBefore > start || endAfter > start) {
    stdout.write('Rule diff (- current, + generated):\n');
    writeChanges(before.slice(start, endBefore), after.slice(start, endAfter), start, stdout);
  }
  return true;
}

module.exports = { checkGenerated, printRuleDiff };
