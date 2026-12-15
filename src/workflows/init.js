'use strict';

const fs = require('fs');
const { previewGitignore } = require('../cli/prompt');
const path = require('path');
const { writeJson } = require('../core/json');
const { buildProjectConfig } = require('../config/build-config');
const { buildResolver } = require('../core/resolver-factory');
const { generateGitignore } = require('../generator');
const { getGitState, ensureGitRepo } = require('../git');
const { extractStreams } = require('../core/env');

/**
 * Run the init workflow.
 *
 * Creates an ignorekit.json config and generates a .gitignore in the target
 * project directory. Before writing, a preview of the generated .gitignore is
 * shown and the user is asked to confirm when interactive. This matches the
 * confirm-gate pattern used by adopt and create.
 *
 * @param {object} options
 * @param {string} options.projectPath - Directory to initialize
 * @param {string} options.preset - Preset name
 * @param {boolean} [options.git] - Run git init
 * @param {boolean} [options.overwrite] - Replace existing ignorekit.json and .gitignore
 * @param {boolean} [options.allowNestedGit] - Allow initializing a nested Git repo
 * @param {boolean} [options.dryRun] - Preview config and .gitignore without writing or initializing Git
 * @param {string[]} [options.components] - Extra component IDs
 * @param {string[]} [options.exclude] - Component IDs to exclude
 * @param {string} [options.distRoot] - Override dist root
 * @param {string} [options.userRoot] - User-level override directory
 * @param {string} [options.workspaceRoot] - Workspace-level definition directory
 * @param {object} env
 * @param {object} env.stdout - Writable stream for output
 * @param {object} [env.stderr] - Writable stream for errors
 * @param {string} [env.cwd] - Current working directory
 * @param {Function} [env.confirm] - Async callback returning boolean
 * @returns {Promise<{ projectPath: string, configPath: string|null, git: object|null, dryRun?: boolean }>}
 */
async function runInitWorkflow(options, env) {
  const { stdout, stderr, cwd } = extractStreams(env);
  const projectPath = path.resolve(cwd, options.projectPath);
  const config = buildProjectConfig(path.basename(projectPath), options);

  // Overwrite guards fire BEFORE any generation or preview. A user who already
  // has an ignorekit.json or .gitignore on disk should learn "already exists"
  // first; generating a preview only to throw on a file-exists check at the
  // end is wasted work and produces misleading output.
  // Init uses --overwrite for both config and .gitignore because init creates
  // both files from scratch — there is no scenario where overwriting one but
  // not the other makes sense. Adopt uses --overwrite-config because users may
  // choose to update its config while declining an existing .gitignore, so the
  // two overwrite decisions must be independent. Renaming either flag would be
  // a breaking change for existing scripts and CI pipelines.
  const configPath = path.join(projectPath, 'ignorekit.json');
  if (!options.dryRun && fs.existsSync(configPath) && !options.overwrite) {
    throw new Error(`Config already exists: ${configPath}. Try 'ignorekit generate --diff' in the project directory or use --overwrite to replace it.`);
  }
  const gitignorePath = path.join(projectPath, '.gitignore');
  if (!options.dryRun && fs.existsSync(gitignorePath) && !options.overwrite) {
    throw new Error(`.gitignore already exists: ${gitignorePath}. Try 'ignorekit adopt --diff' in the project directory or use --overwrite to replace it.`);
  }

  const resolver = buildResolver({ options, env, projectDirHint: projectPath });
  const gitignore = await generateGitignore({ config, resolver, env, strict: true });

  if (options.dryRun) {
    stdout.write(`\n--- Preview (ignorekit.json) ---\n`);
    stdout.write(`${JSON.stringify(config, null, 2)}\n`);
    stdout.write('--- End preview ---\n');
    await previewGitignore(gitignore, { stdout }, options);
    stdout.write('Dry run -- no files written or Git repository initialized.\n');
    return { projectPath, configPath, git: null, dryRun: true };
  }

  await previewGitignore(gitignore, { stdout, ask: env.ask }, options);

  // Confirm before writing (if env.confirm provided). The CLI dispatch routes
  // through buildCreateEnv, and non-interactive
  // environments (CI, piped stdin) get no confirm callback at all.
  if (env.confirm) {
    const proceed = await env.confirm('Write ignorekit.json and .gitignore? [Y/n]: ');
    if (!proceed) {
      stdout.write('Cancelled — no files written.\n');
      return { projectPath, configPath: null, git: null };
    }
  }

  fs.mkdirSync(projectPath, { recursive: true });
  if (options.git) {
    const gitState = getGitState(projectPath);
    if (gitState.state === 'inside-parent-repo' && !options.allowNestedGit) {
      throw new Error(`Refusing to initialize nested Git repo inside ${gitState.root}`);
    }
  }

  writeJson(configPath, config);
  fs.writeFileSync(gitignorePath, gitignore, 'utf8');

  const git = options.git
    ? ensureGitRepo(projectPath, { allowNested: options.allowNestedGit })
    : null;

  return { projectPath, configPath, git };
}

module.exports = { runInitWorkflow };
