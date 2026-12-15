# IgnoreKit

Build a `.gitignore` from a project preset, reusable components, and your own rules. Commit `ignorekit.json` alongside the generated file so teammates can reproduce it and CI can check for changes.

Requires Node.js 18 or later. No runtime dependencies.

## Quick start

Install the CLI globally, or use `node bin/ignorekit.js` from a checkout. The `--diff` examples require IgnoreKit 1.2.0 or later.

```sh
npm install -g ignorekit
```

**Starting a project?** Create a directory with a Node.js preset and initialize Git.

```sh
ignorekit init my-app --preset node --git
cd my-app
```

**Already have a `.gitignore`?** Run these commands in the project directory. Review the suggested preset and preview both files before adopting. This example uses Vite.

```sh
ignorekit analyze --suggest-preset
ignorekit adopt --preset vite --diff
ignorekit adopt --preset vite --dry-run
ignorekit adopt --preset vite
```

**Maintaining the rules?** Edit `ignorekit.json`, then run the following from the project directory.

```sh
ignorekit explain --verbose  # Trace each rule to its source
ignorekit generate --diff    # Review rule changes
ignorekit generate           # Rebuild .gitignore
ignorekit generate --check   # Verify the result without writing
```

### Choose the right preview

| Goal | Command | Writes files? | Exit code when rules differ |
|---|---|---|---|
| Compare an existing project with a preset | `adopt --diff` | No | 0 |
| Compare the current file with the saved config | `generate --diff` | No | 0 |
| Read the complete proposed files | `init`, `adopt` or `generate` with `--dry-run` | No | 0 |
| Catch drift in CI | `generate --check` | No | 1 |
| Show the output and continue to the write step | `--preview` | Yes, if approved or non-interactive | 0 on success |

Comparisons ignore comments and line endings. A missing output counts as a difference. Invalid inputs still fail. In CI or with piped input, `generate` and `adopt` can replace an existing `.gitignore` without prompting.

## How it works

A **preset** bundles **components** for a project type. For example, `vite` inherits `node`, which inherits `generic`. That gives a Vite project platform and editor rules, Node.js rules, and Vite rules in that order.

Add components for tools your project uses, exclude unwanted ones, and put project-specific patterns in `custom`. IgnoreKit writes custom rules last so exceptions can override earlier patterns.

```json
{
  "version": 1,
  "name": "web",
  "preset": "vite",
  "components": ["testing/coverage"],
  "custom": ["/local-data/", "*.csv", "!sample.csv"]
}
```

This adds coverage reports and the root `local-data/` directory to the ignore list. The final exception keeps `sample.csv` available to Git.

## Presets

Run `ignorekit list presets` to see the inheritance chains available in your environment. The following presets ship with IgnoreKit.

| Preset | Base | Project type | Own components |
|--------|------|-------------|----------------|
| `generic` | — | Any project | platform, editor, secrets, logs |
| `blank` | — | Start from scratch | none |
| `node` | generic | Node.js project | language/node |
| `node-pnpm` | node | Node.js + pnpm | package/pnpm |
| `node-yarn` | node | Node.js + Yarn | package/yarn |
| `vite` | node | Vite frontend project | framework/vite |
| `next` | node | Next.js project | framework/next |
| `nuxt` | vite | Nuxt project | framework/nuxt |
| `sveltekit` | vite | SvelteKit project | framework/sveltekit |
| `angular` | node | Angular project | framework/angular |
| `java` | generic | Java or Kotlin | language/java, editor/java-ide-metadata |
| `java-gradle` | java | Java or Kotlin + Gradle | build/gradle |
| `java-maven` | java | Java + Maven | build/maven |
| `python` | generic | Python project | language/python, package/pip |
| `python-poetry` | python | Python + Poetry | package/poetry |
| `django` | python | Django web project | framework/django |
| `flask` | python | Flask web project | framework/flask |
| `rust` | generic | Rust project | language/rust |
| `go` | generic | Go project | language/go |
| `ruby` | generic | Ruby project | language/ruby |
| `php` | generic | PHP project | language/php |
| `c` | generic | C project | language/c-cpp |
| `cpp` | generic | C++ project | language/c-cpp |
| `cpp-cmake` | cpp | C++ + CMake | build/cmake |
| `scientific` | generic | Research / ML / data analysis | domain/scientific-artifacts |

