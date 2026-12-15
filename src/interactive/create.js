'use strict';

const fs = require('fs');
const path = require('path');
const { USER_ROOT, DIST_ROOT } = require('../core/path');
const { ID_PAD, matchStatus } = require('../workflows/_format');
const { parseSignificantLines, normalizePattern } = require('../core/text');
const { buildResolver } = require('../core/resolver-factory');
const { extractStreams } = require('../core/env');
const { analyzeGitignore, tryAnalyzeGitignore } = require('../workflows/analyze');
const { formatMatchedComponentsHeader } = require('../workflows/_format');
const { debugError } = require('../core/debug');
const { MAX_CONTENT_BYTES } = require('../core/constants');

function normalizeAnswer(value) {
  return String(value == null ? '' : value).trim();
}

/**
 * Parse a comma-separated list of number ranges (e.g. "1-3,5") into 0-based
 * indices. Each token is either a single number ("3") or a range ("1-3").
 * Returns null if any token is out of bounds or not a valid integer.
 * @param {string} input - Raw user input (already lowercased and trimmed by caller)
 * @param {number} max - Maximum valid 1-based index (items.length or total)
 * @returns {number[]|null} Array of 0-based indices, or null on invalid input
 */
function parseNumberRanges(input, max) {
  const indices = [];
  // Normalize spaces to commas so "1 2 3" works the same as "1,2,3"
  const normalized = input.replace(/\s+/g, ',');
  for (const token of normalized.split(',')) {
    if (token.trim() === '') continue; // skip empty tokens from trailing/multiple commas
    const parts = token.trim().split('-', 2);
    // Reject malformed tokens like "1--3" (splits to ["1", ""]), "1-" (splits
    // to ["1", ""]), or "-" (splits to ["", ""]). A valid token is either a
    // single number ("3") or a range with two non-empty parts ("1-3").
    if (parts.length === 2 && parts[1] === '') return null;
    if (parts[0] === '') return null;
    const [startText, endText] = parts;
    const start = Number(startText);
    const end = endText ? Number(endText) : start;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > max) {
      return null;
    }
    for (let i = start; i <= end; i += 1) indices.push(i - 1);
  }
  return indices;
}

/**
 * Parse a selection string (numbers, ranges, 'all') into selected items.
 * Returns null on invalid input so callers can re-prompt instead of crashing.
 * @param {string[]} items - Available items to select from
 * @param {string} answer - User's selection input
 * @param {string[]} [defaultItems=[]] - Items to return on empty input
 * @returns {string[]|null} Selected items, or null if input is invalid
 */
function selectItems(items, answer, defaultItems = []) {
  const input = normalizeAnswer(answer).toLowerCase();
  if (input === '') return [...defaultItems];
  if (input === 'all') return [...items];

  const indices = parseNumberRanges(input, items.length);
  if (indices === null) return null;
  const selected = new Set(indices);
  return [...selected].sort((a, b) => a - b).map(index => items[index]);
}

function writeIndexedList(stdout, heading, items) {
  stdout.write(`${heading}:\n`);
  for (let index = 0; index < items.length; index += 1) {
    stdout.write(`  ${index + 1}. ${items[index]}\n`);
  }
}

/**
 * Render a list of rules with [x]/[ ] markers and optional coverage annotations.
 * Returns the array of selected lines (in original order).
 */
function renderSelection(stdout, lines, selectedSet, coverageAnnotations) {
  stdout.write(`Rules (${lines.length}, ${selectedSet.size} selected):\n`);
  for (let i = 0; i < lines.length; i += 1) {
    const marker = selectedSet.has(i) ? '[x]' : '[ ]';
    const note = coverageAnnotations && coverageAnnotations[i] ? `  (${coverageAnnotations[i]})` : '';
    stdout.write(`  ${marker} ${i + 1}. ${lines[i]}${note}\n`);
  }
}

/**
 * Parse a toggle command into a set of indices (1-based) to toggle.
 * Accepts: "3" (single), "1-3" or "1-3,5" (range + singles), "all", "none".
 * Returns null on invalid input.
 */
function parseToggleCommand(input, total) {
  const v = normalizeAnswer(input).toLowerCase();
  if (v === '') return []; // empty = no toggles this round
  if (v === 'all') return Array.from({ length: total }, (_, i) => i);
  if (v === 'none') return [];
  return parseNumberRanges(v, total);
}

