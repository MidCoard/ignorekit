'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const { runCli } = require('../src/cli');
const { createTempWorkspace } = require('./helpers/temp-workspace');

function project(t) {
  const workspace = createTempWorkspace();
  t.after(() => workspace.cleanup());
  workspace.writeJson('dist/presets/blank.json', { name: 'blank', components: [] });
  workspace.writeJson('dist/presets/generic.json', { name: 'generic', components: ['local/logs'] });
  workspace.writeText('dist/components/local/logs.gitignore', '*.log\n');
  const run = async (...args) => {
    let stdout = '';
    let stderr = '';
    const { exitCode } = await runCli(args, {
      cwd: workspace.root,
      envVars: {
        IGNOREKIT_USER_ROOT: workspace.path('user'),
        IGNOREKIT_DIST_ROOT: workspace.path('dist'),
        IGNOREKIT_NONINTERACTIVE: '1'
      },
      stdout: { write: value => { stdout += value; } },
      stderr: { write: value => { stderr += value; } },
      ask: args.includes('--diff') ? () => assert.fail('diff must not prompt') : undefined
    });
    return { exitCode, stdout, stderr };
  };
  return { workspace, run };
}

test('adopt --diff uses the suggested preset, respects exclusions and leaves both files alone', async t => {
  const { workspace, run } = project(t);
  workspace.writeText('.gitignore', '*.log\ncache/\n');
  workspace.writeText('ignorekit.json', 'unchanged');
  workspace.writeText('dist/components/local/cache.gitignore', 'cache/\n');
  workspace.writeText('dist/components/local/extra.gitignore', 'extra/\n');
  const result = await run('adopt', '--diff', '--exclude', 'local/cache', '--component', 'local/extra');
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /Adoption plan .*generic/);
  assert.match(result.stdout, /1 covered by components · 1 kept as custom/);
  assert.match(result.stdout, /\+ extra\//);
  assert.doesNotMatch(result.stdout, /Preview \(|Pick a preset|Available presets/);
  assert.equal(workspace.readText('.gitignore'), '*.log\ncache/\n');
  assert.equal(workspace.readText('ignorekit.json'), 'unchanged');
});

test('generate --diff reports drift without failing CI or touching output', async t => {
  const { workspace, run } = project(t);
  workspace.writeJson('ignorekit.json', { version: 1, name: 'demo', preset: 'generic' });
  workspace.writeText('custom.ignore', 'original\n');
  const result = await run('generate', '--diff', '--output', 'custom.ignore');
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /- original\n\+ \*\.log/);
  assert.equal(workspace.readText('custom.ignore'), 'original\n');
  const missing = await run('generate', '--diff');
  assert.equal(missing.exitCode, 0);
  assert.match(missing.stdout, /Missing:/);
  assert.ok(!fs.existsSync(workspace.path('.gitignore')));
  for (const command of ['generate', 'adopt']) {
    for (const flag of ['--remove-cached', '--preview', '--dry-run', '--confirm', command === 'adopt' ? '--overwrite-config' : '--check']) {
      assert.equal((await run(command, '--diff', flag)).exitCode, 1, flag);
    }
  }
});

test('manifest detection works before the first .gitignore and does not invent a suggestion', async t => {
  const { workspace, run } = project(t);
  workspace.writeJson('dist/presets/vite.json', { name: 'vite', base: 'generic', components: [] });
  const empty = await run('analyze', '--suggest-preset');
  assert.match(empty.stdout, /No clear match/);
  workspace.writeJson('package.json', { devDependencies: { vite: '*' } });
  const result = await run('analyze', '--suggest-preset');
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /Vite detected in package.json/);
  assert.match(result.stdout, /init --preset vite --dry-run/);
  assert.equal((await run('analyze', 'misspelled', '--suggest-preset')).exitCode, 1);
  const init = await run('init', '--dry-run');
  assert.match(init.stdout, /"preset": "vite"/);
  assert.doesNotMatch(init.stdout, /Available presets/);
  assert.ok(!fs.existsSync(workspace.path('ignorekit.json')));
});