## Commands

### `init` — Start a new project

```bash
ignorekit init                                    # interactive: pick preset, use current dir
ignorekit init ./my-app --preset java-gradle --git
ignorekit init ./web-app --preset vite
ignorekit init ./my-app --preset node --exclude platform/windows
ignorekit init ./my-app --preset node --dry-run
```

Omit `--preset` to use the picker. IgnoreKit checks project manifests even when there is no `.gitignore`. Press Enter for the suggestion, `g` for `generic`, or `b` to start with `blank`. Without a suggestion, Enter selects `generic`.

### `adopt` — Bring an existing project into ignorekit

```bash
ignorekit adopt                                   # fully interactive
ignorekit adopt --preset java-gradle              # interactive with preset chosen
ignorekit adopt --preset node --exclude platform/windows
ignorekit adopt --preset java-gradle --component language/node  # mixed project
ignorekit adopt --preset java-gradle --confirm    # overwrite .gitignore without asking
ignorekit adopt --preset generic --dry-run         # preview without writing
```

Start with `ignorekit adopt --diff` for a read-only plan. It uses the suggested preset or `generic` when available, skips prompts, and shows how many rules the components cover, which patterns stay in `custom`, and what changes. Supply `--preset`, `--component`, or `--exclude` to compare another selection. If you already maintain an `ignorekit.json`, use `generate --diff` to compare against that config.

Only extra components whose rules are all present verbatim are preselected. A similar pattern such as `*.pyc` cannot replace `*.py[cod]`. With a source sequence of `*.log`, `!release.log`, `*.log`, the last rule must stay after the exception. IgnoreKit keeps such overrides in `custom`, even when a component contains the same rule. Review new rules from the chosen preset before writing. A rule diff compares patterns and does not simulate every file Git might ignore.

If the existing `.gitignore` cannot be analyzed, including files over 1 MiB, adoption stops before writing. `init`, `adopt` and `generate` also stop if a selected component is missing or unreadable. Check the component ID and the active `--workspace-root`, then try again.

The config is written first. In a terminal, declining the config overwrite cancels adoption. Declining the later `.gitignore` overwrite keeps the new config and the old `.gitignore`. Use `--overwrite-config` to replace an existing config in a script. The separate `--confirm` flag skips the `.gitignore` overwrite question.

### `generate` — Build .gitignore from config

```bash
ignorekit generate
ignorekit generate ./service/ignorekit.json --output .gitignore
ignorekit generate --dry-run
ignorekit generate --check
```

The default input is `./ignorekit.json`. Relative output paths resolve from the config directory. In a terminal, `--confirm` skips the overwrite question. The optional `--remove-cached` flag removes tracked ignored files from Git’s index while leaving working files on disk.