/**
 * Run the toggle UI. Shows rules with [x]/[ ] markers and lets the user
 * toggle individual rules or ranges until they confirm with `done` or Enter.
 *
 * @param {string[]} lines - All lines from the source
 * @param {Set<number>} initialSelected - Indices initially selected
 * @param {Object<string,string>} [coverageAnnotations] - Map from index → note (e.g. "covered by editor/jetbrains")
 * @param {object} env - { stdout, ask }
 * @returns {Promise<string[]>} Final selected lines in original order
 */
async function runToggleSelection(lines, initialSelected, coverageAnnotations, env) {
  const selected = new Set(initialSelected);
  while (true) {
    env.stdout.write('\n');
    renderSelection(env.stdout, lines, selected, coverageAnnotations);
    const answer = await env.ask('Toggle rules (e.g. 3, 1-3, all, none) [done]: ');
    const v = normalizeAnswer(answer).toLowerCase();
    if (v === '' || v === 'done' || v === 'd' || v === 'write' || v === 'ok') break;
    const toggles = parseToggleCommand(answer, lines.length);
    if (toggles === null) {
      env.stdout.write(`Invalid input. Enter numbers (1-${lines.length}), ranges (1-3), 'all', 'none', or 'done'.\n`);
      continue;
    }
    for (const i of toggles) {
      if (selected.has(i)) selected.delete(i);
      else selected.add(i);
    }
  }
  return lines.filter((_, i) => selected.has(i));
}

/**
 * Smart rule selection. Analyzes the source file against known components,
 * shows the rules with [x]/[ ] markers (covered rules pre-deselected), and
 * lets the user toggle individual rules before confirming.
 *
 * Returns null when analysis cannot run (e.g. a > 1 MiB .gitignore is rejected
 * by analyzeGitignore's size guard). The caller falls back to inline rule
 * entry in that case so a single oversized file can't break the entire
 * interactive `create component` flow.
 *
 * @param {object} state - { sourcePath, rules, outputRoot }
 * @param {object} env - { cwd, stdout, ask, distRoot, userRoot, workspaceRoot }
 * @returns {Promise<string[]|null>} Final rule lines, or null to signal fallback
 */
async function chooseRulesSmart(state, env) {
  const sourcePath = state.sourcePath;
  let lines;
  let rawContent;
  try {
    // Guard against pathological inputs before readFileSync buffers the entire
    // file. A .gitignore is a small text file; anything past MAX_CONTENT_BYTES
    // (1 MiB) is either a mistake or an attempt to exhaust memory. The guard
    // here fires BEFORE the file content is read, unlike the size check inside
    // analyzeGitignore which only runs after the content is already in memory.
    // Matching the pattern from readJson/checkSize: throw with
    // err.code = 'EFILETOOLARGE' so callers can distinguish "too large" from
    // other read errors (ENOENT, EACCES).
    const stat = fs.statSync(sourcePath);
    if (stat.size > MAX_CONTENT_BYTES) {
      const err = new Error(`Source file too large (${stat.size} bytes > ${MAX_CONTENT_BYTES}): ${sourcePath}`);
      err.code = 'EFILETOOLARGE';
      throw err;
    }
    rawContent = fs.readFileSync(sourcePath, 'utf8');
    lines = parseSignificantLines(rawContent);
  } catch (err) {
    // EFILETOOLARGE from the statSync guard: return null to signal fallback
    // to inline rule entry, matching the behavior when analyzeGitignore
    // rejects an oversized file. The statSync guard prevents the memory
    // exhaustion that would occur if readFileSync buffered the entire file
    // before the analyzeGitignore size check could fire.
    if (err.code === 'EFILETOOLARGE') {
      env.stderr.write(`Source file too large to read: ${err.message}\n`);
      env.stderr.write(`Falling back to inline rule entry.\n`);
      debugError(err, 'choose-rules-smart.size-guard', env);
      return null;
    }
    const wrapped = new Error(`Cannot read source file ${sourcePath}: ${err.message}`);
    if (err.code) wrapped.code = err.code;
    throw wrapped;
  }
  if (lines.length === 0) {
    env.stdout.write('Source file contains no rules.\n');
    return [];
  }

  // Run smart analysis to mark covered rules. Failure here (commonly a
  // .gitignore past analyzeGitignore's 1 MiB guard) shouldn't break the
  // interactive flow — the user can still enter rules inline. Surface the
  // error to stderr under IGNOREKIT_DEBUG and signal the caller to fall back.
  const analysis = tryAnalyzeGitignore({
    gitignorePath: sourcePath,
    distRoot: env.distRoot || process.env.IGNOREKIT_DIST_ROOT || DIST_ROOT,
    userRoot: env.userRoot,
    workspaceRoot: env.workspaceRoot,
    // Pass the already-read content so analyzeGitignore doesn't re-read the
    // file we just parsed above (avoids a redundant disk hit and keeps the
    // single read site consistent with what the user sees on stdout).
    content: rawContent,
    // The source .gitignore may live outside the project root (e.g. passed
    // via --from). Signal detection must run against the actual project
    // directory (env.cwd), not the directory containing the source file.
    projectPath: env.cwd
  }, { stdout: env.stdout, stderr: env.stderr, cwd: env.cwd }, 'choose-rules-smart.analyze');

  if (analysis === null) {
    env.stderr.write(`Falling back to inline rule entry.\n`);
    return null;
  }

  env.stdout.write(`\nAnalyzing ${path.basename(sourcePath)}...\n`);
  if (analysis.matchedComponents.length > 0) {
    env.stdout.write(formatMatchedComponentsHeader(analysis.matchedComponents));
  }

  // Build coverage annotations and pre-selection.
  // A line is "covered" if ANY matched component contains it (full OR partial match).
  // For full matches the component fully explains the line.
  // For partial matches the line is one of the matched rules; the component just
  // has additional rules the user didn't include.
  //
  // The map keys are normalized (trimmed) so that a rule like "logs/   " in the
  // source .gitignore is recognized as covered by a component that contains
  // "logs/" — they are the same gitignore pattern after whitespace normalization.
  const coveredByLine = new Map(); // normalized line → { id, classification }
  for (const comp of analysis.matchedComponents) {
    for (const line of comp.matched) {
      const key = normalizePattern(line);
      if (!coveredByLine.has(key)) {
        coveredByLine.set(key, { id: comp.id, classification: comp.classification });
      }
    }
  }
  const annotations = {};
  const initialSelected = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    const cov = coveredByLine.get(normalizePattern(lines[i]));
    if (cov) {
      const marker = cov.classification === 'full' ? 'fully covered' : 'partially covered';
      annotations[i] = `${marker} by ${cov.id}`;
      // Pre-deselect covered rules — user can re-enable if they want
    } else {
      initialSelected.add(i);
    }
  }

  return runToggleSelection(lines, initialSelected, annotations, env);
}

