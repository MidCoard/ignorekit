'use strict';

const fs = require('fs');
const { previewGitignore, interpretConfirm } = require('../cli/prompt');
const path = require('path');
const { writeJson } = require('../core/json');
const { printRuleDiff } = require('../core/generated-check');
const { planAdoption } = require('../core/adoption-plan');
const { buildProjectConfig } = require('../config/build-config');
const { buildResolver } = require('../core/resolver-factory');
const { resolveComponents, renderGitignore } = require('../generator');
const { listTrackedIgnoredFiles, removeCachedFiles } = require('../git');
const { analyzeGitignore } = require('./analyze');
const { normalizeText, parseSignificantLines } = require('../core/text');
const { writeMatchedComponentsBlock } = require('./_format');
const { extractStreams } = require('../core/env');
const { pickExtraComponents } = require('../interactive/create');

/**
 * Run the adopt workflow.
 *
 * Enhanced: first analyzes the project's existing .gitignore against known
 * components, showing what the chosen preset covers vs what's custom.
 * Then creates the config and generates the gitignore.
 *
 * @param {object} options
 * @param {string} options.projectPath - Path to the existing project directory
 * @param {string} options.preset - Preset name
 * @param {boolean} [options.overwriteConfig] - Skip the "overwrite config?" question
 * @param {boolean} [options.preview] - Skip the "show preview?" question, show directly
 * @param {boolean} [options.removeCached] - Remove Git-tracked files that should be ignored
 * @param {boolean} [options.diff] - Show the plan and ordered rule changes without writing
 * @param {boolean} [options.dryRun] - Preview only, don't write or remove files
 * @param {string} [options.distRoot] - Override dist root
 * @param {string} [options.userRoot] - User-level override directory
 * @param {string} [options.workspaceRoot] - Workspace-level definition directory
 * @param {object} env
 * @param {object} env.stdout - Writable stream for output
 * @param {string} [env.cwd] - Current working directory
 * @returns {{ projectPath: string, configPath: string, cachedRemoval: object, analysis: object|null, warnings: string[] }}
 */