Use [`generate --check` in CI](#checking-generated-rules-and-sharing-definitions) to detect drift without changing files.

### `explain` — Understand your config

```bash
ignorekit explain ./ignorekit.json
ignorekit explain ./ignorekit.json --verbose
```

Shows each component’s rules grouped by inheritance level. Add `--verbose` for definition paths and advice on custom patterns.

### `analyze` — Reverse-engineer a .gitignore

```bash
ignorekit analyze ./.gitignore
ignorekit analyze ./.gitignore --suggest-preset
```

Coverage counts exact source lines found in known components. Individual rule matches are shown separately when the entire component is a weak match. The adoption plan uses only selected components and considers rule order, so it can keep more custom rules than the unmatched line count suggests.

Run `ignorekit analyze --suggest-preset` before creating a `.gitignore` for a recommendation based on manifests such as `package.json`, `build.gradle`, or `pom.xml`. An explicitly supplied file path must exist.

### `search` — Find components by rule pattern

```bash
ignorekit search .DS_Store
ignorekit search "*.log"
ignorekit search node_modules
ignorekit search .env
```

Searches all component rules for the given pattern (case-insensitive substring match). Useful for finding which component covers a specific rule, or discovering components you may want to add to your project.

### `list` — Browse what's available

```bash
ignorekit list                # all components and presets
ignorekit list components     # just components
ignorekit list presets        # just presets (shows inheritance chain)
```

### `create` — Create reusable definitions

```bash
ignorekit create component                                       # guided rule selection and review
ignorekit create component runtime --category local --from ./.gitignore
ignorekit create component local/runtime --from ./.gitignore     # category/name shorthand
ignorekit create component docker --category deployment --rule docker-compose.override.yml
ignorekit create component runtime --category local --rule foo --rule bar   # literal rules
ignorekit create preset                                          # guided base and component selection
ignorekit create preset team-vite --base vite --component local/runtime
```

IgnoreKit stores `local/runtime` in `components/local/runtime.gitignore`. You can also write the same name as `runtime --category local`. Guided creation lists every candidate rule or component, lets you choose a subset, then shows the final output path before it writes anything.

Pass `--workspace-root <path>` to create definitions in a team-shared root when `--output-root` is omitted. `--dry-run` shows the planned target and content without creating a definition.

With `--from <path>`, IgnoreKit compares the source file with known components and extracts unmatched rules. To write literal rules, pass `--rule <pattern>` instead (skipping analysis).

**Interactive rule selection** (no `--rule`): when a source is provided interactively, you see every rule with `[x]` / `[ ]` markers (covered rules pre-deselected), and you can toggle individual rules:

```
Rules (5, 3 selected):
  [ ] 1. .idea/         (covered by editor/jetbrains)
  [ ] 2. *.iml          (covered by editor/jetbrains)
  [x] 3. cache/
  [x] 4. secret.key
  [x] 5. MIGRATION.md
Toggle rules (e.g. 3, 1-3, all, none) [done]:
```

Type a number to toggle, `1-3` to toggle a range, `all` / `none`, or `done` to confirm.

### `remove` — Remove a user-defined component or preset

```bash
ignorekit remove component local/my-comp --confirm
ignorekit remove preset my-preset --confirm
ignorekit remove component local/my-comp --dry-run
```

Only user-layer and workspace-layer definitions can be removed. Shipped (dist-layer) definitions cannot be deleted. `--confirm` skips the removal prompt (required in non-interactive mode). `--dry-run` previews the target without deleting.

## Project config

Projects use `ignorekit.json`:

```json
{
  "version": 1,
  "name": "my-project",
  "preset": "java-gradle",
  "components": ["local/ai-codegraph"],
  "exclude": ["platform/windows"],
  "custom": [
    "MIGRATION.md",
    "src/main/resources/application-local.yml"
  ]
}
```

- `preset` — base project type template (resolves the full inheritance chain)
- `components` — extra components on top of the preset
- `exclude` — components from the preset chain to omit (e.g., `platform/windows` on a macOS-only team)
- `custom` — project-specific patterns (always the last section in the generated file)

## 3-layer definition system

Definitions live in three layers, resolved from lowest to highest priority:

| Layer | Location | Purpose |
|-------|----------|---------|
| **Dist** | Shipped with ignorekit | Standard components and presets |
| **User** | `~/.ignorekit` | Personal overrides and custom definitions |
| **Workspace** | `--workspace-root <path>` | Team-shared definitions |

Higher layers override lower ones — a user-layer `language/java` replaces the shipped one. IgnoreKit loads personal definitions automatically. Pass `--workspace-root` on each command that needs team definitions.

## Components

| Category | Components |
|----------|-----------|
| Platform | `platform/macos`, `platform/windows` |
| Editor | `editor/jetbrains`, `editor/vscode`, `editor/temporary-files`, `editor/java-ide-metadata` |
| Language | `language/java`, `language/node`, `language/python`, `language/rust`, `language/go`, `language/ruby`, `language/php`, `language/c-cpp` |
| Build | `build/gradle`, `build/maven`, `build/cmake` |
| Package | `package/pip`, `package/poetry`, `package/pnpm`, `package/yarn` |
| Framework | `framework/vite`, `framework/next`, `framework/nuxt`, `framework/angular`, `framework/sveltekit`, `framework/django`, `framework/flask` |
| Testing | `testing/browser-e2e`, `testing/coverage`, `testing/python-cache` |
| Domain | `domain/scientific-artifacts` |
| Local | `local/env-secrets`, `local/logs`, `local/assistant-artifacts`, `local/python-environments` |
| AI tools | `local/ai-claude`, `local/ai-gemini`, `local/ai-codex`, `local/ai-codegraph` |

Shipped definitions target public repositories: local editor workspaces, AI tool state, secrets, and machine-specific files are ignored by default. Projects that intentionally publish tool configuration can add explicit negation rules or omit the corresponding component. AI tool components remain opt-in.

Shipped presets avoid duplicate rules when expanded. The default environment component ignores `.env.*` files while keeping `.env.example` and `.env.sample` available for version control.

## Global flags

| Flag | Effect |
|------|--------|
| `-v`, `--version` | Print version and exit |
| `-h`, `--help` | Run `ignorekit <command> --help` for examples and options |
| `--` | End option parsing, for example `ignorekit search -- --help` |

## Environment variables

| Variable | Effect |
|----------|--------|
| `IGNOREKIT_DEBUG` | When set to any non-empty value, prints internal error messages that are otherwise swallowed (analysis failures, preset chain errors, etc.) to stderr. Useful when something silently does the wrong thing. |
| `IGNOREKIT_USER_ROOT` | Overrides the user definition root (default: `~/.ignorekit`). |
| `IGNOREKIT_DIST_ROOT` | Overrides the shipped definition root. Intended for testing or embedded distributions. |
| `IGNOREKIT_NONINTERACTIVE` | When set, skips every interactive prompt (preset picker, guided creation, confirmations) instead of hanging. Returns an error if a required choice can't be defaulted. Honored in CI environments automatically. |
| `CI` | Standard CI flag. Same effect as `IGNOREKIT_NONINTERACTIVE` — avoid interactive prompts. |

## Checking generated rules and sharing definitions

Run `ignorekit generate --check` in CI to compare the existing output with the
ordered rules generated from the current config and definitions. It exits 0 when
rules match and 1 when the output is missing or different, showing groups of changed
rules. Each group gives the starting rule number in the current and generated
files. Comments and blank lines do not count toward those numbers. The check
ignores line endings and preserves rule order and repetitions. Missing or unreadable components fail the check. The command
never writes files, prompts, or changes Git's index. `--output` selects an
alternative output. The only other option allowed with `--check` is `--workspace-root`.

Use `ignorekit explain --verbose` to see the exact source path for each resolved
component and preset. Workspace definitions override personal definitions,
which override shipped definitions. It also offers conservative advice about
custom-rule overlap and unanchored names such as `docs`. Advice never removes
rules: repetitions can be intentional when exceptions occur between them.

For repeatable team and CI output, pin IgnoreKit to an exact released version
in your tooling, commit team definitions, and supply the same `--workspace-root`.
Set `IGNOREKIT_USER_ROOT` to a controlled, empty directory to avoid personal
overrides. Commit `ignorekit.json` and the generated `.gitignore`, then run the
check with those same inputs. A version pin alone does not pin personal or
workspace definitions.

The VS Code component preserves `extensions.json`, `settings.json`, `tasks.json`,
`launch.json`, and `*.code-snippets` under root and nested `.vscode/` directories.
Local VS Code state remains ignored at every depth. Additional shared files
can be retained with custom negations. For files inside an ignored subdirectory,
unignore the parent directory first. Project-specific rules are emitted last.

Mixed-language projects can opt into narrower components:

| Component | Rules covered |
|---|---|
| `local/python-environments` | Python virtual environment directories |
| `testing/python-cache` | tox, nox, pytest, and mypy caches |
| `testing/coverage` | `coverage/`, `.nyc_output/`, `.coverage*`, and `htmlcov/` |

For example, a Java/Gradle project with Python utilities can add
`language/python`, `local/python-environments`, and `testing/python-cache`
without ignoring generic packaging directories such as `build/` and `dist/`.
The existing `package/pip` bundle remains compatible and already includes the
Python environment and cache rules. Choose that bundle or the narrow components
as appropriate to avoid repeated rules. Coverage stays opt-in for Vite projects.

## Development

```bash
npm run test:unit           # run tests, including workflow examples
npm run validate:situations # validate fixtures and shipped definitions
npm test                  # both
```

Workflow examples live in `test/fixtures/situations/`. Tests run each example in a temporary project and check the generated rules. The validator also reads local `examples/situations/` files when present.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for release history.
