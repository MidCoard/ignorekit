# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-15

### Added

- `adopt --diff` previews the adoption plan and ordered rule changes without prompts or writes. `generate --diff` compares against the saved config and exits successfully on drift.
- The preset picker and `analyze --suggest-preset` can recommend a preset before the first `.gitignore` exists.

### Migration

- CLI generation now fails on unreadable or missing components. Adoption stops when it cannot analyze the existing file, even with overwrite flags. Correct the input before retrying.
- Only exact rule matches qualify for automatic extra component selection. Repeated rules and exceptions can produce more entries in `custom` to preserve their relative order.

### Changed

- Grouped the CLI help by task, added preset descriptions and suggestions for mistyped commands and flags, and documented read-only workflows.
- `generate --check` groups changes by rule position and skips unchanged rules between edits. Large replacements fall back to a single block.
- Commands reject extra positional arguments and empty option values. Use `--` before a positional argument that starts with a dash.

### Fixed

- `generate` refuses to overwrite its input config, including through a hard link. Generated files preserve escaped spaces at the end of the last rule.
- `adopt` respects a full “no” at the config prompt. Unrecognized confirmation answers decline the action.
- Preview and overwrite prompts identify custom output paths. Piping output to a reader that exits early no longer prints a stack trace.
- Added tracked examples for all three generation workflows so validation works in a fresh checkout.

## [1.1.0] - 2026-09-10

### Added

- `generate --check` compares ordered ignore rules without writing files or
  changing Git's index, reports a rule diff, and fails on drift or unresolved
  components. Comments and line endings do not cause drift.
- `explain --verbose` shows resolved definition paths and conservative advice
  about custom-rule overlap and scope.
- Optional `local/python-environments`, `testing/python-cache`, and
  `testing/coverage` components for mixed-language projects.
- Documentation for reproducible generation with pinned tooling and controlled
  personal/workspace definitions.

### Fixed

- VS Code rules preserve shared settings, tasks, launch configurations,
  extension recommendations, and code snippets in root and nested `.vscode/`
  directories while continuing to ignore other workspace state.

### Migration

- Existing custom rules are not rewritten automatically. Projects that exclude
  `editor/vscode` can review replacing their custom editor rules with the updated
  component. Regeneration makes the shared files above available for tracking.
- Python environment and coverage components have broader scope than individual
  project paths. Review the generated rules before replacing narrow custom rules.
- The existing `package/pip` component is unchanged.

## [1.0.0] - 2026-07-24

First stable release.

### Commands

| Command | Description |
|---------|-------------|
| `init` | Initialize a new project with `ignorekit.json` config and `.gitignore` |
| `adopt` | Bring an existing project into ignorekit — analyzes `.gitignore`, picks preset, carries custom rules |
| `generate` | Build `.gitignore` from a project config |
| `explain` | Show what each component in a config contributes (like `EXPLAIN` in SQL) |
| `analyze` | Reverse-engineer a `.gitignore` — match lines against known components, suggest presets |
| `search` | Find components containing a rule pattern (case-insensitive) |
| `list` | Browse available components and presets |
| `create` | Create reusable component or preset definitions |
| `remove` | Remove a user-defined component or preset |

### Core features

- **3-layer definition system** — dist (shipped), user (`~/.ignorekit`), workspace (`--workspace-root`). Higher layers override lower. User and workspace definitions are picked up automatically.
- **Composable components** — atomic ignore rule sets identified by `category/name` (e.g. `language/java`, `platform/macos`, `build/gradle`).
- **Preset inheritance** — presets extend other presets via a `base` field. `django` extends `python` extends `generic`. The full chain is resolved automatically with deduplication and circular-inheritance detection.
- **Bracket expression expansion** — `*.py[cod]` matches `*.pyc`, `[Dd]esktop.ini` matches `Desktop.ini`. Used in adopt's custom-rule carry-forward and analysis matching.
- **Smart rule extraction** — `create component --from .gitignore` analyzes the source against known components and extracts only unmatched rules. Covered rules are pre-deselected in the interactive toggle.
- **Interactive rule toggle** — guided creation shows every candidate rule with `[x]`/`[ ]` markers; toggle by number, range, `all`, or `none`.
- **CI / non-interactive mode** — `CI` or `IGNOREKIT_NONINTERACTIVE` environment variables skip all interactive prompts. `--confirm` flag skips overwrite prompts on `generate` and `adopt`.
- **Dry run** — `--dry-run` on `init`, `adopt`, `generate`, `create`, and `remove` previews output without writing files or changing Git state.
- **Project config** (`ignorekit.json`) — declares `preset`, `components`, `exclude`, and `custom` rules. Same config always produces the same `.gitignore`.
- **Git integration** — `init --git` initializes a repository; `adopt --remove-cached` and `generate --remove-cached` remove newly-ignored files from the Git index.

### Shipped definitions

**37 components** across 10 categories:

| Category | Components |
|----------|-----------|
| Platform | `macos`, `windows` |
| Editor | `jetbrains`, `vscode`, `temporary-files`, `java-ide-metadata` |
| Language | `java`, `node`, `python`, `rust`, `go`, `ruby`, `php`, `c-cpp` |
| Build | `gradle`, `maven`, `cmake` |
| Package | `pip`, `poetry`, `pnpm`, `yarn` |
| Framework | `vite`, `next`, `nuxt`, `angular`, `sveltekit`, `django`, `flask` |
| Testing | `browser-e2e` |
| Domain | `scientific-artifacts` |
| Local | `env-secrets`, `logs`, `assistant-artifacts` |
| AI tools | `ai-claude`, `ai-gemini`, `ai-codex`, `ai-codegraph` |

**25 presets** with inheritance chains:

`generic`, `blank`, `node`, `node-pnpm`, `node-yarn`, `vite`, `next`, `nuxt`, `sveltekit`, `angular`, `java`, `java-gradle`, `java-maven`, `python`, `python-poetry`, `django`, `flask`, `rust`, `go`, `ruby`, `php`, `c`, `cpp`, `cpp-cmake`, `scientific`.

### Design decisions

- Components are specificity-audited: generic patterns (`dist/`, `build/`, `coverage/`) are removed from language components and placed in their correct category. A component must not false-match projects outside its domain.
- Shipped definitions target public repositories: local editor workspaces, AI tool state, secrets, and machine-specific files are ignored by default.
- Environment secrets component ignores `.env.*` files while keeping `.env.example` and `.env.sample` available for version control.
- AI tool components are opt-in (not included in `generic` preset).
- `--dist-root` flag removed in favor of `IGNOREKIT_DIST_ROOT` environment variable.
- Zero runtime dependencies. Node.js >= 18.