async function runAdoptWorkflow(options, env) {
  const { stdout, stderr, cwd } = extractStreams(env);
  const projectPath = path.resolve(cwd, options.projectPath);
  if (!fs.existsSync(projectPath)) {
    throw new Error(`Project path does not exist: ${projectPath}. Use 'ignorekit init' to create a new project.`);
  }

  const warnings = [];
  const gitignorePath = path.join(projectPath, '.gitignore');
  const configPath = path.join(projectPath, 'ignorekit.json');
  const resolver = buildResolver({ options, env, projectDirHint: projectPath });
  const config = buildProjectConfig(path.basename(projectPath), options);
  config.components = [...new Set(config.components)];
  const components = resolveComponents({ config, resolver, env, strict: true });

  let analysis = null;
  if (fs.existsSync(gitignorePath)) {
    try {
      analysis = analyzeGitignore({ ...options, gitignorePath, projectPath }, { stdout, stderr, cwd });
    } catch (error) {
      throw new Error(`Could not analyze ${gitignorePath}: ${error.message}. Adoption stopped before writing either file.`, { cause: error });
    }

    if (!options.diff) {
      stdout.write('Analyzing existing .gitignore...\n\n');
      writeMatchedComponentsBlock(analysis.displayMatchedComponents, { stdout });
    }
    const original = new Set(analysis.inputLines);
    const selectedRules = new Set();
    const newComponents = [];
    for (const [id, content] of components) {
      const rules = parseSignificantLines(content);
      for (const rule of rules) selectedRules.add(rule);
      if (rules.some(rule => !original.has(rule))) newComponents.push(id);
    }
    if (!options.diff && newComponents.length) {
      stdout.write(`Selection will add ${newComponents.length} new component(s) or extend existing matches:\n`);
      for (const id of newComponents) stdout.write(`  ${id}\n`);
    }

    const excluded = new Set(config.exclude);
    const candidates = analysis.matchedComponents.filter(c =>
      !components.has(c.id) && !excluded.has(c.id) && c.matched.some(rule => !selectedRules.has(rule))
    );
    if (candidates.length) {
      const selected = await pickExtraComponents(candidates, { stdout, ask: options.diff ? null : env.ask });
      for (const id of selected) {
        const content = resolver.readComponent(id);
        components.set(id, normalizeText(content).slice(0, -1));
        config.components.push(id);
      }
      if (selected.length && !options.diff) {
        stdout.write(`Added ${selected.length} extra component(s): ${selected.join(', ')}\n`);
      }
    }
  }

  const source = analysis?.inputLines || [];
  const plan = planAdoption(source, components);
  config.custom = plan.custom;
  const gitignore = renderGitignore(config, components);
  stdout.write(`\nAdoption plan for ${config.name} · ${config.preset}\n`);
  stdout.write(`  Existing rules: ${source.length} · ${plan.absorbed} covered by components · ${config.custom.length} kept as custom\n`);
  stdout.write(`  Selected components: ${components.size} · Additional rules: ${plan.added}\n`);
  if (config.components.length) stdout.write(`  Extras: ${config.components.join(', ')}\n`);
  if (config.exclude.length) stdout.write(`  Excluded: ${config.exclude.join(', ')}\n`);
  if (fs.existsSync(configPath)) {
    stdout.write('  Existing ignorekit.json would be replaced. To use its settings, run ignorekit generate --diff in the project directory.\n');
  }
  if (config.custom.length) {
    stdout.write(`Custom rules (${config.custom.length}):\n`);
    for (const rule of config.custom.slice(0, 5)) stdout.write(`  ${rule}\n`);
    if (config.custom.length > 5) stdout.write(`  … ${config.custom.length - 5} more (see --dry-run)\n`);
  }
  stdout.write('\n');

  if (options.diff) {
    printRuleDiff(source, parseSignificantLines(gitignore), stdout, gitignorePath, { missing: !analysis, adoption: true });
    stdout.write('Comparison only. No files written or Git index changes made.\n');
    return { projectPath, configPath, analysis, warnings, dryRun: true };
  }

  if (options.dryRun) {
    stdout.write(`\n--- Preview (ignorekit.json) ---\n`);
    stdout.write(`${JSON.stringify(config, null, 2)}\n`);
    stdout.write('--- End preview ---\n');
    await previewGitignore(gitignore, { stdout }, options);
    stdout.write('Dry run -- no files written or Git index changes made.\n');
    return { projectPath, configPath, cachedRemoval: { action: 'skipped', files: [] }, analysis, warnings, dryRun: true };
  }

  // STEP 1: Confirm writing ignorekit.json. When it already exists, the
  // question is phrased as an overwrite. When --overwrite-config is passed
  // the question is skipped. In non-interactive mode (no env.ask), an
  // existing config requires the flag explicitly. Declining the config
  // aborts the entire operation — both config and .gitignore are skipped.
  if (fs.existsSync(configPath) && !options.overwriteConfig) {
    if (env.ask) {
      const overwrite = await env.ask('Overwrite existing ignorekit.json? [Y/n]: ');
      if (!interpretConfirm(overwrite)) {
        stdout.write('Aborted — no files written.\n');
        return { projectPath, configPath: null, cachedRemoval: { action: 'skipped', files: [] }, analysis, warnings };
      }
    } else {
      throw new Error(`Config already exists: ${configPath}. Use --overwrite-config to replace.`);
    }
  }

  writeJson(configPath, config);
  stdout.write(`Wrote ${configPath}\n`);

  await previewGitignore(gitignore, { stdout, ask: env.ask }, options);

  // Confirm overwriting .gitignore. Only asked when a .gitignore
  // already exists — a new file is written without asking. This is a separate
  // question from ignorekit.json so the user may update the config while
  // keeping their hand-written .gitignore. --confirm skips the prompt.
  // Non-interactive mode (no env.confirm) proceeds without asking.
  let writeGitignore = true;
  if (fs.existsSync(gitignorePath) && env.confirm && !options.confirm) {
    const proceed = await env.confirm('Overwrite existing .gitignore? [Y/n]: ');
    if (!proceed) writeGitignore = false;
  }

  if (writeGitignore) {
    fs.writeFileSync(gitignorePath, gitignore, 'utf8');
    stdout.write(`Generated .gitignore at ${gitignorePath}\n`);
  } else {
    stdout.write('Saved the config and kept the existing .gitignore. Review changes with ignorekit generate --diff.\n');
  }

  // Handle cached file removal. --remove-cached is an explicit opt-in, so it
  // removes for real. Dry-run exits above before touching Git's index.
  let cachedRemoval = { action: 'skipped', files: [] };
  if (options.removeCached && writeGitignore) {
    const files = listTrackedIgnoredFiles(projectPath);
    cachedRemoval = removeCachedFiles(projectPath, files, { dryRun: options.dryRun });
    if (cachedRemoval.action === 'dry-run' && cachedRemoval.files.length > 0) {
      stdout.write('Files that would be removed from Git index:\n');
      for (const file of cachedRemoval.files) {
        stdout.write(`  ${file}\n`);
      }
    } else if (cachedRemoval.action === 'removed') {
      stdout.write(`Removed ${cachedRemoval.files.length} file(s) from Git index\n`);
    }
  } else if (options.removeCached) {
    stdout.write('Skipped --remove-cached because .gitignore was not written.\n');
  }

  return { projectPath, configPath, cachedRemoval, analysis, warnings, wroteGitignore: writeGitignore };
}

module.exports = { runAdoptWorkflow };
