'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const { createTempWorkspace } = require('./helpers/temp-workspace');

test('Git retains shared VS Code files and ignores local extension state', () => {
  const workspace = createTempWorkspace();
  try {
    workspace.writeText('.gitignore', fs.readFileSync(path.join(__dirname, '../components/editor/vscode.gitignore'), 'utf8'));
    const initialized = spawnSync('git', ['init', '--quiet'], { cwd: workspace.root, encoding: 'utf8' });
    assert.equal(initialized.status, 0, initialized.stderr);
    const prefixes = ['', 'nested/', 'packages/app/'];
    const kept = prefixes.flatMap(prefix => ['extensions.json', 'settings.json', 'tasks.json', 'launch.json', 'team.code-snippets'].map(file => `${prefix}.vscode/${file}`));
    const ignored = prefixes.flatMap(prefix => ['.vscode/local.json', '.vscode/cache/state.json', 'extension.vsix'].map(file => prefix + file));
    for (const file of [...kept, ...ignored]) workspace.writeText(file, '{}');
    const result = spawnSync('git', ['-c', 'core.excludesFile=', 'check-ignore', '--no-index', '--stdin'], {
      cwd: workspace.root, encoding: 'utf8', input: [...kept, ...ignored].join('\n') + '\n'
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), ignored);
  } finally {
    workspace.cleanup();
  }
});
