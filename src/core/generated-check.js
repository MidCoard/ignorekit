'use strict';

const fs = require('fs');
const { parseSignificantLines } = require('./text');
const { checkSize } = require('./json');

// Compare ordered rules, including repetitions: negation precedence depends on order.
// Comments and line endings do not change ignore behavior.
function checkGenerated(outputPath, content, stdout) {
  let existing;
  try {
    checkSize(outputPath);
    existing = fs.readFileSync(outputPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const before = parseSignificantLines(existing || '');
  const after = parseSignificantLines(content);
  if (existing !== undefined && JSON.stringify(before) === JSON.stringify(after)) {
    stdout.write(`Up to date: ${outputPath}\n`);
    return { exitCode: 0 };
  }
  stdout.write(`${existing === undefined ? 'Missing' : 'Out of date'}: ${outputPath}\n`);
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  stdout.write(`Rule diff (- current, + generated), starting at rule ${start + 1}:\n`);
  for (const rule of before.slice(start, endBefore)) stdout.write(`- ${rule}\n`);
  for (const rule of after.slice(start, endAfter)) stdout.write(`+ ${rule}\n`);
  return { exitCode: 1 };
}

module.exports = { checkGenerated };