async function promptComponentCreation(options, env) {
  const resolver = buildResolver({ options, env, projectDirHint: env.cwd });
  const categories = [...new Set(resolver.listComponents().map(id => id.split('/')[0]))].sort();
  writeIndexedList(env.stdout, 'Available categories', categories);

  // Default source path: ./gitignore if it exists in cwd
  const defaultSourcePath = fs.existsSync(path.join(env.cwd, '.gitignore'))
    ? path.join(env.cwd, '.gitignore')
    : '';
  const sourcePrompt = defaultSourcePath
    ? `Source .gitignore (optional) [${defaultSourcePath}]: `
    : 'Source .gitignore (optional): ';

  const state = {
    category: normalizeAnswer(await env.ask('Category [local]: ')) || 'local',
    name: normalizeAnswer(await env.ask('Component name (e.g. runtime, secrets): ')),
    sourcePath: normalizeAnswer(await env.ask(sourcePrompt)) || defaultSourcePath,
    rules: [],
    // --user-root is a discovery layer for analysis only. Keep the same write
    // precedence as the non-interactive create workflow: explicit output root,
    // then workspace definitions, then the user definitions directory.
    outputRoot: options.outputRoot || options.workspaceRoot || USER_ROOT
  };
  if (state.sourcePath) state.sourcePath = path.resolve(env.cwd, state.sourcePath);

  // If there's a source file, use smart selection. Otherwise inline rules.
  if (state.sourcePath) {
    const smartRules = await chooseRulesSmart(state, {
      cwd: env.cwd, stdout: env.stdout, stderr: env.stderr, ask: env.ask,
      distRoot: options.distRoot, userRoot: options.userRoot, workspaceRoot: options.workspaceRoot
    });
    // chooseRulesSmart returns null when analysis failed (e.g. oversized
    // .gitignore). In that case drop to inline rule entry so the interactive
    // flow can still produce a component.
    if (smartRules === null) {
      state.rules = await promptInlineRules(env);
    } else {
      state.rules = smartRules;
    }
  } else {
    state.rules = await promptInlineRules(env);
  }

  return state;
}

/**
 * Inline rule entry — the user types rules one per line, blank line ends.
 * Used both when the user provides no source file and when chooseRulesSmart
 * falls back after a failed analysis.
 */
async function promptInlineRules(env) {
  const rules = [];
  env.stdout.write('Enter rules one per line. Submit a blank line when finished.\n');
  while (true) {
    const rule = await env.ask('Rule: ');
    if (!normalizeAnswer(rule)) break;
    rules.push(String(rule));
  }
  return rules;
}

