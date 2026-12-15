'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runCli } = require('../src/cli');
const { normalizeProjectConfig } = require('../src/config/project-config');
const { parseSignificantLines } = require('../src/core/text');
const { createTempWorkspace } = require('./helpers/temp-workspace');

const fixtures = path.join(__dirname, 'fixtures', 'situations');

for (const file of fs.readdirSync(fixtures).filter(name => name.endsWith('.json'))) {
  const scenario = require(path.join(fixtures, file));
  test(scenario.command, async t => {
    const workspace = createTempWorkspace();
    t.after(() => workspace.cleanup());
    const { config, command, existing, expected, generation, workflow } = scenario;
    const configPath = path.join(config.name, 'ignorekit.json');
    if (workflow === 'generate') workspace.writeJson(configPath, config);
    if (existing) workspace.writeText(path.join(config.name, '.gitignore'), existing);

    const env = {
      cwd: workspace.root,
      envVars: { IGNOREKIT_NONINTERACTIVE: '1', IGNOREKIT_USER_ROOT: workspace.path('user'), IGNOREKIT_DIST_ROOT: undefined },
      stdout: { write() {} }
    };
    const args = command.split(' ').slice(1);
    assert.equal((await runCli(args, env)).exitCode, 0);
    for (const name of expected.writes) assert.ok(fs.existsSync(workspace.path(config.name, name)));
    const actual = JSON.parse(workspace.readText(configPath));
    assert.deepEqual(normalizeProjectConfig(actual), normalizeProjectConfig(config));
    const rules = parseSignificantLines(workspace.readText(path.join(config.name, generation.output)));
    for (const rule of expected.rules) assert.ok(rules.includes(rule), `Missing rule ${rule}`);
    assert.equal((await runCli(['generate', configPath, '--check'], env)).exitCode, 0);
  });
}
