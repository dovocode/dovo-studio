# Slop audit

This is a work list for the cleanup of unneeded code and the bugs found on the way. An audit reads
every source and test file against a catalog of common junk: unused code, dead scripts, logic
written several times, checks for cases that cannot happen, and tests that cannot fail. For each
finding, a second agent then tries to prove that the code is needed. Only findings that survived
that check are listed here.

- [Code that can go](cleanup.md): 826 findings, 36,653 lines. Each line is counted once, also when
  two findings name the same file.
- [Bugs](bugs.md): 154 confirmed bugs. Each entry says whether an agent reproduced it or only traced
  it in the source.

The audit is not complete. It has read 51 of the 240 parts of the repository so far. An area that is
missing here has not been checked yet.

## Where the lines are

| Area                         | Findings | Lines  | Low risk | Medium risk | High risk |
| ---------------------------- | -------- | ------ | -------- | ----------- | --------- |
| `scripts`                    | 41       | 12,727 | 5,201    | 7,526       | 0         |
| `apps/mobile`                | 321      | 7,945  | 4,842    | 2,940       | 163       |
| `apps/desktop`               | 275      | 6,240  | 4,502    | 1,705       | 33        |
| `packages/runtime`           | 34       | 4,008  | 866      | 3,142       | 0         |
| `packages/protocol`          | 19       | 1,348  | 354      | 994         | 0         |
| `packages/client-runtime`    | 3        | 1,022  | 1,022    | 0           | 0         |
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

1. Line numbers refer to commit `5db06e797`. They shift when somebody edits a file. To see the exact
   lines, run `git show 5db06e797:<path> | sed -n '<first>,<last>p'`.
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