test('Git sees the same exceptions and repeated rules after adoption and regeneration', async t => {
  const { workspace, run } = project(t);
  workspace.writeText('.gitignore', '*.log\n!release.log\n*.log\n!trace.log\nlast\\ \n');
  const git = (...args) => execFileSync('git', args, { cwd: workspace.root, encoding: 'utf8' });
  git('init', '--quiet');
  const ignored = () => git('-c', 'core.excludesFile=', 'check-ignore', '--no-index', 'release.log', 'trace.log', 'last ', 'last');
  const before = ignored();
  assert.match(before, /release\.log/);
  assert.doesNotMatch(before, /trace\.log/);
  const result = await run('adopt', '--preset', 'generic');
  assert.equal(result.exitCode, 0, result.stderr);
  assert.deepEqual(JSON.parse(workspace.readText('ignorekit.json')).custom, ['!release.log', '*.log', '!trace.log', 'last\\ ']);
  assert.equal(ignored(), before);
  assert.equal((await run('generate', '--check')).exitCode, 0);
  assert.equal((await run('generate')).exitCode, 0);
  assert.equal(ignored(), before);
});

test('partial bracket overlap and near matches cannot silently change adoption', async t => {
  const { workspace, run } = project(t);
  workspace.writeText('dist/components/local/python.gitignore', '*.pyc\n');
  workspace.writeText('dist/components/local/cache.gitignore', 'a\nb\nc\nd\ne\n');
  workspace.writeText('dist/components/local/env.gitignore', '.env.*\n!.env.sample\n');
  const original = '*.py[cod]\na\nb\nc\nd\n.env.*\n';
  workspace.writeText('.gitignore', original);
  const result = await run('adopt', '--preset', 'blank');
  assert.equal(result.exitCode, 0, result.stderr);
  const config = JSON.parse(workspace.readText('ignorekit.json'));
  assert.deepEqual(config.components, []);
  assert.deepEqual(config.custom, original.trim().split('\n'));
  const explicit = await run('adopt', '--preset', 'blank', '--component', 'local/python', '--overwrite-config');
  assert.equal(explicit.exitCode, 0);
  assert.ok(JSON.parse(workspace.readText('ignorekit.json')).custom.includes('*.py[cod]'));
});

test('unresolved components stop all CLI writes before creating or replacing output', async t => {
  const { workspace, run } = project(t);
  const init = await run('init', 'new', '--preset', 'generic', '--component', 'local/logz');
  assert.equal(init.exitCode, 1);
  assert.match(init.stderr, /Did you mean 'local\/logs'/);
  assert.ok(!fs.existsSync(workspace.path('new')));
  workspace.writeText('.gitignore', 'old\n');
  assert.equal((await run('adopt', '--preset', 'generic', '--component', 'local/logz')).exitCode, 1);
  assert.ok(!fs.existsSync(workspace.path('ignorekit.json')));
  workspace.writeJson('ignorekit.json', { version: 1, name: 'demo', components: ['local/logz'] });
  assert.equal((await run('generate', '--confirm')).exitCode, 1);
  assert.equal(workspace.readText('.gitignore'), 'old\n');
});

test('analyze recognizes individual rules without implying the entire component is present', async t => {
  const { workspace, run } = project(t);
  workspace.writeText('dist/components/local/node.gitignore', 'node_modules/\nout/\ncache/\n.npm/\n');
  workspace.writeText('.gitignore', 'node_modules/\nmy-local-dir/\n');
  const result = await run('analyze');
  assert.match(result.stdout, /50% coverage/);
  assert.match(result.stdout, /Individual rule matches:\n\s+node_modules\/\s+local\/node/);
  assert.match(result.stdout, /Unmatched lines \(1\):\n  my-local-dir\//);
});

test('generate refuses to overwrite its own config, including via a hard link', async t => {
  const { workspace, run } = project(t);
  const file = workspace.writeJson('ignorekit.json', { version: 1, name: 'demo', preset: 'generic' });
  const before = workspace.readText('ignorekit.json');
  fs.linkSync(file, workspace.path('alias'));
  for (const name of ['ignorekit.json', 'alias']) {
    const result = await run('generate', '--confirm', '--output', name);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /overwrite the project config/);
    assert.equal(workspace.readText('ignorekit.json'), before);
  }
});

test('adoption consumes ordinary rules out of order but never crosses a custom exception', async t => {
  const { workspace, run } = project(t);
  workspace.writeText('dist/components/local/logs.gitignore', '*.log\nlogs/\n*.txt\n');
  workspace.writeText('.gitignore', 'logs/\n*.log\n!note.txt\n*.txt\n');
  const result = await run('adopt', '--preset', 'generic');
  assert.equal(result.exitCode, 0, result.stderr);
  assert.deepEqual(JSON.parse(workspace.readText('ignorekit.json')).custom, ['!note.txt', '*.txt']);
});
