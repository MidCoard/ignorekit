'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const test = require('node:test');
const { runCli } = require('../src/cli');
const { createTempWorkspace } = require('./helpers/temp-workspace');

test('generate --check detects ordered drift and missing output without prompting or writing', async () => {
  const workspace = createTempWorkspace();
  try {
    workspace.writeText('dist/components/local/demo.gitignore', '*.log\n!important.log\n');
    workspace.writeJson('ignorekit.json', { version: 1, name: 'check', components: ['local/demo'] });
    let output = '';
    const env = {
      cwd: workspace.root,
      envVars: { IGNOREKIT_DIST_ROOT: workspace.path('dist'), IGNOREKIT_USER_ROOT: workspace.path('user') },
      stdout: { write: value => { output += value; } },
      stderr: { write: value => { output += value; } },
      ask: () => { throw new Error('check must not prompt'); }
    };
    assert.equal((await runCli(['generate', '--check'], env)).exitCode, 1);
    assert.equal(fs.existsSync(workspace.path('.gitignore')), false);
    assert.match(output, /Missing:/);
    const unchanged = '# old version\r\n*.log\r\n!important.log\r\n';
    workspace.writeText('.gitignore', unchanged);
    assert.equal((await runCli(['generate', '--check'], env)).exitCode, 0);
    assert.equal(workspace.readText('.gitignore'), unchanged);
    const reversed = '!important.log\n*.log\n';
    workspace.writeText('.gitignore', reversed);
    output = '';
    assert.equal((await runCli(['generate', '--check'], env)).exitCode, 1);
    assert.match(output, /- !important.log/);
    assert.match(output, /\+ !important.log/);
    assert.equal(workspace.readText('.gitignore'), reversed);
    workspace.writeText('alternate', '*.log\n!important.log\n');
    assert.equal((await runCli(['generate', '--check', '--output', 'alternate'], env)).exitCode, 0);
    for (const flag of ['--remove-cached', '--dry-run', '--confirm', '--preview']) {
      assert.equal((await runCli(['generate', '--check', flag], env)).exitCode, 1);
    }
    workspace.writeJson('ignorekit.json', { version: 1, name: 'check', components: ['local/missing'] });
    workspace.writeText('.gitignore', '');
    assert.equal((await runCli(['generate', '--check'], env)).exitCode, 1);
    assert.equal(workspace.readText('.gitignore'), '');
  } finally {
    workspace.cleanup();
  }
});
