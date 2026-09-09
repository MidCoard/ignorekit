'use strict';

// Conservative advice only. Never remove or reorder rules: later negations may
// make a repeated positive rule intentional.
function customRuleAdvice(custom, componentRules) {
  const advice = [];
  for (const rule of custom) {
    if (componentRules.includes(rule)) {
      advice.push(`${rule}: also appears in a component; review intervening exceptions before removing it.`);
    } else if (/^\/?[^/!*?\[\]\\]+\.log$/.test(rule) && componentRules.includes('*.log')) {
      advice.push(`${rule}: overlaps *.log; review intervening exceptions before removing it.`);
    }
    if (/^[A-Za-z0-9_-]+\/?$/.test(rule)) {
      advice.push(`${rule}: matches at any depth${rule.endsWith('/') ? ' (directories only)' : ' (files or directories)'}; use /${rule.replace(/\/$/, '')}/ if only a root directory is intended.`);
    }
  }
  return advice;
}

module.exports = { customRuleAdvice };
