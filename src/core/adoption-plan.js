'use strict';

const { parseSignificantLines } = require('./text');

// A component rule can stand in for one occurrence of the same source rule.
// Two ordinary ignores can swap places, but an ignore and an exception may
// override each other. Never move one ahead of the other during adoption.
function planAdoption(source, components) {
  const rules = [...components.values()].flatMap(text => parseSignificantLines(text));
  const positions = new Map();
  for (let i = rules.length - 1; i >= 0; i--) {
    if (!positions.has(rules[i])) positions.set(rules[i], []);
    positions.get(rules[i]).push(i);
  }

  const custom = [];
  let lastIgnore = -1;
  let lastException = -1;
  for (const rule of source) {
    const exception = rule.startsWith('!');
    const boundary = exception ? lastIgnore : lastException;
    const matches = positions.get(rule);
    while (matches?.length && matches.at(-1) <= boundary) matches.pop();

    // Custom rules are always rendered after every component. Once a custom
    // exception is kept, every subsequent ignore must also stay in custom.
    const position = matches?.pop() ?? rules.length;
    if (position === rules.length) custom.push(rule);
    if (exception) lastException = Math.max(lastException, position);
    else lastIgnore = Math.max(lastIgnore, position);
  }
  const absorbed = source.length - custom.length;
  return { custom, absorbed, added: rules.length - absorbed };
}

module.exports = { planAdoption };
