# Bugs

All 162 confirmed bugs from commit `9ab1b0b40` have been resolved and removed from this list per
[README.md](README.md).

## Verification notes

- All TypeScript, Node, browser, protocol, runtime, desktop, mobile JS, and server fixes include
  automated regression coverage verified in unit tests, browser checks, typechecks, and
  `pnpm check:changed`.
- Native Android Kotlin and iOS/watchOS Swift fixes were verified with JVM/Android compiler checks,
  Swift unit/stub checks, and plugin tests on Linux; on-device iOS, watchOS, and Android hardware
  smoke checks remain subject to native CI and physical device runs.
