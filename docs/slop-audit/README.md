# Slop audit

This is a work list for the cleanup of unneeded code and the bugs found on the way. An audit read
source and test files in full against a catalog of common junk: unused code, dead scripts, logic
written several times, checks for cases that cannot happen, and tests that cannot fail. For each
finding, a second agent then tried to prove that the code is needed. Only findings that survived
that check are listed here.

- [Code that can go](cleanup.md): 866 findings, 37,333 lines. Each line is counted once, also when
  two findings name the same file.
- [Bugs](bugs.md): 162 confirmed bugs. Each entry says whether an agent reproduced it or only traced
  it in the source.

## What the audit covered

The audit was stopped on 2026-12-26. It had read 56 of 240 parts: 363,595 of 1,511,187 lines, or
24%. A script confirmed that every line of those parts was opened.

- **Read in full:** `apps/desktop`, `apps/api`, `apps/connect-server`, `apps/artifact-server`,
  `apps/auth-server`, `apps/design-system` and `.github`.
- **Mostly read:** `apps/mobile`, 80%.
- **Partly read:** `packages/studio-shell` (16%), `packages/runtime` (3%), `packages/protocol` (5%),
  `packages/extension-tasks` (5%) and `scripts` (5%). Separate searches for unused files and dead
  scripts did cover the whole repository.
- **Not read:** every other app and package. No findings there does not mean that the code is clean.

The comparison of repeated logic across packages did not run. Claims without a second check are not
in this list.

## Where the lines are

| Area                         | Findings | Lines  | Low risk | Medium risk | High risk |
| ---------------------------- | -------- | ------ | -------- | ----------- | --------- |
| `scripts`                    | 41       | 12,727 | 5,201    | 7,526       | 0         |
| `apps/mobile`                | 361      | 8,682  | 5,306    | 3,213       | 163       |
| `apps/desktop`               | 275      | 6,240  | 4,502    | 1,705       | 33        |
| `packages/runtime`           | 34       | 4,008  | 866      | 3,142       | 0         |
| `packages/protocol`          | 19       | 1,348  | 354      | 994         | 0         |
| `packages/client-runtime`    | 3        | 965    | 965      | 0           | 0         |
| `packages/extension-tasks`   | 17       | 946    | 946      | 0           | 0         |
| `apps/api`                   | 29       | 596    | 430      | 166         | 0         |
| `apps/connect-server`        | 23       | 553    | 454      | 69          | 30        |
| `packages/studio-shell`      | 13       | 263    | 263      | 0           | 0         |
| `packages/studio-ui`         | 2        | 232    | 0        | 232         | 0         |
| `apps/artifact-server`       | 13       | 212    | 110      | 102         | 0         |
| `apps/design-system`         | 23       | 210    | 196      | 14          | 0         |
| `apps/auth-server`           | 4        | 118    | 118      | 0           | 0         |
| `.github`                    | 6        | 101    | 18       | 4           | 79        |
| `verification`               | 1        | 63     | 63       | 0           | 0         |
| `packages/extension-runtime` | 1        | 37     | 0        | 37          | 0         |
| `packages/extension-scm`     | 1        | 32     | 0        | 32          | 0         |

## How to use the list

1. Line numbers refer to commit `9ab1b0b40`. They shift when somebody edits a file. To see the exact
   lines, run `git show 9ab1b0b40:<path> | sed -n '<first>,<last>p'`.
2. Take one area and one risk level at a time. Start with low risk.
3. Search for new callers before you remove something. Include config, entry points, build scripts
   and dynamic imports, not only imports.
4. Findings marked **recheck** touch code that changed after the audit. Their old line numbers refer
   to commit `6c7ed9f83`.
5. "Keep" names the copy that stays when logic is repeated. Lines in the total already subtract the
   code that replaces the removed copies, so the ranges are longer than the total.
6. Run the check that a finding names, and then `pnpm check:changed`.
7. Remove an entry from this list in the same change that solves it. Delete this folder when the
   list is empty.

## What each risk level means

- **Low:** types, lint or a test would catch a mistake, or nobody runs the code.
- **Medium:** tests cover the code only partly. Try the affected flow.
- **High:** the change touches data, security, a protocol, native code or a release path.