async function promptPresetCreation(options, env) {
  const resolver = buildResolver({ options, env, projectDirHint: env.cwd });
  const presetIds = resolver.listPresets();
  const componentIds = resolver.listComponents();
  const state = {
    name: normalizeAnswer(await env.ask('Preset name: ')),
    base: undefined,
    components: [],
    // Match component creation and the non-interactive workflow so guided
    // creation does not silently bypass --workspace-root.
    outputRoot: options.outputRoot || options.workspaceRoot || USER_ROOT
  };

  async function chooseBase() {
    env.stdout.write('Base preset:\n  0. no base\n');
    for (let index = 0; index < presetIds.length; index += 1) {
      env.stdout.write(`  ${index + 1}. ${presetIds[index]}\n`);
    }
    while (true) {
      const answer = normalizeAnswer(await env.ask('Base preset (0): ')) || '0';
      const index = Number(answer);
      if (Number.isInteger(index) && index >= 0 && index <= presetIds.length) {
        return index === 0 ? undefined : presetIds[index - 1];
      }
      env.stdout.write(`Invalid selection. Enter a number 0-${presetIds.length}.\n`);
    }
  }

  async function chooseComponents() {
    writeIndexedList(env.stdout, 'Available components', componentIds);
    while (true) {
      const answer = await env.ask('Components to include (numbers, ranges, all; default: none): ');
      const result = selectItems(componentIds, answer, []);
      if (result !== null) return result;
      env.stdout.write(`Invalid selection. Enter numbers (1-${componentIds.length}), ranges (1-3), 'all', or press Enter for none.\n`);
    }
  }

  state.base = await chooseBase();
  state.components = await chooseComponents();

  return state;
}

/**
 * Interactively select which extra components to add to a project config.
 *
 * Presents matched-but-not-in-preset components as a numbered list. Full matches
 * are pre-selected by default (safe to include — all rules are already present).
 * Partial matches are NOT pre-selected (they may add unwanted rules).
 *
 * In non-interactive mode (no env.ask), auto-adds only full matches.
 *
 * @param {object[]} lostComponents - Components matched in .gitignore but not in preset
 * @param {string} lostComponents[].id - Component ID (e.g. 'local/ai-claude')
 * @param {string} lostComponents[].classification - 'full' or 'partial'
 * @param {number} lostComponents[].matched - Number of matched rules
 * @param {number} lostComponents[].total - Total rules in component
 * @param {object} env - Environment streams ({ stdout, stderr, ask, stdin })
 * @returns {Promise<string[]>} Selected component IDs
 */
async function pickExtraComponents(lostComponents, env) {
  const { stdout } = extractStreams(env);
  const ids = lostComponents.map(c => c.id);

  // Pre-select full matches (safe — all rules already present in .gitignore)
  const fullMatchIndices = [];
  for (let i = 0; i < lostComponents.length; i++) {
    if (lostComponents[i].classification === 'full' && lostComponents[i].exactMatch !== false) {
      fullMatchIndices.push(i);
    }
  }

  // Non-interactive: auto-add full matches only
  if (!env.ask) {
    return fullMatchIndices.map(i => ids[i]);
  }

  // Render the numbered list with match status
  stdout.write('\n');
  for (let i = 0; i < lostComponents.length; i++) {
    const comp = lostComponents[i];
    const status = matchStatus(comp);
    const selected = fullMatchIndices.includes(i) ? ' [x]' : ' [ ]';
    stdout.write(`  ${i + 1}. ${comp.id.padEnd(ID_PAD)} ${status} (${comp.positiveMatched ?? comp.matched.length}/${comp.total} rules)${selected}\n`);
  }

  // Build default label (e.g. "1-2" for the first two full matches)
  let defaultLabel = 'none';
  const defaultItems = fullMatchIndices.map(i => ids[i]);
  if (defaultItems.length > 0) {
    defaultLabel = fullMatchIndices.map(i => i + 1).join(',');
  }

  while (true) {
    const answer = await env.ask(`Select extra components to add (numbers, ranges, all, none) [${defaultLabel}]: `);
    const result = selectItems(ids, answer, defaultItems);
    if (result !== null) return result;
    stdout.write(`Invalid selection. Enter numbers (1-${ids.length}), ranges (1-3), 'all', 'none', or press Enter for defaults.\n`);
  }
}

module.exports = { promptComponentCreation, promptPresetCreation, selectItems, parseToggleCommand, runToggleSelection, parseNumberRanges, chooseRulesSmart, pickExtraComponents };
