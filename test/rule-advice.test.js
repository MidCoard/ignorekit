'use strict';

const assert = require('assert/strict');
const test = require('node:test');
const { customRuleAdvice } = require('../src/core/rule-advice');
const { runExplainWorkflow } = require('../src/workflows/explain');
const { createTempWorkspace } = require('./helpers/temp-workspace');

test('advice distinguishes root scope and preserves exceptions and repeated rules', () => {
  const custom = ['docs', 'logs/', '/only-root/', '/veto-ui.log', '!keep.log', '*.log'];
  const original = [...custom];
  const advice = customRuleAdvice(custom, ['*.log']);
  assert.equal(advice.length, 4);
  assert.ok(advice.some(line => line.includes('files or directories')));
  assert.ok(advice.some(line => line.includes('directories only')));
  assert.ok(advice.some(line => line.includes('overlaps *.log')));
  assert.ok(advice.some(line => line.includes('intervening exceptions')));
  assert.deepEqual(custom, original);
});

test('verbose explain identifies the winning workspace definition and custom advice', () => {
  const workspace = createTempWorkspace();
  try {
    workspace.writeText('dist/components/local/logs.gitignore', 'logs/\n');
    const source = workspace.writeText('team/components/local/logs.gitignore', '*.log\n');
    const preset = workspace.writeJson('dist/presets/demo.json', { components: ['local/logs'] });
    workspace.writeJson('ignorekit.json', { version: 1, name: 'demo', preset: 'demo', custom: ['/demo.log', 'docs'] });
    let output = '';
    runExplainWorkflow({ configPath: workspace.path('ignorekit.json'), distRoot: workspace.path('dist'), workspaceRoot: workspace.path('team'), verbose: true }, {
      cwd: workspace.root, stdout: { write: value => { output += value; } }
    });
    assert.ok(output.includes(source));
    assert.ok(output.includes(preset));
    assert.match(output, /overlaps \*\.log/);
    assert.match(output, /use \/docs\//);
  } finally {
    workspace.cleanup();
  }
});
