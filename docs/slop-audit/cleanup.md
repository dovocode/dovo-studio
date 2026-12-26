# Code that can go

Every line number refers to commit `9ab1b0b40`. Read the [instructions](README.md) first.

## scripts

41 findings, 12,727 lines.

- **18 Electron verify-\*.cjs walkthroughs drive a UI that was renamed weeks ago** (s-scripts-1):
  Dead script, 2,214 lines, low risk
  - `scripts/verify-agent-settings.cjs`: 1-71
  - `scripts/verify-attachments-branches.cjs`: 1-93
  - `scripts/verify-automator.cjs`: 1-139
  - `scripts/verify-daily-workflow.cjs`: 1-210
  - `scripts/verify-desktop.cjs`: 1-120
  - `scripts/verify-devices.cjs`: 1-259
  - `scripts/verify-folder-picker.cjs`: 1-434
  - `scripts/verify-forges.cjs`: 1-191
  - `scripts/verify-forge-work.cjs`: 1-387
  - `scripts/verify-line-feedback.cjs`: 1-112
  - `scripts/verify-pairing-ux.cjs`: 1-151
  - `scripts/verify-preview.cjs`: 1-112
  - `scripts/verify-primary-screens.cjs`: 1-217
  - `scripts/verify-pulls.cjs`: 1-303
  - `scripts/verify-questions.cjs`: 1-98
  - `scripts/verify-resources.cjs`: 1-73
  - `scripts/verify-settings.cjs`: 1-54
  - `scripts/verify-task-keyboard.cjs`: 1-129
  - `docs/product-guide.md`: 559-562, 881-890, 894-895, 1047-1049
  - Check: no test covers this. git grep for each file name after the removal finds a missed
    reference.

- **verify-unified-web.mjs waits for a Task sidebar and Extensions nav that no longer exist**
  (s-scripts-2): Dead script, 824 lines, low risk
  - `scripts/verify-unified-web.mjs`: 1-813
  - `docs/design/source-navigation.md`: 117-127
  - Check: no test covers this. pnpm test:unified-workspace:browser covers the same product area.

- **verify-mobile-browser.mjs and its browser.yaml flow are undocumented and cannot start** (236-8):
  Dead script, 603 lines, low risk
  - `scripts/verify-mobile-browser.mjs`: 1-354
  - `apps/mobile/maestro/browser.yaml`: 1-249
  - Check: test:directory-picker:browser covers the mobile folder picker; no test covers this for
    the native flow

- **verify-pulls.cjs is named nowhere and uses removed PR labels** (236-4): Dead script, 306 lines,
  low risk
  - `scripts/verify-pulls.cjs`: 1-303
  - `scripts/fixtures/github.cjs`: 23, 127, 140
  - Check: node scripts/verify-mobile-pulls.mjs still uses the fixture, but only by hand; no test
    covers this

- **Three one-off micro-benchmarks and a render probe that nothing names** (s-scripts-6): Dead
  script, 283 lines, low risk
  - `scripts/benchmark-acp-updates.mjs`: 1-35
  - `scripts/benchmark-review-lookups.mjs`: 1-114
  - `scripts/benchmark-usage-history.mjs`: 1-65
  - `scripts/investigate-hidden-thread-rendering.mjs`: 1-69
  - Check: pnpm exec vp test packages/protocol/src/scm/review.test.ts
    packages/runtime/src/storage/usage-history.test.ts
    packages/runtime/src/agents/providers/acp/acp-v2-updates.test.ts

- **verify-primary-screens.cjs is named nowhere and waits for a removed "Create task" button**
  (236-3): Dead script, 217 lines, low risk
  - `scripts/verify-primary-screens.cjs`: 1-217
  - Check: no test covers this

- **verify-forges.cjs is named nowhere and stops at a removed "Tasks" button** (236-1): Dead script,
  191 lines, low risk
  - `scripts/verify-forges.cjs`: 1-191
  - Check: no test covers this; `pnpm lint` and fallow would show a dangling import

- **verify-line-feedback.cjs is named nowhere and waits for a removed disclosure** (236-2): Dead
  script, 112 lines, low risk
  - `scripts/verify-line-feedback.cjs`: 1-112
  - Check: no test covers this

- **verify-resources.cjs is named nowhere and waits for a renamed settings page** (236-5): Dead
  script, 73 lines, low risk
  - `scripts/verify-resources.cjs`: 1-73
  - Check: no test covers this

- **verify-settings.cjs is named nowhere and reads a removed navigation element** (236-6): Dead
  script, 54 lines, low risk
  - `scripts/verify-settings.cjs`: 1-54
  - Check: no test covers this

- **Five checks hand-write the esbuild stub plugin that bundleBrowser already provides** (204-2):
  Repeated logic, 43 lines, low risk
  - `scripts/check-composer-project-browser.mjs`: 53-56, 63-73
  - `scripts/check-composer-command-recovery-browser.mjs`: 53-67
  - `scripts/check-composer-layout-browser.mjs`: 121-135
  - `scripts/check-codex-session-import-browser.mjs`: 74-88
  - `scripts/check-code-review-browser.mjs`: 28-47
  - Keep: `scripts/browser/harness.mjs:49`
  - Check: the scripts themselves: test:composer-project:browser,
    test:composer-command-recovery:browser, test:composer-unification:browser,
    test:codex-session-import:browser, test:code-review:browser

- **Real-Workbench bundle options and stubs are copied between two checks** (204-3): Repeated logic,
  34 lines, low risk
  - `scripts/check-command-palette-workbench-browser.mjs`: 66-107
  - Keep: `scripts/check-workspace-modes-browser.mjs:110`
  - Check: test:command-palette:browser and test:workspace-modes:browser

- **Result files with fixed "passed" values that nothing reads** (236-20): Unused code, 26 lines,
  low risk
  - `scripts/verify-remote-browser.mjs`: 572-588
  - `scripts/verify-preview.cjs`: 91-94
  - `scripts/verify-mobile-pulls.mjs`: 236-240
  - Check: no test covers this

- **Diff worker bundle, URL plugin, server and render wait are copied between two diff checks**
  (204-4): Repeated logic, 25 lines, low risk
  - `scripts/check-checkout-changes-browser.mjs`: 10-16, 68-84, 114-122, 138-145
  - Keep: `scripts/check-checkpoint-diff-browser.mjs:9`
  - Check: test:diff-scroll:browser runs both files

- **Pairing approval pollers do what createCode(true) already does** (236-13): Repeated logic, 22
  lines, low risk
  - `scripts/verify-mobile-preview.mjs`: 70-73, 138
  - `scripts/verify-mobile-pulls.mjs`: 150-153, 286, 309
  - `scripts/verify-mobile-resources.mjs`: 58-61, 139
  - `scripts/verify-mobile-work.mjs`: 157-160, 252, 283
  - Keep: `scripts/verify-mobile-markdown.mjs:123`
  - Check: packages/runtime/src/auth pairing tests cover auto-approve; verify-mobile.mjs in CI
    covers manual approval

- **Second IME block in the palette check reaches the same guard as the first** (204-9): Repeated
  test, 20 lines, low risk
  - `scripts/check-command-palette-browser.mjs`: 142-161
  - Check: lines 97-110 of the same script (test:command-palette:browser)

- **verify-mobile.mjs lists all mode flags twice to find out which flow it chose** (236-17):
  Repeated logic, 19 lines, low risk
  - `scripts/verify-mobile.mjs`: 457-466, 521-531
  - Keep: `scripts/verify-mobile.mjs:257`
  - Check: CI runs both --release-smoke and --android-recovery, where both conditions must stay
    false

- **Pair CLI check repeats the network unit tests** (236-18): Repeated test, 19 lines, low risk
  - `scripts/verify-pair-cli.mjs`: 2, 65-83
  - Check: apps/api/src/network.test.ts, after one added assertion

- **Assertions that restate the wait or the stricter assertion next to them** (204-10): Repeated
  test, 17 lines, low risk
  - `scripts/check-composer-project-browser.mjs`: 272, 294-297, 310
  - `scripts/check-codex-session-import-browser.mjs`: 121-126
  - `scripts/check-cold-scope-browser.mjs`: 186-190
  - Check: the wait or the stricter count beside each assertion

- **Absence checks for controls that no longer exist anywhere in the product** (204-7): Test cannot
  fail, 16 lines, low risk
  - `scripts/check-composer-layout-browser.mjs`: 514-517, 561, 928-931, 1526-1529
  - `scripts/check-composer-providers-browser.mjs`: 172-173, 182
  - Check: test:composer-unification:browser and test:composer-providers:browser still run the lines
    around them

- **Loop that loads the built desktop stylesheets is copied into every styled check** (204-5):
  Repeated logic, 15 lines, low risk
  - `scripts/check-checkout-changes-browser.mjs`: 134-136
  - `scripts/check-code-review-browser.mjs`: 59-64
  - `scripts/check-command-palette-browser.mjs`: 62-65
  - `scripts/check-composer-command-recovery-browser.mjs`: 6, 85-90
  - `scripts/check-composer-layout-browser.mjs`: 11-15
  - Keep: `scripts/check-checkpoint-diff-browser.mjs:126`
  - Check: each listed browser script loads the CSS on every run, except code-review and
    command-palette, which load it only in screenshot mode

- **Delete the fork-navigation test that repeats part of the composer browser check**
  (s-unused-files-9): Repeated test, 14 lines, low risk
  - `scripts/browser/composer-fork-navigation.test.mjs`: 1-14
  - Keep: `scripts/check-composer-send-browser.mjs:91`
  - Check: pnpm test:composer-send:browser

- **Search screenshot block waits for a searchbox that the start screen no longer renders** (204-6):
  Test cannot fail, 13 lines, low risk
  - `scripts/check-composer-layout-browser.mjs`: 1323-1335
  - Check: no test covers this (the block runs only with screenshots on)

- **Maestro view-tree read and recursive walk are copied between four mobile checks** (236-12):
  Repeated logic, 13 lines, low risk
  - `scripts/verify-mobile-markdown.mjs`: 181-192
  - `scripts/verify-mobile-pulls.mjs`: 13-18, 25-36
  - `scripts/verify-mobile.mjs`: 281-286, 760-771
  - Keep: `scripts/verify-mobile-queue.mjs:72`
  - Check: no test covers this (navigation, composer, markdown and pulls checks are manual)

- **Glow-off checks repeat values that were already "none" before glow was turned off** (204-8):
  Test cannot fail, 8 lines, low risk
  - `scripts/check-composer-layout-browser.mjs`: 712-715, 717-720
  - Check: the kept assertions in the same loop pass (lines 648-649 and 712)

- **Queue check polls for approvals that createCode(true) never leaves pending** (236-14): No
  effect, 5 lines, low risk
  - `scripts/verify-mobile-queue.mjs`: 58-61, 195
  - Check: no test covers this

- **Nested-flow path rewrites that end at the same file, and a re-read of a known text size**
  (236-19): No effect, 5 lines, low risk
  - `scripts/verify-mobile.mjs`: 294-297, 313
  - `scripts/verify-mobile-work.mjs`: 180-183
  - `scripts/verify-mobile-pulls.mjs`: 246-248
  - Check: no test covers this for these modes; CI covers prepareFlow without the last replaceAll

- **Stub names set in a loop and overwritten a few lines later; closeInfo calls without an Info
  button** (204-12): No effect, 4 lines, low risk
  - `scripts/check-composer-command-recovery-browser.mjs`: 25-26
  - `scripts/check-composer-layout-browser.mjs`: 438, 1340
  - Check: test:composer-command-recovery:browser and test:composer-unification:browser

- **Maestro process start, exit wait and error check are written out in seven mobile checks**
  (236-10): Repeated logic, 4 lines, low risk
  - `scripts/verify-mobile-collections.mjs`: 115-130
  - `scripts/verify-mobile-markdown.mjs`: 114-134
  - `scripts/verify-mobile-preview.mjs`: 107-127
  - `scripts/verify-mobile-pulls.mjs`: 210-232, 265-275, 294-302
  - `scripts/verify-mobile-queue.mjs`: 65-70
  - `scripts/verify-mobile-resources.mjs`: 96-116
  - `scripts/verify-mobile-work.mjs`: 191-213, 258-276
  - Keep: `scripts/verify-mobile-devices.mjs:22`
  - Check: no test covers this (manual simulator checks; CI does not run these seven files)

- **Two composer-layout stubs match no import** (204-11): Unused code, 2 lines, low risk
  - `scripts/check-composer-layout-browser.mjs`: 44, 48
  - Check: test:composer-unification:browser (an unused stub changes no output)

- **Native tab rewrite and the three copied helper flows repeat in five mobile checks** (236-11):
  Repeated logic, 0 lines, low risk
  - `scripts/verify-mobile-collections.mjs`: 106-111, 135-139
  - `scripts/verify-mobile-preview.mjs`: 75-80
  - `scripts/verify-mobile-pulls.mjs`: 161-166, 167-171
  - `scripts/verify-mobile-settings.mjs`: 78-83, 118-122
  - `scripts/verify-mobile-work.mjs`: 162-167, 169-173
  - Keep: `scripts/verify-mobile.mjs:308`
  - Check: no test covers this for the five files; CI runs prepareFlow in verify-mobile.mjs

- **Pairing of two computers is spelled out again in the collections check** (236-15): Repeated
  logic, 0 lines, low risk
  - `scripts/verify-mobile-collections.mjs`: 140-153
  - Keep: `scripts/verify-mobile-settings.mjs:124`
  - Check: no test covers this

- **Electron fixture boot in the questions check is a copy of the attachments check** (236-16):
  Repeated logic, 0 lines, low risk
  - `scripts/verify-questions.cjs`: 3-4, 8-23, 91-98
  - Keep: `scripts/verify-attachments-branches.cjs:8`
  - Check: no test covers this (manual Electron checks)

- **Delete investigate-hidden-thread-rendering.mjs, which can no longer run** (s-unused-files-7):
  Dead script, 0 lines, low risk
  - `scripts/investigate-hidden-thread-rendering.mjs`: 1-69
  - Check: no test covers this; nobody runs the file

- **Delete the final tool-round runner, which always throws on the current catalog**
  (s-unused-files-10): Dead script, 0 lines, low risk
  - `scripts/run-final-tool-rounds.mjs`: 1-224
  - `scripts/summarize-final-tool-rounds.mjs`: 1-252
  - `scripts/summarize-final-tool-rounds.test.mjs`: 1-112
  - `docs/model-instruction-benchmark.md`: 373-397
  - Keep: `scripts/benchmarks/model-instructions/2026-11-14.json:1`
  - Check: node --test scripts/final-tool-instruction-cases.test.mjs
    scripts/tool-quality-round.test.mjs (manual, not in CI)

- **Delete the rounds 37 to 41 runner after its results were saved** (s-unused-files-11): Dead
  script, 0 lines, low risk
  - `scripts/run-reviewed-tool-rounds.mjs`: 1-211
  - `scripts/summarize-reviewed-tool-rounds.mjs`: 1-328
  - `scripts/summarize-reviewed-tool-rounds.test.mjs`: 1-260
  - `scripts/reviewed-tool-instruction-rounds.mjs`: 1-13
  - `scripts/reviewed-tool-instruction-rounds.test.mjs`: 1-15
  - `docs/model-instruction-benchmark.md`: 741-771
  - Keep: `scripts/benchmarks/model-instructions/2026-11-15.json:1`
  - Check: node --test scripts/tool-quality-round.test.mjs
    scripts/summarize-tool-quality-round.test.mjs (manual, not in CI)

- **Nine mobile Maestro drivers and 14 flows wait for the More tab removed in October**
  (s-scripts-3): Dead script, 4,053 lines, medium risk
  - `scripts/verify-mobile-browser.mjs`: 1-354
  - `scripts/verify-mobile-collections.mjs`: 1-284
  - `scripts/verify-mobile-devices.mjs`: 1-108
  - `scripts/verify-mobile-markdown.mjs`: 1-215
  - `scripts/verify-mobile-preview.mjs`: 1-142
  - `scripts/verify-mobile-pulls.mjs`: 1-312
  - `scripts/verify-mobile-resources.mjs`: 1-143
  - `scripts/verify-mobile-settings.mjs`: 1-375
  - `scripts/verify-mobile-work.mjs`: 1-291
  - `apps/mobile/maestro/browser.yaml`: 1-249
  - `apps/mobile/maestro/markdown.yaml`: 1-155
  - `apps/mobile/maestro/markdown-inline.yaml`: 1-64
  - `apps/mobile/maestro/markdown-inline-finish.yaml`: 1-4
  - `apps/mobile/maestro/markdown-inline-large.yaml`: 1-11
  - `apps/mobile/maestro/multi-device.yaml`: 1-173
  - `apps/mobile/maestro/multi-device-first.yaml`: 1-71
  - `apps/mobile/maestro/pulls.yaml`: 1-254
  - `apps/mobile/maestro/pulls-large-text.yaml`: 1-12
  - `apps/mobile/maestro/pulls-navigation.yaml`: 1-200
  - `apps/mobile/maestro/pulls-offline.yaml`: 1-73
  - `apps/mobile/maestro/resources.yaml`: 1-239
  - `apps/mobile/maestro/work.yaml`: 1-320
  - `apps/mobile/maestro/work-offline.yaml`: 1-106
  - `scripts/fixtures/device-runtime.cjs`: 1-154
  - `scripts/fixtures/github.cjs`: 1-341
  - `docs/product-guide.md`: 565-567, 571-572, 587-591, 1184-1186
  - `docs/design/source-navigation.md`: 110-112, 128-145
  - `docs/design/browser-and-devices.md`: 251-253, 310-311
  - Check: scripts/ci/mobile-native-smoke.mjs runs the kept release smoke flow. No test covers the
    removed drivers.

- **Drivers and collectors for the finished 53-tool prompt rounds can no longer complete**
  (s-scripts-4): Dead script, 2,685 lines, medium risk
  - `scripts/run-final-tool-rounds.mjs`: 1-224
  - `scripts/run-reviewed-tool-rounds.mjs`: 1-211
  - `scripts/run-tool-quality-round.mjs`: 1-203
  - `scripts/summarize-final-tool-rounds.mjs`: 1-252
  - `scripts/summarize-final-tool-rounds.test.mjs`: 1-112
  - `scripts/summarize-reviewed-tool-rounds.mjs`: 1-328
  - `scripts/summarize-reviewed-tool-rounds.test.mjs`: 1-260
  - `scripts/summarize-tool-quality-round.mjs`: 1-334
  - `scripts/summarize-tool-quality-round.test.mjs`: 1-58
  - `scripts/tool-quality-round.mjs`: 1-182
  - `scripts/tool-quality-round.test.mjs`: 1-100
  - `scripts/reviewed-tool-instruction-rounds.mjs`: 1-13
  - `scripts/reviewed-tool-instruction-rounds.test.mjs`: 1-15
  - `scripts/final-tool-instruction-cases.mjs`: 1-56
  - `scripts/final-tool-instruction-cases.test.mjs`: 1-39
  - `scripts/benchmark-provider-proxy.mjs`: 1-100
  - `scripts/benchmark-provider-proxy.test.mjs`: 1-106
  - `docs/model-instruction-benchmark.md`: 373-397, 578-612, 740-771
  - Check: node --test scripts/all-tool-instruction-cases.test.mjs
    scripts/model-instruction-cases.test.mjs scripts/benchmark-tool-descriptions.test.mjs

- **Delete the performance ratchet that no command or CI job runs** (s-unused-files-8): Dead script,
  713 lines, medium risk
  - `scripts/benchmarks/run-browser-journeys.mjs`: 1-330
  - `scripts/benchmarks/perf-gate.mjs`: 1-206
  - `scripts/benchmarks/perf-gate.test.mjs`: 1-102
  - `scripts/benchmarks/perf-ratchet.json`: 1-30
  - `scripts/benchmarks/cpu-pressure.mjs`: 1-45
  - Check: node --test over the test:ci:scripts list after the package.json edit

- **Ghostty-on-a-Mac build script repeats the CI iOS build and is named nowhere** (236-7): Dead
  script, 74 lines, medium risk
  - `scripts/verify-mobile-ghostty-native-mac.sh`: 1-74
  - Check: CI job mobile-native in .github/workflows/check-mobile.yml
    (scripts/ci/mobile-native-smoke.mjs) builds the same app

- **The browser performance gate only tests itself, no command measures a journey** (s-scripts-7):
  Dead script, 1 lines, medium risk
  - `scripts/benchmarks/perf-gate.mjs`: 1-24, 32-183
  - `scripts/benchmarks/perf-gate.test.mjs`: 1-102
  - `scripts/benchmarks/cpu-pressure.mjs`: 1-45
  - `package.json`: 70
  - Check: node scripts/benchmarks/run-browser-journeys.mjs, and pnpm test:ci:scripts for the
    package.json line

## apps/mobile

361 findings, 8,682 lines.

- **Delete MobilePowerBar and its private waiting-barriers panel** (s-unused-files-1): Unused code,
  578 lines, low risk
  - `apps/mobile/src/tasks/mobile-power-bar.tsx`: 1-529
  - `apps/mobile/src/tasks/daily-ergonomics-mobile.tsx`: 7, 14, 324-370
  - Check: pnpm --filter @dovo/mobile typecheck and scripts/check-mobile-metro-modules.mjs

- **verify-mobile.mjs --modes-only, its flow and its long-catalog fixture cannot run** (236-9):
  Unused code, 353 lines, low risk
  - `scripts/verify-mobile.mjs`: 26, 28-30, 110, 157-169, 264-265, 607-645, 724-725, 743-746
  - `scripts/fixtures/codex.cjs`: 64-73
  - `apps/mobile/maestro/codex-modes.yaml`: 1-278
  - Check: node --check scripts/verify-mobile.mjs, and CI runs the --release-smoke and
    --android-recovery paths of the same file

- **The 140-line pbxproj fixture exists twice, and a third test has a smaller copy** (025-2):
  Repeated logic, 177 lines, low risk
  - `apps/mobile/plugins/with-keyboard-extension.test.ts`: 1-5, 13-159
  - `apps/mobile/plugins/with-app-shortcuts.test.ts`: 25-64, 70-71, 74-76
  - Keep: `apps/mobile/plugins/with-watch-app.test.ts:22`
  - Check: the three plugin test files

- **Delete MobileTriageDeck, which nothing mounts** (s-unused-files-2): Unused code, 164 lines, low
  risk
  - `apps/mobile/src/tasks/mobile-triage-deck.tsx`: 1-164
  - Check: pnpm --filter @dovo/mobile typecheck

- **Pi and Codex import sheets on mobile are one component with other words** (035-5): Repeated
  logic, 141 lines, low risk
  - `apps/mobile/src/scm/connections/import-pi-session.tsx`: 1-178
  - `apps/mobile/src/scm/connections/repository-checkouts.tsx`: 11
  - Keep: `apps/mobile/src/scm/connections/import-codex-session.tsx:14`
  - Check: node scripts/check-codex-session-import-browser.mjs drives both mobile sheets; pnpm
    check:mobile-copy

- **Android profile test copies the browser screen harness of the parity test** (028-2): Repeated
  logic, 134 lines, low risk
  - `apps/mobile/src/browser/android-browser-profiles.test.ts`: 134-208, 303-387
  - Keep: `apps/mobile/src/browser/browser-parity.test.ts:19`
  - Check: pnpm exec vp test on android-browser-profiles.test.ts and browser-parity.test.ts

- **Delete the Car Mode voice triage helper and the ui/speech wrapper** (s-unused-files-3): Unused
  code, 133 lines, low risk
  - `apps/mobile/src/ui/speech.ts`: 1-6
  - `apps/mobile/src/ui/speech.native.ts`: 1-15
  - `apps/mobile/src/tasks/list/car-voice-triage.ts`: 1-58
  - `apps/mobile/src/tasks/list/car-voice-triage.test.ts`: 1-54
  - Check: pnpm --filter @dovo/mobile typecheck and scripts/check-mobile-metro-modules.mjs

- **buildQuickThreadRequestPlan is called only by its own test** (031-2): Unused code, 119 lines,
  low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 29, 31, 1191-1268
  - `apps/mobile/src/keyboard/keyboard-store.test.ts`: 5-6, 15, 245-284
  - Check: the type check of apps/mobile and apps/mobile/src/keyboard/keyboard-store.test.ts

- **Mobile design annotation tray can never appear because nothing adds items** (029-2): Unused
  code, 112 lines, low risk
  - `apps/mobile/src/browser/design-annotation-tray.tsx`: 1-92
  - `apps/mobile/src/browser/browser-thread-panel.tsx`: 5, 8, 171-178, 189-199, 209
  - `packages/studio-core/src/interface-copy-pending.json`: 364
  - Check: tsc for apps/mobile and pnpm check:interface-catalogs; no test covers the tray

- **FleetOverview non-compact layout is rendered only by a browser check** (032-6): Unused option,
  99 lines, low risk
  - `apps/mobile/src/runtime/connection/fleet-overview.tsx`: 42, 47, 58, 78-162, 164-165, 198-210,
    288, 290
  - `apps/mobile/src/screens/tasks.tsx`: 995
  - Check: pnpm test:mobile-connection-type:browser after its edit; tsc

- **Mobile copies the Quick AI reply, history and draft helpers of the desktop** (042-5): Repeated
  across packages, 96 lines, low risk
  - `apps/mobile/src/shell/quick-ai-session.ts`: 20-29, 70-103, 194-212, 3, 5
  - `apps/mobile/src/shell/quick-ai-session.test.ts`: 76-114, 11, 14-15, 19
  - Keep: `packages/studio-shell/src/quick-ai-session.ts:9`
  - Check: packages/studio-shell/src/quick-ai-session.test.ts; typecheck of mobile and studio-shell.
    No test covers the trim difference

- **useBrowseResource for Jira boards and sprints is copied from extension-scm** (037-4): Repeated
  across packages, 86 lines, low risk
  - `apps/mobile/src/scm/work/use-jira-browse.ts`: 15-104
  - Keep: `packages/extension-scm/src/work/use-jira-browse.ts:31`
  - Check: test:mobile-jira-views:browser drives boards and sprints on the phone; tsc.

- **Tunnel transport tests repeat a six-line fake tunnel that a helper in the file builds**
  (033-21): Repeated logic, 75 lines, low risk
  - `apps/mobile/src/runtime/connection/peer-transport.test.ts`: 33-38, 78-83, 109-114, 125-130,
    142-147, 166-171, 305-310, 340-345, 354-359, 387-392, 426-431, 446-451, 521-526, 535-540,
    541-546
  - Keep: `apps/mobile/src/runtime/connection/peer-transport.test.ts:181`
  - Check: pnpm exec vp test apps/mobile/src/runtime/connection/peer-transport.test.ts

- **attemptMobileCrossPathUpgrade is only called by its own test** (032-4): Unused code, 71 lines,
  low risk
  - `apps/mobile/src/runtime/connection/cross-path-upgrade.ts`: 1-53
  - `apps/mobile/src/tasks/round3-4-mobile.test.ts`: 3, 6-22
  - Check: packages/protocol/src/runtime/round3-4-tiers.test.ts; tsc

- **Six review toolbar buttons repeat the same Pressable, label and disabled expression** (037-9):
  Repeated logic, 69 lines, low risk
  - `apps/mobile/src/scm/review/code-review-report.tsx`: 71-96, 165-344
  - Keep: `apps/mobile/src/scm/review/code-review-report.tsx:166`
  - Check: check-mobile-review-report-browser.mjs (test:code-review:browser) clicks Local edits,
    Re-review and Approved · Undo by accessible name; it does not check colors.

- **buildQuickOpenThreads and its source type are used only by their own test** (042-1): Unused
  code, 65 lines, low risk
  - `apps/mobile/src/shell/quick-open-items.ts`: 39-54, 112-138
  - `apps/mobile/src/shell/quick-open-items.test.ts`: 9, 15-35
  - Check: pnpm --filter @dovo/mobile typecheck; quick-open-items.test.ts

- **Hand-written memberwise initializers for two Codable structs** (023-13): Reinvented library
  code, 58 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 187-238
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 29-42
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) or
    apps/mobile/scripts/check-keyboard-swift.sh (run by hand, no script or workflow names it)

- **competitive-mobile.test.ts imports no mobile code and repeats package tests** (042-13): Test
  checks the wrong thing, 58 lines, low risk
  - `apps/mobile/src/tasks/competitive-mobile.test.ts`: 1-58
  - Check: packages/client-runtime/src/effects/competitive-client.test.ts;
    packages/protocol/src/runtime/competitive-features.test.ts

- **Deep link builders, a link constant, a type and channel.reset() are used only by tests**
  (041-2): Unused code, 57 lines, low risk
  - `apps/mobile/src/shell/companion-links.ts`: 4-6, 14, 111-131, 229-234
  - `apps/mobile/src/shell/companion-links.test.ts`: 82-103, 4, 7-9
  - Check: companion-links.test.ts, tsc

- **The same UIImage symbol constructor call is written out 21 times** (024-8): Repeated logic, 56
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 668-671, 689-692, 2218-2221,
    2229-2232, 2245-2248, 3271-3274, 3314-3317, 3325-3328, 3336-3339, 3396-3399, 4535-4538,
    4696-4699, 4776-4779, 4858-4861, 4883-4886, 4968-4971, 4983-4986, 5166-5169, 5230-5233,
    5767-5770, 5822-5825
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Shared store repeats the same JSON file load and save code 16 times** (023-17): Repeated logic,
  55 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 344-350, 354-357, 361-367,
    371-374, 462-468, 510-518, 527-530, 534-538, 544-548, 556-558, 563-567, 578-580, 587-594,
    598-601, 644-649, 653-656
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift:344`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) or
    apps/mobile/scripts/check-keyboard-swift.sh (run by hand, no script or workflow names it)

- **Project preview test repeats the preview and rollback tests with other fields** (035-19):
  Repeated test, 55 lines, low risk
  - `apps/mobile/src/runtime/state/optimistic-tasks.test.ts`: 309-363
  - Keep: `apps/mobile/src/runtime/state/optimistic-tasks.test.ts:113`
  - Check: pnpm exec vp test apps/mobile/src/runtime/state/optimistic-tasks.test.ts and tsc for
    apps/mobile

- **Two mobile cache tests replay the shared ModelCatalogCache tests** (026-12): Repeated test, 49
  lines, low risk
  - `apps/mobile/src/agents/model-catalog-cache.test.ts`: 76-93, 113-143
  - Keep: `packages/client-runtime/src/effects/model-catalog-cache.test.ts:62`
  - Check: packages/client-runtime/src/effects/model-catalog-cache.test.ts and the remaining mobile
    tests

- **Runtime context exposes disconnect, renameRuntime and connectEffect that nobody calls** (033-1):
  Unused code, 45 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 1419-1428, 2036-2044, 2452-2453, 2481, 2488,
    2509-2510, 2538, 2545
  - `apps/mobile/src/runtime/connection/context.ts`: 94-100, 114, 125, 127
  - `apps/mobile/src/catalog/disconnected-runtime.ts`: 58, 65, 76-78, 82-84
  - Check: tsc for apps/mobile (context type, stub and memo must agree)

- **Hint text markup is spelled out in full for every computer preference** (033-20): Repeated
  logic, 40 lines, low risk
  - `apps/mobile/src/runtime/connection/runtime-preferences.tsx`: 256, 260, 277, 281, 297, 301, 325,
    329, 341, 345, 358, 362, 382, 386, 424, 428, 460, 464, 478, 482, 497, 499, 511, 515, 527, 531,
    543, 547, 584, 588, 600, 604, 619, 623, 664, 668, 719, 723, 744, 748, 755, 759, 807, 811, 876,
    880, 894, 898, 911, 915
  - Check: pnpm check:mobile-copy and tsc for apps/mobile

- **Native browser calls stopLoading and getTab have no JavaScript caller** (022-1): Unused code, 39
  lines, low risk
  - `apps/mobile/modules/dovo-webkit-browser/index.ts`: 134-135
  - `apps/mobile/modules/dovo-webkit-browser/ios/DovoWebKitBrowserModule.swift`: 127-136
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/DovoWebKitBrowserModule.kt`:
    279-289
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    150-154
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidWebKitBridge.kt`:
    38, 376-381
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    55-58
  - Check: AndroidBrowserEngineTest.kt plus the Kotlin compile in check-mobile.yml; mobile typecheck

- **DovoProjectEntity and its query belong to no intent** (023-2): Unused code, 38 lines, low risk
  - `apps/mobile/plugins/DovoAppShortcuts.swift`: 272-275, 278, 282, 316-347
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs)

- **Six functions build a dovo:// URL with the same URLComponents steps** (023-16): Repeated logic,
  37 lines, low risk
  - `apps/mobile/plugins/DovoAppShortcuts.swift`: 24-102
  - Keep: `apps/mobile/plugins/DovoAppShortcuts.swift:30`
  - Check: with-app-shortcuts.test.ts, native-intent.test.ts and the iOS compile in check-mobile.yml
    (scripts/ci/mobile-native-smoke.mjs)

- **The hidden-model check is spelled out seven times in the harness model picker** (026-6):
  Repeated logic, 33 lines, low risk, **recheck: the code changed**
  - `apps/mobile/src/agents/harness-model-picker.tsx`: 499-510 (old), 695-697 (old), 717-721 (old),
    803-811 (old), 813-818 (old), 829-836 (old), 877-887 (old)
  - Check: scripts/check-mobile-models-browser.mjs and scripts/check-harness-row-browser.mjs render
    the picker

- **bridgeSavedPromptsToSnippets has no caller, not even a test** (031-1): Unused code, 33 lines,
  low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 512-544
  - Check: the type check of apps/mobile

- **Thread list builds six section blocks with the same code and other names** (041-6): Repeated
  logic, 31 lines, low risk
  - `apps/mobile/src/screens/tasks.tsx`: 389-396, 400-412, 426-433, 443-450, 456-463
  - Keep: `apps/mobile/src/screens/tasks.tsx:389`
  - Check: test:mobile-task-list-rendering:browser renders these headers, collapse and order.

- **Ten keyboard settings handlers use useCallback that nothing reads by identity** (039-2):
  Needless React, 30 lines, low risk
  - `apps/mobile/src/screens/keyboard-settings.tsx`: 119-120, 125-126, 128-129, 136-137, 139-140,
    145-146, 148-149, 174-175, 177-178, 187-188, 190-191, 254-255, 257-258, 264-265, 267-268,
    307-308, 310-311, 342-343, 387-388, 393-394
  - Check: tsc; no test renders this screen.

- **GIF search still parses the Tenor response format on iOS** (023-6): Old support nobody needs, 28
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 988-1015
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs), then one GIF
    search for each provider on a device

- **Browser screen has its own copy of the thread picker from the thread panel** (029-4): Repeated
  logic, 28 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 3630-3664
  - Keep: `apps/mobile/src/browser/browser-thread-panel.tsx:20`
  - Check: tsc for apps/mobile and pnpm exec vp test apps/mobile/src/browser/browser-parity.test.ts;
    no test opens the draft picker, so try it once

- **In-app notices compare input lists again because sameTaskSurfaces ignores their IDs** (031-12):
  Repeated logic, 28 lines, low risk
  - `apps/mobile/src/notifications/in-app-input.tsx`: 19, 46-76, 84
  - Keep: `apps/mobile/src/runtime/connection/task-surfaces.ts:44`
  - Check: task-surfaces.test.ts covers task fields only; add a case for a replaced request ID

- **Mobile overview-state tests replay two rules that the protocol tests cover** (032-14): Repeated
  test, 28 lines, low risk
  - `apps/mobile/src/runtime/connection/overview-state.test.ts`: 203-230
  - Check: packages/protocol/src/runtime/cache/overview-state.test.ts and the mobile test at 295

- **Spotlight indexing of recent threads exists twice on iOS** (023-15): Repeated logic, 27 lines,
  low risk
  - `apps/mobile/plugins/DovoAppShortcuts.swift`: 2, 7, 293-315, 355
  - `apps/mobile/plugins/with-app-shortcuts.test.ts`: 106
  - Keep: `apps/mobile/modules/dovo-keyboard/ios/DovoKeyboardModule.swift:177`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) and
    with-app-shortcuts.test.ts

- **Share, find and desktop-site actions are written out in two browser sheets** (029-5): Repeated
  logic, 27 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 2570-2602
  - Keep: `apps/mobile/src/browser/browser-screen.tsx:2410`
  - Check: browser-parity.test.ts covers share, find and desktop site; tsc for apps/mobile

- **smoke.yaml has never matched the pairing screen** (020-1): Dead script, 26 lines, low risk
  - `apps/mobile/maestro/smoke.yaml`: 1-25
  - `package.json`: 191
  - Check: release-smoke.yaml in check-mobile.yml covers pairing, thread and send

- **Unread members in the Android browser bridge: isLoading, onPause, darkChrome, default flag**
  (022-2): Unused code, 25 lines, low risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidWebKitBridge.kt`:
    33, 47, 197, 218-219, 250, 257, 270, 451-454
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserSupport.kt`:
    128-130
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/DovoWebKitBrowserModule.kt`:
    316-318, 330, 359-362
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    32, 96
  - Check: AndroidBrowserEngineTest.kt plus the Kotlin compile in check-mobile.yml

- **GitHub connection check effect is copied between mobile and desktop** (035-6): Repeated across
  packages, 24 lines, low risk
  - `apps/mobile/src/scm/connections/github-connection-status.tsx`: 27-77
  - Keep: `packages/extension-scm/src/connections/github-connection-status.tsx:21`
  - Check: node scripts/check-github-accounts-browser.mjs (runs both components: retest, failure,
    old runtime, offline, account switch)

- **The Watch catalog is rebuilt field by field only to clear the tokens** (025-11): No effect, 23
  lines, low risk
  - `apps/mobile/plugins/watch/watchos/DovoWatchApp.swift`: 250-278
  - Check: an Xcode build with DOVO\_WATCH\_ENABLED=1; no CI job builds the Watch target

- **Fifteen catalog runtime methods repeat the same async throw** (029-20): Repeated logic, 23
  lines, low risk
  - `apps/mobile/src/catalog/disconnected-runtime.ts`: 52-57, 67-93, 102-107, 113-118
  - Check: tsc for apps/mobile (satisfies Runtime)

- **CLI profile lookup logic is copied between mobile and desktop** (035-8): Repeated across
  packages, 23 lines, low risk
  - `apps/mobile/src/scm/connections/cli-profile-picker.tsx`: 44-107
  - Keep: `packages/extension-scm/src/connections/cli-profile-picker.tsx:32`
  - Check: node scripts/check-github-accounts-browser.mjs selects a detected profile in both forms

- **The same bordered card style object is written five times in the briefs screen** (039-5):
  Repeated logic, 23 lines, low risk
  - `apps/mobile/src/screens/briefs.tsx`: 305-311, 343-349, 360-366, 411-417, 439-445
  - Keep: `apps/mobile/src/screens/briefs.tsx:305`
  - Check: tsc; the rendered styles are the same.

- **secondaryLanguage is stored by three platforms and read by none** (021-1): Unused code, 22
  lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    175, 202-203, 212, 241
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 136, 162, 243, 189, 214
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3812
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 67, 211, 262-267, 289
  - `apps/mobile/src/keyboard/keyboard-store.test.ts`: 119
  - `apps/mobile/src/screens/keyboard-settings.tsx`: 133
  - Check: pnpm exec vp test apps/mobile/src/keyboard and the mobile typecheck; the Swift and Kotlin
    lines are covered only by a native build

- **Fallback list of five emoji for a file that is always in the module** (021-14): Impossible case,
  21 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    3353-3372
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    524-525
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **Props onStop, onDictate and recommended are never passed** (042-14): Unused option, 21 lines,
  low risk
  - `apps/mobile/src/tasks/competitive-mobile-ui.tsx`: 41, 44, 46, 64-71, 84, 90, 104-107, 123-127
  - Check: pnpm --filter @dovo/mobile typecheck

- **Watch state and decoded fields that nothing reads** (025-12): Unused code, 20 lines, low risk
  - `apps/mobile/plugins/watch/watchos/DovoWatchApp.swift`: 53, 77, 79, 100, 107, 125, 140, 231,
    472, 513, 549, 855, 867
  - `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift`: 42, 47, 66, 68, 76, 205, 214
  - Check: the iOS compile in check-mobile.yml (it compiles DovoWatchBridge.swift into the app) for
    the bridge, and an Xcode build with DOVO\_WATCH\_ENABLED=1; no CI job builds the Watch target

- **ACP inspect and session requests are repeated in full in one component** (026-8): Repeated
  logic, 20 lines, low risk
  - `apps/mobile/src/agents/acp-registry.tsx`: 439-444, 484-489, 515-520, 652-657, 698-703, 723-728
  - Keep: `apps/mobile/src/agents/acp-registry.tsx:410`
  - Check: tsc for apps/mobile; no test covers the mobile ACP sign-in or session list

- **Profile capability has mode and engine fields that only its test reads** (028-4): Unused code,
  20 lines, low risk
  - `apps/mobile/src/browser/browser-profiles-support.ts`: 33-34, 57, 62, 71-72, 101-102
  - `apps/mobile/src/browser/browser-screen.tsx`: 206
  - `apps/mobile/src/browser/android-browser-profiles.test.ts`: 35, 38-39, 61, 64-65, 89, 92-93,
    100, 103
  - Check: tsc for apps/mobile; android-browser-profiles.test.ts

- **upsertSnippet can update a snippet, but every product caller creates a new ID** (031-4): Unused
  code, 20 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 485-496
  - `apps/mobile/src/keyboard/keyboard-store.test.ts`: 82-90
  - Check: apps/mobile/src/keyboard/keyboard-store.test.ts

- **Provider retypes three request signatures that Runtime already declares** (033-2): Redundant
  type, 20 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 149-156, 160-174
  - Keep: `apps/mobile/src/runtime/connection/context.ts:34`
  - Check: tsc for apps/mobile

- **Native socket event shape is written three times in one test** (033-22): Redundant type, 20
  lines, low risk
  - `apps/mobile/src/runtime/connection/peer-socket-buffer.test.ts`: 9-20, 27-38, 56-67
  - Check: pnpm exec vp test apps/mobile/src/runtime/connection/peer-socket-buffer.test.ts

- **Project icon settings draws its own fallback icon instead of using ProjectIcon** (035-12):
  Repeated logic, 20 lines, low risk
  - `apps/mobile/src/scm/connections/project-icon-settings.tsx`: 7-9, 80, 115-132
  - Keep: `apps/mobile/src/scm/connections/project-icon.tsx:6`
  - Check: node scripts/check-project-presentation-browser.mjs renders the mobile settings with an
    icon; no test covers the initials

- **Task list view state keeps sort and filter values that no screen reads** (041-4): Unused code,
  20 lines, low risk
  - `apps/mobile/src/screens/tasks.tsx`: 1026
  - `apps/mobile/src/tasks/list/task-list-view.tsx`: 2, 6, 18, 20, 34, 36, 38-47
  - `apps/mobile/src/screens/general.tsx`: 22, 381, 397
  - Check: tsc; test:mobile-task-list-rendering:browser and test:mobile-settings-layout:browser
    render both writers.

- **Usage hubs, storage and spend limit select the same hosts three times** (041-10): Repeated
  logic, 20 lines, low risk
  - `apps/mobile/src/screens/usage-hubs.tsx`: 23-36
  - `apps/mobile/src/screens/usage-storage.tsx`: 20-34
  - Keep: `apps/mobile/src/screens/usage-spend-limit.tsx:23`
  - Check: test:usage-overview:browser runs check-mobile-usage-browser.mjs, which renders the hub,
    storage and limit sections.

- **rebuildKeyGrid repeats the add-row steps for each layer and counts unread row indexes** (020-6):
  Repeated logic, 19 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    244, 1803-1845, 1863
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **Three quick-thread pickers repeat the Done button and header** (025-18): Repeated logic, 18
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 5876-5887, 6046-6057, 6140-6151
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:5876`
  - Check: the iOS compile in check-mobile.yml (it compiles the keyboard extension), then open the
    three pickers

- **Share result carries a url, a cause and a dismissed state that nobody reads** (028-9): Unused
  code, 18 lines, low risk
  - `apps/mobile/src/browser/browser-page-tools.ts`: 142-145, 162-166
  - `apps/mobile/src/browser/browser-page-tools.test.ts`: 172-183
  - Check: browser-page-tools.test.ts:158-214

- **Browser screen writes the device sync key request twice** (029-6): Repeated logic, 18 lines, low
  risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 2872-2885, 2910-2920
  - Keep: `apps/mobile/src/browser/browser-bookmark-sync.tsx:105`
  - Check: tsc for apps/mobile

- **Fallback harnesses in sections 3 and 4 can never be used** (031-6): Impossible case, 18 lines,
  low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 786-797, 825-836
  - Check: apps/mobile/src/keyboard/keyboard-store.test.ts

- **iOS Codable fields that nothing reads, and an unused import** (023-3): Unused code, 17 lines,
  low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardRuntimeClient.swift`: 66, 79, 95
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 126, 130-131, 273, 275, 885, 962,
    1022
  - `apps/mobile/plugins/DovoAppShortcuts.swift`: 5, 277, 279-280, 285-286
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) or
    apps/mobile/scripts/check-keyboard-swift.sh (run by hand, no script or workflow names it)

- **The "computer just answered" overview patch is written four times** (033-11): Repeated logic, 17
  lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 827-834, 1287-1294, 1469-1475, 1898-1905
  - Check: tsc for apps/mobile

- **Mobile branch picker rebuilds the busy and error handling of useAction** (035-14): Repeated
  logic, 17 lines, low risk
  - `apps/mobile/src/scm/connections/branch-picker.tsx`: 3, 32-39, 59-73
  - Keep: `apps/mobile/src/ui/controls/use-action.ts:12`
  - Check: tsc for apps/mobile; no test covers this picker

- **Four screens repeat the same density picker with another label** (041-9): Repeated logic, 17
  lines, low risk
  - `apps/mobile/src/screens/tasks.tsx`: 1040-1052
  - `apps/mobile/src/workspace/workspace-overview.tsx`: 647-659
  - `apps/mobile/src/browser/browser-screen.tsx`: 3005-3017
  - `apps/mobile/src/screens/appearance.tsx`: 265-277
  - Keep: `apps/mobile/src/screens/appearance.tsx:265`
  - Check: tsc. I found no browser check that opens one of these pickers.

- **Computer, project and model pickers repeat the same option row** (021-11): Repeated logic, 16
  lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    3115-3128, 3135-3146, 3151-3162
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:3115`
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **Five blocked overlay states repeat the same notice, link and embed code** (024-17): Repeated
  logic, 16 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 5110-5118, 5347-5355,
    5360-5368, 5594-5604, 5609-5619
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **answerQuestion repeats sendJSON and the machine lookup of respondToApproval** (025-14): Repeated
  logic, 16 lines, low risk
  - `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift`: 325-351, 359-367
  - Keep: `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:376`
  - Check: the iOS compile in check-mobile.yml (it compiles DovoWatchBridge.swift into the app),
    then one quick reply from the Watch

- **Mobile keeps its own copy of the permission policy issue, message and names** (026-1): Repeated
  across packages, 16 lines, low risk
  - `apps/mobile/src/agents/permission-policy.ts`: 1-11
  - `apps/mobile/src/agents/permission-policy-controls.tsx`: 13-14, 23-33
  - Keep: `packages/studio-ui/src/permission-policy-fields.tsx:19`
  - Check: apps/mobile/src/agents/permission-policy.test.ts (moves with the function);
    test:permission-policy:browser

- **useModelCatalog repeats the scope, store, restore effect and name of useCachedModelCatalog**
  (026-7): Repeated logic, 16 lines, low risk
  - `apps/mobile/src/agents/use-model-catalog.ts`: 91-94, 96-110
  - Keep: `apps/mobile/src/agents/use-model-catalog.ts:50`
  - Check: scripts/check-model-catalog-cache-browser.mjs runs useModelCatalog through reload, scope
    change and refresh

- **RunAudit stale-response tracking repeats its key and the action lock** (030-10): Needless React,
  16 lines, low risk
  - `apps/mobile/src/jobs/run-audit.tsx`: 28-39, 42, 46-49, 53
  - Check: node scripts/check-bot-run-audit-browser.mjs tests a late reply after a computer switch

- **hapticFeedback is stored beside hapticStrength on three platforms** (023-7): Old support nobody
  needs, 15 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 149, 175, 256-259
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    188, 225
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 80, 224, 270, 276-278, 302
  - `apps/mobile/src/screens/keyboard-settings.tsx`: 544
  - `apps/mobile/src/keyboard/keyboard-store.test.ts`: 130
  - Check: keyboard-store.test.ts, mobile typecheck, the iOS compile in check-mobile.yml
    (scripts/ci/mobile-native-smoke.mjs) and the Android release build in the same workflow

- **GIPHY and KLIPY parsing repeat the block that adds a GIF** (023-19): Repeated logic, 15 lines,
  low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 972-983, 1037-1048
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift:1037`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs), then one GIF
    search for each provider on a device

- **Rank maps have the same builder twice, and the dev word set copies the map keys** (023-21):
  Repeated logic, 15 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 1558-1559, 1740-1758
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift:1740`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); keep the rank
    comparison

- **Three loops score core words by rank with the same body** (023-22): Repeated logic, 15 lines,
  low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 693-715
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift:693`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); keep the
    784-call comparison

- **Five field policy flags carry only two facts** (024-6): Unused option, 15 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 62-66, 74-78, 100-102, 134-138
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Browser draft test repeats draft storage cases for seeding and separate threads** (028-16):
  Repeated test, 15 lines, low risk
  - `apps/mobile/src/browser/browser-draft.test.ts`: 39-53
  - Keep: `apps/mobile/src/tasks/draft/storage.test.ts:267`
  - Check: apps/mobile/src/tasks/draft/storage.test.ts and the two remaining tests

- **lastSyncedAt is written on every clipboard sync and never shown or read** (021-2): Unused code,
  14 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardClient.kt`:
    345
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    498, 617, 638
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 80, 97, 823
  - `apps/mobile/src/keyboard/keyboard-native.ts`: 63, 228-231
  - `apps/mobile/src/keyboard/keyboard-clipboard-sync.ts`: 112, 245
  - Check: pnpm exec vp test apps/mobile/src/keyboard and the mobile typecheck; native lines only by
    a native build

- **GIF search still parses the Tenor response format** (021-4): Old support nobody needs, 14 lines,
  low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardClient.kt`:
    127-140
  - Check: no test covers this

- **hasCommonPrefixCompletion repeats the same prefix test in three loops** (023-23): Repeated
  logic, 14 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 809-826
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift:809`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); keep the
    784-call comparison

- **Corrupt-recovery counter and its getter have no reader** (032-1): Unused code, 14 lines, low
  risk
  - `apps/mobile/src/runtime/connection/mutation-storage.ts`: 15-19, 88-92, 97, 105, 109, 113-114
  - Check: tsc on apps/mobile; mutation-storage.test.ts reads recoveries. No test covers the
    counter.

- **Five brief mutations repeat the same busy, try, catch and finally block** (039-4): Repeated
  logic, 14 lines, low risk
  - `apps/mobile/src/screens/briefs.tsx`: 100-101, 117-121, 129-130, 139-143, 148-149, 162-166,
    175-176, 184-188, 193-194, 201-205
  - Keep: `packages/extension-tasks/src/briefs/brief-pane.tsx:311`
  - Check: tsc. test:briefs:browser covers only the desktop pane.

- **The add-dashboard state and handler of the marketplace is copied in both apps** (039-6):
  Repeated across packages, 14 lines, low risk
  - `apps/mobile/src/screens/extension-marketplace.tsx`: 46-47, 156-173
  - `packages/extension-tasks/src/studio-extensions/marketplace.tsx`: 49-50, 165-182
  - Keep: `apps/mobile/src/screens/extension-marketplace.tsx:156`
  - Check: tsc. No test renders the add-dashboard step on either platform.

- **Kotlin browser test fake records events and profiles that no test reads** (022-17): Unused code,
  13 lines, low risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    35, 52, 60, 64, 69, 73, 82, 87, 92, 109, 124-126, 118
  - Check: AndroidBrowserEngineTest.kt

- **Unread result fields and isKnownLocalWord in the iOS prediction engine** (023-4): Unused code,
  13 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 56, 58, 792, 794, 798-806
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) or
    apps/mobile/scripts/check-keyboard-swift.sh (run by hand, no script or workflow names it)

- **Typo guesses from two sources are deduplicated by two equal loops** (023-24): Repeated logic, 13
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 761-776
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift:763`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); keep the
    784-call comparison

- **Mobile section hooks still read the combined detail cache from before 3e9e2d5e2** (037-1): Old
  support nobody needs, 13 lines, low risk
  - `apps/mobile/src/scm/work/use-issue-discussion.ts`: 32, 112-113, 115-118
  - `apps/mobile/src/scm/work/use-pipeline-sections.ts`: 34, 206-207, 209-212, 216
  - Check: tsc for apps/mobile; check-pull-pipelines-browser.mjs (test:pull-workspace:browser) and
    check-jira-network-browser.mjs (test:integration-scopes:browser) cover the per-section cache. No
    test covers the fallback key.

- **Fields that are written but never read in the Android keyboard** (020-5): Unused code, 12 lines,
  low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    69, 247, 379-380, 485, 698, 1485, 1496, 1601-1602, 1643, 1735
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **Second settle-once flags and list clears in the browser engines** (022-7): No effect, 12 lines,
  low risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/DovoWebKitBrowserModule.kt`:
    158, 160-161, 163, 167-168, 171
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    512, 515, 519, 293
  - `apps/mobile/modules/dovo-webkit-browser/ios/BrowserEngine.swift`: 86
  - Check: AndroidBrowserEngineTest.kt plus the Kotlin compile in check-mobile.yml

- **setupTopBar embeds a microphone web view that cannot exist yet** (024-3): Impossible case, 12
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3057-3068
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **App shortcut tests check that Swift and Kotlin sources contain type names** (025-10): Test
  checks the wrong thing, 12 lines, low risk
  - `apps/mobile/plugins/with-app-shortcuts.test.ts`: 81, 91-92, 106, 235-237, 265-270
  - Check: with-app-shortcuts.test.ts

- **makeSlice test overrides that no test passes** (030-6): Unused code, 12 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-bridge.test.ts`: 13-20, 45-50
  - Check: apps/mobile/src/keyboard/keyboard-bridge.test.ts

- **Unmount effects that only stop setState after unmount** (030-11): Needless React, 12 lines, low
  risk
  - `apps/mobile/src/jobs/dry-run.tsx`: 64-69
  - `apps/mobile/src/jobs/routine-provenance.tsx`: 49-54
  - Check: node scripts/check-automation-dry-run-browser.mjs and node
    scripts/check-routine-provenance-browser.mjs

- **recordClipboardEntry takes source and sourceLabel, but production passes only local** (031-5):
  Unused option, 12 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 413-414, 427, 437
  - `apps/mobile/src/keyboard/keyboard-store.test.ts`: 32, 38-39, 50-51, 55, 62
  - `apps/mobile/src/keyboard/keyboard-clipboard.ts`: 25
  - Check: the type check of apps/mobile and apps/mobile/src/keyboard/keyboard-store.test.ts

- **navigate maps every tab name to itself with a nested ternary** (042-6): No effect, 12 lines, low
  risk
  - `apps/mobile/src/shell/workbench.tsx`: 655-667
  - Check: typecheck. No test covers navigate; check-mobile-tabbar-browser.mjs covers the shell only

- **Opening a thread on another computer is prepared by two identical blocks** (042-7): Repeated
  logic, 12 lines, low risk
  - `apps/mobile/src/shell/workbench.tsx`: 286-296, 626-638
  - Keep: `apps/mobile/src/shell/workbench.tsx:627`
  - Check: typecheck. No test covers the refresh guard directly

- **onGetSuggestions builds results for a request nobody sends** (020-4): Unused code, 11 lines, low
  risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    1307-1318
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **extractOtpCode repeats the match, filter and length check for four patterns** (020-8): Repeated
  logic, 11 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    1423-1444
  - Check: no test covers extractOtpCode

- **websiteTabCaptureAvailable is always false on every platform** (022-14): Unused option, 11
  lines, low risk
  - `apps/mobile/modules/dovo-webkit-browser/index.ts`: 70
  - `apps/mobile/modules/dovo-webkit-browser/ios/BrowserEngine.swift`: 98
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    313
  - `apps/mobile/src/browser/browser-screen.tsx`: 2787-2791
  - `apps/mobile/src/browser/android-browser-profiles.test.ts`: 27, 53, 81
  - `apps/mobile/src/browser/native-session.test.ts`: 8
  - Check: android-browser-profiles.test.ts and mobile typecheck

- **ACP installation response schema and dummy registry agent are declared twice** (026-5): Repeated
  across packages, 11 lines, low risk
  - `apps/mobile/src/agents/acp-registry.tsx`: 13-14, 35-46
  - Keep: `packages/extension-agents/src/acp-registry.tsx:27`
  - Check: tsc for apps/mobile and extension-agents; no test covers the registry list on mobile

- **Browser bar callers set a radius, padding and height that already apply** (028-11): No effect,
  11 lines, low risk
  - `apps/mobile/src/browser/browser-find-bar.tsx`: 54
  - `apps/mobile/src/browser/browser-navigation.tsx`: 130, 169-170, 173, 265, 291
  - `apps/mobile/src/browser/browser-screen.tsx`: 1806, 1826, 1858, 1889
  - Check: scripts/check-mobile-browser-navigation-browser.mjs measures the bar boxes

- **MCP preset labels and search rule are copied in desktop and mobile** (032-11): Repeated across
  packages, 11 lines, low risk
  - `apps/mobile/src/resources/mcp-presets.tsx`: 18-24, 42-50
  - `packages/studio-ui/src/resources/mcp-presets.tsx`: 22-28, 46-54
  - Check: packages/protocol/src/shared/mcp-presets.test.ts and tsc; no test covers the search rule

- **PR signal tone to color rule is written three times in the mobile app** (036-8): Repeated logic,
  11 lines, low risk
  - `apps/mobile/src/scm/pulls/detail/readiness.tsx`: 24-30
  - `apps/mobile/src/screens/pulls.tsx`: 153-162
  - Keep: `apps/mobile/src/scm/pulls/detail/pull-status.tsx:17`
  - Check: tsc for apps/mobile; check-pull-readiness-browser.mjs (in test:pull-workspace:browser)
    renders the mobile panel.

- **Both organize buttons repeat the same organize, then close sequence** (037-11): Repeated logic,
  11 lines, low risk
  - `apps/mobile/src/scm/review/organize-review.tsx`: 172-181, 187-196
  - Keep: `apps/mobile/src/scm/review/organize-review.tsx:172`
  - Check: tsc. test:file-review:browser covers organize in the desktop component only.

- **The retired workspace tab still has a scene, navigation, route and guards** (042-9): Unused
  code, 11 lines, low risk
  - `apps/mobile/src/shell/workbench.tsx`: 449, 467, 566-567, 709, 726
  - `apps/mobile/src/shell/route-paths.ts`: 10, 31
  - `apps/mobile/src/shell/route-paths.test.ts`: 29, 30, 32
  - Check: route-paths.test.ts for the matcher; typecheck for the Tab records. No test opens the
    three old links, so open them once on a device

- **MobilePreview and MobileCatalogProviders take palette and width, which no story sets** (006-14):
  Unused option, 10 lines, low risk
  - `apps/design-system/src/mobile-preview.tsx`: 8, 10, 14, 16
  - `apps/mobile/src/catalog/providers.tsx`: 9-15
  - Check: tsc for apps/design-system and apps/mobile

- **Three loops score core words by rank with the same body on Android** (021-19): Repeated logic,
  10 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    437-456
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt:437`
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **Native clearDraft for question answers is never called** (022-8): Unused code, 10 lines, low
  risk
  - `apps/mobile/modules/dovo-question-notifications/ios/DovoQuestionNotificationsModule.swift`:
    28-31
  - `apps/mobile/modules/dovo-question-notifications/android/src/main/java/expo/modules/dovoquestions/DovoQuestionNotificationsModule.kt`:
    50-53
  - `apps/mobile/src/notifications/answers.test.ts`: 6, 61
  - Check: apps/mobile answers.test.ts and mobile typecheck

- **selectBestAutoCorrection repeats checks that its only caller has just made** (023-10):
  Impossible case, 10 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 501-502, 504, 507-513
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:4007`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); no repository
    test covers the engine, so keep the 784-call comparison

- **KeyCapView.rowIndex is stored on every key and never read** (024-1): Unused code, 10 lines, low
  risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 348, 650, 659, 666, 679, 687,
    700, 706, 711, 730
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file; a
    missed reader is a compile error

- **Browser list() has a "tabs" kind that no caller passes** (029-11): Unused code, 10 lines, low
  risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 1620-1630
  - Check: tsc for apps/mobile

- **Reasoning levels are mapped to id and name five times** (031-7): Repeated logic, 10 lines, low
  risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 726-729, 771-774, 800-805, 839-842, 865-870
  - Keep: `apps/mobile/src/keyboard/keyboard-store.ts:726`
  - Check: apps/mobile/src/keyboard/keyboard-store.test.ts (reasoningOptions at line 412)

- **The SSH settings object of a project transfer is built twice in one component** (035-4):
  Repeated logic, 10 lines, low risk
  - `apps/mobile/src/scm/connections/project-transfer.tsx`: 334-344
  - Keep: `apps/mobile/src/scm/connections/project-transfer.tsx:219`
  - Check: node scripts/check-project-transfer-browser.mjs (asserts ssh undefined for P2P and the
    exact ssh object)

- **Two pipeline preview footer buttons differ only in label, icon, color and handler** (037-12):
  Repeated logic, 10 lines, low risk
  - `apps/mobile/src/scm/work/pipeline-preview.tsx`: 29-30, 40-99
  - Keep: `apps/mobile/src/scm/work/pipeline-preview.tsx:40`
  - Check: tsc. No check found that presses these two buttons.

- **Grouping 'status' rebuilds exactly the list that grouping 'none' returns** (041-7): Repeated
  logic, 10 lines, low risk
  - `apps/mobile/src/screens/tasks.tsx`: 518-525, 554-559
  - Keep: `apps/mobile/src/screens/tasks.tsx:505`
  - Check: test:mobile-task-list-rendering:browser switches between the groupings.

- **allowAutoCap repeats capMode != NONE** (020-9): Impossible case, 9 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    254, 268, 335, 2436-2442
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **One-time-code button styling exists twice in updateTopBarLeftContent** (024-9): Repeated logic,
  9 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 4300-4312
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:4235`
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Watch test only searches Swift source text for declarations** (025-9): Test checks the wrong
  thing, 9 lines, low risk
  - `apps/mobile/plugins/with-watch-app.test.ts`: 233, 235-242
  - Check: with-watch-app.test.ts

- **The default API text generator object is written out on mobile and desktop** (026-4): Repeated
  across packages, 9 lines, low risk
  - `apps/mobile/src/agents/title-settings.tsx`: 157-168
  - Keep: `packages/extension-agents/src/title-settings.tsx:208`
  - Check: scripts/check-title-settings-browser.mjs renders both screens; no check selects the
    Anthropic preset

- **Closing find in page is written out three times** (028-8): Repeated logic, 9 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 460, 671-675, 694-698
  - Keep: `apps/mobile/src/browser/browser-screen.tsx:438`
  - Check: browser-parity.test.ts opens, searches and closes find

- **RoutineOptions gets three capability props it can read itself** (030-8): Unused option, 9 lines,
  low risk
  - `apps/mobile/src/jobs/routine-options.tsx`: 18-20, 25-27
  - `apps/mobile/src/jobs/automation-editor.tsx`: 215-217
  - Check: node scripts/check-bot-learning-browser.mjs (in test:bots:browser)

- **Clipboard sync repeats the sort and cap of trimClipboardEntries** (031-9): Repeated logic, 9
  lines, low risk
  - `apps/mobile/src/keyboard/keyboard-clipboard-sync.ts`: 162-171
  - Keep: `apps/mobile/src/keyboard/keyboard-store.ts:397`
  - Check: apps/mobile/src/keyboard/keyboard-clipboard-sync.test.ts covers the order, not the cap;
    the store test covers the cap

- **sharedStateTargets repeats the connection check that overviews already applied** (033-3):
  Impossible case, 9 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 2228-2236
  - Check: pnpm test:preset-sync:browser (runs both providers); tsc for apps/mobile

- **Fields in Android keyboard data classes that nothing reads** (021-3): Unused code, 8 lines, low
  risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    125, 145, 158, 404, 447
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    48, 499
  - `apps/mobile/modules/dovo-keyboard/android/src/test/java/expo/modules/dovokeyboard/DovoPredictionEngineTest.kt`:
    41
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **hasCommonPrefixCompletion repeats the same prefix test in three loops on Android** (021-20):
  Repeated logic, 8 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    505-517
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt:505`
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **BrowserStatus.engine repeats what Platform.OS already says** (022-13): Unused option, 8 lines,
  low risk
  - `apps/mobile/modules/dovo-webkit-browser/index.ts`: 53-54, 59-60
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    310
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    161
  - `apps/mobile/src/browser/android-browser-profiles.test.ts`: 24, 50
  - Check: android-browser-profiles.test.ts and mobile typecheck

- **iOS keyboard module handles UTF-8 encoding failures and a missing access group** (022-19):
  Impossible case, 8 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/ios/DovoKeyboardModule.swift`: 15, 18, 203-205, 266-268
  - Check: Swift compile only; the simulator harness is run by hand

- **Touch grid keeps backspaceKey, showNumberRow and ActiveTouch.id but never reads them** (024-2):
  Unused code, 8 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 478, 1121, 521, 594, 672, 693,
    527, 581
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file; a
    missed reader is a compile error

- **AgentEditor recomputes dirty in close and writes the save-disabled rule twice** (026-9):
  Repeated logic, 8 lines, low risk
  - `apps/mobile/src/agents/agent-editor.tsx`: 61-64, 330-335, 347-353
  - Keep: `apps/mobile/src/agents/agent-editor.tsx:55`
  - Check: scripts/check-scoped-agents-browser.mjs edits, saves and closes the mobile editor

- **mobileModelCatalogKey only returns the key of mobileModelCatalogScope** (026-11): Pass-through
  layer, 8 lines, low risk
  - `apps/mobile/src/agents/model-catalog-cache.ts`: 21-28
  - Keep: `apps/mobile/src/agents/model-catalog-cache.ts:14`
  - Check: tsc for apps/mobile

- **autoCapitalize="none" repeats the default of the mobile Field** (026-14): No effect, 8 lines,
  low risk
  - `apps/mobile/src/agents/secret-environment-editor.tsx`: 69, 88, 113, 121, 129, 138, 164
  - `apps/mobile/src/agents/acp-registry.tsx`: 590
  - Keep: `apps/mobile/src/ui/controls/field.tsx:203`
  - Check: no test covers this

- **dispatchFind has an expectReply flag that always equals "not clear"** (028-7): Unused option, 8
  lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 368, 417-424
  - Check: android-browser-profiles.test.ts and browser-parity.test.ts drive find, step and clear

- **Catalog task 2 repeats the default user message to add one reply** (029-21): Repeated logic, 8
  lines, low risk
  - `apps/mobile/src/catalog/screens-runtime.tsx`: 98-115
  - Keep: `apps/mobile/src/catalog/screens-runtime.tsx:90`
  - Check: the decoder throws at story load if the shape is wrong; tsc for apps/mobile

- **Keyboard status fields supported and active are never read** (030-3): Unused code, 8 lines, low
  risk
  - `apps/mobile/src/keyboard/keyboard-native.ts`: 17, 20, 30, 107, 116, 119, 124
  - `apps/mobile/src/screens/keyboard-settings.tsx`: 61
  - Check: the type check of apps/mobile

- **Mobile copies the visible routine option rules** (030-18): Repeated across packages, 8 lines,
  low risk
  - `apps/mobile/src/jobs/routine-options.tsx`: 58-77
  - Keep: `packages/extension-jobs/src/routine-options.tsx:64`
  - Check: node scripts/check-bot-learning-browser.mjs covers jsonPointer on both; no test covers
    the other six rules

- **Cache and saved-action failure bookkeeping is repeated eleven times in the provider** (033-7):
  Repeated logic, 8 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 582-584, 615-617, 629-631, 642-644, 653-655,
    667-669, 1207-1213, 1217-1218, 1371-1379, 1686-1688, 1706-1708, 1712-1714
  - Check: scripts/check-mobile-registry-recovery-browser.mjs covers restore and retry; tsc for
    apps/mobile

- **Section in the computer preferences only forwards to SettingsGroup** (033-18): Pass-through
  layer, 8 lines, low risk
  - `apps/mobile/src/runtime/connection/runtime-preferences.tsx`: 991-998
  - Check: tsc for apps/mobile

- **Save handlers check again what the Save button already guarantees** (033-19): Impossible case, 8
  lines, low risk
  - `apps/mobile/src/runtime/connection/runtime-preferences.tsx`: 160-164, 1018-1020
  - Check: tsc for apps/mobile; no test covers these buttons

- **Four copies of the pipeline tone to color map in the mobile app** (036-7): Repeated logic, 8
  lines, low risk
  - `apps/mobile/src/scm/pulls/detail/pipeline-details.tsx`: 43-49, 447-453
  - `apps/mobile/src/scm/pulls/detail/pipeline-step-progress.tsx`: 32-38
  - `apps/mobile/src/tasks/detail/task-pipeline-progress.tsx`: 97-103
  - Keep: `apps/mobile/src/scm/pulls/detail/pipeline-step-progress.tsx:32`
  - Check: tsc for apps/mobile; test:task-waiting:browser and check-pull-pipelines-browser.mjs (in
    test:pull-workspace:browser) bundle these files. No test asserts the colors.

- **Five copies of the word-suggestion reset** (020-7): Repeated logic, 7 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    1215-1217, 1366-1369, 1387-1390, 1402-1405, 2349-2352
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **formatIsoMs repeats the date format of nowIso** (021-7): Repeated logic, 7 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardClient.kt`:
    247-252, 17
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt:97`
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **Typo guesses from two sources are deduplicated by two equal loops on Android** (021-21):
  Repeated logic, 7 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    478-485
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt:480`
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **Quick AI prompt label text and color are computed in three places** (024-10): Repeated logic, 7
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3478-3483, 3538-3546, 5374,
    5376
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Word and sentence capitalization cases repeat the same shift update** (024-12): Repeated logic,
  7 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3838-3846
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:3847`
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **math-entry.fixture.tsx is an app entry that nothing builds** (029-3): Dead script, 7 lines, low
  risk
  - `apps/mobile/src/catalog/math-entry.fixture.tsx`: 1-7
  - Check: no test covers this; nothing builds it

- **Native browser provider tracks "mounted" although its generation check already covers it**
  (029-17): Needless React, 7 lines, low risk
  - `apps/mobile/src/browser/native-browser.tsx`: 45, 47-52
  - Check: browser-parity.test.ts mounts the provider; no test covers a failed stop

- **keyboard-bridge re-exports that no file imports** (030-1): Unused code, 7 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-bridge.ts`: 36-42
  - Check: the type check of apps/mobile

- **Mobile rebuilds the default automation node from the protocol** (030-21): Repeated across
  packages, 7 lines, low risk
  - `apps/mobile/src/jobs/linear-flow.ts`: 2-3, 50-80
  - Keep: `packages/protocol/src/automation/starter.ts:10`
  - Check: apps/mobile/src/jobs/linear-flow.test.ts covers order and edits, not the default fields

- **Stopping every warm sync is written twice, once as an unmount effect** (033-8): Repeated logic,
  7 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 1820-1827, 1829-1834
  - Check: tsc for apps/mobile; no test covers unmount

- **Storage error sources are listed as a union and again as the priority array** (033-17):
  Redundant type, 7 lines, low risk
  - `apps/mobile/src/runtime/connection/storage-errors.ts`: 1-8
  - Check: tsc for apps/mobile and storage-errors.test.ts

- **Artifact commit label is built twice in one component** (036-9): Repeated logic, 7 lines, low
  risk
  - `apps/mobile/src/scm/pulls/detail/pull-artifacts.tsx`: 125-134, 198, 220-224
  - Keep: `apps/mobile/src/scm/pulls/detail/pull-artifacts.tsx:129`
  - Check: tsc for apps/mobile. No test covers the labels; the browser checks stub
    MobilePullArtifacts.

- **Connecting the clipboard to a sync computer is written twice** (039-3): Repeated logic, 7 lines,
  low risk
  - `apps/mobile/src/screens/keyboard-settings.tsx`: 222-245, 279-298
  - Keep: `apps/mobile/src/screens/keyboard-settings.tsx:222`
  - Check: tsc. keyboard-clipboard-sync tests cover the two calls inside, not this screen.

- **Mobile and desktop repeat the manifest support checks before staging** (041-17): Repeated across
  packages, 7 lines, low risk
  - `apps/mobile/src/screens/studio-extensions.tsx`: 108-125
  - Keep: `packages/extension-tasks/src/studio-extensions/view.tsx:131`
  - Check: No test covers these refusals on either platform. The runtime decodes the manifest again;
    tsc covers the types.

- **Quick Open computes agentLabel and quickAiSupportedComputers that nothing reads** (042-2):
  Unused code, 7 lines, low risk
  - `apps/mobile/src/shell/quick-open-items.ts`: 34, 81, 203, 242-244
  - `apps/mobile/src/shell/quick-open-items.test.ts`: 192
  - Check: pnpm --filter @dovo/mobile typecheck; quick-open-items.test.ts:186

- **SharedFile and SharedHandoff restate the schemas in shared-files.ts** (042-11): Redundant type,
  7 lines, low risk
  - `apps/mobile/src/shell/shared-inbox.ts`: 1, 5-13
  - `apps/mobile/src/shell/shared-files.ts`: 13
  - Keep: `apps/mobile/src/shell/shared-files.ts:21`
  - Check: pnpm --filter @dovo/mobile typecheck; shared-inbox.test.ts; shared-files.test.ts

- **Mobile Babel config names the preset that Expo already uses by default** (019-3): No effect, 6
  lines, low risk
  - `apps/mobile/babel.config.cts`: 1-4
  - `fallow.toml`: 151
  - `apps/mobile/tsconfig.json`: 11
  - Check: pnpm test:mobile-metro-modules and scripts/check-mobile-metro-modules.mjs in check.yml
    bundle the app with Metro

- **Mode switch handles a title other than ABC or 123** (024-5): Impossible case, 6 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3200-3206
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Thread scope chip repeats the Without a project branch** (024-18): Repeated logic, 6 lines, low
  risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 5682, 5690-5694
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:5696`
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Copy phase destination is patched by hand because of a wrong folder type** (025-7): Reinvented
  library code, 6 lines, low risk
  - `apps/mobile/plugins/with-watch-app.ts`: 152-157
  - Check: with-watch-app.test.ts, which checks the Watch path in the output

- **Title settings pass disable conditions and a saved reset that already hold** (026-13): No
  effect, 6 lines, low risk
  - `apps/mobile/src/agents/title-settings.tsx`: 428-431, 435-437
  - Check: scripts/check-title-settings-browser.mjs

- **Three platform messages are built twice, once per return branch** (028-5): Repeated logic, 6
  lines, low risk
  - `apps/mobile/src/browser/browser-profiles-support.ts`: 108-117
  - Keep: `apps/mobile/src/browser/browser-profiles-support.ts:82`
  - Check: android-browser-profiles.test.ts:69 checks the Android text; tsc for the rest

- **Share payload has a branch for a platform other than iOS and Android** (028-10): Impossible
  case, 6 lines, low risk
  - `apps/mobile/src/browser/browser-page-tools.ts`: 129, 135-139
  - Check: browser-page-tools.test.ts:132-156

- **Desktop-site props return keys set to undefined, and the test repeats them** (028-13): No
  effect, 6 lines, low risk
  - `apps/mobile/src/browser/browser-page-tools.ts`: 191, 195
  - `apps/mobile/src/browser/browser-page-tools.test.ts`: 219, 223, 226, 230
  - Check: browser-page-tools.test.ts:216-233

- **History range picker lists the allowed hours again to check the value** (029-8): Repeated logic,
  6 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 3547-3554
  - Keep: `apps/mobile/src/browser/browser-state.ts:328`
  - Check: tsc for apps/mobile (the setter takes only the union type)

- **enableClipboardSharing passphrase and retentionDays options are never set** (030-7): Unused
  option, 6 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-clipboard-sync.ts`: 83-84, 87-98
  - Check: apps/mobile/src/keyboard/keyboard-clipboard-sync.test.ts covers the path that stays

- **Mobile and desktop repeat the order of run hold labels** (030-23): Repeated across packages, 6
  lines, low risk
  - `apps/mobile/src/jobs/automation-summary.ts`: 26-37
  - Keep: `packages/extension-jobs/src/run-progress.ts:18`
  - Check: apps/mobile/src/jobs/automation-summary.test.ts and
    packages/extension-jobs/src/run-progress.test.ts

- **Route learning pass over connected computers is written in both providers** (033-6): Repeated
  across packages, 6 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 728-745
  - Keep: `packages/studio-core/src/workspace/provider.tsx:566`
  - Check: typecheck of both apps; the protocol route tests cover learnRuntimeRoutes, not this loop

- **selectRuntimeEffect wraps one already wrapped effect in a generator** (033-13): No effect, 6
  lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 1332-1346
  - Check: tsc for apps/mobile

- **Choosing an icon image repeats the upload request that save already sends** (035-13): Repeated
  logic, 6 lines, low risk
  - `apps/mobile/src/scm/connections/project-icon-settings.tsx`: 69-78
  - Keep: `apps/mobile/src/scm/connections/project-icon-settings.tsx:50`
  - Check: node scripts/check-project-presentation-browser.mjs covers save; the picker is a stub
    that always cancels, so no test covers choose

- **Fragments around a single child in the merge explanation** (037-13): No effect, 6 lines, low
  risk
  - `apps/mobile/src/scm/pulls/list/pull-actions.tsx`: 367, 373, 375, 381, 383, 389
  - Check: tsc; the rendered output is the same.

- **Two mobile usage screens spell out provider names that studio-core already has** (041-18):
  Repeated across packages, 6 lines, low risk
  - `apps/mobile/src/screens/usage.tsx`: 476-480
  - `apps/mobile/src/screens/usage-pool.tsx`: 41-45
  - Keep: `packages/studio-core/src/providers.ts:2`
  - Check: tsc; test:usage-overview:browser shows the account names.

- **GIF tab repeats openDeepLink inline** (021-10): Repeated logic, 5 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    3691-3696
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:2487`
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **Emoji search text with cursor or placeholder is built twice** (021-12): Repeated logic, 5 lines,
  low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    3301-3306, 3465, 3467-3471
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:3465`
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **buildWordSuggestions runs the same autocorrect search a second time** (021-16): No effect, 5
  lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    363-368, 383-390
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **matchCase tests for all capitals in two places** (021-17): No effect, 5 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    723-731
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **PROCESS\_TEXT activities check for Android 6 although the minimum is Android 7** (022-11): Old
  support nobody needs, 5 lines, low risk
  - `apps/mobile/modules/dovo-share-inbox/android/src/main/java/expo/modules/dovoshareinbox/DovoProcessTextActivities.kt`:
    6, 13-15, 39-41
  - Check: Kotlin compile in check-mobile.yml; no unit test loads this class

- **KeyboardPredictionEngine accepts initial user data that nobody passes** (023-8): Unused option,
  5 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 74-78
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) or
    apps/mobile/scripts/check-keyboard-swift.sh (run by hand, no script or workflow names it)

- **KeyboardLocalSpeechTranscriber comment describes work that this file does not do** (023-25):
  Comment about an edit, 5 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardTranscriber.swift`: 5-11
  - Check: none needed, comment only

- **Both toggleOverlay branches reset the same four fields** (024-14): Repeated logic, 5 lines, low
  risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 4416-4427
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Three typing handlers contain the same block that clears the armed mic hint** (024-15): Repeated
  logic, 5 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3491-3495, 3558-3562, 3680-3684
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Branch for a KLIPY key that is already in the freshly copied plist** (025-5): Impossible case, 5
  lines, low risk
  - `apps/mobile/plugins/with-keyboard-extension.ts`: 259-267
  - Check: with-keyboard-extension.test.ts

- **loadMobileModelCatalog has refresh and cachedRequest parameters that no caller uses** (026-10):
  Unused option, 5 lines, low risk
  - `apps/mobile/src/agents/use-model-catalog.ts`: 38, 40, 45-46
  - `apps/mobile/src/tasks/conversation/components/message-actions.tsx`: 227
  - Check: tsc for apps/mobile

- **The remote desktop page normalizes optional flags that its own host always sends** (026-18):
  Impossible case, 5 lines, low risk
  - `apps/mobile/remote-desktop/client.tsx`: 85-90
  - Check: pnpm test:remote-desktop:browser

- **Bot work selector copies the summary field by field** (028-14): No effect, 5 lines, low risk
  - `apps/mobile/src/bots/bot-work-summary.tsx`: 81-86
  - Check: tsc for apps/mobile

- **Settings example save() repeats its success branch for the saving state** (029-22): Repeated
  logic, 5 lines, low risk
  - `apps/mobile/src/catalog/settings-example.tsx`: 41-45
  - Check: tsc for apps/mobile; no test covers this

- **trimClipboardEntries splits and rejoins a list that is already sorted** (031-8): No effect, 5
  lines, low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 400-405
  - Check: apps/mobile/src/keyboard/keyboard-store.test.ts (caps at 50 entries)

- **Live Activity provider rewrites the nativeEffect helper that it imports** (031-10): Repeated
  logic, 5 lines, low risk
  - `apps/mobile/src/live-activities/provider.tsx`: 188-192
  - Keep: `apps/mobile/src/runtime/state/native-effect.ts:6`
  - Check: the type check of apps/mobile

- **Agent default write paths are listed twice** (033-10): Repeated logic, 5 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 1608-1613, 2612-2617
  - Check: no test covers the refresh after these writes; tsc for apps/mobile

- **Create on GitHub derives a folder name by hand beside suggestedProjectName** (035-18): Repeated
  logic, 5 lines, low risk
  - `apps/mobile/src/scm/connections/create-github.tsx`: 115-121
  - Keep: `apps/mobile/src/scm/connections/project-name.ts:1`
  - Check: tsc for apps/mobile; no test covers this default

- **One-use setters that only forward to setField** (036-12): Pass-through layer, 5 lines, low risk
  - `apps/mobile/src/scm/pulls/detail/line-comment.tsx`: 187-190
  - `apps/mobile/src/scm/pulls/detail/pull-detail.tsx`: 220
  - Check: tsc for apps/mobile

- **Thread selection and bulk snooze check states that no caller produces** (041-8): Impossible
  case, 5 lines, low risk
  - `apps/mobile/src/screens/tasks.tsx`: 178-181, 684
  - Check: tsc; test:mobile-task-list-rendering:browser covers selection.

- **Quick action listener has two branches with the same call** (042-10): No effect, 5 lines, low
  risk
  - `apps/mobile/src/shell/task-quick-actions.tsx`: 42-48
  - Check: typecheck. No test covers this listener

- **ModeSwitch handles a label that is never created** (020-10): Impossible case, 4 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    1624-1628
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **toggleOverlay resets the same four fields in both branches** (021-13): Repeated logic, 4 lines,
  low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    2581-2584, 2587-2590
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:2581`
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **EN\_RANK\_MAP and NL\_RANK\_MAP have the same builder body** (021-18): Repeated logic, 4 lines,
  low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    1484-1496
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt:1484`
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **DovoPredictionEngine accepts initial user data that nobody passes** (021-22): Unused option, 4
  lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoPredictionEngine.kt`:
    17-18, 53-54
  - Check: DovoPredictionEngineTest (./gradlew :dovo-keyboard:testDebugUnitTest, run by hand; no
    workflow runs it)

- **iOS ensureProfile repeats its enabled and identity checks without any suspension point**
  (022-5): Impossible case, 4 lines, low risk
  - `apps/mobile/modules/dovo-webkit-browser/ios/BrowserEngine.swift`: 126-127, 148-149
  - Check: Swift compile only; the simulator harness is run by hand

- **Kotlin find assertion reads back the constant of its own fake** (022-18): Test checks the wrong
  thing, 4 lines, low risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    340-343
  - Check: AndroidBrowserEngineTest.kt

- **BrowserStorage.remove exists only for the simulator harness** (022-21): Unused code, 4 lines,
  low risk
  - `apps/mobile/modules/dovo-webkit-browser/ios/BrowserSupport.swift`: 105-108
  - Check: simulator harness, run by hand

- **Callers repeat the autoCapitalization check that the function makes first** (024-13): Impossible
  case, 4 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3746, 3748, 4386, 4388
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Emoji search label text is computed in two places** (025-19): Repeated logic, 4 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 6682-6689
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:6373`
  - Check: the iOS compile in check-mobile.yml, then open the emoji and GIF search

- **Share sheet guards against an index that is always valid** (025-20): Impossible case, 4 lines,
  low risk
  - `apps/mobile/plugins/share-inbox/ShareIntoViewController.swift`: 35-37, 124-127
  - Check: the iOS compile in check-mobile.yml, then one share from Safari

- **Browser screen computes native availability twice and aliases one flag** (028-6): Repeated
  logic, 4 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 198-202
  - Keep: `apps/mobile/src/browser/browser-profiles-support.ts:66`
  - Check: tsc; browser-parity.test.ts and android-browser-profiles.test.ts

- **Reset action wraps resetStorage in an async function that only awaits it** (029-14): No effect,
  4 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 2026-2030
  - Check: tsc for apps/mobile

- **browserTabProjectName only reads .project from browserTabThreadContext** (029-16): Pass-through
  layer, 4 lines, low risk
  - `apps/mobile/src/browser/browser-state.ts`: 58-60
  - `apps/mobile/src/browser/browser-screen.tsx`: 129
  - Check: tsc for apps/mobile

- **defaultKeyboardConfig() has no caller** (030-2): Unused code, 4 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-native.ts`: 5, 258-260
  - Check: the type check of apps/mobile

- **recordLocalKeyboardClipboard takes a sourceLabel that no caller passes** (030-4): Unused code, 4
  lines, low risk
  - `apps/mobile/src/keyboard/keyboard-clipboard.ts`: 11-14, 26
  - Check: the type check of apps/mobile

- **accessible and hidden callbacks in the notice helpers are never passed** (031-13): Unused
  option, 4 lines, low risk
  - `apps/mobile/src/notifications/in-app-notices.ts`: 89-95, 135
  - Check: apps/mobile/src/notifications/in-app-notices.test.ts

- **ConnectionHelp has an onOpenPairing action that no caller passes** (032-5): Unused code, 4
  lines, low risk
  - `apps/mobile/src/runtime/connection/connection-help.tsx`: 4, 9, 12, 88
  - Check: tsc on apps/mobile

- **Saving and restoring the registry repeat the loop that prepares peer connections** (033-9):
  Repeated logic, 4 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 698-705, 1671-1677
  - Check: scripts/check-mobile-registry-recovery-browser.mjs; tsc for apps/mobile

- **usePullDetail on mobile has a discussionInOverview option that no caller passes** (036-3):
  Unused option, 4 lines, low risk
  - `apps/mobile/src/scm/pulls/detail/use-pull-detail.ts`: 362-366
  - Check: tsc for apps/mobile; test:mobile-pull-handoff:browser drives the tabs.

- **SavedFilterViews tests whether the theme has colors** (037-14): Impossible case, 4 lines, low
  risk
  - `apps/mobile/src/scm/saved-filter-views.tsx`: 103-111
  - Check: test:scan-follow-up:browser renders this component, and fails if the stub is not updated.

- **Device host settings check the same condition twice in one synchronous step** (039-8):
  Impossible case, 4 lines, low risk
  - `apps/mobile/src/screens/device-host-settings.tsx`: 80-82, 124-127
  - Check: test:mobile-device-hosts:browser; tsc.

- **ExperimentalBrowserScreen only reads one preference and forwards it to BrowserRoute** (039-10):
  Pass-through layer, 4 lines, low risk
  - `apps/mobile/src/screens/browser.tsx`: 14-18
  - Check: check-mobile-shared-browser-browser.mjs (test:browser-tabs:browser) loads the default
    export; tsc.

- **Four route rows check the same whole-segment rule for another tab name** (042-12): Repeated
  test, 4 lines, low risk
  - `apps/mobile/src/shell/route-paths.test.ts`: 31, 33-35
  - Check: route-paths.test.ts:24

- **Doc comments number the components after a finished feature list** (042-15): Comment about an
  edit, 4 lines, low risk
  - `apps/mobile/src/tasks/competitive-mobile-ui.tsx`: 7, 38, 78, 143
  - Check: none needed; comments only

- **Two checks clear touchedLink for UP and CANCEL** (020-12): Repeated logic, 3 lines, low risk
  - `apps/mobile/modules/dovo-composer-input/android/src/main/java/expo/modules/dovocomposerinput/DovoComposerInputModule.kt`:
    354-357
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **isClipSensitive checks the same extra twice** (021-9): No effect, 3 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    2498-2500
  - Check: no test covers this

- **captureText trims, caps and tests text that its only caller already prepared** (022-12):
  Impossible case, 3 lines, low risk
  - `apps/mobile/modules/dovo-share-inbox/android/src/main/java/expo/modules/dovoshareinbox/DovoShareInboxModule.kt`:
    26-27, 36
  - Check: Kotlin compile in check-mobile.yml; no unit test loads this class

- **JSONEncoder is built in a closure that sets nothing** (023-11): No effect, 3 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 295-298
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) or
    apps/mobile/scripts/check-keyboard-swift.sh (run by hand, no script or workflow names it)

- **matchCase tests for all capitals in two places on iOS** (023-12): No effect, 3 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 445-453
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); keep the
    784-call comparison

- **App group lookup is written out again in resolveMachineToken** (023-18): Repeated logic, 3
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 503-505
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift:309`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs)

- **Web view transparency is set again after KeyboardMicrophone.init already set it** (024-4): No
  effect, 3 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 2099-2101
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Inserting a pending dictation is spelled out in three handlers** (024-16): Repeated logic, 3
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 2175-2178, 2340-2344, 2905-2909
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **selectBestAutoCorrection takes lexiconContainsWord, which is always false** (024-20): Unused
  option, 3 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 4037
  - `apps/mobile/plugins/keyboard/ios/KeyboardPredictionEngine.swift`: 499, 505
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file; a
    missed caller is a compile error

- **Field group comments repeat the prefix of the names below them** (024-23): Comment repeats code,
  3 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 1584, 1600, 2887
  - Check: comment only

- **The app Info.plist gets a KLIPY key that only the keyboard extension reads** (025-4): Unused
  code, 3 lines, low risk
  - `apps/mobile/plugins/with-keyboard-extension.ts`: 215-217
  - Check: with-keyboard-extension.test.ts, then one GIF search in the iOS keyboard

- **Unused members in the PbxProject helper type** (025-6): Unused code, 3 lines, low risk
  - `apps/mobile/plugins/with-keyboard-extension.ts`: 70-71, 87
  - Check: mobile typecheck

- **App group lookup is written twice in the bridge** (025-17): Repeated logic, 3 lines, low risk
  - `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift`: 119-122, 134-137
  - Keep: `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:118`
  - Check: the iOS compile in check-mobile.yml (it compiles DovoWatchBridge.swift into the app)

- **The mobile host posts multiDisplaySupported, which the viewer page never reads** (026-19):
  Unused code, 3 lines, low risk
  - `apps/mobile/src/screens/remote-desktop.tsx`: 105, 111, 178
  - Check: pnpm test:remote-desktop:browser; scripts/ci/runtime-capabilities.test.mjs

- **Uncollapsing a tab group is written twice** (029-9): Repeated logic, 3 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 1504-1509, 1529-1534
  - Check: tsc for apps/mobile; no test covers the collapsed state after a group change

- **Bookmark folder editor repeats its save and cancel steps** (029-10): Repeated logic, 3 lines,
  low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 1639-1643, 1649-1653, 1659-1662
  - Check: tsc for apps/mobile; no test covers the folder editor

- **taskNeedsInput repeats the input-task set built below it** (030-15): Repeated logic, 3 lines,
  low risk
  - `apps/mobile/src/jobs/run-progress.tsx`: 57-68
  - Check: the type check of apps/mobile

- **Push setup checks disposed without an await, and guards empty labels twice** (031-15):
  Impossible case, 3 lines, low risk
  - `apps/mobile/src/notifications/provider.tsx`: 248, 300-302
  - Check: no test covers this

- **Inline import type repeats the WorkspaceRecovery import above it** (032-3): Redundant type, 3
  lines, low risk
  - `apps/mobile/src/runtime/connection/mutation-storage.ts`: 41-44
  - Keep: `apps/mobile/src/runtime/connection/mutation-storage.ts:11`
  - Check: tsc on apps/mobile and vp fmt

- **Mobile connections declares its own ok schema beside responses.ok** (035-17): Redundant type, 3
  lines, low risk
  - `apps/mobile/src/scm/connections/connections.tsx`: 13, 58-60
  - Keep: `packages/protocol/src/runtime/connection/runtime.ts:1360`
  - Check: tsc for apps/mobile; scripts/check-github-accounts-browser.mjs uses the real protocol
    package

- **useMemo around a find that returns an element of the list** (036-10): Needless React, 3 lines,
  low risk
  - `apps/mobile/src/scm/pulls/detail/pull-artifacts.tsx`: 95-98
  - Check: tsc and lint for apps/mobile

- **Mobile view contributions carry a hidden flag that nothing reads** (041-3): Unused code, 3
  lines, low risk
  - `apps/mobile/src/shell/extensions.ts`: 8, 35, 51
  - Check: tsc

- **usage-export.ts re-exports two formatters and returns a file URI that nobody uses** (041-5):
  Unused code, 3 lines, low risk
  - `apps/mobile/src/screens/usage-export.ts`: 5-6, 28
  - Check: tsc

- **Section label comments in the Quick AI panel** (041-22): Comment repeats code, 3 lines, low risk
  - `apps/mobile/src/shell/quick-ai-panel.tsx`: 361, 406, 693
  - Check: No check needed; comments only.

- **WorkbenchTaskRoute only renders WorkbenchDetailRoute with tab="tasks"** (042-8): Pass-through
  layer, 3 lines, low risk
  - `apps/mobile/src/shell/workbench.tsx`: 313-315
  - Check: pnpm --filter @dovo/mobile typecheck

- **trackpadArmed repeats trackpadPointerId == pid** (020-11): Impossible case, 2 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    389, 1660
  - Check: Kotlin compile in the Android job of check-mobile.yml; no unit test loads the service
    class

- **removeObserver in deinit for selector-based observers** (020-16): No effect, 2 lines, low risk
  - `apps/mobile/modules/dovo-keyboard-commands/ios/DovoKeyboardCommandsModule.swift`: 36-37
  - Check: no test covers this

- **recordClipboard takes a source and label that are always "local" and null** (021-15): Unused
  option, 2 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    298, 324
  - Check: DovoKeyboardInputTest covers isLatestClip (run by hand; no workflow runs it)

- **@TargetApi(N) on the tile service equals the minimum SDK** (021-23): No effect, 2 lines, low
  risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoQuickStartTileService.kt`:
    3, 14
  - Check: the Android job in .github/workflows/check-mobile.yml compiles this module; no test
    covers this

- **Two comments in the Quick Thread panel repeat the code below them** (021-24): Comment repeats
  code, 2 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt`:
    3058, 3108
  - Check: nothing to test

- **iOS keyboard bridge allows two emoji files that JavaScript never requests** (022-20): Unused
  code, 2 lines, low risk
  - `apps/mobile/modules/dovo-keyboard/ios/DovoKeyboardModule.swift`: 44-45
  - Check: Swift compile only; the simulator harness is run by hand

- **Empty Android manifest and an instrumentation runner without instrumentation tests** (022-22):
  Unused code, 2 lines, low risk
  - `apps/mobile/modules/dovo-power/android/src/main/AndroidManifest.xml`: 1
  - `apps/mobile/modules/dovo-webkit-browser/android/build.gradle`: 12
  - Check: Android build in check-mobile.yml

- **The fake keyboard server records a method that no check reads** (025-21): Unused code, 2 lines,
  low risk
  - `apps/mobile/plugins/keyboard/tests/runtime-server.mjs`: 16
  - `apps/mobile/plugins/keyboard/tests/main.swift`: 162
  - Check: apps/mobile/scripts/check-keyboard-swift.sh (run by hand)

- **A fragment wraps the last children of the connection section for no reason** (026-15): No
  effect, 2 lines, low risk
  - `apps/mobile/src/agents/agent-editor.tsx`: 292, 317
  - Check: tsc and scripts/check-scoped-agents-browser.mjs

- **Copy after filter and a repeated error reset change nothing** (026-16): No effect, 2 lines, low
  risk
  - `apps/mobile/src/agents/model-settings.tsx`: 87
  - `apps/mobile/src/agents/scoped-agents.tsx`: 64
  - Check: tsc; scripts/check-scoped-agents-browser.mjs

- **Two module mocks in the device host check match no import** (026-20): Unused code, 2 lines, low
  risk
  - `apps/mobile/scripts/check-device-hosts.mjs`: 31, 48
  - Check: pnpm test:mobile-device-hosts:browser

- **Find script guards against matches it has just collected** (028-12): Impossible case, 2 lines,
  low risk
  - `apps/mobile/src/browser/browser-page-tools.ts`: 513, 515
  - Check: browser-parity.test.ts:217 covers the mark branch on a static page only

- **Selection message check tests the find channel before testing for another channel** (029-13): No
  effect, 2 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 21, 2255
  - Check: tsc for apps/mobile

- **Bookmark action maps a boolean to true or false** (029-15): No effect, 2 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 2476-2478
  - Check: tsc for apps/mobile

- **newAutomationNode ignores the agentId default its callers build** (030-5): Unused code, 2 lines,
  low risk
  - `apps/mobile/src/jobs/automation-editor.tsx`: 57, 120
  - Check: the type check of apps/mobile

- **Version checks before the first await in the restore actions** (030-12): Impossible case, 2
  lines, low risk
  - `apps/mobile/src/jobs/restore-definition.tsx`: 103, 182
  - Check: node scripts/check-automation-restore-browser.mjs

- **Pushed clips are marked as synced by two copies of one map** (030-16): Repeated logic, 2 lines,
  low risk
  - `apps/mobile/src/keyboard/keyboard-clipboard-sync.ts`: 275-284
  - Keep: `apps/mobile/src/keyboard/keyboard-clipboard-sync.ts:135`
  - Check: apps/mobile/src/keyboard/keyboard-clipboard-sync.test.ts covers the merge path only

- **Recent thread queueCount is exported to the native side and never read** (031-3): Unused code, 2
  lines, low risk
  - `apps/mobile/src/keyboard/keyboard-store.ts`: 175, 1138
  - Check: the type check of apps/mobile

- **Restore effect renames a variable and lists a dependency it does not use** (033-12): No effect,
  2 lines, low risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 1668, 1765
  - Check: tsc for apps/mobile

- **Removing an account wraps one workflow in a second workflow that only returns it** (035-16): No
  effect, 2 lines, low risk
  - `apps/mobile/src/scm/connections/connections.tsx`: 191, 208
  - Check: tsc for apps/mobile; no test covers removing an account

- **onPress wraps its body in an immediately called arrow function** (036-11): No effect, 2 lines,
  low risk
  - `apps/mobile/src/scm/pulls/detail/pull-changes.tsx`: 290-297
  - Check: tsc for apps/mobile

- **Two assertions repeat the strict toEqual above them** (041-21): Repeated test, 2 lines, low risk
  - `apps/mobile/src/shell/companion-links.test.ts`: 31-32
  - Check: companion-links.test.ts:25-30

- **quick-open.tsx re-exports two types that nobody imports from it** (042-3): Unused code, 2 lines,
  low risk
  - `apps/mobile/src/shell/quick-open.tsx`: 56-57
  - Check: pnpm --filter @dovo/mobile typecheck

- **ComposerActivity declares and receives an attached prop that it never reads** (042-17): Unused
  code, 2 lines, low risk
  - `apps/mobile/src/tasks/composer/composer-activity.tsx`: 123
  - `apps/mobile/src/tasks/composer/composer.tsx`: 1742
  - Check: pnpm --filter @dovo/mobile typecheck

- **Temporary-file check tests a pattern that the next test already covers** (042-18): No effect, 2
  lines, low risk
  - `apps/mobile/src/tasks/composer/attachment-picker.tsx`: 418-420
  - Check: no test covers this

- **iOS composer harness asserts the same expression twice in a row** (020-14): Repeated test, 1
  lines, low risk
  - `apps/mobile/modules/dovo-composer-input/tests/ios-harness.swift`: 108
  - Keep: `apps/mobile/modules/dovo-composer-input/tests/ios-harness.swift:107`
  - Check: manual UIKit harness only

- **Gallery harness checks the image that its guard already proved** (020-15): Test cannot fail, 1
  lines, low risk
  - `apps/mobile/modules/dovo-image-gallery/tests/harness.swift`: 89
  - Check: manual run-simulator-harness.sh

- **isPageReady only returns pageReady** (023-9): Pass-through layer, 1 lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardMicrophone.swift`: 22
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs)

- **rebuildOverlay returns early for a case its switch already ignores** (024-21): No effect, 1
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 4492
  - Check: The Mobile integration iOS job (scripts/ci/mobile-native-smoke.mjs) compiles this file;
    no test covers the behavior

- **Comment says the mic web view is never torn down, but it is** (024-22): Comment about an edit, 1
  lines, low risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 2965
  - Check: comment only

- **Second target dependency for the Watch app** (025-8): No effect, 1 lines, low risk
  - `apps/mobile/plugins/with-watch-app.ts`: 143
  - Check: with-watch-app.test.ts with an assertion for one DovoWatch dependency

- **Comment describes the code before a past change** (025-22): Comment about an edit, 1 lines, low
  risk
  - `apps/mobile/plugins/keyboard/tests/main.swift`: 102
  - Check: none needed, comment only

- **Bookmark and group sync list the same connection fields twice** (028-15): Repeated logic, 1
  lines, low risk
  - `apps/mobile/src/browser/browser-bookmark-sync.tsx`: 83-91
  - Keep: `apps/mobile/src/browser/browser-bookmark-sync.tsx:62`
  - Check: tsc for apps/mobile

- **browserCopy.noMatches is never shown** (028-17): Unused code, 1 lines, low risk
  - `apps/mobile/src/browser/browser-copy.ts`: 14
  - Check: tsc for apps/mobile

- **Native browser effect tests "enabled" again after returning when it is false** (029-18):
  Impossible case, 1 lines, low risk
  - `apps/mobile/src/browser/native-browser.tsx`: 141
  - Check: tsc for apps/mobile

- **Browser store returns openRemoteTarget, which no consumer reads** (029-19): Unused code, 1
  lines, low risk
  - `apps/mobile/src/browser/browser-workspace.tsx`: 127
  - Check: tsc for apps/mobile

- **scheduleChoices is an alias of the protocol constant** (030-9): Pass-through layer, 1 lines, low
  risk
  - `apps/mobile/src/jobs/linear-flow.ts`: 82-83
  - Check: the type check of apps/mobile

- **Protocol check after the same prefix check in parseKeyboardDeepLink** (030-13): Impossible case,
  1 lines, low risk
  - `apps/mobile/src/keyboard/keyboard-links.ts`: 16
  - Check: apps/mobile/src/keyboard/keyboard-bridge.test.ts (parseKeyboardDeepLink cases)

- **notificationInputAccessible allows a local match without a thread** (031-14): Impossible case, 1
  lines, low risk
  - `apps/mobile/src/notifications/visibility.ts`: 62
  - Check: apps/mobile/src/notifications/visibility.test.ts

- **registerQuestionNotificationCategory returns a flag that nobody reads** (031-16): Unused code, 1
  lines, low risk
  - `apps/mobile/src/notifications/answers.ts`: 30
  - Check: the type check of apps/mobile

- **Mobile secret-reference-fields.tsx in scm/connections only re-exports another file** (035-2):
  Pass-through layer, 1 lines, low risk
  - `apps/mobile/src/scm/connections/secret-reference-fields.tsx`: 1
  - Check: tsc for apps/mobile; scripts/check-github-accounts-browser.mjs bundles connections.tsx

- **readConnected is an alias of connected in usePullSection** (036-4): No effect, 1 lines, low risk
  - `apps/mobile/src/scm/pulls/detail/use-pull-detail.ts`: 52
  - Check: tsc for apps/mobile

- **Recovered edits row is disabled when offline but only renders when connected** (039-11):
  Impossible case, 1 lines, low risk
  - `apps/mobile/src/screens/devices.tsx`: 656
  - Check: tsc

- **Usage chart copies chartMaximum into a second name** (041-19): No effect, 1 lines, low risk
  - `apps/mobile/src/screens/usage.tsx`: 375
  - Check: tsc

- **workbench-tasks.tsx only re-exports the tasks screen** (041-20): Pass-through layer, 1 lines,
  low risk
  - `apps/mobile/src/screens/workbench-tasks.tsx`: 1
  - Check: tsc

- **rememberQuickAiChat has a limit parameter that no caller passes** (042-4): Unused option, 1
  lines, low risk
  - `apps/mobile/src/shell/quick-ai-session.ts`: 217
  - Check: quick-ai-session.test.ts:253-267; typecheck

- **The same thread density choice is built in three mobile screens** (029-7): Repeated logic, 0
  lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 3005-3017
  - `apps/mobile/src/workspace/workspace-overview.tsx`: 647-659
  - Keep: `apps/mobile/src/screens/tasks.tsx:1040`
  - Check: tsc for apps/mobile; no test changes the density in these sheets

- **Tab capture notice checks native fields that both platforms always send** (029-12): Impossible
  case, 0 lines, low risk
  - `apps/mobile/src/browser/browser-screen.tsx`: 2787-2791
  - Check: browser-parity.test.ts and android-browser-profiles.test.ts use the same status shape;
    tsc for apps/mobile

- **Quick AI turn logic is written once for desktop and once for mobile** (186-7): Repeated across
  packages, 0 lines, low risk
  - `apps/mobile/src/shell/quick-ai-session.ts`: 70-103
  - Keep: `packages/studio-shell/src/quick-ai-session.ts:16`
  - Check: quick-ai-session.test.ts in studio-shell and in apps/mobile/src/shell both cover
    regenerate, switch and the history limits

- **Delete the math fixture entry that no check loads** (s-unused-files-6): Dead script, 0 lines,
  low risk
  - `apps/mobile/src/catalog/math-entry.fixture.tsx`: 1-7
  - Check: no test covers this; nothing loads the file

- **usePipelineSections is copied line by line between the phone and extension-scm** (037-2):
  Repeated across packages, 374 lines, medium risk
  - `apps/mobile/src/scm/work/use-pipeline-sections.ts`: 1-33, 35-205, 208, 213-215, 217-404
  - Keep: `packages/extension-scm/src/work/use-pipeline-sections.ts:1`
  - Check: check-pull-pipelines-browser.mjs (test:pull-workspace:browser) runs both hooks through
    the same cases; tsc for apps/mobile and extension-scm.

- **Signed dovo-internal deep links are verified, but nothing signs or registers them** (029-1):
  Unused code, 312 lines, medium risk
  - `apps/mobile/src/browser/signed-deep-link.ts`: 1-208
  - `apps/mobile/src/browser/signed-deep-link.test.ts`: 1-58
  - `apps/mobile/src/shell/companion-deep-links.ts`: 4-8, 25-27, 32-39
  - `packages/protocol/src/security/hostile-inputs-sink.test.ts`: 8-11, 90-107
  - `scripts/security/secret-containment.test.mjs`: 16
  - `scripts/security/hostile-inputs.mjs`: 39-46
  - Check: node --test scripts/security/\*.test.mjs, pnpm exec vp test
    packages/protocol/src/security/hostile-inputs-sink.test.ts
    apps/mobile/src/shell/companion-links.test.ts, and tsc for apps/mobile

- **useIssueDiscussion on the phone is an older copy of the extension-scm hook** (037-3): Repeated
  across packages, 277 lines, medium risk
  - `apps/mobile/src/scm/work/use-issue-discussion.ts`: 1-31, 33-111, 114, 119-298
  - Keep: `packages/extension-scm/src/work/use-issue-discussion.ts:1`
  - Check: check-jira-network-browser.mjs (test:integration-scopes:browser) imports both files and
    runs the same View; tsc.

- **Mobile and desktop carry the same 290 lines of project transfer state and requests** (035-3):
  Repeated across packages, 209 lines, medium risk
  - `apps/mobile/src/scm/connections/project-transfer.tsx`: 6-9, 11-19, 21-22, 25, 55-283, 297-333,
    345-366
  - Keep: `packages/extension-scm/src/connections/project-transfer.tsx:49`
  - Check: node scripts/check-project-transfer-browser.mjs runs the same scenarios against both
    files

- **Five more flows repeat the 43 reset-and-pair steps** (019-9): Repeated logic, 204 lines, medium
  risk
  - `apps/mobile/maestro/conversation.yaml`: 8-50
  - `apps/mobile/maestro/navigation.yaml`: 9-51
  - `apps/mobile/maestro/jobs.yaml`: 9-51
  - `apps/mobile/maestro/dictation.yaml`: 11-53
  - `apps/mobile/maestro/composer-layout-empty.yaml`: 9-51
  - Keep: `apps/mobile/maestro/workspace.yaml:8`
  - Check: node scripts/verify-mobile.mjs \<simulator\> --navigation-only (and --jobs-only,
    --conversation-only, --dictation-only), manual. CI runs only --release-smoke and
    --android-recovery, which do not use these flows

- **Phone migrates a registry key and draft keys that no commit ever wrote** (035-1): Old support
  nobody needs, 182 lines, medium risk
  - `apps/mobile/src/runtime/state/restore-registry.ts`: 3, 5, 7, 12-13, 15, 18-19, 24-31, 39-55
  - `apps/mobile/src/runtime/state/restore-registry.test.ts`: 1-69
  - `apps/mobile/src/runtime/connection/provider.tsx`: 207, 1662-1666, 1669, 2447, 2504
  - `apps/mobile/src/runtime/connection/context.ts`: 81
  - `apps/mobile/src/catalog/disconnected-runtime.ts`: 46
  - `apps/mobile/src/tasks/draft/runtime-drafts.ts`: 14, 22, 38, 46
  - `apps/mobile/src/tasks/draft/use-draft.ts`: 16, 21, 60
  - `apps/mobile/src/tasks/draft/storage.ts`: 157-164, 179, 282, 493
  - `apps/mobile/src/tasks/draft/storage.test.ts`: 207-222, 370-392
  - `apps/mobile/src/tasks/composer/composer.tsx`: 156, 170, 185, 192, 270, 416, 805
  - `apps/mobile/src/tasks/conversation/components/agent-side-chats.tsx`: 48, 68, 92, 126, 208, 326,
    334, 407
  - `apps/mobile/src/tasks/detail/task-questions.tsx`: 398, 566
  - `apps/mobile/src/scm/pulls/detail/agent-chat.tsx`: 110
  - `apps/mobile/src/tasks/creation/temporary-task-runtime.test.ts`: 64
  - `apps/mobile/src/tasks/creation/mobile-thread-verification.test.ts`: 83
  - Check: tsc for apps/mobile; pnpm exec vp test apps/mobile/src/tasks/draft/storage.test.ts;
    scripts/check-mobile-registry-recovery-browser.mjs for the normal restore

- **Xcode project helpers copied between the share, keyboard and watch plugins** (025-1): Repeated
  logic, 106 lines, medium risk
  - `apps/mobile/plugins/with-keyboard-extension.ts`: 13-35, 153-176
  - `apps/mobile/plugins/with-watch-app.ts`: 19-53, 55-76, 78-87, 163-175, 178-187, 276-286
  - Keep: `apps/mobile/plugins/with-share-extension.ts:14`
  - Check: with-share-extension.test.ts, with-keyboard-extension.test.ts, with-watch-app.test.ts,
    mobile typecheck, then the expo prebuild in check-mobile.yml

- **useFileReview on the phone repeats the studio-core hook except for its runtime source** (037-5):
  Repeated across packages, 83 lines, medium risk
  - `apps/mobile/src/scm/review/use-file-review.ts`: 1-155
  - Keep: `packages/studio-core/src/review/use-file-review.ts:1`
  - Check: test:file-review:browser covers the desktop hook. The phone checks stub use-file-review,
    so only tsc covers the phone wrapper.

- **Mobile and desktop carry the same usage refresh hook** (041-11): Repeated across packages, 83
  lines, medium risk
  - `apps/mobile/src/screens/use-usage-data.ts`: 77-186
  - Keep: `packages/studio-shell/src/app-settings/use-usage-data.ts:52`
  - Check: screen-active.test.ts mounts the phone hook and checks the pause; usage-refresh.test.ts
    covers the shared read; test:usage-overview:browser renders both.

- **Four flows repeat the same 43 reset-and-pair steps** (020-2): Repeated logic, 82 lines, medium
  risk
  - `apps/mobile/maestro/pulls.yaml`: 8-50
  - `apps/mobile/maestro/resources.yaml`: 8-50
  - `apps/mobile/maestro/settings-save.yaml`: 8-50
  - `apps/mobile/maestro/terminal.yaml`: 8-50
  - Keep: `apps/mobile/maestro/workspace.yaml:8`
  - Check: no CI job runs these flows; node scripts/verify-mobile.mjs \<uuid\> --terminal-only on a
    simulator

- **No Live Activity uses DovoLiveActivityActionIntent** (023-1): Unused code, 74 lines, medium risk
  - `apps/mobile/plugins/DovoAppShortcuts.swift`: 478-550
  - `apps/mobile/plugins/with-app-shortcuts.test.ts`: 107
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs) and
    with-app-shortcuts.test.ts

- **The bridge handles each Watch action twice, for messages and for queued user info** (025-13):
  Repeated logic, 65 lines, medium risk
  - `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift`: 679-751, 755-818
  - Keep: `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:660`
  - Check: the iOS compile in check-mobile.yml (it compiles DovoWatchBridge.swift into the app),
    then one direct and one queued action from a paired Watch

- **Mobile and desktop build the composer activity pill state with the same code** (042-16):
  Repeated across packages, 65 lines, medium risk
  - `apps/mobile/src/tasks/composer/composer-activity.tsx`: 149-166, 180-183, 185-195, 201-215,
    217-312, 314-334
  - Keep: `packages/extension-tasks/src/chat/composer/composer-activity.tsx:131`
  - Check: composer-activity-pill.test.ts covers the model only; check-plan-mode-browser.mjs and
    check-composer-send-browser.mjs mount the desktop pill and list studio-core exports by name. No
    test covers the mobile component

- **useHarnessAvailability repeats the desktop hook: cache, key cache, stores and derived sets**
  (026-2): Repeated across packages, 57 lines, medium risk
  - `apps/mobile/src/agents/use-harness-availability.ts`: 15-19, 29-33, 38-66, 78-147
  - Keep: `packages/studio-ui/src/use-harness-availability.ts:18`
  - Check: scripts/check-model-catalog-cache-browser.mjs runs both hooks; its stubs need the new
    studio-core path

- **respondToApproval and answerQuestion on the Watch are the same 80-line flow** (025-15): Repeated
  logic, 55 lines, medium risk
  - `apps/mobile/plugins/watch/watchos/DovoWatchApp.swift`: 564-642, 649-724
  - Keep: `apps/mobile/plugins/watch/watchos/DovoWatchApp.swift:563`
  - Check: an Xcode build with DOVO\_WATCH\_ENABLED=1; no CI job builds the Watch target; then
    allow, deny and answer once with the iPhone near and once out of reach

- **Account and project forms rebuild the busy, pending and error handling of useAction** (035-15):
  Repeated logic, 54 lines, medium risk
  - `apps/mobile/src/scm/connections/connections.tsx`: 410-411, 413, 421-427, 460-475, 806-808,
    810-817, 839-862, 892-907
  - Keep: `apps/mobile/src/ui/controls/use-action.ts:12`
  - Check: node scripts/check-github-accounts-browser.mjs (pending save, no duplicate, server error,
    retry); no test covers the validation text or browse

- **Mobile migrates a single recoveries document that no version ever wrote** (032-2): Old support
  nobody needs, 53 lines, medium risk
  - `apps/mobile/src/runtime/connection/mutation-storage.ts`: 32-38
  - `apps/mobile/src/runtime/connection/mutation-storage.test.ts`: 90-96, 113-147, 199-211, 7, 101
  - Check: mutation-storage.test.ts, with the kept append and repeat test

- **Global preset sync effect is copied between the mobile and desktop providers** (033-4): Repeated
  across packages, 52 lines, medium risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 2127, 2141-2225
  - Keep: `packages/studio-core/src/workspace/provider.tsx:2301`
  - Check: pnpm test:preset-sync:browser (runs both providers)

- **Browser state fields progress, secure, systemVersion and maxTabs have no reader** (022-15):
  Unused code, 44 lines, medium risk
  - `apps/mobile/modules/dovo-webkit-browser/index.ts`: 30-31, 34-35, 72-74
  - `apps/mobile/modules/dovo-webkit-browser/ios/BrowserTab.swift`: 50, 53, 91, 94
  - `apps/mobile/modules/dovo-webkit-browser/ios/BrowserEngine.swift`: 95-96
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    126, 129, 315-316
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidWebKitBridge.kt`:
    6, 30, 65, 91-95, 198, 212-213, 258, 280
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    29, 114-115, 164
  - `apps/mobile/src/browser/android-browser-profiles.test.ts`: 29-30, 55-56, 83-84
  - `apps/mobile/src/browser/native-session.test.ts`: 10-11, 28, 31
  - Check: AndroidBrowserEngineTest.kt plus the Kotlin compile in check-mobile.yml;
    android-browser-profiles.test.ts and native-session.test.ts

- **Keyboard moves tokens out of catalog.json, which the app already does** (023-5): Old support
  nobody needs, 42 lines, medium risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 10-31, 478-497
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs),
    keyboard-store.test.ts for the token strip, then open the app and the keyboard once on a device

- **Mobile and desktop carry the same usage hub form logic** (041-12): Repeated across packages, 42
  lines, medium risk
  - `apps/mobile/src/screens/usage-hubs.tsx`: 93-155
  - Keep: `packages/studio-shell/src/app-settings/usage-hubs.tsx:78`
  - Check: test:usage-overview:browser saves, fails, edits and removes hubs on the phone screen.

- **Android approval category and its action handler that no notification can use** (031-11): Unused
  code, 40 lines, medium risk
  - `apps/mobile/src/notifications/provider.tsx`: 13, 19, 144-161, 224-243
  - Check: no test covers this; try an approval push on an Android device

- **Mobile and desktop compute the same usage summary, chart and limits** (041-16): Repeated across
  packages, 40 lines, medium risk
  - `apps/mobile/src/screens/usage.tsx`: 118-183
  - Keep: `packages/studio-shell/src/app-settings/usage.tsx:256`
  - Check: test:usage-overview:browser renders chart, totals and limits in both apps; usage-summary
    tests cover the sums.

- **with-share-extension writes a second res/xml/shortcuts.xml that never survives** (025-3):
  Repeated logic, 31 lines, medium risk
  - `apps/mobile/plugins/with-share-extension.ts`: 2-3, 85-118
  - Keep: `apps/mobile/plugins/with-app-shortcuts.ts:226`
  - Check: with-share-extension.test.ts and with-app-shortcuts.test.ts with one assertion for
    share-target, then the Android release build and one share from another app

- **JiraChip is a second filter chip beside the shared Chip** (037-10): Repeated logic, 31 lines,
  medium risk
  - `apps/mobile/src/scm/work/jira-filters.tsx`: 10-43
  - Keep: `apps/mobile/src/ui/controls/chip.tsx:17`
  - Check: test:mobile-jira-views:browser clicks these chips by name;
    check-pipeline-list-browser.mjs (test:ui-visuals:browser) stubs JiraChip. Look at the Jira
    filters on a phone, since size and color change.

- **GitHub repository paging and filter logic is copied between mobile and desktop** (035-7):
  Repeated across packages, 30 lines, medium risk
  - `apps/mobile/src/scm/connections/github-repository-picker.tsx`: 31-86
  - Keep: `packages/extension-scm/src/connections/github-repository-picker.tsx:22`
  - Check: tsc for apps/mobile and extension-scm; no test covers paging or the filter

- **Workspace migration schemas and scan/import logic are copied between mobile and desktop**
  (035-10): Repeated across packages, 30 lines, medium risk
  - `apps/mobile/src/scm/connections/workspace-migration-wizard.tsx`: 12-24, 38-86
  - Keep: `packages/extension-scm/src/connections/workspace-migration-wizard.tsx:9`
  - Check: node scripts/check-orca-plan-features-browser.mjs covers desktop only; the mobile wizard
    is a stub in the checks

- **Probes for native browser builds without find, desktop site or customization** (028-3): Old
  support nobody needs, 29 lines, medium risk
  - `apps/mobile/src/browser/browser-page-tools.ts`: 43, 45, 53, 55, 78-83
  - `apps/mobile/src/browser/browser-copy.ts`: 22
  - `apps/mobile/src/browser/browser-screen.tsx`: 346-347, 617-620, 654-655, 833-836
  - `apps/mobile/src/browser/browser-parity.test.ts`: 119, 122, 502-513
  - Check: browser-parity.test.ts:525-544 and android-browser-profiles.test.ts use the real methods

- **extractOtpCode repeats one regex block for four patterns** (024-7): Repeated logic, 28 lines,
  medium risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 1961-2007
  - Check: no test covers this; the four example texts in the comments are the cases to try

- **Create on GitHub availability and owner loading are copied between mobile and desktop** (035-9):
  Repeated across packages, 26 lines, medium risk
  - `apps/mobile/src/scm/connections/create-github.tsx`: 40, 42-44, 49, 53-99
  - Keep: `packages/extension-scm/src/connections/create-github.tsx:50`
  - Check: tsc for apps/mobile and extension-scm; no test covers this form

- **workspace.yaml repeats the terminal flow with labels that no longer exist** (020-3): Repeated
  test, 22 lines, medium risk
  - `apps/mobile/maestro/workspace.yaml`: 185-207
  - Keep: `apps/mobile/maestro/terminal.yaml:55`
  - Check: no CI job runs it; verify-mobile.mjs --terminal-only after terminal.yaml is repaired

- **Android tab methods guard against closed tabs that callers cannot obtain** (022-3): Impossible
  case, 22 lines, medium risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    135, 145, 156, 161, 166, 171-174, 179-182, 187, 192-195, 218-221
  - Check: AndroidBrowserEngineTest.kt plus the Kotlin compile in check-mobile.yml

- **Database space panel repeats its load and recover logic in two apps** (032-9): Repeated across
  packages, 22 lines, medium risk
  - `apps/mobile/src/runtime/connection/database-space.tsx`: 11, 16-65
  - `packages/extension-runtime/src/database-space.tsx`: 8, 15, 17-53
  - Keep: `apps/mobile/src/runtime/connection/database-space.tsx:16`
  - Check: scripts/check-t3-eight-controls-browser.mjs renders both panels

- **Loading an omitted GitLab patch is copied between mobile and desktop changes views** (036-6):
  Repeated across packages, 22 lines, medium risk
  - `apps/mobile/src/scm/pulls/detail/pull-changes.tsx`: 79-93, 336-373
  - `packages/extension-scm/src/pulls/detail/changes.tsx`: 64-78, 374-411
  - Check: No client test covers this: no script mentions patchOmitted or the button. Only the
    runtime side is tested (forge-gitlab.test.ts).

- **Mobile selector rewrites the shallow equality from client-runtime twice** (033-15): Repeated
  across packages, 21 lines, medium risk
  - `apps/mobile/src/runtime/connection/selector.ts`: 17-25, 107-122
  - Keep: `packages/client-runtime/src/state/shallow-equal.ts:2`
  - Check: pnpm exec vp test apps/mobile/src/browser/browser-parity.test.ts
    apps/mobile/src/browser/android-browser-profiles.test.ts and node
    scripts/run-browser-suites.mjs; a missed stub fails at build

- **Mobile and desktop carry the same custom price form logic** (041-13): Repeated across packages,
  21 lines, medium risk
  - `apps/mobile/src/screens/usage-prices.tsx`: 15-22, 143-188
  - Keep: `packages/studio-shell/src/app-settings/usage-prices.tsx:100`
  - Check: No test covers the phone form: check-mobile-usage-browser.mjs replaces ./usage-prices
    with an empty component. tsc covers the types.

- **Keyboard and companion links repeat the same URL subscription** (030-17): Repeated logic, 20
  lines, medium risk
  - `apps/mobile/src/keyboard/keyboard-bridge.ts`: 3-4, 48-54, 273, 275, 288-307
  - Keep: `apps/mobile/src/shell/companion-deep-links.ts:29`
  - Check: scripts/check-mobile-tabbar-browser.mjs covers the companion url event; it replaces
    keyboard-bridge with a stub, so no test covers keyboard links

- **Jira project discovery effect is copied between mobile and desktop** (035-11): Repeated across
  packages, 20 lines, medium risk
  - `apps/mobile/src/scm/connections/jira-binding.tsx`: 45-50, 55-92
  - Keep: `packages/extension-scm/src/connections/jira-binding.tsx:233`
  - Check: node scripts/check-jira-source-recovery-browser.mjs covers desktop only; no test covers
    the mobile form

- **Mobile copies the restore-definition action lock and preview** (030-20): Repeated across
  packages, 19 lines, medium risk
  - `apps/mobile/src/jobs/restore-definition.tsx`: 57-58, 60-94
  - Keep: `packages/extension-jobs/src/restore-definition.tsx:51`
  - Check: node scripts/check-automation-restore-browser.mjs

- **Mobile reads and clears a pull cache key that no store build ever wrote** (036-1): Old support
  nobody needs, 18 lines, medium risk
  - `apps/mobile/src/scm/pulls/detail/use-pull-detail.ts`: 64-72, 101-103, 259, 280, 311-316
  - Check: tsc for apps/mobile; test:mobile-pull-handoff:browser and
    check-mobile-integration-continuity-browser.mjs (in test:integration-scopes:browser) cover the
    current cache. No test covers the legacy key.

- **Approve and Reject repeat the whole review request** (030-14): Repeated logic, 16 lines, medium
  risk
  - `apps/mobile/src/jobs/run-progress.tsx`: 274-289, 295-310
  - Check: no test covers this request; scripts/check-automation-dry-run-browser.mjs only checks
    that the Approve review button is shown or absent on mobile

- **Linking PRs to a thread repeats the desktop request, busy and error logic** (037-8): Repeated
  across packages, 16 lines, medium risk
  - `apps/mobile/src/scm/pulls/list/add-to-thread.tsx`: 3-4, 28-37, 39-40, 58-88
  - Keep: `packages/extension-scm/src/pulls/list/add-to-thread.tsx:27`
  - Check: test:pull-links:browser renders the phone component and submits the link; tsc.

- **Migration of keyboard files out of filesDir never had a released source** (021-5): Old support
  nobody needs, 13 lines, medium risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt`:
    45-57
  - Check: no test covers this

- **Mapping between an Agent and the organizer harness choice is copied from studio-ui** (037-7):
  Repeated across packages, 13 lines, medium risk
  - `apps/mobile/src/scm/review/organize-review.tsx`: 96-102, 119-145
  - Keep: `packages/studio-ui/src/review/organize-review.tsx:74`
  - Check: tsc. No unit test covers this mapping; add one for the shared function in @dovo/protocol.

- **Connection pill and its details sheet repeat scope, account and fallback rules** (032-13):
  Repeated logic, 12 lines, medium risk
  - `apps/mobile/src/runtime/connection/connection-status.tsx`: 31-33, 43-49, 96-98, 100-105,
    130-132, 193-195, 197-212
  - Keep: `apps/mobile/src/runtime/connection/connection-status.tsx:100`
  - Check: scripts/check-connection-pill-browser.mjs covers fallback, saved and offline; it stubs
    the account and passes no runtimeId, so those two rules have no test

- **Mobile and desktop carry the same spend limit row logic** (041-14): Repeated across packages, 12
  lines, medium risk
  - `apps/mobile/src/screens/usage-spend-limit.tsx`: 18, 63-72, 80-104
  - Keep: `packages/studio-shell/src/app-settings/usage-spend-limit.tsx:84`
  - Check: test:usage-overview:browser renders the limit section; unattendedSpendLimitInput has
    protocol tests.

- **Android browser checks profile binding and MULTI\_PROFILE support again after they are proven**
  (022-4): Impossible case, 11 lines, medium risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt`:
    136-138
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidWebKitBridge.kt`:
    365, 372, 97, 114, 137
  - `apps/mobile/modules/dovo-webkit-browser/android/src/test/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngineTest.kt`:
    44, 117, 134
  - Check: AndroidBrowserEngineTest.kt plus the Kotlin compile in check-mobile.yml

- **Native composer support flags for native modules older than the JavaScript** (020-13): Old
  support nobody needs, 10 lines, medium risk
  - `apps/mobile/modules/dovo-composer-input/android/src/main/java/expo/modules/dovocomposerinput/DovoComposerInputModule.kt`:
    76
  - `apps/mobile/modules/dovo-composer-input/ios/DovoComposerInputModule.swift`: 27
  - `apps/mobile/src/tasks/composer/native-composer-input.native.tsx`: 58-59, 65-68
  - `docs/composer-references.md`: 76-79
  - Check: node scripts/check-native-composer-bridge-browser.mjs;
    scripts/check-mobile-settled-send-browser.mjs

- **Auto-correct cache lookup and fill is written twice** (024-11): Repeated logic, 10 lines, medium
  risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift`: 3876-3890
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:4057`
  - Check: no test covers this; type a typo and press Space on a device

- **Mobile and desktop carry the same usage storage load and action logic** (041-15): Repeated
  across packages, 10 lines, medium risk
  - `apps/mobile/src/screens/usage-storage.tsx`: 56-59, 63-91
  - Keep: `packages/studio-shell/src/app-settings/usage-storage.tsx:59`
  - Check: test:usage-overview:browser changes retention and copies export pages on the phone
    screen.

- **Android question notifications repeat the open-thread intent and the authorized POST** (022-9):
  Repeated logic, 9 lines, medium risk
  - `apps/mobile/modules/dovo-question-notifications/android/src/main/java/expo/modules/dovoquestions/DovoQuestionNotificationsModule.kt`:
    155-159, 175-179, 201-205, 262-264, 266-272, 274, 310-311, 313, 315-321, 323
  - Keep:
    `apps/mobile/modules/dovo-question-notifications/android/src/main/java/expo/modules/dovoquestions/DovoQuestionNotificationsModule.kt:201`
  - Check: Kotlin compile in check-mobile.yml; no unit test loads this class

- **AES-GCM nonce, ciphertext and tag are joined by hand** (023-14): Reinvented library code, 9
  lines, medium risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 693-700
  - `apps/mobile/modules/dovo-keyboard/ios/DovoKeyboardModule.swift`: 271-276
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs), then sync one
    clip from the phone and read it on the computer

- **iOS clipboard sync writes its own JSON POST beside KeyboardRuntimeClient.send** (023-20):
  Repeated logic, 7 lines, medium risk
  - `apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift`: 788-817
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardRuntimeClient.swift:311`
  - Check: the iOS compile in check-mobile.yml (scripts/ci/mobile-native-smoke.mjs); add one case to
    keyboard/tests with a 200 HTML body and assert that pendingRemove stays

- **Two setup deadlines in the peer tunnel build the same timeout error** (033-16): Repeated logic,
  7 lines, medium risk
  - `apps/mobile/src/runtime/connection/peer-native.ts`: 128-148
  - Check: pnpm exec vp test apps/mobile/src/runtime/connection/peer-native.test.ts (setup timeout
    before readiness, relay unavailable)

- **iOS notification answers and approvals build the same authorized request twice** (022-10):
  Repeated logic, 6 lines, medium risk
  - `apps/mobile/modules/dovo-question-notifications/ios/DovoQuestionNotificationsModule.swift`:
    171-182, 234-245
  - Keep:
    `apps/mobile/modules/dovo-question-notifications/ios/DovoQuestionNotificationsModule.swift:234`
  - Check: with-app-shortcuts.test.ts reads the source for the path only; Swift compile for the rest

- **Browser screen handles app binaries without setWebsiteCustomizationScripts and media tab ids**
  (022-16): Old support nobody needs, 6 lines, medium risk
  - `apps/mobile/modules/dovo-webkit-browser/index.ts`: 100
  - `apps/mobile/src/browser/browser-screen.tsx`: 833, 835-836, 654-655
  - Check: browser-parity.test.ts, android-browser-profiles.test.ts and mobile typecheck

- **Browser profile sync effect is copied between the mobile and desktop providers** (033-5):
  Repeated across packages, 6 lines, medium risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 2294-2326
  - Keep: `packages/studio-core/src/workspace/provider.tsx:2460`
  - Check: tsc for apps/mobile and studio-core; I found no test that runs this effect in a provider

- **Device host saves strip hasToken again after deviceHostSettingsInput did it** (039-7): Repeated
  logic, 6 lines, medium risk
  - `apps/mobile/src/screens/device-host-settings.tsx`: 257-262, 338, 381-383
  - Keep: `apps/mobile/src/screens/device-host-form.ts:69`
  - Check: device-host-form.test.ts:101 covers the token flag removal;
    test:mobile-device-hosts:browser runs the saves.

- **ensureWebViewProfile has a Default branch that does what getOrCreateProfile already does**
  (022-6): No effect, 5 lines, medium risk
  - `apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidWebKitBridge.kt`:
    100-105
  - Check: no test covers the real backend; Kotlin compile only

- **Pending automation start registry exists on mobile and desktop** (030-22): Repeated across
  packages, 5 lines, medium risk
  - `apps/mobile/src/jobs/automation-starts.ts`: 1-20
  - Keep: `packages/extension-jobs/src/automation-starts.ts:6`
  - Check: apps/mobile/src/jobs/automation-starts.test.ts and
    packages/extension-jobs/src/automation-starts.test.ts

- **Mobile formats secret references by hand beside formatExternalSecretUri** (032-12): Repeated
  across packages, 5 lines, medium risk
  - `apps/mobile/src/resources/credential-editor.tsx`: 12-16
  - Keep: `packages/protocol/src/auth/external-secrets.ts:47`
  - Check: orca-plan-integration.test.ts:449 reads both forms in the runtime; no test covers the
    phone editor

- **useTaskReview on the phone repeats the extension-tasks hook** (037-6): Repeated across packages,
  5 lines, medium risk
  - `apps/mobile/src/scm/review/use-task-review.ts`: 1-50
  - Keep: `packages/extension-tasks/src/review/use-task-review.ts:1`
  - Check: No test covers the phone hook: every phone check stubs use-task-review. tsc only.

- **Provider carries legacyDraftRuntimeId for data that only pre-v0.0.2 builds had** (033-14): Old
  support nobody needs, 4 lines, medium risk
  - `apps/mobile/src/runtime/connection/provider.tsx`: 207, 1669, 2447, 2504
  - Check: tsc for apps/mobile; scripts/check-mobile-registry-recovery-browser.mjs for the normal
    restore

- **Pairing poll error handler resets a saving phase that can no longer fail** (032-15): Impossible
  case, 2 lines, medium risk
  - `apps/mobile/src/runtime/connection/pair-computer.tsx`: 182-183
  - Check: pair-finalization.test.ts and scripts/browser/peer-pairing.mjs cover the outcomes; no
    test covers onError

- **Agent chat passes legacyDraftRuntimeId, part of a chain that only pre-v0.0.2 data could
  trigger** (036-2): Old support nobody needs, 1 lines, medium risk
  - `apps/mobile/src/scm/pulls/detail/agent-chat.tsx`: 110
  - Check: tsc for apps/mobile; restore-registry.test.ts covers the chain, not this call.

- **Signed dovo-internal deep links have no sender, no OS scheme and no handler** (041-1): Unused
  code, 0 lines, medium risk
  - `apps/mobile/src/shell/companion-deep-links.ts`: 4-8, 25-27, 32-39
  - `apps/mobile/src/browser/signed-deep-link.ts`: 1-208
  - `apps/mobile/src/browser/signed-deep-link.test.ts`: 1-58
  - `packages/protocol/src/security/hostile-inputs-sink.test.ts`: 8-11, 90-107
  - `scripts/security/secret-containment.test.mjs`: 16
  - Check: companion-links.test.ts and tsc. scripts/security/secret-containment.test.mjs checks the
    smaller allow list. Nothing tests the listener itself.

- **Watch app and bridge each repeat the thread start of KeyboardRuntimeClient** (025-16): Repeated
  logic, 127 lines, high risk
  - `apps/mobile/plugins/watch/ios/DovoWatchBridge.swift`: 227-305, 376-402
  - `apps/mobile/plugins/watch/watchos/DovoWatchApp.swift`: 727-748, 756-844
  - Keep: `apps/mobile/plugins/keyboard/ios/KeyboardRuntimeClient.swift:206`
  - Check: an Xcode build with DOVO\_WATCH\_ENABLED=1; no CI job builds the Watch target,
    with-watch-app.test.ts, and one thread start from the Watch by relay and by direct HTTP

- **Clipboard AES-GCM and base64 code exists twice in the Android module** (021-6): Repeated logic,
  21 lines, high risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardModule.kt`:
    6, 10-13, 16, 18-22, 24-25, 81-91, 101-110
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardClient.kt:227`
  - Check: no test covers this

- **Clipboard sync writes its own JSON POST beside KeyboardRuntimeClient.send** (021-8): Repeated
  logic, 15 lines, high risk
  - `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardClient.kt`:
    11, 310-338
  - Keep:
    `apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/KeyboardRuntimeClient.kt:40`
  - Check: KeyboardRuntimeTest covers URL and error helpers only; no test covers the clipboard
    request

## apps/desktop

275 findings, 6,240 lines.

- **Launcher file and system availability report that only its test calls** (015-1): Unused code,
  244 lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 8, 63-78, 944-972, 1030-1176
  - `apps/desktop/electron/launcher-files.test.ts`: 12, 166-169, 809-854
  - Check: tsc and lint for unused code; apps/desktop/electron/launcher-files.test.ts

- **JSON premigration import and backup recovery that nothing in the app starts** (012-1): Unused
  code, 240 lines, low risk
  - `apps/desktop/electron/browser-storage.ts`: 3, 6-7, 9, 86-93, 207-216, 310, 317-320, 323,
    396-519, 775-809, 818-819, 825
  - `apps/desktop/electron/browser-storage.test.ts`: 156-222
  - Check: apps/desktop/electron/browser-storage.test.ts with the new quarantine test, and tsc

- **App-mode launch tests replay the browser-mode launch tests** (007-2): Repeated test, 156 lines,
  low risk
  - `apps/desktop/electron/browser-chrome.test.ts`: 798-869, 893-905, 919-931, 940-956, 1022-1062
  - Keep: `apps/desktop/electron/browser-chrome.test.ts:528`
  - Check: apps/desktop/electron/browser-chrome.test.ts:528-704 and the kept app cases

- **attachMainFramePolicyGuards is called only by its own test** (011-2): Unused code, 115 lines,
  low risk
  - `apps/desktop/electron/browser-policy.ts`: 209-225, 244-251, 1304-1338
  - `apps/desktop/electron/browser-policy.test.ts`: 17-18, 31-60, 307-329
  - Check: tsc; the live main-frame check has no unit test, only
    apps/desktop/scripts/check-browser-page-tools-native.mjs

- **Hand-written types repeat the shape of the only mock view and window** (007-10): Redundant type,
  113 lines, low risk
  - `apps/desktop/electron/browser-chrome-ipc.test.ts`: 11-126
  - Keep: `apps/desktop/electron/browser-chrome-ipc.test.ts:134`
  - Check: tsc over apps/desktop (its tsconfig includes tests) and
    apps/desktop/electron/browser-chrome-ipc.test.ts

- **Desktop main process runs an extension host that no renderer asks about** (017-1): Unused code,
  111 lines, low risk
  - `apps/desktop/electron/runtime.ts`: 1-49
  - `apps/desktop/electron/main.ts`: 97-103, 832-842, 959, 1020
  - `apps/desktop/electron/main.test.ts`: 248-249
  - `apps/desktop/electron/preload.ts`: 419-420
  - `apps/desktop/src/vite-env.d.ts`: 46-47
  - `scripts/security/boundaries.json`: 217-221, 227-231
  - `packages/client-runtime/src/extensions/core-extension.ts`: 1-24
  - `packages/client-runtime/src/index.ts`: 1
  - `apps/desktop/package.json`: 15
  - Check: tsc, apps/desktop/electron/main.test.ts and the boundary test that reads
    scripts/security/boundaries.json

- **Updates tests write out the same prepareQuit callback 29 times** (018-8): Repeated logic, 92
  lines, low risk
  - `apps/desktop/electron/updates.test.ts`: 170-173, 201-204, 224-227, 254-257, 274-277, 320-323,
    342-345, 362-365, 462-465, 550-553, 605-608, 619-622, 640-643, 652-655, 679-682, 692-695,
    706-709, 722-725, 740-743, 748-751, 950-953, 999-1002, 1054-1057, 399-402, 436-441, 532-537,
    567-572, 785-790, 891-896
  - Keep: `apps/desktop/electron/updates.test.ts:170`
  - Check: the tests themselves

- **Native policy readers take a key, a value name and an env that are always the same** (011-14):
  Unused option, 90 lines, low risk
  - `apps/desktop/electron/browser-policy-native.ts`: 30-39, 77-80, 104-107, 109-112, 158-161,
    191-194, 285, 303
  - `apps/desktop/electron/browser-policy.ts`: 380-384, 411-416
  - `apps/desktop/electron/browser-policy-native.test.ts`: 8, 12, 45-49, 67-71, 83-87, 104-108,
    119-123, 133-137, 146-150, 184-188, 220-224, 242-246, 256-260, 270-274, 295-299
  - `apps/desktop/electron/browser-policy.test.ts`: 805-809, 912-916
  - Check: apps/desktop/electron/browser-policy-native.test.ts:31-152 and :206-301

- **Fourteen preload subscriptions repeat the body of the listen helper** (017-16): Repeated logic,
  87 lines, low risk
  - `apps/desktop/electron/preload.ts`: 34-38, 68-72, 73-77, 78-85, 175-182, 243-250, 251-260,
    262-271, 272-293, 359-366, 400-404, 405-409, 445-464, 465-474
  - Keep: `apps/desktop/electron/preload.ts:14`
  - Check: tsc for channel payload types; preload.test.ts only loads the file and no test sends
    these events. scripts/check-browser-overlays-native.mjs loads the real preload in Electron

- **launcher-context copies the error class and guards of launcher-windows** (015-5): Repeated
  logic, 74 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 17-33, 413-432, 433-449, 452-466, 521-531
  - Keep: `apps/desktop/electron/launcher-windows.ts:17`
  - Check: apps/desktop/electron/launcher-context.test.ts

- **enforceWillDownloadPolicy is called only by its own test** (011-3): Unused code, 68 lines, low
  risk
  - `apps/desktop/electron/browser-policy.ts`: 226-234, 254-261, 1344-1361
  - `apps/desktop/electron/browser-policy.test.ts`: 15, 61-80, 434-452, 463-471
  - Check: apps/desktop/electron/browser-downloads.test.ts:688-737

- **Five browser checks write the same Vite build and xvfb start** (019-7): Repeated logic, 67
  lines, low risk
  - `apps/desktop/scripts/check-browser-idle-native.mjs`: 156-177
  - `apps/desktop/scripts/check-browser-permissions-native.mjs`: 135-156
  - `apps/desktop/scripts/check-browser-page-tools-native.mjs`: 553-573, 576-577
  - `apps/desktop/scripts/check-browser-media-native.mjs`: 932-949, 951-952, 954
  - `apps/desktop/scripts/check-browser-extensions-native.mjs`: 1103-1104, 1109-1110
  - Keep: `apps/desktop/scripts/check-browser-extensions-native.mjs:1084`
  - Check: CI runs test:browser-extensions:native and test:browser-media:native. The idle,
    permissions and page-tools checks are manual; a mistake stops them at the start

- **Updates tests rebuild the same restartable-runtime fetch stub and running run 10+ times**
  (018-9): Repeated logic, 63 lines, low risk
  - `apps/desktop/electron/updates.test.ts`: 216-222, 354-360, 370-376, 393-397, 426-432, 481-487,
    508-514, 559-565, 776-783, 806-813, 588-600, 871-883
  - Keep: `apps/desktop/electron/updates.test.ts:216`
  - Check: the tests themselves

- **Download resume check repeats the phase setup, shutdown and error report three times** (018-15):
  Repeated logic, 61 lines, low risk
  - `apps/desktop/scripts/check-browser-download-resume-native.mjs`: 167-171, 173, 175, 231-256,
    263-264, 266-270, 356-381, 388-389, 392-396, 431-454
  - Keep: `apps/desktop/scripts/check-browser-download-resume-native.mjs:167`
  - Check: pnpm test:browser-apis:native, which check.yml:283 runs

- **Idle check repeats the page harness and result report of the permissions check** (019-8):
  Repeated logic, 56 lines, low risk
  - `apps/desktop/scripts/check-browser-idle-native.mjs`: 4-9, 11-25, 27-65, 147-155, 178-194
  - Keep: `apps/desktop/scripts/check-browser-permissions-native.mjs:4`
  - Check: pnpm test:browser-idle:native and pnpm test:browser-permissions:native, both manual
    (docs/browser-apis.md:186); no workflow runs them

- **Second extension preload repeats invokeAPI and DovoExtensionEvent from the first** (009-5):
  Repeated logic, 50 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 1660-1713
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:1507`
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts:840 runs both preloads in a
    vm

- **Tests write out deferred promises by hand instead of Promise.withResolvers** (012-16):
  Reinvented library code, 50 lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 581-587, 610-616, 636-642, 659-665, 687-693, 709-715,
    841-847, 1781-1787, 1807-1813
  - `apps/desktop/electron/browser-window.test.ts`: 188-194
  - Check: apps/desktop/electron/browser.test.ts and apps/desktop/electron/browser-window.test.ts

- **extensionContext: true repeats the library default at 14 registrations** (008-13): No effect, 49
  lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 613-615, 655-657, 658-660, 661-663,
    693-695, 707-709, 722-724, 967-971, 972-976, 977-979, 987-989, 990-992, 1001-1003, 1004-1006,
    1026-1028, 1104-1106, 1126-1128, 1129-1131, 1137-1139, 1334-1336, 1347-1349, 1350-1352,
    1361-1363, 1364-1366, 1392-1394
  - Check: browser-extension-browser-apis.test.ts, browser-extension-extended-apis.test.ts and
    test:browser-extensions:native

- **openSidePanel host hook is never provided, so panels always open as tabs** (009-4): Unused
  option, 47 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 26-34, 61, 927-928, 936, 954-966
  - `apps/desktop/electron/browser-extensions.ts`: 52, 224-225
  - `apps/desktop/electron/browser-extension-extended-apis.test.ts`: 462, 483-490, 493, 523-534
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts (side panel tests for the
    tab path)

- **Host memory fallback that only runs outside Electron, plus its test-only options** (013-1):
  Impossible case, 47 lines, low risk
  - `apps/desktop/electron/browser.ts`: 1-2, 383-386, 391-393, 396-400, 402, 423-447
  - `apps/desktop/electron/browser.test.ts`: 5197-5224
  - Check: apps/desktop/electron/browser.test.ts:5159-5195 (macOS) and :961-979 (eviction)

- **The same three navigation reply fields are spelled out in 25 command replies** (014-2): Repeated
  logic, 44 lines, low risk
  - `apps/desktop/electron/browser.ts`: 4583-4585, 4591-4593, 4600-4602, 4609-4611, 4618-4620,
    4632-4634, 4640-4642, 4650-4652, 4658-4660, 4666-4668, 4674-4676, 4690-4692, 4704-4706,
    4713-4715, 4734-4736, 4753-4755, 4765-4767, 4817-4819, 4823-4825, 3172-3174, 3185-3187,
    3194-3196, 3204-3206, 3275-3277, 4012-4014
  - Check: browser.test.ts and browser-chrome-ipc.test.ts assert reply objects; tsc checks the shape

- **Clicking a native context menu item is written out six times** (013-10): Repeated logic, 42
  lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 2954-2962, 3102-3110, 3177-3185, 3192-3196, 4599-4605,
    5081-5089
  - Keep: `apps/desktop/electron/browser.test.ts:3014`
  - Check: apps/desktop/electron/browser.test.ts

- **Launcher tests repeat the fake execFile, enoent and error-code helpers** (015-25): Repeated
  logic, 42 lines, low risk
  - `apps/desktop/electron/launcher-context.test.ts`: 36-60, 84-89, 90-102
  - `apps/desktop/electron/launcher-windows.test.ts`: 41-46, 91-100
  - Keep: `apps/desktop/electron/launcher-files.test.ts:44`
  - Check: apps/desktop/electron/launcher-context.test.ts,
    apps/desktop/electron/launcher-files.test.ts and apps/desktop/electron/launcher-windows.test.ts

- **Microsoft sign-in check is pasted into both runs of the extension check** (019-6): Repeated
  logic, 41 lines, low risk
  - `apps/desktop/scripts/check-browser-extensions-native.mjs`: 901-944
  - Keep: `apps/desktop/scripts/check-browser-extensions-native.mjs:627`
  - Check: node apps/desktop/scripts/check-browser-extensions-native.mjs --websites (manual, needs
    network). CI runs the script without --websites, so it only proves that the harness still builds

- **Graphical session checks inside actions that a visible window must start** (015-14): Impossible
  case, 40 lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 885-888, 1886-1892, 2007-2013, 2182-2188
  - `apps/desktop/electron/launcher-files.test.ts`: 600-607, 800-806
  - Check: apps/desktop/electron/launcher-files.test.ts

- **Hand-written ANSI escape parser instead of stripVTControlCharacters** (015-9): Reinvented
  library code, 39 lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 449-488
  - Check: apps/desktop/electron/launcher-files.test.ts

- **Bounded response reader joins byte chunks by hand** (015-19): Reinvented library code, 39 lines,
  low risk
  - `apps/desktop/electron/launcher-rates.ts`: 157-211
  - Check: apps/desktop/electron/launcher-rates.test.ts

- **execCommand and the control character check are copied from launcher-files** (015-6): Repeated
  logic, 38 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 37, 266-273, 383-412
  - Keep: `apps/desktop/electron/launcher-files.ts:889`
  - Check: apps/desktop/electron/launcher-context.test.ts and
    apps/desktop/electron/launcher-files.test.ts

- **Storage read, write and queue counters with a stats command nobody sends** (012-4): Unused code,
  37 lines, low risk
  - `apps/desktop/electron/browser-storage.ts`: 306-307, 324-325, 553, 577, 736, 811, 821-822,
    855-857, 873, 877, 910-911, 920-921, 926-932
  - `apps/desktop/electron/browser-storage-ipc.ts`: 25, 82-83, 90-91
  - `packages/protocol/src/runtime/previews/previews.ts`: 1763
  - `apps/desktop/electron/browser-storage.test.ts`: 145-148, 314
  - Check: apps/desktop/electron/browser-storage.test.ts:123-150 and 290-315, and tsc

- **handle() gets a permission argument equal to its default at nine sites** (008-14): No effect, 36
  lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 696-698, 704-706, 942-944, 952-954,
    1029-1031, 1050-1052, 1229-1231, 1257-1259, 1260-1262, 1281-1283, 1284-1286, 1300-1302,
    1303-1305, 1312-1314, 1315-1317, 1324-1326, 1327-1329, 1331-1333
  - Check: browser-extension-browser-apis.test.ts, browser-extension-extended-apis.test.ts and
    test:browser-extensions:native

- **Chrome import has five limits and a dialog hook that nobody sets** (011-21): Unused option, 36
  lines, low risk
  - `apps/desktop/electron/browser-profile-import.ts`: 1-6, 12, 20, 66, 69-72, 76-84, 284, 287-288,
    349-350, 380-383, 437-441
  - `apps/desktop/electron/browser-profile-import-snss.ts`: 56, 371
  - Check: apps/desktop/electron/browser-profile-import.test.ts:895-1040

- **Move test builds its own second window and spells out the shared show command** (013-12):
  Repeated logic, 36 lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 3358-3375, 3391-3398, 3450-3457, 3551-3558
  - Keep: `apps/desktop/electron/browser.test.ts:3890`
  - Check: apps/desktop/electron/browser.test.ts:3355-3496 and :3532-3564

- **browser-policy.ts re-exports 29 names from its three sibling modules** (011-1): Pass-through
  layer, 35 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 1387-1423
  - `apps/desktop/electron/browser-policy.test.ts`: 10-11, 13-14, 16
  - Keep: `apps/desktop/electron/browser-policy-native.ts:5`
  - Check: tsc and apps/desktop/electron/browser-policy.test.ts

- **isErrnoCode and windowsPowerShellPath are copied into two more launcher files** (016-5):
  Repeated logic, 34 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 188-196, 1167-1176
  - `apps/desktop/electron/launcher-files.ts`: 520-527, 875-884
  - Keep: `apps/desktop/electron/launcher-windows.ts:432`
  - Check: launcher-files.test.ts, launcher-context.test.ts, launcher-windows.test.ts; tsc

- **Chrome app-window wrappers that only tests and one check script call** (007-1): Unused code, 32
  lines, low risk
  - `apps/desktop/electron/browser-chrome.ts`: 20-21, 549-553, 608-625
  - `apps/desktop/electron/browser-chrome.test.ts`: 26, 32, 792-794, 957-963
  - Keep: `apps/desktop/electron/browser-chrome.ts:570`
  - Check: apps/desktop/electron/browser-chrome.test.ts and tsc; the .mjs script is run by hand only
    (docs/browser-workspace.md:760)

- **Launcher file functions check arguments that the IPC schema already decoded** (015-12):
  Impossible case, 32 lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 87, 105-112, 1178-1180, 1605-1611, 2263-2266
  - `apps/desktop/electron/launcher-files.test.ts`: 18-19, 180, 208-213
  - Check: apps/desktop/electron/launcher-files.test.ts

- **Finding a registered page IPC listener is repeated in 12 tests** (013-9): Repeated logic, 31
  lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 1164-1167, 1189-1192, 1491-1494, 1544-1547, 1735-1737,
    1908-1911, 3273-3274, 3402-3405, 3414-3417, 3722-3725, 3801-3804, 3830-3835, 4615-4618
  - Keep: `apps/desktop/electron/browser.test.ts:1164`
  - Check: apps/desktop/electron/browser.test.ts

- **Hand-written copies of the Cua Driver SDK types** (014-12): Redundant type, 31 lines, low risk
  - `apps/desktop/electron/cua-host.ts`: 13-21, 46-72, 83-87
  - Check: tsc for apps/desktop; cua-host.test.ts

- **Control and bidi characters are removed with character loops instead of a regex** (015-8):
  Reinvented library code, 31 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 255-265, 274-281
  - `apps/desktop/electron/launcher-files.ts`: 489-503
  - Check: apps/desktop/electron/launcher-context.test.ts and
    apps/desktop/electron/launcher-files.test.ts

- **Policy location check and its two result objects are written out four times** (011-12): Repeated
  logic, 30 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 366-375, 385-409, 417-441, 446-455
  - Check: apps/desktop/electron/browser-policy.test.ts:96-113 and :776-1063

- **Cache epoch protects a mid-request cache clear that only a test performs** (015-21): Unused
  code, 30 lines, low risk
  - `apps/desktop/electron/launcher-rates.ts`: 52, 321, 360, 370, 372, 383, 385, 411, 413
  - `apps/desktop/electron/launcher-rates.test.ts`: 326-346
  - Check: apps/desktop/electron/launcher-rates.test.ts

- **offerLink onInternal callback and boolean result have no production caller** (016-6): Unused
  option, 30 lines, low risk
  - `apps/desktop/electron/links.ts`: 25-29, 53-63
  - `apps/desktop/electron/links.test.ts`: 61-80
  - Check: links.test.ts; scripts/check-detached-browser-links-native.mjs is manual

- **MockDownloadItem repeats the type of the object its factory returns** (007-11): Redundant type,
  29 lines, low risk
  - `apps/desktop/electron/browser-downloads-resume.test.ts`: 62-91
  - Keep: `apps/desktop/electron/browser-downloads-resume.test.ts:105`
  - Check: tsc and apps/desktop/electron/browser-downloads-resume.test.ts

- **groupId and extra fields on stored tabs and bookmarks that no writer sets** (012-6): Unused
  option, 29 lines, low risk
  - `apps/desktop/electron/browser-storage.ts`: 24, 27, 46, 120-151, 162, 165, 179, 546
  - `apps/desktop/electron/browser-storage.test.ts`: 249, 252
  - Check: apps/desktop/electron/browser-storage.test.ts and tsc

- **Extended extension APIs rebuild allowed, resolveTab and emit from their only caller** (009-8):
  Repeated logic, 28 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 503-505, 519-539, 556-563, 763-767
  - Keep: `apps/desktop/electron/browser-extension-browser-apis.ts:407`
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts and
    browser-extension-browser-apis.test.ts

- **toElectronProxyConfig copies a config that already has the Electron shape** (011-32): No effect,
  28 lines, low risk
  - `apps/desktop/electron/browser-proxy.ts`: 41-56, 95-97
  - `apps/desktop/electron/browser-proxy.test.ts`: 8, 35-43
  - Check: apps/desktop/electron/browser-proxy.test.ts:46-76

- **JSON reputation entries build the same metadata object in four branches** (011-19): Repeated
  logic, 27 lines, low risk
  - `apps/desktop/electron/browser-policy-reputation.ts`: 450-492
  - Check: apps/desktop/electron/browser-policy-reputation.test.ts:31-133

- **Cua host diagnostics snapshot that no client reads** (014-11): Unused code, 26 lines, low risk
  - `apps/desktop/electron/cua-host.ts`: 30-36, 42, 171-182, 233, 288, 298, 357, 365, 367, 404
  - Check: cua-host.test.ts (start, exit, restart over HTTP); it does not assert diagnostics

- **Folder sync handles a deleted flag nobody sends and is sent a time nobody reads** (009-21):
  Unused code, 24 lines, low risk
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 265-282
  - `packages/extension-tasks/src/browser/browser-folder-sync-panel.tsx`: 141, 146
  - `apps/desktop/electron/browser-folder-sync-ipc.test.ts`: 77, 119, 134, 161
  - Check: apps/desktop/electron/browser-folder-sync-ipc.test.ts and the extension-tasks typecheck

- **Blocked policy decisions carry a surface, and the error copies code and decision, unread**
  (011-8): Unused code, 24 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 119, 131-132, 137-138, 803, 823, 860, 989, 1004,
    1016, 1027, 1075, 1090, 1101, 1117, 1131, 1143, 1168, 1208, 1221, 1231, 1246, 1259
  - Check: tsc and apps/desktop/electron/browser-policy.test.ts

- **Console ring parses positional console-message arguments that Electron 45 never needs** (006-1):
  Old support nobody needs, 23 lines, low risk
  - `apps/desktop/electron/browser-cdp.ts`: 144-150, 538-563
  - Check: apps/desktop/electron/browser-cdp.test.ts:387-475 after line 456 uses the object form;
    tsc

- **Four copies of "origin of an HTTP or HTTPS URL, else undefined"** (007-15): Repeated logic, 23
  lines, low risk
  - `apps/desktop/electron/browser-devices.ts`: 10-17
  - `apps/desktop/electron/browser-zoom.ts`: 62-69
  - `apps/desktop/electron/browser-external-handoff.ts`: 21-31
  - Keep: `apps/desktop/electron/browser-media.ts:210`
  - Check: apps/desktop/electron/browser-devices.test.ts, browser-zoom.test.ts,
    browser-external-handoff.test.ts, browser-media.test.ts

- **Three copies of "mark this resume as interrupted"** (008-6): Repeated logic, 23 lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 751-764, 1147-1160, 1203-1216
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283), cases at :581 and :775

- **The page translation state type is written out four times** (012-10): Repeated logic, 23 lines,
  low risk
  - `apps/desktop/electron/browser-translate.ts`: 43-58, 96-103, 120-127
  - Keep: `apps/desktop/electron/browser-translate.ts:43`
  - Check: tsc. No unit test exists for browser-translate.ts

- **Nine copies of the same two "excluded from application context" errors** (015-7): Repeated
  logic, 23 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 515-518, 558-561, 572-575, 868-871, 909-912,
    919-922, 1181-1184, 1220-1223, 1228-1231
  - Check: apps/desktop/electron/launcher-context.test.ts

- **Thread window repeats the settings window focus and crash-reload helpers** (018-7): Repeated
  logic, 23 lines, low risk
  - `apps/desktop/electron/thread-window.ts`: 20, 24-29, 33-60
  - Keep: `apps/desktop/electron/settings-window.ts:68`
  - Check: thread-window.test.ts:178 (reload once per minute, then ask, then close)

- **evaluateWindowOpenUrl only trims and forwards to evaluateMainFrameUrl** (011-4): Pass-through
  layer, 22 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 239-242, 1057-1067, 1299
  - `apps/desktop/electron/browser-policy.test.ts`: 301-306
  - Keep: `apps/desktop/electron/browser-policy.ts:974`
  - Check: apps/desktop/electron/browser-policy.test.ts:261-269

- **Two network tests repeat the steps of their neighbours** (016-13): Repeated test, 22 lines, low
  risk
  - `apps/desktop/electron/local-runtime.test.ts`: 493-504, 520-529
  - Keep: `apps/desktop/electron/local-runtime.test.ts:505`
  - Check: local-runtime.test.ts:479 and 505

- **Numbered section banners repeat the names of the handlers below them** (009-13): Comment repeats
  code, 21 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 585-587, 787-789, 878-880,
    1040-1042, 1080-1082, 1206-1209, 1256-1258
  - Check: no test covers this and none is needed for comments

- **External app handoff with the same options and catch is written four times** (014-3): Repeated
  logic, 21 lines, low risk
  - `apps/desktop/electron/browser.ts`: 2445-2453, 2459-2467, 2515-2523, 2839-2847
  - Check: browser-external-handoff tests cover the controller; no test covers each of the four call
    sites

- **"Cookie-free" fetch wrapper around Node fetch, which has no cookie store** (018-4): No effect,
  21 lines, low risk
  - `apps/desktop/electron/updates.ts`: 11, 313-315, 320-321, 353-355, 363-364
  - `apps/desktop/electron/browser-webmcp.ts`: 3-10
  - `apps/desktop/electron/browser-webmcp.test.ts`: 5-10
  - Check: updates.test.ts restart and install tests

- **Folder sync config repeats the private fsync-and-rename write of its adapter** (009-20):
  Repeated logic, 20 lines, low risk
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 3-11, 54-65
  - Keep: `apps/desktop/electron/browser-folder-sync.ts:24`
  - Check: apps/desktop/electron/browser-folder-sync-ipc.test.ts

- **Task launcher probes for Electron methods that always exist; only the test mock lacks them**
  (018-1): Impossible case, 20 lines, low risk
  - `apps/desktop/electron/task-launcher.ts`: 50-55, 111-118, 125-126, 129-139, 166-169
  - `apps/desktop/electron/task-launcher.test.ts`: 91-94
  - Check: task-launcher.test.ts and task-launcher-verification.test.ts; tsc

- **Saved window colors and title bar options are spelled out again in every window** (018-6):
  Repeated logic, 20 lines, low risk
  - `apps/desktop/electron/thread-window.ts`: 90-92, 101-105
  - `apps/desktop/electron/settings-window.ts`: 117-119, 131-135
  - `apps/desktop/electron/main.ts`: 549-551, 559-566
  - `apps/desktop/electron/task-launcher.ts`: 34-39
  - `apps/desktop/electron/input-preview.ts`: 19-24
  - Keep: `apps/desktop/electron/browser-window.ts:36`
  - Check: thread-window, browser-window, settings-window, input-preview and task-launcher tests;
    tsc

- **window.dovo type lists six members that no typed reader uses** (019-1): Unused code, 20 lines,
  low risk
  - `apps/desktop/src/vite-env.d.ts`: 10, 13, 20, 49-65
  - Check: pnpm --filter @dovo/desktop typecheck

- **Extension manager offers tabGroups() and sidePanelOptions() to tests only** (009-3): Unused
  code, 19 lines, low risk
  - `apps/desktop/electron/browser-extensions.ts`: 1194-1203
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 1514-1515
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 1386-1389
  - `apps/desktop/electron/browser-extensions.test.ts`: 1260, 1263-1264
  - `apps/desktop/electron/browser-extension-extended-apis.test.ts`: 447, 449
  - Check: apps/desktop/electron/browser-extensions.test.ts and
    apps/desktop/electron/browser-extension-extended-apis.test.ts, plus the desktop typecheck

- **Tab group types written twice beside their schema and summary type** (009-6): Redundant type, 19
  lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 15-24, 467-476
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:131`
  - Check: desktop typecheck

- **Protocol handler registration copies the request twice for a result nobody uses** (011-30):
  Unused code, 19 lines, low risk
  - `apps/desktop/electron/browser-protocol-handlers.ts`: 161-169, 183-191, 242
  - `apps/desktop/electron/browser-protocol-handlers.test.ts`: 53
  - Check: apps/desktop/electron/browser-protocol-handlers.test.ts:40-65

- **Duplicate removal in Chrome path lists that are only looped over** (007-9): No effect, 18 lines,
  low risk
  - `apps/desktop/electron/browser-chrome.ts`: 241-254, 259-270, 297, 302-304
  - Check: apps/desktop/electron/browser-chrome.test.ts:298-345 and 441-489

- **parseWebUrl is defined three times in the Electron folder** (008-19): Repeated logic, 18 lines,
  low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 375-384
  - `apps/desktop/electron/browser-bookmarks.ts`: 36-45
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:249`
  - Check: browser-bookmarks.test.ts and browser-extension-browser-apis.test.ts

- **Skipped page elements are listed in a Set and again in a closest() selector** (012-11): Repeated
  logic, 18 lines, low risk
  - `apps/desktop/electron/browser-translate.ts`: 26-42, 74
  - Keep: `apps/desktop/electron/browser-translate.ts:76`
  - Check: no test covers this

- **Two tests reset debugger and script mocks to what beforeEach already sets** (013-8): No effect,
  18 lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 2450-2458, 3486-3494
  - Keep: `apps/desktop/electron/browser.test.ts:318`
  - Check: apps/desktop/electron/browser.test.ts:2422 and :3355

- **Emitting a webContents event to all registered listeners is written nine times** (013-11):
  Repeated logic, 18 lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 3316-3317, 4576-4578, 4580-4582, 4584-4586, 4799-4803,
    4847-4849, 4881-4883, 4899-4901
  - Keep: `apps/desktop/electron/browser.test.ts:4747`
  - Check: apps/desktop/electron/browser.test.ts

- **Two hand-written waits for a server to listen instead of events.once** (017-14): Reinvented
  library code, 18 lines, low risk
  - `apps/desktop/electron/port-forwards.ts`: 173-192
  - `apps/desktop/electron/remote-updates.ts`: 146-153
  - Check: apps/desktop/electron/port-forwards.test.ts and
    apps/desktop/electron/remote-updates.test.ts

- **Download fixture options that no test passes** (007-12): Unused option, 17 lines, low risk
  - `apps/desktop/electron/browser-downloads-resume.test.ts`: 56, 58-59, 130, 134, 142-144, 151-153,
    216, 222-225, 238, 245
  - Check: apps/desktop/electron/browser-downloads-resume.test.ts and tsc

- **Three copies of the clean absolute path check for policy files, feeds and ProgramData**
  (011-11): Repeated logic, 17 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 315-334
  - Keep: `apps/desktop/electron/browser-policy-reputation.ts:146`
  - Check: apps/desktop/electron/browser-policy.test.ts:89-94 and :836-846

- **Three identical invalid-state objects in loadStateFromLocation** (011-13): Repeated logic, 17
  lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 706-710, 712-714, 718-723, 725-728, 731-736, 738-741
  - Check: apps/desktop/electron/browser-policy.test.ts:154-219

- **Settings window guards app.getPath, screen and a target that is already decoded** (017-23):
  Impossible case, 17 lines, low risk
  - `apps/desktop/electron/settings-window.ts`: 24-30, 33-34, 45-46, 54-61, 107
  - Check: apps/desktop/electron/settings-window.test.ts

- **Launcher file registry stores a name and a time that nothing reads** (015-11): Unused code, 16
  lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 81, 83, 724-728, 734-739, 744-749
  - Check: tsc and apps/desktop/electron/launcher-files.test.ts

- **browser-cdp test repeats the wait-for-open WebSocket block five times** (006-6): Repeated logic,
  15 lines, low risk
  - `apps/desktop/electron/browser-cdp.test.ts`: 64-67, 160-163, 244-247, 352-355, 438-441
  - Check: apps/desktop/electron/browser-cdp.test.ts itself

- **nativeMessaging restart test repeats the general restart test** (009-18): Repeated test, 15
  lines, low risk
  - `apps/desktop/electron/browser-extensions.test.ts`: 681-695
  - Keep: `apps/desktop/electron/browser-extensions.test.ts:358`
  - Check: apps/desktop/electron/browser-extensions.test.ts:358

- **Storage writer queue limit, default error handler and zero-delay branch** (012-5): Unused
  option, 15 lines, low risk
  - `apps/desktop/electron/browser-storage.ts`: 842-848, 891-894, 896-900
  - Check: apps/desktop/electron/browser-storage.test.ts:123-150 and 290-315, and tsc

- **Retry after a failed navigation is tested twice** (012-17): Repeated test, 15 lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 736-751
  - Keep: `apps/desktop/electron/browser.test.ts:536`
  - Check: apps/desktop/electron/browser.test.ts:536-545

- **Rate date is validated by parsing year, month and day by hand** (015-20): Reinvented library
  code, 15 lines, low risk
  - `apps/desktop/electron/launcher-rates.ts`: 16, 69-92
  - Check: apps/desktop/electron/launcher-rates.test.ts

- **Three connection tests set and reset fake timers that the fixture already manages** (017-24): No
  effect, 15 lines, low risk
  - `apps/desktop/electron/runtime-connections.test.ts`: 766-767, 789-791, 819-820, 867-869,
    873-874, 911-913
  - Check: apps/desktop/electron/runtime-connections.test.ts

- **isDirectoryWithinDownloadsRoot copies isPathWithinDownloadsRoot** (008-2): Repeated logic, 14
  lines, low risk
  - `apps/desktop/electron/browser-downloads-resume.ts`: 104-120
  - Keep: `apps/desktop/electron/browser-downloads-resume.ts:121`
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283)

- **typeof probes for Electron modules and WebContents methods that always exist** (008-16):
  Impossible case, 14 lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 450-451, 493-495, 512, 515,
    1085-1087, 1159, 1164, 1526-1530, 1563, 1566
  - Check: browser-extension-browser-apis.test.ts, browser-extension-extended-apis.test.ts and
    test:browser-extensions:native

- **typeof and presence probes for Electron session, cookie and tab methods** (009-10): Impossible
  case, 14 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 551-553, 579-582, 1051-1053, 1270,
    1355, 1377-1382, 1413, 1416, 1441, 1443
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts (cookies and tab tests) and
    the desktop typecheck

- **URL policy helpers check again what their callers already guarantee** (011-17): Impossible case,
  14 lines, low risk
  - `apps/desktop/electron/browser-policy-patterns.ts`: 97, 176-186, 223, 414
  - `apps/desktop/electron/browser-policy-reputation.ts`: 162-164
  - Check: apps/desktop/electron/browser-policy-reputation.test.ts:71-126 and
    browser-policy.test.ts:332-371

- **BrowserStorageIpcCommand repeats BrowserStorageCommand from the protocol package** (012-7):
  Redundant type, 14 lines, low risk
  - `apps/desktop/electron/browser-storage-ipc.ts`: 7-8, 11-21, 24, 26
  - Keep: `packages/protocol/src/runtime/previews/previews.ts:1749`
  - Check: tsc over apps/desktop

- **Seven copies of the start-child-and-emit-ready block** (016-14): Repeated logic, 14 lines, low
  risk
  - `apps/desktop/electron/local-runtime.test.ts`: 209-212, 534-537, 581-584, 646-649, 662-665,
    680-683, 711-714
  - Check: the tests themselves

- **Runtime pool code repeats a selection check, a backoff timer and a lease reset** (017-21):
  Repeated logic, 14 lines, low risk
  - `apps/desktop/electron/runtime-connections.ts`: 196-201, 234-239, 542-557
  - Keep: `apps/desktop/electron/runtime-connections.ts:151`
  - Check: apps/desktop/electron/runtime-connections.test.ts

- **macOS and Linux ClamAV discovery loops differ only in their path lists** (007-19): Repeated
  logic, 13 lines, low risk
  - `apps/desktop/electron/browser-download-scanner.ts`: 360-400
  - Check: apps/desktop/electron/browser-download-scanner.test.ts:118-191

- **Nine browsingData handlers differ only in one key** (008-15): Repeated logic, 13 lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 808-834
  - Check: browser-extension-browser-apis.test.ts, browser-extension-extended-apis.test.ts and
    test:browser-extensions:native

- **browser-extensions.ts re-exports six extension types that nobody imports from it** (009-2):
  Pass-through layer, 13 lines, low risk
  - `apps/desktop/electron/browser-extensions.ts`: 49-51, 54, 58-66
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:15`
  - Check: desktop typecheck

- **Target window lookup written three times in tab move, group move and group create** (009-7):
  Repeated logic, 13 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 681-689, 729-739, 821-830
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:821`
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts covers the successful
    moves; no test covers the refusal branches

- **Four functions repeat the same read of one saved browser profile** (010-5): Repeated logic, 13
  lines, low risk
  - `apps/desktop/electron/browser-language.ts`: 23-28, 31-37, 59-66, 69-72
  - Keep: `apps/desktop/electron/browser-language.ts:69`
  - Check: browser-language.test.ts covers websiteSearchUrl and keepBrowserSessionCookies;
    websiteCustomization and configureBrowserLanguage have no direct test

- **Session and Tabs parsing repeat the navigation and selected-index handlers** (011-28): Repeated
  logic, 13 lines, low risk
  - `apps/desktop/electron/browser-profile-import-snss.ts`: 463-478, 556-559, 561-568, 575-582
  - Keep: `apps/desktop/electron/browser-profile-import-snss.ts:442`
  - Check: apps/desktop/electron/browser-profile-import.test.ts:524-826

- **TRANSLATE\_TARGET\_LANGUAGES is an unused copy of the language list in the overlay** (012-9):
  Unused code, 13 lines, low risk
  - `apps/desktop/electron/browser-translate.ts`: 6-18
  - Check: tsc

- **Three context menu items build the same browser:context-action message** (013-6): Repeated
  logic, 13 lines, low risk
  - `apps/desktop/electron/browser.ts`: 2147-2154, 2243-2250, 2339-2346
  - Keep: `apps/desktop/electron/browser.ts:2147`
  - Check: apps/desktop/electron/browser.test.ts:2967-2974 for the selection item and tsc; no unit
    test covers the page and translate items

- **Second copy of the X11 command fake to make two tools missing** (015-26): Repeated logic, 13
  lines, low risk
  - `apps/desktop/electron/launcher-windows.test.ts`: 445-459
  - Keep: `apps/desktop/electron/launcher-windows.test.ts:417`
  - Check: apps/desktop/electron/launcher-windows.test.ts

- **Second test for switching stable to nightly reaches the same branch** (018-10): Repeated test,
  13 lines, low risk
  - `apps/desktop/electron/updates.test.ts`: 757-770
  - Keep: `apps/desktop/electron/updates.test.ts:616`
  - Check: updates.test.ts:616 with the moved assertion

- **Seven call sites repeat the same verifyDurableResume options** (008-8): Repeated logic, 12
  lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 228, 276-279, 675-678, 776-780, 931-934,
    1073-1076, 1264-1267, 1394-1398
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283)

- **scan() options that no caller passes** (008-9): Unused option, 12 lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 1293-1308
  - Check: browser-downloads.test.ts :559, :588, :674

- **fontSetDetails repeats the fontDetails schema to add fontId** (008-20): Repeated logic, 12
  lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 313-325
  - Keep: `apps/desktop/electron/browser-extension-browser-apis.ts:301`
  - Check: browser-extension-browser-apis.test.ts:693-708

- **browserPaymentOrigin is the same function in the desktop app and extension-tasks** (010-9):
  Repeated across packages, 12 lines, low risk
  - `apps/desktop/electron/browser-payment.ts`: 61-78
  - Keep: `packages/extension-tasks/src/browser/browser-payment.tsx:67`
  - Check: browser-payment.test.ts:257 and browser-payment-dialog.test.ts:115

- **Navigation policy context carries source and isExtensionUrl, which change no result** (011-5):
  Unused code, 12 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 144-145, 1047
  - `apps/desktop/electron/browser.ts`: 295-296, 1532-1535
  - `apps/desktop/electron/browser-policy.test.ts`: 271-273, 297
  - Check: tsc and apps/desktop/electron/browser-policy.test.ts:269-274

- **browser-profile-import.ts re-exports limits, types and a parser that no product code uses**
  (011-22): Pass-through layer, 12 lines, low risk
  - `apps/desktop/electron/browser-profile-import.ts`: 24-34
  - `apps/desktop/electron/browser-profile-import.test.ts`: 23, 30
  - Keep: `apps/desktop/electron/browser-profile-import-snss.ts:365`
  - Check: tsc

- **clipboard.availableFormats probe for an API that Electron 45 does not have** (014-16): Old
  support nobody needs, 12 lines, low risk
  - `apps/desktop/electron/desktop-palette.ts`: 380-391
  - Check: desktop-palette.test.ts clipboard history tests

- **Port forward stop wraps two calls that never throw** (017-13): Impossible case, 12 lines, low
  risk
  - `apps/desktop/electron/port-forwards.ts`: 326-332, 334-340
  - Check: apps/desktop/electron/port-forwards.test.ts

- **Runtime pool object with 15 default fields is built in two places** (017-19): Repeated logic, 12
  lines, low risk
  - `apps/desktop/electron/runtime-connections.ts`: 106-121, 209-224
  - Keep: `apps/desktop/electron/runtime-connections.ts:106`
  - Check: apps/desktop/electron/runtime-connections.test.ts

- **Page URL checks that cannot fail after the protocol and control-character checks** (007-4):
  Impossible case, 11 lines, low risk
  - `apps/desktop/electron/browser-chrome.ts`: 202-203, 209-218
  - Check: apps/desktop/electron/browser-chrome.test.ts:182-219

- **Guard and test for a session without createInterruptedDownload** (008-4): Impossible case, 11
  lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 1095-1097
  - `apps/desktop/electron/browser-downloads-resume.test.ts`: 179, 193, 195, 881-885
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283)

- **Policy state records a loadedAt time that nothing reads** (011-7): Unused code, 11 lines, low
  risk
  - `apps/desktop/electron/browser-policy.ts`: 179, 309, 671, 674, 681, 702, 711, 724, 737, 748, 910
  - Check: tsc

- **typeof checks for Electron methods that the bundled Electron always has** (013-2): Impossible
  case, 11 lines, low risk
  - `apps/desktop/electron/browser.ts`: 241, 273, 597-598, 631-632, 1269-1275, 1712-1715
  - Check: tsc, apps/desktop/electron/browser.test.ts and
    apps/desktop/electron/browser-chrome-ipc.test.ts

- **registerCuaHost only forwards three arguments to createCuaHostController** (014-14):
  Pass-through layer, 11 lines, low risk
  - `apps/desktop/electron/cua-host.ts`: 536-547
  - Keep: `apps/desktop/electron/cua-host.ts:221`
  - Check: main.test.ts; tsc

- **Launcher file code keeps flags, counters and list entries that change no result** (015-16): No
  effect, 11 lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 300-301, 704, 921, 930-931, 936-937, 1338-1339, 1437,
    1451
  - Check: apps/desktop/electron/launcher-files.test.ts

- **App discovery builds the same row and the same name map once per platform** (017-7): Repeated
  logic, 11 lines, low risk
  - `apps/desktop/electron/palette-apps.ts`: 784-815
  - Keep: `apps/desktop/electron/palette-apps.ts:803`
  - Check: apps/desktop/electron/palette-apps.test.ts

- **Paste and icon code probes for Electron APIs that always exist** (017-9): Impossible case, 11
  lines, low risk
  - `apps/desktop/electron/palette-apps.ts`: 615, 619-621, 634, 1055, 1060, 1063-1071
  - Check: apps/desktop/electron/palette-apps.test.ts

- **First poll of a new runtime pool is scheduled twice** (017-20): Repeated logic, 11 lines, low
  risk
  - `apps/desktop/electron/runtime-connections.ts`: 300-310
  - Keep: `apps/desktop/electron/runtime-connections.ts:171`
  - Check: apps/desktop/electron/runtime-connections.test.ts

- **Assertions that repeat an exact toEqual or toBe just above them** (007-3): Repeated test, 10
  lines, low risk
  - `apps/desktop/electron/browser-chrome.test.ts`: 165-167, 257, 508, 710, 742-745
  - Keep: `apps/desktop/electron/browser-chrome.test.ts:164`
  - Check: apps/desktop/electron/browser-chrome.test.ts:164, 255-256, 501-507, 709, 736-741

- **Two copies of "drop resume metadata and turn canResume off" in resume()** (008-7): Repeated
  logic, 10 lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 1079-1087, 1110-1118
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283), cases at :492 and :1074

- **Scanner types re-exported from browser-downloads.ts for two tests only** (008-11): Pass-through
  layer, 10 lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 14-15, 35-43
  - Check: tsc for the source; the test type imports are erased at run time

- **Test repeats its own permission table to narrow a string** (010-7): Redundant type, 10 lines,
  low risk
  - `apps/desktop/electron/browser-media.test.ts`: 991-1000
  - Check: The test itself; the checked type matters only where test files are type-checked

- **Payment page script probes for DOM methods that Electron always has** (010-11): Impossible case,
  10 lines, low risk
  - `apps/desktop/electron/browser-payment.ts`: 210-214, 215-217, 222, 231, 241
  - Check: browser-payment.test.ts and check-browser-page-tools-native.mjs
    (test:browser-apis:native, check.yml:283)

- **cloneResult copies a rate result that no caller changes** (015-22): No effect, 10 lines, low
  risk
  - `apps/desktop/electron/launcher-rates.ts`: 311-319
  - `apps/desktop/electron/launcher-rates.test.ts`: 232
  - Check: apps/desktop/electron/launcher-rates.test.ts

- **Rates module checks its own constant URL and arguments that IPC already decoded** (015-23):
  Impossible case, 10 lines, low risk
  - `apps/desktop/electron/launcher-rates.ts`: 2, 15, 59-61, 99-101
  - `apps/desktop/electron/launcher-rates.test.ts`: 100-101
  - Check: apps/desktop/electron/launcher-rates.test.ts

- **System Settings alias list is written out twice** (017-8): Repeated logic, 10 lines, low risk
  - `apps/desktop/electron/palette-apps.ts`: 32-44
  - Keep: `apps/desktop/electron/palette-apps.ts:19`
  - Check: apps/desktop/electron/palette-apps.test.ts

- **Default zoom settings object written three times** (008-21): Repeated logic, 9 lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 679-683, 994-1000, 1016-1020
  - Check: browser-extension-browser-apis.test.ts (zoom cases)

- **keyId is a second copy of the extension ID derivation in browser-web-store.ts** (009-16):
  Repeated logic, 9 lines, low risk
  - `apps/desktop/electron/browser-extensions.ts`: 266-274
  - Keep: `apps/desktop/electron/browser-web-store.ts:20`
  - Check: apps/desktop/electron/browser-extensions.test.ts (installs with a manifest key)

- **Password store repeats its schema as a mutable type and copies arrays to fit it** (010-15):
  Redundant type, 9 lines, low risk
  - `apps/desktop/electron/browser-passwords.ts`: 32-35, 130-136
  - Check: browser-passwords.test.ts and tsc

- **Nine more communication-app URLs reach one branch in the keep-awake test** (013-7): Repeated
  test, 9 lines, low risk
  - `apps/desktop/electron/browser.test.ts`: 1621-1629
  - Check: packages/protocol/src/runtime/previews/browser-tab-lifecycle.test.ts:25-46

- **Three hand-written promise timeouts in one command handler** (014-4): Repeated logic, 9 lines,
  low risk
  - `apps/desktop/electron/browser.ts`: 4383, 4413-4421, 4428-4437, 4469-4475
  - Check: browser.test.ts:2772 asserts the selection timeout text; the other two timeouts have no
    test

- **Tests import main again after beforeAll loaded it** (016-20): No effect, 9 lines, low risk
  - `apps/desktop/electron/main.test.ts`: 242, 303, 325, 352, 389, 414, 438, 464, 516
  - Keep: `apps/desktop/electron/main.test.ts:207`
  - Check: main.test.ts itself

- **Bookmark search tests title and URL separately before a joined test that covers both** (006-12):
  No effect, 8 lines, low risk
  - `apps/desktop/electron/browser-bookmarks.ts`: 228, 235-242
  - Check: apps/desktop/electron/browser-bookmarks.test.ts:45-46

- **Identity and disposed re-checks with no await since the first check** (008-5): Impossible case,
  8 lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 455, 463, 469-473, 1358
  - Check: browser-downloads.test.ts (clean scan reuse at :299, replaced files at :423, dispose at
    :598)

- **History search sorts by hand-checking for ascending order before calling sort** (010-2): No
  effect, 8 lines, low risk
  - `apps/desktop/electron/browser-history.ts`: 411-419
  - Check: browser-history.test.ts (order and bounds)

- **Policy controller options autoReload and macOsPreferenceDomains are never set** (011-6): Unused
  option, 8 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 200-201, 203-204, 358, 935, 947, 956
  - Check: tsc

- **pathBasename and pathDirname choose a Windows variant that node:path already chooses** (015-15):
  Impossible case, 8 lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 568-575
  - Check: apps/desktop/electron/launcher-files.test.ts

- **Context code tests for results that its scripts and earlier checks never give** (015-17):
  Impossible case, 8 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 309-310, 355, 373, 914-918
  - Check: apps/desktop/electron/launcher-context.test.ts

- **Empty-string and equality guards before lookups that already return false** (015-18): No effect,
  8 lines, low risk
  - `apps/desktop/electron/launcher-context.ts`: 206, 207-209, 216, 219, 236, 240, 250
  - Check: apps/desktop/electron/launcher-context.test.ts

- **Desktop update bridge loops over two paths and always skips the second** (017-15): No effect, 8
  lines, low risk
  - `apps/desktop/electron/remote-updates.ts`: 178, 181-186, 199
  - Check: apps/desktop/electron/remote-updates.test.ts

- **The same page URL error text is written out for each check** (007-5): Repeated logic, 7 lines,
  low risk
  - `apps/desktop/electron/browser-chrome.ts`: 181-184, 187-189, 194-196, 205-207
  - Keep: `apps/desktop/electron/browser-chrome.ts:183`
  - Check: apps/desktop/electron/browser-chrome.test.ts:192-219

- **Document PiP test setup takes and returns values no test uses** (007-13): Unused code, 7 lines,
  low risk
  - `apps/desktop/electron/browser-document-pip.test.ts`: 44, 46, 95-96, 135-136, 139-140
  - Check: apps/desktop/electron/browser-document-pip.test.ts and tsc

- **Extension API test fixtures return members no test reads** (008-24): Unused code, 7 lines, low
  risk
  - `apps/desktop/electron/browser-extension-extended-apis.test.ts`: 338, 341, 348-351
  - `apps/desktop/electron/browser-extension-browser-apis.test.ts`: 216
  - Check: The two test files themselves

- **cookies.getAll copies its parsed filter field by field** (009-11): No effect, 7 lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 1289-1295
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts (cookies.getAll)

- **Picture-in-Picture menu item repeats the live() check and the revision capture** (013-4):
  Repeated logic, 7 lines, low risk
  - `apps/desktop/electron/browser.ts`: 1939, 1947-1953
  - Keep: `apps/desktop/electron/browser.ts:1925`
  - Check: apps/desktop/electron/browser.test.ts:3159-3197

- **try/catch and empty check around parsing an already validated URL** (014-7): Impossible case, 7
  lines, low risk
  - `apps/desktop/electron/browser.ts`: 2192-2198, 2235
  - Check: browser.test.ts:5047 (OTP context menu)

- **Special clipboard fingerprint for long text that is never compared** (014-17): No effect, 7
  lines, low risk
  - `apps/desktop/electron/desktop-palette.ts`: 107-113
  - Check: desktop-palette.test.ts huge paste test just before 421, and 423

- **startPortForward input type is typed out again in the preload** (017-18): Redundant type, 7
  lines, low risk
  - `apps/desktop/electron/preload.ts`: 425-433
  - Keep: `apps/desktop/electron/port-forwards.ts:17`
  - Check: tsc

- **Desktop Vite config has a test block that the test runner never reads** (019-2): Unused code, 7
  lines, low risk
  - `apps/desktop/vite.config.ts`: 17-23
  - Check: pnpm exec vp test apps/desktop/electron

- **Auth challenge carries url, origin and scheme, which the sign-in prompt never reads** (006-7):
  Unused code, 6 lines, low risk
  - `apps/desktop/electron/browser-auth-prompt.ts`: 7-8, 11, 75-76, 79
  - Check: apps/desktop/electron/browser-auth-prompt.test.ts; tsc

- **Windows existence check on a file that stat just read** (007-8): Impossible case, 6 lines, low
  risk
  - `apps/desktop/electron/browser-chrome.ts`: 402-408
  - Check: apps/desktop/electron/browser-chrome.test.ts:441-476 and 660-704

- **Match pattern check repeats the check inside webOriginCovered** (009-15): Impossible case, 6
  lines, low risk
  - `apps/desktop/electron/browser-extensions.ts`: 80-81, 714-719
  - Keep: `apps/desktop/electron/browser-extension-permissions.ts:4`
  - Check: apps/desktop/electron/browser-extensions.test.ts:845-856

- **The same protocol list decides the canonical URL twice in one function** (011-16): Repeated
  logic, 6 lines, low risk
  - `apps/desktop/electron/browser-policy-patterns.ts`: 141-150
  - Keep: `apps/desktop/electron/browser-policy-patterns.ts:122`
  - Check: apps/desktop/electron/browser-policy.test.ts and browser-policy-reputation.test.ts

- **Download URLs are deduplicated by hand with an array and a Set** (011-20): Reinvented library
  code, 6 lines, low risk
  - `apps/desktop/electron/browser-policy.ts`: 1152-1160
  - Check: apps/desktop/electron/browser-policy.test.ts:425-452 and
    browser-downloads.test.ts:720-724

- **Cua host members and an option with no caller** (014-15): Unused code, 6 lines, low risk
  - `apps/desktop/electron/cua-host.ts`: 77, 202, 218, 225, 495
  - `apps/desktop/electron/cua-host.test.ts`: 55
  - Check: cua-host.test.ts; tsc

- **formatByteSize repeats fileSizeLabel from @dovo/protocol** (015-10): Repeated across packages, 6
  lines, low risk
  - `apps/desktop/electron/launcher-files.ts`: 1684-1690
  - Keep: `packages/protocol/src/scm/repositories/file-previews.ts:136`
  - Check: apps/desktop/electron/launcher-files.test.ts

- **captureLinuxWindow repeats the X11 session check, with a clause that cannot decide** (016-2):
  Repeated logic, 6 lines, low risk
  - `apps/desktop/electron/launcher-windows.ts`: 672-678
  - Keep: `apps/desktop/electron/launcher-windows.ts:518`
  - Check: launcher-windows.test.ts:786 (Wayland, no subprocess)

- **Renderer path is rebuilt for two storage registrations** (016-15): Repeated logic, 6 lines, low
  risk
  - `apps/desktop/electron/main.ts`: 245-252
  - Keep: `apps/desktop/electron/main.ts:132`
  - Check: main.test.ts startup; tsc

- **Thread window test mocks a BrowserWindow constructor and a once() nobody calls** (018-11):
  Unused code, 6 lines, low risk
  - `apps/desktop/electron/thread-window.test.ts`: 29, 70-74
  - Check: thread-window.test.ts

- **consentGeneration() is exposed by the CDP bridge but nobody calls it** (006-4): Unused code, 5
  lines, low risk
  - `apps/desktop/electron/browser-cdp.ts`: 646
  - `apps/desktop/electron/browser.test.ts`: 838, 873, 1033, 1066
  - Check: tsc for apps/desktop; browser-cdp.test.ts:370

- **Allowed Linux Chrome targets list the six candidates again** (007-6): Repeated logic, 5 lines,
  low risk
  - `apps/desktop/electron/browser-chrome.ts`: 88-97
  - Keep: `apps/desktop/electron/browser-chrome.ts:79`
  - Check: apps/desktop/electron/browser-chrome.test.ts:349-395

- **Scanner clock, process runner and env options that nobody passes** (007-17): Unused option, 5
  lines, low risk
  - `apps/desktop/electron/browser-download-scanner.ts`: 738, 891, 894, 901, 904
  - Check: apps/desktop/electron/browser-download-scanner.test.ts and tsc

- **Item state probe for a method every Electron DownloadItem has** (008-3): Impossible case, 5
  lines, low risk
  - `apps/desktop/electron/browser-downloads-resume.ts`: 782-784, 792-795
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283)

- **Idle poll checks for permitted extensions before a loop that checks the same** (008-17): No
  effect, 5 lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 519-524
  - Check: browser-extension-browser-apis.test.ts:400 covers events, not the empty poll

- **pick-folder writes its dialog options twice and checks an empty choice twice** (009-24):
  Repeated logic, 5 lines, low risk
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 168-181
  - Keep: `apps/desktop/electron/browser-folder-sync-ipc.ts:174`
  - Check: no test covers this

- **History search has a separate branch for search text that contains a newline** (010-3): No
  effect, 5 lines, low risk
  - `apps/desktop/electron/browser-history.ts`: 429, 440-444
  - Check: browser-history.test.ts; no test uses a newline

- **Two guards around clearTimeout in the history store** (010-4): No effect, 5 lines, low risk
  - `apps/desktop/electron/browser-history.ts`: 257, 260, 505, 507-508
  - Check: browser-history.test.ts

- **Preload checks for localhost beside isSecureContext, and for a missing navigator** (010-14):
  Impossible case, 5 lines, low risk
  - `apps/desktop/electron/browser-permission-preload.ts`: 116, 152-155
  - Check: no test covers the credential submit path

- **openableLocalFileUrl catches a URL that was already parsed** (010-17): Impossible case, 5 lines,
  low risk
  - `apps/desktop/electron/browser-navigation.ts`: 31-36
  - Check: browser-navigation.test.ts:18-28

- **Open-external-tab and reveal-window sequences are repeated** (014-5): Repeated logic, 5 lines,
  low risk
  - `apps/desktop/electron/browser.ts`: 3121-3123, 3318-3320, 3545-3557, 3562-3564, 4891-4905
  - Keep: `apps/desktop/electron/browser.ts:868`
  - Check: browser.test.ts:4907 covers openRoutedLink, open-tab and focus-detached-browser

- **Cua connection copied field by field under the same names** (014-13): No effect, 5 lines, low
  risk
  - `apps/desktop/electron/cua-host.ts`: 157-162
  - Check: cua-host.test.ts first test matches the connection object

- **Pending-save assertion runs before its callback could ever run** (014-22): Test cannot fail, 5
  lines, low risk
  - `apps/desktop/electron/connection-storage.test.ts`: 232-236
  - Check: connection-storage.test.ts:231 (one write while the first is blocked)

- **backgroundStartupFailure reads the log tail by hand** (016-10): Repeated logic, 5 lines, low
  risk
  - `apps/desktop/electron/local-runtime.ts`: 124-129
  - Keep: `apps/desktop/electron/local-runtime.ts:929`
  - Check: no test covers backgroundStartupFailure; readLocalRuntimeLogTail has callers in main.ts

- **Port forward start checks types that the IPC handler already checked** (017-12): Impossible
  case, 5 lines, low risk
  - `apps/desktop/electron/port-forwards.ts`: 77-82
  - Check: apps/desktop/electron/port-forwards.test.ts

- **runtimeSync.subscribe repeats runtimeSyncError inline** (017-17): Repeated logic, 5 lines, low
  risk
  - `apps/desktop/electron/preload.ts`: 137-144
  - Keep: `apps/desktop/electron/preload.ts:26`
  - Check: tsc and scripts/check-desktop-runtime-connections.mjs, which runs the real preload; no
    test covers the rejected call

- **launchd helpers test for a missing description that launchctl never returns** (006-11):
  Impossible case, 4 lines, low risk
  - `apps/desktop/electron/background-runtime.ts`: 156, 181-184
  - Check: apps/desktop/electron/background-runtime.test.ts:96 and :178; tsc

- **Handlers for extension.isAllowed\* are never called by the preload** (009-12): Unused code, 4
  lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 1253-1254
  - `apps/desktop/electron/browser-extension-extended-apis.test.ts`: 741-742
  - Check: no test covers the preload path; the two removed lines call the handlers directly

- **handle() passes the extensionContext value the library already uses** (009-14): No effect, 4
  lines, low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 565-574
  - Check: apps/desktop/electron/browser-extensions.test.ts:568 pins the library version;
    apps/desktop/electron/browser-extension-extended-apis.test.ts covers the handlers

- **Sync digest catches a JSON error that its input cannot cause** (009-25): Impossible case, 4
  lines, low risk
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 47-51
  - Check: apps/desktop/electron/browser-folder-sync-ipc.test.ts

- **Password fill checks for localhost, which is already a secure context** (010-13): Impossible
  case, 4 lines, low risk
  - `apps/desktop/electron/browser-passwords.ts`: 60-63
  - Check: no test covers this

- **formatSizeLimit is defined in both Chrome import files** (011-24): Repeated logic, 4 lines, low
  risk
  - `apps/desktop/electron/browser-profile-import.ts`: 161-165
  - Keep: `apps/desktop/electron/browser-profile-import-sqlite.ts:106`
  - Check: tsc

- **Client certificate prompts keep a settled flag beside map membership** (012-15): Impossible
  case, 4 lines, low risk
  - `apps/desktop/electron/browser-tls.ts`: 97, 151-153, 208
  - Check: apps/desktop/electron/browser-tls.test.ts

- **Clipboard clip schema and type repeated from @dovo/protocol** (014-19): Redundant type, 4 lines,
  low risk
  - `apps/desktop/electron/clipboard-vault.ts`: 5-10
  - Keep: `packages/protocol/src/clipboard-vault.ts:11`
  - Check: clipboard-vault.test.ts (phone and desktop envelopes); desktop-palette.test.ts

- **Clipboard test rebuilds the trusted event by hand** (016-21): Repeated logic, 4 lines, low risk
  - `apps/desktop/electron/main.test.ts`: 559-563
  - Keep: `apps/desktop/electron/main.test.ts:264`
  - Check: main.test.ts clipboard test

- **isStudioWindow has no caller** (017-10): Unused code, 4 lines, low risk
  - `apps/desktop/electron/studio-window.ts`: 86-89
  - Check: tsc and lint

- **Sign-in prompt repeats finish() inside its closed handler** (006-9): Repeated logic, 3 lines,
  low risk
  - `apps/desktop/electron/browser-auth-prompt.ts`: 257-260
  - Keep: `apps/desktop/electron/browser-auth-prompt.ts:225`
  - Check: no automated test opens the prompt window; scripts/check-browser-auth-popup.mjs is a
    manual check

- **currentWindowId repeats the window lookup of getTabWindowId** (009-9): Repeated logic, 3 lines,
  low risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 543-546
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:549`
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts

- **Three tests import browserPermissions again although it is imported at the top** (010-8): No
  effect, 3 lines, low risk
  - `apps/desktop/electron/browser-media.test.ts`: 949, 988, 1095
  - Check: The three tests themselves

- **NormalizedUrl.isIpLiteral is never read** (011-15): Unused code, 3 lines, low risk
  - `apps/desktop/electron/browser-policy-patterns.ts`: 24-25, 169
  - Check: tsc

- **SQLite import sets a folder mode that mkdtemp already gave and tests one message twice**
  (011-29): No effect, 3 lines, low risk
  - `apps/desktop/electron/browser-profile-import-sqlite.ts`: 313-315, 342
  - Check: apps/desktop/electron/browser-profile-import.test.ts:404-421

- **expandProtocolHandlerUrl checks the scheme that its only caller just matched** (011-31):
  Impossible case, 3 lines, low risk
  - `apps/desktop/electron/browser-protocol-handlers.ts`: 74-76
  - Check: apps/desktop/electron/browser-protocol-handlers.test.ts:55-64

- **SpellcheckSessionLike declares three methods the store never calls** (012-14): Redundant type, 3
  lines, low risk
  - `apps/desktop/electron/browser-spellcheck.ts`: 13, 15, 17
  - Check: tsc and apps/desktop/electron/browser-spellcheck.test.ts

- **Checks on key, window and windowId of an entry found by that same key** (014-8): Impossible
  case, 3 lines, low risk
  - `apps/desktop/electron/browser.ts`: 3347-3349
  - Check: browser-chrome-ipc.test.ts "rejects untrusted senders, missing views ... cross-window
    keys"

- **PDF filename cleanup splits and maps characters instead of one regular expression** (014-9):
  Reinvented library code, 3 lines, low risk
  - `apps/desktop/electron/browser.ts`: 4129-4134
  - Keep: `apps/desktop/electron/browser.ts:600`
  - Check: no test covers this

- **DesktopPalette.writeClipboard only calls the private copy method** (014-18): Pass-through layer,
  3 lines, low risk
  - `apps/desktop/electron/desktop-palette.ts`: 498-500
  - Keep: `apps/desktop/electron/desktop-palette.ts:501`
  - Check: desktop-palette.test.ts:423; task-launcher.test.ts:259

- **requestAddress repeats requestUrl in the same test file** (016-12): Repeated logic, 3 lines, low
  risk
  - `apps/desktop/electron/local-runtime.test.ts`: 412-414
  - Keep: `apps/desktop/electron/local-runtime.test.ts:16`
  - Check: the network tests in the same file

- **paste-text invents a "pasted" result for a helper that always returns one** (018-2): Impossible
  case, 3 lines, low risk
  - `apps/desktop/electron/task-launcher.ts`: 534-537
  - Check: task-launcher.test.ts:300-338 and 423; tsc

- **parseWslDistributions keeps a parser without names that only a test uses** (018-12): Unused
  option, 3 lines, low risk
  - `apps/desktop/electron/windows-runtime.ts`: 44, 51-53
  - Check: windows-runtime.test.ts:29

- **Console ring accepts a timestamp and returns the entry, and nothing uses either** (006-5):
  Unused code, 2 lines, low risk
  - `apps/desktop/electron/browser-cdp.ts`: 73, 107
  - Check: apps/desktop/electron/browser-cdp.test.ts:387-403; tsc

- **PendingResume.destinationKey is written and never read** (008-10): Unused code, 2 lines, low
  risk
  - `apps/desktop/electron/browser-downloads.ts`: 306, 1133
  - Check: tsc for apps/desktop

- **args.length guard around a destructure that handles empty args** (008-18): No effect, 2 lines,
  low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 618, 629
  - Check: browser-extension-browser-apis.test.ts (captureVisibleTab cases)

- **Adapter selectTab only forwards to extended.selectTab** (008-22): Pass-through layer, 2 lines,
  low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 1522-1524
  - Keep: `apps/desktop/electron/browser-extension-extended-apis.ts:1418`
  - Check: browser-extension-extended-apis.test.ts and tsc

- **Eight browser profile stores repeat the same private temp-file-and-rename write** (010-1):
  Repeated logic, 2 lines, low risk
  - `apps/desktop/electron/browser-history.ts`: 239-242
  - `apps/desktop/electron/browser-permissions.ts`: 114-117
  - `apps/desktop/electron/browser-passwords.ts`: 118-122
  - `apps/desktop/electron/browser-protocol-handlers.ts`: 95-99
  - `apps/desktop/electron/browser-proxy.ts`: 62-66
  - `apps/desktop/electron/browser-downloads.ts`: 202-205
  - `apps/desktop/electron/browser-spellcheck.ts`: 61-65
  - `apps/desktop/electron/browser-zoom.ts`: 36-40
  - Keep: `apps/desktop/electron/browser-history.ts:238`
  - Check: The browser-\*.test.ts file of each store

- **OTP fill probes for checkVisibility** (010-12): Impossible case, 2 lines, low risk
  - `apps/desktop/electron/browser-otp.ts`: 160-162
  - Check: no test covers this

- **Two private aliases rename exported native messaging types** (010-16): Redundant type, 2 lines,
  low risk
  - `apps/desktop/electron/browser-native-messaging.ts`: 22, 27
  - Check: tsc for apps/desktop

- **openableUrl has a source option that no caller passes** (010-18): Unused option, 2 lines, low
  risk
  - `apps/desktop/electron/browser-navigation.ts`: 22, 25
  - Check: browser-navigation.test.ts:9-16

- **Check that Electron dialog.showSaveDialog exists before saving a PDF** (014-10): Impossible
  case, 2 lines, low risk
  - `apps/desktop/electron/browser.ts`: 4805-4806
  - Check: no test covers this; tsc knows the method exists

- **Cached rate stores a source that is always the same constant** (015-24): Unused option, 2 lines,
  low risk
  - `apps/desktop/electron/launcher-rates.ts`: 46, 367
  - Check: tsc and apps/desktop/electron/launcher-rates.test.ts

- **Immediately invoked arrow around new Error in Effect.fail** (016-8): No effect, 2 lines, low
  risk
  - `apps/desktop/electron/local-runtime.ts`: 597-598, 676-677
  - Check: local-runtime.test.ts timeout tests; tsc

- **Attention badge draws a zero glyph and clips pixels that never leave the bitmap** (016-16):
  Impossible case, 2 lines, low risk
  - `apps/desktop/electron/main.ts`: 367, 413
  - Check: no test covers this

- **macOS paste payload carries allowSelf, which is always false** (017-4): Unused option, 2 lines,
  low risk
  - `apps/desktop/electron/palette-apps.ts`: 890, 1007
  - Check: no test runs the macOS script; tsc catches the payload type

- **createBrowserAuthCoordinator takes attemptWindowMs but no caller or test passes it** (006-8):
  Unused option, 1 lines, low risk
  - `apps/desktop/electron/browser-auth-prompt.ts`: 99
  - Check: apps/desktop/electron/browser-auth-prompt.test.ts covers attempt counting; tsc

- **DownloadMalwareScanStatus type has no user** (007-18): Unused code, 1 lines, low risk
  - `apps/desktop/electron/browser-download-scanner.ts`: 43
  - Check: tsc

- **downloadIdentity is a second name for downloadFileIdentity** (008-12): Pass-through layer, 1
  lines, low risk
  - `apps/desktop/electron/browser-downloads.ts`: 88
  - Keep: `apps/desktop/electron/browser-downloads-resume.ts:59`
  - Check: browser-downloads.test.ts

- **ClosedSession.windowId is never set or read** (008-23): Unused code, 1 lines, low risk
  - `apps/desktop/electron/browser-extension-browser-apis.ts`: 35
  - Check: tsc for apps/desktop

- **removedPermissions is an always-empty array held in a variable** (009-17): No effect, 1 lines,
  low risk
  - `apps/desktop/electron/browser-extensions.ts`: 825, 880
  - Check: apps/desktop/electron/browser-extensions.test.ts and the desktop typecheck

- **Folder sync adapter returns its directory and nobody reads it** (009-26): Unused code, 1 lines,
  low risk
  - `apps/desktop/electron/browser-folder-sync.ts`: 72
  - Check: desktop typecheck

- **Second permission check after the handler already returned** (014-20): Impossible case, 1 lines,
  low risk
  - `apps/desktop/electron/dictation.ts`: 187
  - Check: dictation.test.ts permission handler tests

- **dictation-engine.ts only re-exports @dovo/runtime/dictation-engine** (014-21): Pass-through
  layer, 1 lines, low risk
  - `apps/desktop/electron/dictation-engine.ts`: 1
  - Keep: `packages/runtime/src/speech/dictation-engine.ts:1`
  - Check: dictation.test.ts and dictation-engine.test.ts; the native script is manual

- **fillsCurrent tests isMaximized although the maximized case returns before its only use**
  (016-3): Impossible case, 1 lines, low risk
  - `apps/desktop/electron/launcher-windows.ts`: 415-416
  - Check: launcher-windows.test.ts next-display tests

- **windowsHide passed to X11-only commands** (016-4): No effect, 1 lines, low risk
  - `apps/desktop/electron/launcher-windows.ts`: 536
  - Check: launcher-windows.test.ts X11 tests

- **openOwnedRuntimeLog resets a stream that was never assigned** (016-11): No effect, 1 lines, low
  risk
  - `apps/desktop/electron/local-runtime.ts`: 89
  - Check: local-runtime.test.ts log tests

- **registerPortForwards returns its forwarder to nobody** (017-11): Unused code, 1 lines, low risk
  - `apps/desktop/electron/port-forwards.ts`: 405
  - Check: tsc and apps/desktop/electron/port-forwards.test.ts

- **broadcast handles snapshot events that are never broadcast** (017-22): Impossible case, 1 lines,
  low risk
  - `apps/desktop/electron/runtime-connections.ts`: 409
  - Check: tsc and apps/desktop/electron/runtime-connections.test.ts

- **autoUpdater.autoDownload = false is set twice in registerUpdates** (018-3): No effect, 1 lines,
  low risk
  - `apps/desktop/electron/updates.ts`: 45
  - Keep: `apps/desktop/electron/updates.ts:20`
  - Check: updates.test.ts download tests

- **Media check page defines audioState and nothing calls it** (019-5): Unused code, 1 lines, low
  risk
  - `apps/desktop/scripts/check-browser-media-native.mjs`: 89
  - Check: pnpm test:browser-media:native (CI)

- **Question form in the input popup repeats the key of its parent section** (019-10): No effect, 1
  lines, low risk
  - `apps/desktop/src/input-preview.tsx`: 147
  - Check: scripts/check-input-preview-browser.mjs

- **Four copies of "HTTP(S) origin of a URL, else undefined"** (009-19): Repeated logic, 0 lines,
  low risk
  - `apps/desktop/electron/browser-external-handoff.ts`: 21-31
  - `apps/desktop/electron/browser-devices.ts`: 10-17
  - `apps/desktop/electron/browser-zoom.ts`: 62-69
  - Keep: `apps/desktop/electron/browser-media.ts:211`
  - Check: browser-zoom, browser-devices and browser-external-handoff tests

- **Eight launcher file privacy switches that no setting, IPC or caller can change** (015-2): Unused
  option, 236 lines, medium risk
  - `apps/desktop/electron/launcher-files.ts`: 52-62, 113-123, 507, 650-668, 703, 707-711, 761-795,
    801-873, 1480, 1555, 1612-1623, 2269-2275
  - `apps/desktop/electron/launcher-files.test.ts`: 13, 15, 296-324, 326-335, 366-390
  - Check: apps/desktop/electron/launcher-files.test.ts (default filter cases stay) and
    scripts/check-desktop-palette-native.mjs for allowedRoots

- **Browser visits are copied into a SQLite search index that nobody reads** (012-2): Unused code,
  191 lines, medium risk
  - `apps/desktop/electron/browser-storage.ts`: 15, 31-38, 94-109, 110-119, 258-284, 582-639,
    814-815
  - `apps/desktop/electron/browser-storage-ipc.ts`: 22-23, 76-79
  - `packages/protocol/src/runtime/previews/previews.ts`: 1720-1727, 1760-1761
  - `packages/studio-core/src/shared-browser-tabs.ts`: 408-417
  - `packages/extension-tasks/src/browser/browser-pane.tsx`: 60, 1565
  - `apps/desktop/electron/browser-storage.test.ts`: 6, 79-118
  - `packages/studio-core/src/shared-browser-tabs.storage.test.ts`: 6, 152, 158
  - Check: apps/desktop/electron/browser-storage.test.ts,
    packages/studio-core/src/shared-browser-tabs.storage.test.ts and tsc. No test covers the DROP

- **Tiered boot snapshot splits, merges and sends data that the renderer never reads** (012-3):
  Unused code, 189 lines, medium risk
  - `apps/desktop/electron/browser-storage.ts`: 71-85, 184-206, 640-734, 816
  - `apps/desktop/electron/browser-storage-ipc.ts`: 46-64
  - `packages/protocol/src/runtime/previews/previews.ts`: 1729, 1732-1738
  - `packages/studio-core/src/shared-browser-tabs.ts`: 320, 332-351, 375, 404
  - `apps/desktop/electron/browser-storage.test.ts`: 8, 66-72
  - `packages/studio-core/src/shared-browser-tabs.storage.test.ts`: 62-67, 108-113
  - Check: apps/desktop/electron/browser-storage.test.ts and
    packages/studio-core/src/shared-browser-tabs.storage.test.ts. No test covers the boot case of
    the IPC handler

- **Reveal, open and Display Settings reimplement Electron shell calls per platform** (015-3):
  Reinvented library code, 174 lines, medium risk
  - `apps/desktop/electron/launcher-files.ts`: 1803-1843, 1849-1885, 1974-2006, 2014-2039,
    2097-2101, 2143-2159
  - `apps/desktop/electron/launcher-files.test.ts`: 521-537, 589-599, 645-657, 732-735
  - Check: no test covers the native behavior; launcher-files.test.ts pins only the command
    arguments that go away

- **Omnibox suggestion round trip has no product caller** (009-1): Unused code, 145 lines, medium
  risk
  - `apps/desktop/electron/browser-extension-extended-apis.ts`: 45-50, 58-59, 112, 114, 208-213,
    488-493, 1084-1085, 1107-1133, 1150-1153, 1160-1179, 1183, 1187, 1191-1203, 1438, 1444-1448,
    1534, 1543, 1619-1627
  - `apps/desktop/electron/browser-extension-extended-apis.test.ts`: 598, 602-628, 637-640, 973-981
  - Check: apps/desktop/electron/browser-extension-extended-apis.test.ts (omnibox tests and the
    preload vm test); no test covers a real extension in Electron

- **macOS and Windows context scripts repeat the window identity code of launcher-windows** (015-4):
  Repeated logic, 85 lines, medium risk
  - `apps/desktop/electron/launcher-context.ts`: 595-599, 608-616, 617-651, 652-673, 994-998,
    999-1019
  - Keep: `apps/desktop/electron/launcher-windows.ts:908`
  - Check: no test covers the native scripts; launcher-context.test.ts and launcher-windows.test.ts
    pin arguments and output parsing

- **Live X11 tests that no configured command ever runs** (015-27): Test cannot fail, 69 lines,
  medium risk
  - `apps/desktop/electron/launcher-context.test.ts`: 4, 15, 22, 32-35, 65-66, 74, 567-625
  - Check: scripts/check-desktop-palette-native.mjs reads live window context

- **Secret browser file names are listed and matched on desktop and again in the web importer**
  (011-25): Repeated across packages, 68 lines, medium risk
  - `apps/desktop/electron/browser-profile-import.ts`: 85-86, 92-133, 141-160, 177-192
  - Keep: `packages/extension-tasks/src/browser/browser-migration.ts:229`
  - Check: apps/desktop/electron/browser-profile-import.test.ts:195-243 and
    packages/extension-tasks/src/browser/browser-migration.test.ts

- **Second website-popup path that production never reaches** (014-1): Unused code, 60 lines, medium
  risk
  - `apps/desktop/electron/browser.ts`: 2381, 2391, 2427-2432, 2436, 2616-2635, 2679-2682
  - `apps/desktop/electron/browser.test.ts`: 2071-2122
  - Keep: `apps/desktop/electron/browser.ts:2529`
  - Check: browser.test.ts 3911-4010 (live popups), 3720-3830 (PiP); scripts test:browser native
    checks are manual

- **Four Studio windows repeat the same link, navigation, quit-shortcut and unload guards** (018-5):
  Repeated logic, 45 lines, medium risk
  - `apps/desktop/electron/thread-window.ts`: 1, 7-9, 112-128
  - `apps/desktop/electron/settings-window.ts`: 3, 18-20, 164-179
  - `apps/desktop/electron/main.ts`: 579-591, 596-599
  - Keep: `apps/desktop/electron/browser-window.ts:91`
  - Check: thread-window.test.ts and browser-window.test.ts load the windows but do not call the
    navigation handlers; scripts/check-detached-browser-links-native.mjs runs in CI

- **Merge and cap rules for imported tabs and visits are written four times** (011-26): Repeated
  across packages, 40 lines, medium risk
  - `apps/desktop/electron/browser-profile-import-snss.ts`: 39-46, 650-657, 660-662, 671-673
  - `apps/desktop/electron/browser-profile-import-sqlite.ts`: 49-53, 294-296, 299-302
  - `apps/desktop/electron/browser-profile-import.ts`: 363-366, 388-395, 399-415
  - `packages/extension-tasks/src/browser/browser-migration.ts`: 485-493, 758-765, 768-774,
    1168-1171, 1175-1182, 1186-1202
  - Check: apps/desktop/electron/browser-profile-import.test.ts:476-513 and :856-881,
    packages/extension-tasks/src/browser/browser-migration.test.ts

- **Main window repeats the crashed and unresponsive renderer recovery** (016-18): Repeated logic,
  25 lines, medium risk
  - `apps/desktop/electron/main.ts`: 600-644
  - Keep: `apps/desktop/electron/thread-window.ts:36`
  - Check: no test covers the main window copy; the thread window copy has tests in
    thread-window.test.ts

- **Restore repeats every preserved-partial check that verifyDurableResume just ran** (008-1):
  Repeated logic, 24 lines, medium risk
  - `apps/desktop/electron/browser-downloads-resume.ts`: 439-482
  - Keep: `apps/desktop/electron/browser-downloads-resume.ts:685`
  - Check: browser-downloads-resume.test.ts and check-browser-download-resume-native.mjs
    (test:browser-apis:native, check.yml:283)

- **Chrome import repeats size and file-type checks that already hold** (011-23): Impossible case,
  24 lines, medium risk
  - `apps/desktop/electron/browser-profile-import.ts`: 215-225, 252-254, 354-358, 374-378
  - Check: apps/desktop/electron/browser-profile-import.test.ts:999-1040 covers the first pass; no
    test covers a file that changes between the two passes

- **Two copies of the osascript runner that sends paths on stdin and reads JSON** (017-6): Repeated
  logic, 24 lines, medium risk
  - `apps/desktop/electron/palette-apps.ts`: 218-228, 247-276, 544-566, 575-581
  - Keep: `apps/desktop/electron/palette-apps.ts:546`
  - Check: no test covers this; it needs macOS

- **Own URL lists and inherited navigation lists are checked by two copies of one block** (011-9):
  Repeated logic, 23 lines, medium risk
  - `apps/desktop/electron/browser-policy.ts`: 846-850, 868-890
  - Keep: `apps/desktop/electron/browser-policy.ts:851`
  - Check: apps/desktop/electron/browser-policy.test.ts:425-432 and :563-575. No test covers an
    inherited allowlist entry or inheritNavigationPolicy false

- **Ready handler guards a listener mode and a missing address that cannot occur** (016-7):
  Impossible case, 22 lines, medium risk
  - `apps/desktop/electron/local-runtime.ts`: 420, 563-584
  - Check: local-runtime.test.ts startup tests

- **macOS paste attempt, success reply and permission prompt are written twice** (017-5): Repeated
  logic, 21 lines, medium risk
  - `apps/desktop/electron/palette-apps.ts`: 1108-1159
  - Keep: `apps/desktop/electron/palette-apps.ts:1108`
  - Check: no test covers this block; it needs macOS

- **allowBestEffortFallback is always on; only a test turns it off** (017-3): Unused option, 18
  lines, medium risk
  - `apps/desktop/electron/palette-apps.ts`: 1090, 1104, 1201-1209
  - `apps/desktop/electron/palette-apps.test.ts`: 169-175
  - Check: apps/desktop/electron/palette-apps.test.ts

- **Tab group reader accepts two payload layouts that Chrome never writes** (011-27): Impossible
  case, 17 lines, medium risk
  - `apps/desktop/electron/browser-profile-import-snss.ts`: 218-231
  - `apps/desktop/electron/browser-profile-import.test.ts`: 595-598
  - Keep: `apps/desktop/electron/browser-profile-import-snss.ts:232`
  - Check: apps/desktop/electron/browser-profile-import.test.ts:524-750; no test covers the 24-byte
    layout

- **Reading OTP codes and a host label from a page is written twice** (013-5): Repeated logic, 17
  lines, medium risk
  - `apps/desktop/electron/browser.ts`: 1842-1865, 2258-2283
  - Keep: `apps/desktop/electron/browser.ts:1842`
  - Check: tsc only. apps/desktop/electron/browser-otp.test.ts covers the extraction, but no test
    covers these two callers

- **Folder sync writes the same record and merged item shape twice** (009-22): Repeated logic, 16
  lines, medium risk
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 297-309, 320-333, 341-342, 350-362
  - Keep: `apps/desktop/electron/browser-folder-sync-ipc.ts:297`
  - Check: apps/desktop/electron/browser-folder-sync-ipc.test.ts covers bookmarks only; every call
    passes pins: []

- **disconnect and terminate are the same wait-for-exit callback** (016-9): Repeated logic, 16
  lines, medium risk
  - `apps/desktop/electron/local-runtime.ts`: 293-313
  - Keep: `apps/desktop/electron/local-runtime.ts:315`
  - Check: local-runtime.test.ts:192-262 (listener counts, SIGTERM then SIGKILL); the connected case
    has no direct test because the fixture child is never connected

- **Ten browser stores each write JSON through a temporary file by hand** (007-20): Repeated logic,
  15 lines, medium risk
  - `apps/desktop/electron/browser-download-scanner.ts`: 184-187
  - `apps/desktop/electron/browser-downloads.ts`: 202-205
  - `apps/desktop/electron/browser-zoom.ts`: 35-39
  - `apps/desktop/electron/browser-permissions.ts`: 114-117
  - `apps/desktop/electron/browser-bookmarks.ts`: 107-110
  - `apps/desktop/electron/browser-proxy.ts`: 62-66
  - `apps/desktop/electron/browser-protocol-handlers.ts`: 95-99
  - `apps/desktop/electron/browser-passwords.ts`: 118-122
  - `apps/desktop/electron/browser-spellcheck.ts`: 61-65
  - Keep: `apps/desktop/electron/browser-history.ts:239`
  - Check: The test file of each store; no test covers a crash between write and rename

- **Policy evaluation handles two states that loading never produces** (011-10): Impossible case, 15
  lines, medium risk
  - `apps/desktop/electron/browser-policy.ts`: 777, 787-797, 962-965
  - Check: no test covers this

- **configure copies the sync config field by field instead of spreading it** (009-23): No effect,
  14 lines, medium risk
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 185-193, 210-219
  - Check: apps/desktop/electron/browser-folder-sync-ipc.test.ts covers the first setup; no test
    covers a change of the stored phrase

- **Hidden offscreen capture window is set up twice for media sharing** (012-13): Repeated logic, 12
  lines, medium risk
  - `apps/desktop/electron/browser-thread-media.ts`: 9-29
  - Keep: `apps/desktop/electron/browser-remote-media.ts:17`
  - Check: apps/desktop/scripts/check-browser-media-native.mjs, run by hand

- **releaseWindow repeats the per-tab cleanup of releaseView** (013-3): Repeated logic, 11 lines,
  medium risk
  - `apps/desktop/electron/browser.ts`: 1327-1341
  - Keep: `apps/desktop/electron/browser.ts:1227`
  - Check: apps/desktop/electron/browser.test.ts:925-928, :931-959 and :3355-3496. No test covers
    focus after a reload or crash

- **A permission prompt tracks navigation twice, by flag and by generation** (007-14): Repeated
  logic, 10 lines, medium risk
  - `apps/desktop/electron/browser-common-permissions.ts`: 104-109, 132, 161-163
  - Keep: `apps/desktop/electron/browser-common-permissions.ts:145`
  - Check: apps/desktop/electron/browser-common-permissions.test.ts:71-98 and 139 onward

- **File actions repeat a policy check and an absolute-path check that cannot fail** (015-13):
  Impossible case, 10 lines, medium risk
  - `apps/desktop/electron/launcher-files.ts`: 1672-1676, 1960-1963, 1934
  - Check: apps/desktop/electron/launcher-files.test.ts

- **revokeConsent repeats the same per-target revocation body for one target and for all** (006-2):
  Repeated logic, 9 lines, medium risk
  - `apps/desktop/electron/browser-cdp.ts`: 619-630
  - Keep: `apps/desktop/electron/browser-cdp.ts:632`
  - Check: apps/desktop/electron/browser-cdp.test.ts:369-381 covers the call for all targets only;
    no test covers revokeConsent(id) in the bridge

- **Account storage repeats its encrypted read and its atomic encrypted write** (006-10): Repeated
  logic, 9 lines, medium risk
  - `apps/desktop/electron/account-storage.ts`: 48-54, 62-71, 77-83, 96-102
  - Check: apps/desktop/electron/account-storage.test.ts:44-140 covers both channels, revocation,
    isolation, validation and failed writes

- **trustedWindow repeats requireTrustedRenderer inline** (014-6): Repeated logic, 9 lines, medium
  risk
  - `apps/desktop/electron/browser.ts`: 2862-2872
  - Keep: `apps/desktop/electron/renderer-trust.ts:16`
  - Check: browser.test.ts (all command tests run with an empty dev URL) and
    browser-chrome-ipc.test.ts:524

- **DisplayArea.primary is collected by three OS drivers and never read** (016-1): Unused code, 9
  lines, medium risk
  - `apps/desktop/electron/launcher-windows.ts`: 43, 493, 620, 937, 1243, 1261, 1330, 1428
  - `apps/desktop/electron/launcher-windows.test.ts`: 623
  - Check: launcher-windows.test.ts for the parsers; no automated test compiles the PowerShell/C#
    script

- **The "open tabs of this profile at this site" filter is written three times** (007-16): Repeated
  logic, 8 lines, medium risk
  - `apps/desktop/electron/browser-devices.ts`: 149-155, 170-180, 278-285
  - Check: apps/desktop/electron/browser-devices.test.ts:96-124 and 190-221; revokeSite is reached
    only through browser-media.test.ts:965

- **macOS and Windows executable checks retype the path built for the candidate** (007-7): Repeated
  logic, 6 lines, medium risk
  - `apps/desktop/electron/browser-chrome.ts`: 365-385
  - Keep: `apps/desktop/electron/browser-chrome.ts:286`
  - Check: apps/desktop/electron/browser-chrome.test.ts:397-476 covers accepted and symlinked cases;
    no test covers a root at a drive or a moved root

- **Extension signature proof is searched again after it was verified** (012-12): Impossible case, 6
  lines, medium risk
  - `apps/desktop/electron/browser-web-store.ts`: 103-108
  - Check: apps/desktop/electron/browser-web-store.test.ts:59-67

- **Two storage IPC handlers write their own weaker renderer trust check** (012-8): Repeated logic,
  5 lines, medium risk
  - `apps/desktop/electron/browser-storage-ipc.ts`: 36-39
  - `apps/desktop/electron/browser-folder-sync-ipc.ts`: 151-154
  - Keep: `apps/desktop/electron/renderer-trust.ts:16`
  - Check: apps/desktop/electron/browser-folder-sync-ipc.test.ts. The storage handler has no test

- **Plain-host shortcut in reputation patterns repeats the host branch below it** (011-18): Repeated
  logic, 4 lines, medium risk
  - `apps/desktop/electron/browser-policy-reputation.ts`: 353-357
  - Keep: `apps/desktop/electron/browser-policy-reputation.ts:363`
  - Check: apps/desktop/electron/browser-policy-reputation.test.ts for domains; no test covers IP
    entries, a leading dot or a wildcard inside a name

- **Preload test pins source text of the injected script** (010-6): Test checks the wrong thing, 3
  lines, medium risk
  - `apps/desktop/electron/browser-media.test.ts`: 190-191, 196
  - Check: The remaining assertions in the same test

- **deliverExternalLinks restores a window that link delivery already shows** (016-19): No effect, 1
  lines, medium risk
  - `apps/desktop/electron/main.ts`: 337-338
  - Check: no test covers a minimized window; links.test.ts has the delivery tests

- **Main window repeats the link and navigation guard of the other Studio windows** (016-17):
  Repeated logic, 0 lines, medium risk
  - `apps/desktop/electron/main.ts`: 579-591, 598-599
  - Keep: `apps/desktop/electron/browser-window.ts:91`
  - Check: thread-window.test.ts, browser-window.test.ts and settings-window.test.ts; no test covers
    the main window handlers

- **Payment fill validates the same URL and fields three times** (010-10): Impossible case, 20
  lines, high risk
  - `apps/desktop/electron/browser-payment.ts`: 86-87, 120-136, 142
  - Check: browser-payment.test.ts and check-browser-page-tools-native.mjs
    (test:browser-apis:native, check.yml:283); :447-503 covers HTTP, localhost, another URL and
    navigation during the fill

- **Dictation helper has the same PCM read and convert loop for both model kinds** (018-14):
  Repeated logic, 8 lines, high risk
  - `apps/desktop/native/dictation.cpp`: 102, 112-124, 130, 146-162
  - Keep: `apps/desktop/native/dictation.cpp:112`
  - Check: scripts/check-dictation-native.mjs (test:dictation:native) is manual and no workflow runs
    it; CI only builds the helper

- **closeClientOnRevoke catches an error that ws close(4001) cannot throw** (006-3): Impossible
  case, 5 lines, high risk
  - `apps/desktop/electron/browser-cdp.ts`: 605-610
  - Check: apps/desktop/electron/browser-cdp.test.ts:369-381 checks close code 4001; no test covers
    a client that does not close

## packages/runtime

34 findings, 4,008 lines.

- **Delete RemoteStepDispatchStore: no workflow step runs on another computer** (s-unused-files-16):
  Unfinished stub, 171 lines, low risk
  - `packages/runtime/src/jobs/remote-step-dispatch.ts`: 1-127
  - `packages/runtime/src/jobs/remote-step-dispatch.test.ts`: 1-38
  - `packages/protocol/src/workspace.ts`: 705-706, 1137-1138, 1333-1334
  - Check: pnpm --filter @dovo/protocol typecheck and the workspace storage tests

- **Delete ProjectTransferBlockStore: transfers never use it** (s-unused-files-17): Unfinished stub,
  132 lines, low risk
  - `packages/runtime/src/scm/repositories/project-transfer-blocks.ts`: 1-86
  - `packages/runtime/src/scm/repositories/project-transfer-blocks.test.ts`: 1-46
  - Check: vp test packages/runtime/src/scm/repositories/project-transfers.test.ts

- **Three Main-to-Agent subthread methods have no caller at all** (126-1): Unused code, 131 lines,
  low risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 4524-4529, 4530-4547, 4818-4924
  - Check: Type check of packages/runtime; user-agent-threads.test.ts:895 and :1095 cover steer and
    cancel on the thread itself

- **Delete the operation handler registry that only a test fills** (s-unused-files-19): Unfinished
  stub, 82 lines, low risk
  - `packages/runtime/src/agent-tools/operation-store.ts`: 309-313, 326, 350-361
  - `packages/runtime/src/agent-tools/agent-primitives.ts`: 324-333, 344, 349, 357-385
  - `packages/runtime/src/stub-wiring.test.ts`: 129-134, 141, 147, 149, 164-180, 138
  - Check: vp test packages/runtime/src/stub-wiring.test.ts
    packages/runtime/src/agent-tools/agent-primitives.test.ts

- **scopedWorkspace and pagedTask only run in their own tests** (144-1): Unused code, 70 lines, low
  risk
  - `packages/runtime/src/http/support/snapshot-overview.ts`: 2-3, 5, 9, 17-78, 176
  - `packages/runtime/src/http/support/snapshot-overview.test.ts`: 57-87, 333-335
  - Check: pnpm exec vp test run packages/runtime/src/http/support/snapshot-overview.test.ts
    packages/runtime/src/http/runtime-sync.test.ts

- **Delete unused read methods and forwards in the runtime services** (s-unused-files-27): Unused
  code, 39 lines, low risk
  - `packages/runtime/src/storage/agent-feedback.ts`: 16-17, 39-44, 99-103
  - `packages/runtime/src/storage/fleet-delta.ts`: 9, 42-44, 92-96
  - `packages/runtime/src/connectors/local-connector-runners.ts`: 34, 610-613
  - `packages/runtime/src/previews/browser.ts`: 344-348
  - `packages/runtime/src/previews/desktop-browser-stream.ts`: 931-933, 10
  - `packages/runtime/src/previews/browser-takeover.ts`: 29-32
  - Check: the runtime typecheck and vp test packages/runtime/src/http/database-space.test.ts

- **Delete unused methods and wrappers in the daily ergonomics store** (s-unused-files-24): Unused
  code, 35 lines, low risk
  - `packages/runtime/src/runtime-daily-ergonomics.ts`: 5, 8, 16, 278-305, 366-369
  - Keep: `packages/protocol/src/runtime/daily-ergonomics.ts:393`
  - Check: vp test packages/protocol/src/runtime/daily-ergonomics.test.ts and the runtime typecheck

- **Delete three revision counters that nothing reads** (s-unused-files-26): Unused code, 19 lines,
  low risk
  - `packages/runtime/src/storage/agent-widgets.ts`: 17, 38-41, 44
  - `packages/runtime/src/storage/mdx-signals.ts`: 59, 210-213, 216
  - `packages/runtime/src/terminal/browser-open.ts`: 25, 34-37, 51, 109
  - Keep: `packages/runtime/src/services.ts:523`
  - Check: the runtime typecheck and vp test for mdx-signals.test.ts and t3-features-http.test.ts

- **T3 HTTP test hand-writes the snapshot and promotion response types** (144-10): Redundant type,
  18 lines, low risk
  - `packages/runtime/src/http/t3-features-http.test.ts`: 32-46, 523-528
  - Keep: `packages/protocol/src/runtime/connection/runtime.ts:942`
  - Check: pnpm exec vp test run packages/runtime/src/http/t3-features-http.test.ts

- **Lifecycle tests repeat the question and held terminal setups** (144-14): Repeated logic, 16
  lines, low risk
  - `packages/runtime/src/http/task-lifecycle.test.ts`: 448-455, 536-552
  - Keep: `packages/runtime/src/http/task-lifecycle.test.ts:499`
  - Check: pnpm exec vp test run packages/runtime/src/http/task-lifecycle.test.ts

- **Single thread delete is covered by the family delete test** (144-12): Repeated test, 15 lines,
  low risk
  - `packages/runtime/src/http/task-lifecycle.test.ts`: 211-225
  - Keep: `packages/runtime/src/http/task-lifecycle.test.ts:91`
  - Check: pnpm exec vp test run packages/runtime/src/http/task-lifecycle.test.ts

- **viewedRevision ownership test is a copy of the lastViewedTurnId one** (144-13): Repeated test,
  15 lines, low risk
  - `packages/runtime/src/http/task-viewed.test.ts`: 183-200
  - Keep: `packages/runtime/src/http/task-viewed.test.ts:109`
  - Check: pnpm exec vp test run packages/runtime/src/http/task-viewed.test.ts

- **SocketTickets.issue repeats the ticket fields as nine positional parameters** (144-8): Repeated
  logic, 14 lines, low risk
  - `packages/runtime/src/http/support/socket-tickets.ts`: 25-33, 49-57
  - Keep: `packages/runtime/src/http/support/socket-tickets.ts:11`
  - Check: pnpm exec vp test run packages/runtime/src/http/browser.test.ts
    packages/runtime/src/http/terminal.test.ts packages/runtime/src/http/runtime-sync.test.ts and
    the runtime type check

- **Task list action tests repeat the send helper and the lifecycle projection** (144-15): Repeated
  logic, 14 lines, low risk
  - `packages/runtime/src/http/task-list-action.test.ts`: 87-95, 228-237
  - Keep: `packages/runtime/src/http/task-list-action.test.ts:48`
  - Check: pnpm exec vp test run packages/runtime/src/http/task-list-action.test.ts

- **Automated-queue-wake check is written three times in one file** (126-5): Repeated logic, 13
  lines, low risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 2326-2331, 3350-3359, 3562-3571
  - Check: wakeup-resilience.test.ts:167 (pipeline watch and queue release on a 409) and the type
    check; the chained-start copy at 3562 has no direct test

- **Turn stats code handles a missing table and a read-only database** (144-4): Impossible case, 12
  lines, low risk
  - `packages/runtime/src/http/support/snapshot-overview.ts`: 214, 225-231, 289, 292-294, 313
  - Check: pnpm exec vp test run packages/runtime/src/http/support/snapshot-overview.test.ts (255
    covers the backfill)

- **The full snapshot frame is built and sent in three places** (144-6): Repeated logic, 12 lines,
  low risk
  - `packages/runtime/src/http/support/runtime-sync.ts`: 553-559, 664-673, 846-855
  - Check: pnpm exec vp test run packages/runtime/src/http/runtime-sync.test.ts; satisfies SyncFrame
    catches a wrong field

- **stopChildren repeats disposeDelegation inline** (126-6): Repeated logic, 10 lines, low risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 4439-4449
  - Keep: `packages/runtime/src/agents/tasks/tasks.ts:3721`
  - Check: delegation.test.ts:989, :1041 and :1345 assert the disposed state and an empty parent
    queue

- **Task file and task image tests share one copied setup** (144-16): Repeated logic, 10 lines, low
  risk
  - `packages/runtime/src/http/task-images.test.ts`: 17-39
  - Keep: `packages/runtime/src/http/task-files.test.ts:17`
  - Check: pnpm exec vp test run packages/runtime/src/http/task-images.test.ts
    packages/runtime/src/http/task-files.test.ts

- **The projection entry type is written out twice in RuntimeSync** (144-9): Redundant type, 8
  lines, low risk
  - `packages/runtime/src/http/support/runtime-sync.ts`: 190-199, 1007-1013
  - Keep: `packages/runtime/src/http/support/runtime-sync.ts:192`
  - Check: the runtime type check

- **terminal-children test defines gate beside the shared deferred helper** (144-17): Repeated
  logic, 8 lines, low risk
  - `packages/runtime/src/http/terminal-children.test.ts`: 22-29
  - Keep: `packages/runtime/src/testing/integration.ts:8`
  - Check: pnpm exec vp test run packages/runtime/src/http/terminal-children.test.ts

- **Step comments in the T3 HTTP test repeat the call and assertion below** (144-18): Comment
  repeats code, 7 lines, low risk
  - `packages/runtime/src/http/t3-features-http.test.ts`: 66, 79, 136, 164, 211, 244, 512
  - Check: comments only, no check needed

- **Commit test for a missing review approval repeats the other commit tests** (144-11): Repeated
  test, 6 lines, low risk
  - `packages/runtime/src/http/task-commit.test.ts`: 88-93
  - Keep: `packages/runtime/src/http/task-commit.test.ts:60`
  - Check: pnpm exec vp test run packages/runtime/src/http/task-commit.test.ts

- **SessionForkUnsupportedError branch repeats the branch below it** (126-4): No effect, 5 lines,
  low risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 39, 5471-5474
  - Check: user-agent-threads.test.ts:229 (provider without native session fork) passes through the
    second branch

- **signature is stored on the last and in-flight sync snapshots but never read** (144-2): Unused
  code, 4 lines, low risk
  - `packages/runtime/src/http/support/runtime-sync.ts`: 201, 207, 1023, 1038
  - Check: pnpm exec vp test run packages/runtime/src/http/runtime-sync.test.ts and the runtime type
    check

- **Delete the Main Thread steer and command routing left after the single-thread change**
  (s-unused-files-22): Unused code, 0 lines, low risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 4524-4547, 4818-4924
  - Check: pnpm --filter @dovo/runtime typecheck; vp test
    packages/runtime/src/agents/tasks/user-agent-threads.test.ts

- **Reduce the retired thread replication journal to the archive reader** (s-unused-files-18): Old
  support nobody needs, 1,069 lines, medium risk
  - `packages/runtime/src/storage/thread-replication-journal.ts`: 2-3, 5, 11-16, 19-25, 27-29, 31,
    41, 45-53, 60-62, 65-73, 76, 80-104, 110-112, 139-148, 152-153, 156-163, 169-178, 183-637,
    666-775
  - `packages/runtime/src/storage/thread-replication-journal.test.ts`: 1-331
  - `scripts/benchmark-replication-hotpaths.mjs`: 6-9, 14-15, 77-172
  - Keep: `packages/runtime/src/storage/thread-replication-journal.ts:638`
  - Check: vp test packages/runtime/src/storage/thread-replication.test.ts
    packages/runtime/src/http/runtime-sync.test.ts

- **Retired Main-to-Agent routing and coordinator are reachable only from tests** (126-2): Unused
  code, 868 lines, medium risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 37, 96, 98, 240-241, 243-261, 3786, 3788-3790,
    3804, 4504-4508, 4548-4582, 4583-4817, 4925-5257, 5281-5323
  - `packages/runtime/src/agents/tasks/thread-grouping.ts`: 215
  - `packages/runtime/src/agents/tasks/user-agent-threads.test.ts`: 447-517, 518-605, 752-799,
    1020-1094
  - Check: Type check plus user-agent-threads.test.ts:606, :965 and :1095 on a stored-link fixture;
    recombination and Stop of a linked child have no other test

- **Mid-turn answer flow and its route have no client since the single-thread change** (126-3):
  Unused code, 627 lines, medium risk
  - `packages/runtime/src/agents/tasks/tasks.ts`: 35-36, 5258-5280, 5324-5470, 5475-5589
  - `packages/runtime/src/http/endpoints/daily-ergonomics-routes.ts`: 14, 76, 764-775
  - `packages/protocol/src/conversation/agent-thread.ts`: 90-128
  - `packages/protocol/src/conversation/agent-thread.test.ts`: 241-259, 7
  - `packages/runtime/src/agents/tasks/user-agent-threads.test.ts`: 150-228, 229-281, 282-378,
    379-446
  - Check: Type check; no other test covers folding pendingMidTurnContext into the next prompt, so
    keep a reduced one

- **Remove the background compaction wiring that never compacts** (s-unused-files-21): Unfinished
  stub, 325 lines, medium risk
  - `packages/runtime/src/agents/tasks/background-compaction.ts`: 1-193
  - `packages/runtime/src/agents/execution/run-turn.ts`: 61, 174-177, 837-852, 1457-1478, 59
  - `packages/runtime/src/agents/tasks/tasks.ts`: 5, 264-266
  - `packages/runtime/src/services.ts`: 98, 527-528, 1300, 1669
  - `packages/runtime/src/http/endpoints/t3-features-routes.ts`: 43, 146-148, 422-425
  - `packages/runtime/src/t3-features-runtime.test.ts`: 6, 22-81
  - `packages/runtime/src/http/t3-features-http.test.ts`: 245-247
  - `packages/extension-tasks/src/chat/thread/chat-thread.tsx`: 354-356, 893-897
  - Check: vp test packages/runtime/src/http/t3-features-http.test.ts, the run-turn suites, and node
    scripts/ci/runtime-capabilities.mjs; no test covers the old-client text

- **Remove MCP connection pooling: the switch and routes pool nothing** (s-unused-files-20):
  Unfinished stub, 172 lines, medium risk, **recheck: the code changed**
  - `packages/runtime/src/mcp-oauth/gateway.ts`: 7, 418-419, 421, 520-594
  - `packages/runtime/src/http/endpoints/competitive-routes.ts`: 66-67, 663-680
  - `packages/runtime/src/http/competitive-features.test.ts`: 58, 199-201
  - `packages/protocol/src/runtime/competitive-platform.ts`: 239-258
  - `packages/protocol/src/runtime/competitive-features.test.ts`: 10, 235-264
  - `packages/protocol/src/runtime/connection/runtime.ts`: 677-678
  - `packages/runtime/src/http/support/runtime-snapshot.ts`: 865
  - `packages/extension-runtime/src/runtime-preferences.tsx`: 52, 191, 302-314 (old)
  - Check: vp test packages/runtime/src/http/competitive-features.test.ts
    packages/protocol/src/runtime/competitive-features.test.ts; node
    scripts/ci/runtime-capabilities.mjs

- **Sync options are listed as 11 to 17 positional parameters in seven places** (144-7): Repeated
  logic, 61 lines, medium risk
  - `packages/runtime/src/http/support/runtime-sync.ts`: 48-57, 79-92, 99-116, 251-261, 342-355,
    357-369, 460-472
  - Check: pnpm exec vp test run packages/runtime/src/http/runtime-sync.test.ts and the runtime type
    check

- **keepAlive has two copies of the build progress branch** (144-5): Repeated logic, 14 lines,
  medium risk
  - `packages/runtime/src/http/support/runtime-sync.ts`: 799-812
  - Keep: `packages/runtime/src/http/support/runtime-sync.ts:813`
  - Check: No runtime test covers the progress frames that keepAlive sends;
    live-sync.test.ts:1919-2022 covers only the client side. pnpm exec vp test run
    packages/runtime/src/http/runtime-sync.test.ts covers heartbeats

- **publish authenticates the device again right after tick did** (144-3): Impossible case, 6 lines,
  medium risk
  - `packages/runtime/src/http/support/runtime-sync.ts`: 1248-1253
  - Keep: `packages/runtime/src/http/support/runtime-sync.ts:1129`
  - Check: pnpm exec vp test run packages/runtime/src/http/runtime-sync.test.ts (830 and 1099 fail
    if a revoked device keeps its socket)

## packages/protocol

19 findings, 1,348 lines.

- **Delete TokenRateSmoother, NavigationHistoryStack and hasDelivered from the protocol**
  (s-unused-files-15): Unused code, 89 lines, low risk
  - `packages/protocol/src/conversation/competitive-chat.ts`: 260-288
  - `packages/protocol/src/runtime/competitive-platform.ts`: 8-51, 280-282
  - `packages/protocol/src/runtime/competitive-features.test.ts`: 22, 31, 108-112, 122-127
  - Check: vp test packages/protocol/src/runtime/competitive-features.test.ts and the protocol
    typecheck

- **Delete inspectForThread and its home-directory guard** (s-unused-files-28): Unused code, 52
  lines, low risk
  - `packages/runtime/src/scm/git/git.ts`: 1, 1990-2003
  - `packages/protocol/src/runtime/terminal-browser-open.ts`: 56-80
  - `packages/protocol/src/t3-features-verification.test.ts`: 23, 149-151, 154, 168-174
  - Keep: `packages/runtime/src/scm/repositories/scratch-workspaces.ts:29`
  - Check: vp test packages/protocol/src/t3-features-verification.test.ts and the runtime typecheck

- **Pinned saved computers: toggle, sort and the pinned field have no caller** (096-1): Unused code,
  51 lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-fleet.ts`: 48, 108, 113, 134-155
  - `packages/protocol/src/runtime/connection/runtime-fleet.test.ts`: 13-14, 782-805
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-fleet.test.ts and
    the protocol type check

- **Delete the second approval-edit implementation that nothing calls** (s-unused-files-25): Unused
  code, 42 lines, low risk
  - `packages/runtime/src/runtime-competitive.ts`: 5, 249-256
  - `packages/protocol/src/conversation/competitive-chat.ts`: 73-93
  - `packages/protocol/src/runtime/competitive-features.test.ts`: 3, 67-77
  - Keep: `packages/runtime/src/agents/execution/approvals.ts:190`
  - Check: vp test packages/runtime/src/http/stub-wiring.test.ts (lines 184-212 cover the live edit
    path) and competitive-features.test.ts

- **Four tests in this folder spell out the same empty runtime snapshot** (096-11): Repeated logic,
  38 lines, low risk
  - `packages/protocol/src/runtime/connection/peer.test.ts`: 153-171
  - `packages/protocol/src/runtime/connection/routes.test.ts`: 24-43
  - `packages/protocol/src/runtime/connection/runtime-pairing.test.ts`: 380-397
  - `packages/protocol/src/runtime/connection/runtime-target.test.ts`: 15-32
  - Check: pnpm exec vp test run
    packages/protocol/src/runtime/connection/\{peer,routes,runtime-pairing,runtime-target\}.test.ts

- **taskProjectGroups builds the No Project group that projectMachineGroups already returns**
  (096-6): Repeated logic, 14 lines, low risk
  - `packages/protocol/src/runtime/connection/project-machines.ts`: 132-150
  - Keep: `packages/protocol/src/runtime/connection/project-machines.ts:87`
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/project-machines.test.ts
    (200-233 and 379-411 fix order, name and merging)

- **Release tests repeat the fetch input to URL conversion eight times** (096-9): Repeated logic, 14
  lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-releases.test.ts`: 33-38, 72-74, 133-135,
    142-144, 147-152
  - Keep: `packages/protocol/src/runtime/connection/runtime-releases.test.ts:13`
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-releases.test.ts

- **Second in-flight map in fetchRuntimeReleases repeats the one in loadReleaseItems** (096-5): No
  effect, 13 lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-releases.ts`: 130, 157-171
  - Keep: `packages/protocol/src/runtime/connection/runtime-releases.ts:129`
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-releases.test.ts

- **Delete three unused client methods** (s-unused-files-29): Unused code, 11 lines, low risk
  - `packages/client-runtime/src/effects/mobile-scroll-freeze.ts`: 41-43
  - `packages/protocol/src/auth/account-client.ts`: 210-213
  - `scripts/check-artifact-sharing-controls-browser.mjs`: 23
  - `packages/terminal/src/browser/terminal.ts`: 445-447
  - Check: typecheck of client-runtime, protocol and terminal; the two browser check scripts by hand

- **Route tests build the same deferred health fetch twice** (096-10): Repeated logic, 10 lines, low
  risk
  - `packages/protocol/src/runtime/connection/routes.test.ts`: 440-455
  - Keep: `packages/protocol/src/runtime/connection/routes.test.ts:401`
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/routes.test.ts

- **worktreeFromOrigin inheritance is checked again in the origin default test** (096-13): Repeated
  test, 7 lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-setup.test.ts`: 99-105
  - Keep: `packages/protocol/src/runtime/connection/runtime-setup.test.ts:130`
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-setup.test.ts

- **Tests import a module dynamically although it is already imported at the top** (096-12): No
  effect, 5 lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-setup.test.ts`: 19, 78, 131, 169
  - `packages/protocol/src/runtime/connection/runtime-fleet.test.ts`: 569, 630, 668
  - Check: pnpm exec vp test run
    packages/protocol/src/runtime/connection/\{runtime-setup,runtime-fleet\}.test.ts

- **sharedProjectIcon is only called by its own tests** (096-2): Unused code, 4 lines, low risk
  - `packages/protocol/src/runtime/connection/project-icons.ts`: 11-16
  - `packages/protocol/src/runtime/connection/project-icons.test.ts`: 6
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/project-icons.test.ts

- **Registry updates write version: 1 over a spread that already has it** (096-7): No effect, 3
  lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-fleet.ts`: 124, 127, 159
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-fleet.test.ts and
    the protocol type check

- **RuntimeSetup type has no reference** (096-3): Unused code, 1 lines, low risk
  - `packages/protocol/src/runtime/connection/runtime-setup.ts`: 64
  - Check: protocol, runtime, desktop and mobile type checks

- **Delete BrowserLiveTools: rewind, region tiles and handoff are never fed** (s-unused-files-23):
  Unfinished stub, 939 lines, medium risk
  - `packages/runtime/src/previews/browser-live-tools.ts`: 1-233
  - `packages/runtime/src/previews/browser-live-tools.test.ts`: 1-69
  - `packages/protocol/src/runtime/previews/browser-live-tools.ts`: 1-342
  - `packages/protocol/src/runtime/previews/browser-live-tools.test.ts`: 1-159
  - `packages/protocol/src/index.ts`: 210
  - `packages/runtime/src/services.ts`: 16, 336, 1383, 1628
  - `packages/runtime/src/http/endpoints/labs-routes.ts`: 54, 82-86, 630-742
  - `packages/runtime/src/http/support/runtime-snapshot.ts`: 900-902
  - `packages/protocol/src/runtime/connection/runtime.ts`: 801-806
  - `scripts/ci/runtime-capabilities.mjs`: 64-66
  - Check: node --test scripts/ci/runtime-capabilities.test.mjs and the runtime and protocol
    typecheck; no test covers the routes

- **Find in thread has two search functions, and the web one maps its hits three times** (078-4):
  Repeated across packages, 41 lines, medium risk
  - `packages/extension-tasks/src/chat/thread/thread-search.ts`: 1-18
  - `packages/protocol/src/conversation/wave4-helpers.ts`: 168-193
  - `packages/extension-tasks/src/chat/thread/use-thread-search.ts`: 42-46, 85-92
  - Keep: `packages/protocol/src/tasks/task-search.ts:178`
  - Check: thread-search.test.ts (moved to protocol), wave4-helpers.test.ts and
    test:task-search:browser; no test covers the mobile find bar

- **loadRuntimeOverviewEffect option loadPulls is always false in production** (096-4): Unused
  option, 9 lines, medium risk
  - `packages/protocol/src/runtime/connection/runtime-fleet.ts`: 296, 333-338, 390-394
  - `apps/mobile/src/runtime/connection/provider.tsx`: 923
  - `packages/studio-core/src/workspace/provider.tsx`: 1550
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-fleet.test.ts
    packages/runtime/src/http/fleet-overview.test.ts

- **recoverRuntimePairings repeats the predecessor check after the network call** (096-8): Repeated
  logic, 5 lines, medium risk
  - `packages/protocol/src/runtime/connection/runtime-pairing.ts`: 154-158
  - Keep: `packages/protocol/src/runtime/connection/runtime-pairing.ts:128`
  - Check: pnpm exec vp test run packages/protocol/src/runtime/connection/runtime-pairing.test.ts.
    No test passes readLatest, so the second call is covered only for an unchanged registry

## packages/client-runtime

3 findings, 965 lines.

- **Delete round3-4-effects.ts: client helpers that only one test uses** (s-unused-files-13): Unused
  code, 465 lines, low risk
  - `packages/client-runtime/src/effects/round3-4-effects.ts`: 1-344
  - `packages/client-runtime/src/effects/round3-4-client.test.ts`: 1-111
  - `packages/client-runtime/src/index.ts`: 106-115
  - Check: pnpm --filter @dovo/client-runtime typecheck and the client typechecks

- **Delete competitive-effects.ts: seven client classes that only tests use** (s-unused-files-12):
  Unused code, 419 lines, low risk
  - `packages/client-runtime/src/effects/competitive-effects.ts`: 1-255
  - `packages/client-runtime/src/effects/competitive-client.test.ts`: 1-91
  - `packages/client-runtime/src/index.ts`: 116-124
  - `apps/mobile/src/tasks/competitive-mobile.test.ts`: 1-58
  - `packages/runtime/src/testing/tear-simulator.test.ts`: 6, 18, 21, 39-51, 95-146
  - Keep: `packages/protocol/src/runtime/competitive-features.test.ts:95`
  - Check: pnpm --filter @dovo/client-runtime typecheck; vp test
    packages/runtime/src/testing/tear-simulator.test.ts

- **Delete bot-view-memory.ts, which no client uses** (s-unused-files-14): Unused code, 81 lines,
  low risk
  - `packages/client-runtime/src/effects/bot-view-memory.ts`: 1-53
  - `packages/client-runtime/src/index.ts`: 73-77
  - `packages/client-runtime/src/effects/tier-client.test.ts`: 4, 86-105
  - `docs/upstream-tiers-features.md`: 111-112
  - Check: vp test packages/client-runtime/src/effects/tier-client.test.ts

## packages/extension-tasks

17 findings, 946 lines.

- **ComposerProject `prominent` start-screen picker has no product caller, only its browser test**
  (204-1): Unused code, 381 lines, low risk, **recheck: the code changed**
  - `scripts/check-composer-project-browser.mjs`: 311-359
  - `scripts/check-startup-r4-browser.mjs`: 435
  - `packages/extension-tasks/src/chat/composer/composer-project.tsx`: 31, 36-37, 116, 121, 171,
    173-176, 292-347 (old), 574-609, 633-639 (old), 622-635, 652-653, 706-710 (old), 853-1025 (old)
  - `packages/studio-ui/src/styles/base.css`: 152-161 (old), 161, 176, 182, 190, 194-221, 263, 272
  - Check: tsc, then test:composer-project:browser and test:startup-r4:browser

- **Delete LeapfrogControls, which nothing mounts** (s-unused-files-4): Unused code, 321 lines, low
  risk, **recheck: the code changed**
  - `packages/extension-tasks/src/detail/leapfrog-controls.tsx`: 1-320 (old)
  - `scripts/check-conversation-history-browser.mjs`: 656
  - Check: pnpm --filter @dovo/extension-tasks typecheck

- **Delete ActiveBarriersPill, replaced by the waiting list in the task list** (s-unused-files-5):
  Unused code, 120 lines, low risk, **recheck: the code changed**
  - `packages/extension-tasks/src/list/active-barriers-pill.tsx`: 1-120 (old)
  - Keep: `packages/extension-tasks/src/list/task-list.tsx:140`
  - Check: pnpm --filter @dovo/extension-tasks typecheck

- **Three local pipeline status dots repeat StatusDot from studio-ui** (078-2): Repeated logic, 30
  lines, low risk
  - `packages/extension-tasks/src/dashboards/view.tsx`: 207-214, 1673-1676
  - `packages/extension-tasks/src/chat/thread/watch-message.tsx`: 19-33, 95-98
  - `packages/extension-tasks/src/detail/task-pipeline-progress.tsx`: 59-65, 97-102
  - Keep: `packages/web-ui/src/badge.tsx:59`
  - Check: tsc; test:watch-messages:browser and test:task-waiting:browser render two of the three
    places, but no test asserts a dot color, and check-dashboards-browser.mjs has no pipeline run

- **Saving a blob as a file is written by hand in twelve places** (078-1): Repeated across packages,
  25 lines, low risk
  - `packages/extension-tasks/src/dashboards/view.tsx`: 372-378
  - `packages/extension-tasks/src/detail/task-files.tsx`: 892-899
  - `packages/extension-tasks/src/chat/mcp-app.tsx`: 257-262
  - `packages/extension-tasks/src/chat/artifacts.tsx`: 284-289, 348-353
  - `packages/extension-tasks/src/chat/composer/message-attachments.tsx`: 392-401
  - `packages/extension-tasks/src/browser/browser-reader.tsx`: 84-92
  - `packages/extension-tasks/src/browser/browser-migration-panel.tsx`: 71-77
  - `packages/extension-tasks/src/browser/bookmark-manager.tsx`: 226-232
  - `packages/studio-shell/src/app-settings/usage-storage.tsx`: 154-163
  - `packages/studio-shell/src/app-settings/appearance.tsx`: 242-248
  - `packages/studio-ui/src/components/ai-elements/rich-ui-blocks.tsx`: 57-63
  - Check: tsc for the call sites; no test checks a saved file from these buttons

- **Dashboard tile header with one button is written out five times** (078-5): Repeated logic, 18
  lines, low risk, **recheck: the code changed**
  - `packages/extension-tasks/src/dashboards/view.tsx`: 1373-1382 (old), 1406-1415 (old), 1425-1434
    (old), 1674-1687 (old), 1726-1739 (old)
  - Check: test:dashboards:browser clicks "Close iframe" and waits for "Close app"; the other three
    buttons have no check

- **Thread picker dialogs repeat the candidate type, its filter and its mapping** (078-6): Repeated
  logic, 12 lines, low risk
  - `packages/extension-tasks/src/chat/wait-for-threads-dialog.tsx`: 39-46, 107-116
  - `packages/extension-tasks/src/list/link-subthreads-dialog.tsx`: 13-20, 45-54
  - `packages/extension-tasks/src/list/task-list.tsx`: 1604-1611, 1656-1663
  - Check: tsc; no test opens either dialog (check-conversation-history-browser.mjs stubs
    link-subthreads-dialog)

- **ThreadAgentWidgets memoizes two handlers and a filter that nothing compares** (078-9): Needless
  React, 9 lines, low risk
  - `packages/extension-tasks/src/chat/thread/thread-agent-widgets.tsx`: 39-42, 46-47, 69-71, 73-74,
    84-86
  - Check: tsc; no test renders ThreadAgentWidgets

- **Pipeline job row in WatchMessageCard is written twice** (078-3): Repeated logic, 7 lines, low
  risk, **recheck: the code changed**
  - `packages/extension-tasks/src/chat/thread/watch-message.tsx`: 237-248 (old), 287-300 (old)
  - Check: test:watch-messages:browser reads the job names and labels in both places

- **WaitForThreadsDialog takes default destination props that no caller passes** (078-7): Unused
  option, 5 lines, low risk
  - `packages/extension-tasks/src/chat/wait-for-threads-dialog.tsx`: 64-65, 77-78
  - `packages/extension-tasks/src/chat/composer/composer.tsx`: 2816
  - Check: tsc

- **Tool result image builds its source object twice** (078-15): Repeated logic, 5 lines, low risk
  - `packages/extension-tasks/src/chat/thread/tool-result-images.tsx`: 89-93, 114-118
  - Check: tsc and test:native-tool-images:browser

- **History load checks again what its early return and throw already decided** (078-10): Impossible
  case, 4 lines, low risk
  - `packages/extension-tasks/src/chat/thread/use-conversation-history.ts`: 246-250
  - Check: test:conversation-history:browser changes historyRevision while history loads

- **useTurnDisclosure has an initial value parameter that is always null** (078-8): Unused option, 3
  lines, low risk
  - `packages/extension-tasks/src/chat/thread/turn-window.ts`: 33-36
  - Check: tsc; test:thread-streaming:browser (scripts/browser/thread-window.mjs:269-290) checks
    that a disclosure choice returns with its turn

- **useThreadSearch keeps a cancelled flag next to a generation counter** (078-12): No effect, 2
  lines, low risk
  - `packages/extension-tasks/src/chat/thread/use-thread-search.ts`: 35, 63
  - Check: test:task-search:browser (scripts/browser/thread-search.mjs rejects late replies for an
    old query)

- **Two re-export lines only forward CheckpointDiff and the protocol timeline** (078-14):
  Pass-through layer, 2 lines, low risk
  - `packages/extension-tasks/src/chat/thread/thread-timeline.ts`: 1
  - `packages/extension-tasks/src/chat/thread/turn-checkpoint.tsx`: 2
  - Check: tsc, the moved thread-timeline test, and test:diff-scroll:browser, which runs
    check-checkpoint-diff-browser.mjs

- **useConversationHistory sets scope to the value it already has** (078-11): No effect, 1 lines,
  low risk
  - `packages/extension-tasks/src/chat/thread/use-conversation-history.ts`: 176
  - Check: test:conversation-history:browser

- **Saved file preview repeats the key of the ErrorBoundary around it** (078-13): No effect, 1
  lines, low risk
  - `packages/extension-tasks/src/chat/thread/turn-checkpoint.tsx`: 242
  - Check: test:diff-scroll:browser, which runs check-checkpoint-diff-browser.mjs

## apps/api

29 findings, 596 lines.

- **cli.test.ts builds the same owner snapshot six times** (000-7): Repeated logic, 74 lines, low
  risk
  - `apps/api/src/cli.test.ts`: 104-120, 156-171, 208-223, 249-265, 287-304
  - Keep: `apps/api/src/cli.test.ts:44`
  - Check: apps/api/src/cli.test.ts itself

- **thread-cli rebuilds the runtime client and repeats its overview and thread reads** (002-1):
  Repeated logic, 60 lines, low risk
  - `apps/api/src/thread-cli.ts`: 65-94, 243, 247, 256-260, 301-305, 363-367, 401-416, 436-440,
    448-457, 499-503, 505-514
  - Keep: `apps/api/src/terminal-cli.ts:188`
  - Check: apps/api/src/thread-cli.test.ts, after its six io.fetch lines become vi.spyOn(globalThis,
    "fetch"); tsc for apps/api

- **refreshableLoginPath and loginShellPath have no caller except their tests** (000-1): Unused
  code, 54 lines, low risk
  - `apps/api/src/login-path.ts`: 12-30, 69-103
  - `apps/api/src/login-path.test.ts`: 48-52
  - Keep: `apps/api/src/login-path.ts:33`
  - Check: apps/api/src/login-path.test.ts, after the three tests run against deferredLoginPath

- **Service run tests write server.json by hand nine times beside setupServer** (001-12): Repeated
  logic, 46 lines, low risk
  - `apps/api/src/server-service-run.test.ts`: 46-54, 94-97, 122-130, 142-145, 198-201, 261-264,
    300-308, 348-351, 371-379
  - Keep: `apps/api/src/server-config.ts:93`
  - Check: server-service-run.test.ts itself

- **server-cli.ts copies parsed options field by field and checks terminal options twice** (000-8):
  No effect, 31 lines, low risk
  - `apps/api/src/server-cli.ts`: 174-189, 191-196, 241-248, 263-270, 273-275
  - Check: apps/api/src/terminal-cli.test.ts:1072 covers the remaining check; no test covers the two
    'only apply to' errors

- **Two runtime-environment tests repeat the allowlist round trip with other keys** (000-10):
  Repeated test, 24 lines, low risk
  - `apps/api/src/runtime-environment.test.ts`: 44-75
  - Keep: `apps/api/src/runtime-environment.test.ts:15`
  - Check: apps/api/src/runtime-environment.test.ts:15 after the four keys are added;
    packages/runtime/src/previews/ios-deploy-config.test.ts covers the two iOS keys again

- **The HTTP(S) origin check is written four times in apps/api** (000-5): Repeated logic, 20 lines,
  low risk
  - `apps/api/src/cli.ts`: 72-83
  - `apps/api/src/connection.ts`: 29-36
  - `apps/api/src/server-config.ts`: 25-33
  - `apps/api/src/listen-address.ts`: 18-25
  - Keep: `apps/api/src/listen-address.ts:18`
  - Check: apps/api/src/server-config.test.ts and the connection and listen-address tests cover
    rejected addresses; no test covers a bad --public-address in cli.ts

- **CLI value types repeat the parseArgs option tables line by line** (002-3): Redundant type, 16
  lines, low risk
  - `apps/api/src/terminal-cli.ts`: 40-56
  - `apps/api/src/thread-cli.ts`: 23-30
  - Keep: `apps/api/src/terminal-cli.ts:24`
  - Check: tsc for apps/api

- **isNewer and versionNumbers repeat newerRuntimeVersion from @dovo/protocol** (001-1): Repeated
  across packages, 15 lines, low risk
  - `apps/api/src/server-remote-update.ts`: 13-27
  - Keep: `packages/protocol/src/runtime/connection/runtime-releases.ts:22`
  - Check: packages/protocol/src/runtime/connection/runtime-releases.test.ts covers the kept copy;
    tsc covers the import. No test calls runRemoteServerUpdate.

- **stageServerSource validates and rewrites package.json scripts twice** (001-8): Repeated logic,
  15 lines, low risk
  - `apps/api/src/server-update.ts`: 136-159
  - Keep: `apps/api/src/server-update.ts:87`
  - Check: server-update.test.ts:45-54 checks both rewritten scripts

- **Terminal event comparison lists twelve fields that isDeepStrictEqual compares** (002-4):
  Reinvented library code, 13 lines, low risk
  - `apps/api/src/terminal-events.ts`: 95-107
  - Check: apps/api/src/terminal-events.test.ts: exit, child-only and turn ID changes on the real
    stream

- **The in-process boot rollback case is covered by three other tests** (001-14): Repeated test, 10
  lines, low risk
  - `apps/api/src/server-update-recovery.test.ts`: 861-870
  - Keep: `apps/api/src/server-update-recovery.test.ts:1115`
  - Check: server-update-recovery.test.ts:871 and 1115, server-service-run.test.ts:139

- **The working directory case repeats the systemd definition test** (001-15): Repeated test, 10
  lines, low risk
  - `apps/api/src/server-service.test.ts`: 45-55
  - Keep: `apps/api/src/server-service.test.ts:27`
  - Check: server-service.test.ts:27 after the assertion moves

- **cli.ts call() repeats requestJson from thread-cli.ts** (000-6): Repeated logic, 8 lines, low
  risk
  - `apps/api/src/cli.ts`: 252-266
  - Keep: `apps/api/src/thread-cli.ts:65`
  - Check: apps/api/src/cli.test.ts covers the requests; no test covers the timeouts

- **@dovo/api/desktop-openers only re-exports @dovo/runtime/desktop-openers** (000-4): Pass-through
  layer, 7 lines, low risk
  - `apps/api/src/desktop-openers.ts`: 1
  - `apps/api/package.json`: 34-39
  - Check: tsc for apps/desktop; apps/desktop/electron/repository-openers.test.ts

- **activatePackagedRelease has a verify option that production never passes** (001-4): Unused
  option, 7 lines, low risk
  - `apps/api/src/server-update-recovery.ts`: 587, 640, 658
  - `apps/api/src/server-packaged-recovery.test.ts`: 160-162
  - `apps/api/src/server-activation.test.ts`: 89-91
  - Check: server-activation.test.ts and server-packaged-recovery.test.ts

- **Packaged recovery tests probe for a free port that nothing binds** (001-11): No effect, 6 lines,
  low risk
  - `apps/api/src/server-packaged-recovery.test.ts`: 17, 46-50
  - Check: server-packaged-recovery.test.ts itself

- **managedProcessIsAlive is never called and ServerShutdownUnconfirmedError is never caught**
  (000-2): Unused code, 5 lines, low risk
  - `apps/api/src/server-manager.ts`: 11, 22-25
  - Check: tsc for apps/api; server-update-recovery.test.ts and server-config.test.ts cover startup
    and stop failures

- **protectionReportText builds the preview and the enable report separately** (001-10): Repeated
  logic, 4 lines, low risk
  - `apps/api/src/server-service-protection.ts`: 400-409
  - Keep: `apps/api/src/server-service-protection.ts:406`
  - Check: server-service-protection.test.ts:144-145 checks the enable and status text; no test
    covers the preview heading; tsc checks the union narrowing

- **process-lock.ts only re-exports acquireProcessLock from @dovo/runtime/server-maintenance**
  (000-3): Pass-through layer, 2 lines, low risk
  - `apps/api/src/process-lock.ts`: 1
  - `apps/api/src/server-cli.ts`: 13
  - Keep: `packages/runtime/src/server-maintenance.ts:6`
  - Check: tsc for apps/api; server-update-recovery.test.ts, server-activation.test.ts and
    server-config.test.ts

- **persistRuntimeEnvironment repeats the write of writePrivateJson** (000-9): Repeated logic, 2
  lines, low risk
  - `apps/api/src/runtime-environment.ts`: 67-70
  - Keep: `apps/api/src/private-json.ts:3`
  - Check: apps/api/src/runtime-environment.test.ts and
    apps/desktop/electron/background-runtime.test.ts, both check content and mode 0600

- **releaseChildOomProtection has an interval parameter that is always 2000** (001-6): Unused
  option, 1 lines, low risk
  - `apps/api/src/server-service-protection.ts`: 431
  - Check: server-service-protection.test.ts:298-346

- **thread diff has its own LCS diff and patch writer** (002-2): Reinvented library code, 54 lines,
  medium risk
  - `apps/api/src/thread-cli.ts`: 159-232
  - Keep: `packages/protocol/src/scm/repositories/file-previews.ts:290`
  - Check: apps/api/src/thread-cli.test.ts covers only one +2 -1 edit; no test covers a large
    rewrite or an empty diff

- **Update recovery tests build the same interrupted state in four places** (001-13): Repeated
  logic, 49 lines, medium risk
  - `apps/api/src/server-update-recovery.test.ts`: 919-944, 394-413, 289-294, 301-314
  - Keep: `apps/api/src/server-update-recovery.test.ts:834`
  - Check: server-update-recovery.test.ts itself

- **Two hand-written spawn wrappers collect stdout as execFile does** (001-9): Reinvented library
  code, 23 lines, medium risk
  - `apps/api/src/server-service.ts`: 130-145
  - `apps/api/src/server-service-protection.ts`: 50-65
  - Check: No test covers either wrapper; the protection tests use a fake host.

- **releaseAsset repeats the release archive check of the desktop WSL installer** (001-3): Repeated
  across packages, 20 lines, medium risk
  - `apps/api/src/server-remote-update.ts`: 55-91
  - Keep: `apps/desktop/electron/windows-runtime.ts:98`
  - Check: server-remote-update.test.ts (accept, bad digest) and
    apps/desktop/electron/windows-runtime.test.ts:192 (draft, digest, size, URL, arch). No test
    covers the prerelease check.

- **serviceLauncher parses server-service.json again instead of using readService** (001-2):
  Repeated logic, 11 lines, medium risk
  - `apps/api/src/server-remote-update.ts`: 34-44
  - Keep: `apps/api/src/server-service.ts:84`
  - Check: No test covers runRemoteServerUpdate or readService through it; tsc covers the import.

- **stopServiceRuntime repeats the lock check for a missing PID and for an exited PID** (001-7):
  Repeated logic, 7 lines, medium risk
  - `apps/api/src/server-service.ts`: 205-211
  - Keep: `apps/api/src/server-service.ts:214`
  - Check: No test covers stopServiceRuntime; tsc covers the narrowing.

- **activateLauncher takes a previousLauncher that always equals its default** (001-5): Unused
  option, 2 lines, medium risk
  - `apps/api/src/server-service.ts`: 497, 546-547
  - Check: No test covers updateService or the Homebrew path; tsc covers the changed parameter
    order.

## apps/connect-server

23 findings, 553 lines.

- **PushStore.cleanup is called only by a query-plan test** (004-1): Unused code, 82 lines, low risk
  - `apps/connect-server/src/push-store.ts`: 3-9, 125-189
  - `apps/connect-server/src/maintenance.test.ts`: 195-204, 256
  - Check: apps/connect-server/src/maintenance.test.ts:271 counts both push tables through
    accounts.cleanup

- **Three servers carry the same drain-upload file** (002-5): Repeated across packages, 68 lines,
  low risk
  - `apps/connect-server/src/drain-upload.ts`: 1-37
  - `apps/notification-relay/src/drain-upload.ts`: 1-37
  - Keep: `apps/artifact-server/src/drain-upload.ts:3`
  - Check: The 413 and lost-connection tests in the server tests of artifact-server, connect-server
    and notification-relay; pnpm test:ci:scripts for the boundary check

- **Prune test inserts the same 16 rows in two 72-line loops** (003-7): Repeated logic, 56 lines,
  low risk
  - `apps/connect-server/src/maintenance.test.ts`: 279-351, 352-423
  - Check: The test itself: apps/connect-server/src/maintenance.test.ts:426-466

- **Copied cleanup SQL is plan-checked, then the real queries are captured and checked** (003-6):
  Repeated test, 42 lines, low risk
  - `apps/connect-server/src/maintenance.test.ts`: 138-143, 159-164, 175-179, 190-194, 215-219,
    225-239
  - Keep: `apps/connect-server/src/maintenance.test.ts:246`
  - Check: The captured-query check at apps/connect-server/src/maintenance.test.ts:246-268

- **Signaling tests repeat the signed offer and the rejected-join check** (004-14): Repeated logic,
  42 lines, low risk
  - `apps/connect-server/src/peer-signaling.test.ts`: 104-110, 143-151, 248-255, 511-517, 587-595,
    646-647, 692-698, 729-737, 378-380, 430-432, 437-439, 546-548, 785-787, 808-810, 839-841,
    867-869
  - Check: apps/connect-server/src/peer-signaling.test.ts itself

- **Cleanup computes deleted and hasMore results that no caller reads** (004-6): Unused code, 37
  lines, low risk
  - `apps/connect-server/src/store.ts`: 11-14, 178-182, 186-192, 196-200, 207, 210-212, 219-231
  - `apps/connect-server/src/maintenance.test.ts`: 428, 445, 452, 553, 560
  - Check: tsc for apps/connect-server; the row counts in maintenance.test.ts:426-466 and :552-565

- **InternetStore.cleanup is called only by the query plan test** (003-5): Unused code, 25 lines,
  low risk
  - `apps/connect-server/src/internet-store.ts`: 3-4, 6, 10, 31-50
  - `apps/connect-server/src/maintenance.test.ts`: 257
  - Check: apps/connect-server/src/maintenance.test.ts:271 (prune cascade) and tsc

- **Five Connect test fixtures repeat the listen, close and port block** (003-8): Repeated logic, 25
  lines, low risk
  - `apps/connect-server/src/account-deletion.test.ts`: 29-39
  - `apps/connect-server/src/organizations.test.ts`: 77-87
  - `apps/connect-server/src/hosted-auth.test.ts`: 342-352
  - `apps/connect-server/src/push-api.test.ts`: 28-38
  - `apps/connect-server/src/server.test.ts`: 48-58
  - Keep: `apps/artifact-server/src/server.test.ts:33`
  - Check: The five test files themselves

- **RemoteMcpStore.cleanup repeats the AccountStore expiry sweep** (004-4): Repeated logic, 24
  lines, low risk
  - `apps/connect-server/src/remote-mcp-store.ts`: 2-3, 6, 11, 62-87, 89
  - `apps/connect-server/src/maintenance.test.ts`: 258
  - Keep: `apps/connect-server/src/store.ts:172`
  - Check: apps/connect-server/src/maintenance.test.ts:469 checks one bounded batch in register();
    :46 still captures the same queries through accounts.cleanup

- **Two mailbox tests repeat the same stores, host and grant** (004-13): Repeated logic, 17 lines,
  low risk
  - `apps/connect-server/src/remote-mcp-admission.test.ts`: 27-49, 161-185
  - Check: apps/connect-server/src/remote-mcp-admission.test.ts itself

- **Identity exchange passes request headers that no provider reads** (003-4): Unused code, 10
  lines, low risk
  - `apps/connect-server/src/oidc.ts`: 1, 7-12
  - `apps/connect-server/src/browser-auth.ts`: 85-89
  - Check: tsc; apps/connect-server/src/oidc.test.ts and hosted-auth.test.ts cover the exchange

- **Connect startup parses a comma list three times** (003-12): Repeated logic, 6 lines, low risk
  - `apps/connect-server/src/main.ts`: 52-55, 63-68, 72-75
  - Check: No test covers main.ts; tsc checks the argument types

- **maintenanceLimit and a table check guard values that callers cannot send** (004-7): Impossible
  case, 5 lines, low risk
  - `apps/connect-server/src/store.ts`: 15-17, 184, 234
  - Check: tsc for apps/connect-server; maintenance.test.ts and server.test.ts:491-496

- **runTransaction tracks a committed flag that is always false in catch** (004-8): No effect, 4
  lines, low risk
  - `apps/connect-server/src/store.ts`: 20, 24, 27, 33
  - Check: apps/connect-server/src/sharing-recovery.test.ts:27 covers a transaction that is already
    rolled back

- **deleteAccount rebuilds the tableExists query** (004-9): Repeated logic, 3 lines, low risk
  - `apps/connect-server/src/store.ts`: 574-576
  - Keep: `apps/connect-server/src/store.ts:131`
  - Check: apps/connect-server/src/server.test.ts account deletion tests; tsc

- **sharingRecoveryApi creates two tables that already exist** (004-10): Repeated logic, 3 lines,
  low risk
  - `apps/connect-server/src/sharing-recovery.ts`: 26-28
  - Keep: `apps/connect-server/src/store.ts:117`
  - Check: the sharing recovery tests in apps/connect-server/src/server.test.ts and
    scripts/check-encrypted-sharing-browser.mjs

- **Test imports fs, os and path again although the file already imports them** (004-11): No effect,
  3 lines, low risk
  - `apps/connect-server/src/server.test.ts`: 318-320
  - Check: the test itself

- **internetApi checks a path prefix that its only caller has checked** (003-14): Impossible case, 1
  lines, low risk
  - `apps/connect-server/src/internet-api.ts`: 21
  - Check: tsc; apps/connect-server/src/server.test.ts covers /v1/internet routes

- **Sign-in page test looks for a CSP keyword in the page body** (004-12): Test cannot fail, 1
  lines, low risk
  - `apps/connect-server/src/server.test.ts`: 110
  - Check: apps/connect-server/src/server.test.ts:98-100

- **AccountStore repeats the index and trigger DDL of four other stores** (004-5): Repeated logic,
  35 lines, medium risk
  - `apps/connect-server/src/store.ts`: 127, 134-171
  - Keep: `apps/connect-server/src/sharing-key-sync.ts:12`
  - Check: apps/connect-server/src/maintenance.test.ts:503 after it builds the owning stores; :46
    checks every index

- **TURN budget ledger migrates a monthly format that no commit wrote** (005-1): Old support nobody
  needs, 34 lines, medium risk
  - `apps/connect-server/turn/budget/guard.py`: 116-127
  - `apps/connect-server/turn/budget/test_guard.py`: 57-81
  - Check: apps/connect-server/turn/budget/test\_guard.py (the daily, rollover, invalid-state and
    fsync tests stay)

- **refresh() rotates tokens with a second copy of issue()** (004-2): Repeated logic, 26 lines, high
  risk
  - `apps/connect-server/src/remote-mcp-store.ts`: 298-323
  - Keep: `apps/connect-server/src/remote-mcp-store.ts:275`
  - Check: apps/connect-server/src/remote-mcp-admission.test.ts:139-152 covers rotation, reuse of
    the old token and refresh after revocation

- **MCP approval and code exchange recheck a row they read in the same transaction** (004-3):
  Impossible case, 4 lines, high risk
  - `apps/connect-server/src/remote-mcp-store.ts`: 246-250
  - Check: apps/connect-server/src/remote-mcp-admission.test.ts:132-137 covers the single-use code

## packages/studio-shell

13 findings, 263 lines.

- **launcherUtilities repeats the same try-a-detector block eleven times** (186-1): Repeated logic,
  50 lines, low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 4043-4112
  - Check: launcher-utilities.test.ts covers every detector through launcherUtilities, including
    order-sensitive input such as 2026-12-14 and 0xff

- **Launcher has its own OKLCH and WCAG maths next to the design kernel** (186-3): Repeated across
  packages, 41 lines, low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 3239-3241, 3248-3266, 3391-3395, 3397-3401,
    3430, 3460-3462
  - `packages/studio-shell/src/launcher-devtools.tsx`: 57-75
  - Keep: `packages/design/src/kernel/oklch.ts:115`
  - Check: launcher-utilities.test.ts:340 (colour formats and contrast) and
    launcher-devtools.test.ts:24-26 (black, white, invalid)

- **Link summary card and URL parser are copied between two link choosers** (186-5): Repeated logic,
  31 lines, low risk, **recheck: the code changed**
  - `packages/studio-shell/src/link-chooser.tsx`: 24-35, 126-156 (old)
  - Keep: `packages/studio-shell/src/external-browser-link-chooser.tsx:22`
  - Check: Type check; no unit test renders either card. check-thread-pull-links-browser.mjs opens
    the link chooser

- **Launcher tool pages repeat the Escape handler and Back header** (186-6): Repeated logic, 31
  lines, low risk, **recheck: the code changed**
  - `packages/studio-shell/src/launcher-timer.tsx`: 79-91 (old)
  - `packages/studio-shell/src/launcher-notes.tsx`: 123-135 (old)
  - `packages/studio-shell/src/launcher-devtools.tsx`: 264-276 (old)
  - `packages/studio-shell/src/launcher-layouts.tsx`: 42-51 (old)
  - `packages/studio-shell/src/launcher-library.tsx`: 57-66 (old)
  - Keep: `packages/studio-shell/src/launcher-emoji.tsx:168`
  - Check: Type check; no unit test covers Escape on these pages. test:launcher-settings:browser
    opens the launcher

- **Id generators handle a missing crypto API that every caller has** (186-9): Impossible case, 27
  lines, low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 48-62, 2925, 2937, 2953, 2978, 3019-3081
  - Check: launcher-utilities.test.ts:306 generates every id type with fixed bytes

- **Launcher re-implements Base64 encoding that @dovo/protocol exports** (186-4): Repeated across
  packages, 17 lines, low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 145-160
  - `packages/studio-shell/src/launcher-devtools.tsx`: 167-172
  - Keep: `packages/protocol/src/clipboard-vault.ts:32`
  - Check: launcher-utilities.test.ts:258 covers standard and URL-safe encoding with an emoji; the
    devtools Base64 Encode row has no test

- **Base-conversion result is built twice, once per word order** (186-2): Repeated logic, 16 lines,
  low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 888-931
  - Check: launcher-utilities.test.ts:87-88 covers "255 to hex" and "bin 42"

- **Launcher detectors check again what their own regex already proved** (186-10): Impossible case,
  12 lines, low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 814-820, 879-885, 2646, 2998, 3002, 3128,
    3143, 4030
  - Check: launcher-utilities.test.ts:76 (bases and chmod), :281 (JWT), :306 (ULID) and :442 (blank
    and oversized input)

- **Two launcher views load the Quick AI models with the same two requests** (186-8): Repeated
  logic, 10 lines, low risk
  - `packages/studio-shell/src/launcher-workflow.tsx`: 31-48
  - `packages/studio-shell/src/launcher-related.tsx`: 89-106
  - Check: Type check; no unit test covers either loader

- **launcherUtilities accepts a Date or invalid "now" that nobody passes** (186-12): Unused option,
  10 lines, low risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 37-46
  - Check: launcher-utilities.test.ts:140-171 with a fixed now, plus the type check

- **Printable-text ratio is always 1 when the code gets there** (186-11): No effect, 6 lines, low
  risk
  - `packages/studio-shell/src/launcher-utilities.ts`: 219-231
  - Check: launcher-utilities.test.ts:258 covers valid text and English words; no test covers a
    control character in decoded text

- **inferEntryTone guesses a tone from text that always comes with a tone** (186-13): Impossible
  case, 6 lines, low risk
  - `packages/studio-shell/src/launcher-thread-style.tsx`: 56-64
  - Check: launcher-catalog.test.ts:218 and :235 assert tone on thread rows; no test covers the
    function

- **dotClass in the launcher tone styles has no reader** (186-14): Unused code, 6 lines, low risk
  - `packages/studio-shell/src/launcher-thread-style.tsx`: 74, 83, 91, 99, 107, 115
  - Check: Type check

## packages/studio-ui

2 findings, 232 lines.

- **Catalog loading, paging and server details are written twice per app, in two apps** (032-8):
  Repeated across packages, 139 lines, medium risk
  - `apps/mobile/src/resources/catalog-picker.tsx`: 61-73, 86-152, 375-402, 468-511
  - `packages/studio-ui/src/resources/catalog-picker.tsx`: 64-73, 78-209
  - Keep: `packages/studio-ui/src/resources/catalog-picker.tsx:134`
  - Check: scripts/check-resource-catalog-browser.mjs and check-skill-packages-browser.mjs run both
    apps

- **MCP OAuth sign-in flow is written twice, for desktop and mobile** (032-7): Repeated across
  packages, 93 lines, medium risk
  - `apps/mobile/src/resources/mcp-oauth.tsx`: 45-126, 216-234, 249-259, 277-289, 298-312
  - `packages/studio-ui/src/resources/mcp-oauth.tsx`: 42-190
  - Keep: `packages/studio-ui/src/resources/mcp-oauth.tsx:42`
  - Check: scripts/check-agent-plugins-browser.mjs renders both panels

## apps/artifact-server

13 findings, 212 lines.

- **fixture() repeats the share record that makeRecord builds** (002-15): Repeated logic, 46 lines,
  low risk
  - `apps/artifact-server/src/encrypted-store.test.ts`: 35-76, 81-87
  - Keep: `apps/artifact-server/src/encrypted-store.test.ts:199`
  - Check: The tests in encrypted-store.test.ts themselves

- **Two server tests define the same TestSharing client and storage** (002-14): Repeated logic, 23
  lines, low risk
  - `apps/artifact-server/src/server.test.ts`: 594-621, 722-749
  - Keep: `apps/artifact-server/src/server.test.ts:594`
  - Check: The two tests themselves

- **Shared Markdown writes six heading branches and the code element twice** (003-10): Repeated
  logic, 12 lines, low risk
  - `apps/artifact-server/src/sharing-viewer.tsx`: 127-143
  - Keep: `apps/artifact-server/src/sharing-viewer.tsx:161`
  - Check: tsc. scripts/check-encrypted-sharing-browser.mjs renders headings and inline code but
    does not assert the tag

- **Metadata reads repeat the cached lookup and the raw record read** (002-7): Repeated logic, 11
  lines, low risk
  - `apps/artifact-server/src/encrypted-store.ts`: 153-176, 205-217
  - Keep: `apps/artifact-server/src/encrypted-store.ts:222`
  - Check: apps/artifact-server/src/encrypted-store.test.ts: legacy, corrupt and missing metadata,
    and the check that metadata reads never select the record

- **Hosted shell test pins generated design token text** (002-13): Test checks the wrong thing, 5
  lines, low risk
  - `apps/artifact-server/src/server.test.ts`: 163-167
  - Check: The kept lines 162 and 168; pnpm test:artifact-sharing:browser opens the page

- **withTransaction guards ROLLBACK with a flag that is always false in catch** (002-8): Impossible
  case, 4 lines, low risk
  - `apps/artifact-server/src/encrypted-store.ts`: 67, 71, 74, 80
  - Check: apps/artifact-server/src/encrypted-store.test.ts

- **createArtifactServer has a sharingScript option that no caller passes** (002-12): Unused option,
  4 lines, low risk
  - `apps/artifact-server/src/server.ts`: 77, 89-93
  - Check: apps/artifact-server/src/server.test.ts and pnpm test:artifact-sharing:browser, which
    loads the built sharing viewer

- **backfill counts successes and failures that nobody reads** (002-9): Unused code, 3 lines, low
  risk
  - `apps/artifact-server/src/encrypted-store.ts`: 192-193, 199, 202
  - Check: encrypted-store.test.ts:547-560 asserts that a corrupt record does not stop the backfill
    and still fails on read

- **extractSummary picks every field of ShareSummary** (002-10): Redundant type, 2 lines, low risk
  - `apps/artifact-server/src/encrypted-store.ts`: 38-40
  - Keep: `packages/protocol/src/conversation/encrypted-sharing.ts:83`
  - Check: tsc for apps/artifact-server

- **EncryptedShareStore rewrites the storage budget sums that ArtifactStore has** (002-6): Repeated
  logic, 52 lines, medium risk
  - `apps/artifact-server/src/encrypted-store.ts`: 301-339, 346-351, 461-484
  - `apps/artifact-server/src/store.ts`: 286-298
  - Keep: `apps/artifact-server/src/store.ts:52`
  - Check: store.test.ts:56 covers publications and feeds; no test reaches the encrypted sharing
    limit in save() or suggest(), so add one with the change

- **Brief feedback form is a second copy of the thread suggestion form** (003-9): Repeated logic, 37
  lines, medium risk
  - `apps/artifact-server/src/sharing-viewer.tsx`: 522-596
  - Keep: `apps/artifact-server/src/sharing-viewer.tsx:640`
  - Check: scripts/check-encrypted-sharing-browser.mjs:207-229 covers the thread form. No test
    covers the Brief form

- **Seven "if (!session)" checks after an identity call that already throws** (002-11): Impossible
  case, 7 lines, medium risk
  - `apps/artifact-server/src/server.ts`: 136-151, 280, 291, 375, 397, 403, 409, 487
  - Check: server.test.ts covers missing tokens and stranger reads; tsc proves that the required
    form cannot return undefined

- **ArtifactStore.create sums the storage budget by hand, like feedBody does** (003-11): Repeated
  logic, 6 lines, medium risk
  - `apps/artifact-server/src/store.ts`: 95-108
  - Keep: `apps/artifact-server/src/store.ts:286`
  - Check: apps/artifact-server/src/store.test.ts:56 (account and service quota for publish and
    feeds)

## apps/design-system

23 findings, 210 lines.

- **Mobile web stories each wrap their example in MobilePreview and re-derive the theme mode**
  (006-13): Repeated logic, 44 lines, low risk
  - `apps/design-system/src/mobile-composer.stories.tsx`: 93-97, 100-104, 155-159, 162-166, 169-173
  - `apps/design-system/src/mobile-controls.stories.tsx`: 20-24
  - `apps/design-system/src/mobile-settings.stories.tsx`: 2-5, 22-35, 37-41, 53-55, 67-69
  - `apps/design-system/src/mobile-threads.stories.tsx`: 20-24, 36-40
  - Keep: `apps/design-system/src/mobile-screens.stories.tsx:20`
  - Check: tsc for apps/design-system; pnpm test:design-system:browser renders every story

- **Dense Git fixture stores each file version up to four times** (005-2): Repeated logic, 36 lines,
  low risk
  - `apps/design-system/src/desktop-review-density.ts`: 4-143
  - Check: The decode loop at lines 146-148 plus the 'git-review-dense' catalog screens in
    scripts/check-design-system-browser.mjs

- **Three thread sidebar stories repeat the same play function** (005-13): Repeated logic, 16 lines,
  low risk
  - `apps/design-system/src/desktop-screens-details.stories.tsx`: 184-221
  - Keep: `apps/design-system/src/desktop-screens-details.stories.tsx:223`
  - Check: tsc; no check runs these three play functions

- **Two identical empty RuntimeReadCache objects in the catalog** (005-3): Repeated logic, 13 lines,
  low risk
  - `apps/design-system/src/desktop-settings.stories.tsx`: 13, 39-51
  - Keep: `apps/design-system/src/desktop-screens-fixture.tsx:44`
  - Check: tsc and pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Catalog expo-router stand-in exports names no mobile module imports** (005-5): Unused code, 12
  lines, low risk
  - `apps/design-system/.storybook/mobile-screen-router.tsx`: 14, 16, 19, 27-28, 33-39
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Catalog AsyncStorage stand-in has four methods nobody calls** (005-6): Unused code, 10 lines,
  low risk
  - `apps/design-system/.storybook/mobile-screen-storage.ts`: 11-13, 15-21
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Catalog SwiftUI stand-in exports names used only by .ios files and widgets** (005-7): Unused
  code, 8 lines, low risk
  - `apps/design-system/.storybook/mobile-native-boundaries.ts`: 14, 29-30, 38, 45, 52, 57, 59
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Composer fixture handles up and down queue actions the client never sends** (005-9): Unused
  code, 7 lines, low risk
  - `apps/design-system/src/composer-fixture.tsx`: 249-250, 291-295
  - Check: scripts/check-design-system-browser.mjs drives edit, drag, pause, resume and steer

- **main.ts writes out the catalogBoundary helper three more times** (005-14): Repeated logic, 6
  lines, low risk
  - `apps/design-system/.storybook/main.ts`: 17-25
  - Keep: `apps/design-system/.storybook/main.ts:26`
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Catalog peer stand-in exports five names only the replaced provider imports** (005-8): Unused
  code, 5 lines, low risk
  - `apps/design-system/.storybook/mobile-screen-peer.ts`: 5, 7-9, 12
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Queue story repeats its three initial items in the reset button** (005-15): Repeated logic, 5
  lines, low risk
  - `apps/design-system/src/content.stories.tsx`: 334-338, 371-377
  - Check: tsc; no test covers the reset button

- **Sharing fixture stores a resumed share twice and guards the thread case twice** (006-18): No
  effect, 5 lines, low risk
  - `apps/design-system/src/sharing-fixture.ts`: 253-267, 270-271
  - Check: scripts/check-encrypted-sharing-controls-browser.mjs reads fixture.records after ready()

- **recordRequest only returns its three arguments as an object** (005-11): Pass-through layer, 4
  lines, low risk
  - `apps/design-system/src/composer-fixture.tsx`: 213-216
  - Check: tsc

- **PR stories wrap their content in LocalLinks twice** (005-16): No effect, 4 lines, low risk
  - `apps/design-system/src/forge-pulls.stories.tsx`: 205, 231, 239, 261
  - Check: tsc; no check opens these stories by name

- **WithFixture component exists for one render call** (005-17): Pass-through layer, 4 lines, low
  risk
  - `apps/design-system/src/composer.stories.tsx`: 132-139, 141
  - Check: tsc and pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **Review stories support an error state and story props that no story uses** (006-15): Unused
  option, 4 lines, low risk
  - `apps/design-system/src/reviews.stories.tsx`: 238-239, 175-181
  - Check: tsc for apps/design-system; pnpm test:design-system:browser

- **Delete-project story reset closes a dialog that is already closed** (006-17): No effect, 4
  lines, low risk
  - `apps/design-system/src/patterns.stories.tsx`: 228-231
  - Check: scripts/check-design-system-browser.mjs:464-470 clicks Reset preview

- **Permission boundary story keeps state that only its wrong Reset button can change** (006-16):
  Needless React, 3 lines, low risk
  - `apps/design-system/src/interaction.stories.tsx`: 323-325
  - Check: tsc for apps/design-system; pnpm test:design-system:browser renders the story

- **Composer fixture checks the queue action and the edit text twice** (005-10): Impossible case, 2
  lines, low risk
  - `apps/design-system/src/composer-fixture.tsx`: 259, 311
  - Check: scripts/check-design-system-browser.mjs edits a queued message; tsc

- **Desktop catalog fixture answers two routes no client requests** (005-12): Unused code, 2 lines,
  low risk
  - `apps/design-system/src/desktop-screens-fixture.tsx`: 231, 324
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

- **LoadingAction checks loading in a handler of a disabled button** (005-18): Impossible case, 1
  lines, low risk
  - `apps/design-system/src/button-playground.stories.tsx`: 163
  - Check: tsc; the story text itself describes disabled as the protection

- **Thread story annotates a callback parameter that TaskListRowActions already types** (006-19):
  Redundant type, 1 lines, low risk
  - `apps/design-system/src/threads.stories.tsx`: 3
  - Check: tsc for apps/design-system

- **Catalog runtime stand-in rewrites helpers that mobile context.ts exports** (005-4): Repeated
  across packages, 14 lines, medium risk
  - `apps/design-system/.storybook/mobile-screen-runtime.tsx`: 1-26
  - Keep: `apps/mobile/src/runtime/connection/context.ts:167`
  - Check: pnpm --filter @dovo/design-system build (a missing export fails it), then
    scripts/check-design-system-browser.mjs in CI

## apps/auth-server

4 findings, 118 lines.

- **Auth /ready has checkDependencies and readinessTimeoutMs options only a test passes** (003-1):
  Unused option, 76 lines, low risk
  - `apps/auth-server/src/server.ts`: 40-43, 51-54, 98-108
  - `apps/auth-server/src/auth.test.ts`: 164-222, 91
  - Check: apps/auth-server/src/auth.test.ts:114 (200, 503 for a disabled client, recovery, 503 for
    a closed database, /health stays 200)

- **Auth readiness check has a timeout race around work that cannot wait** (003-2): Impossible case,
  30 lines, low risk
  - `apps/auth-server/src/server.ts`: 9-34, 94-97
  - `apps/auth-server/src/auth.ts`: 120
  - Check: apps/auth-server/src/auth.test.ts:114; tsc for the removed parameter

- **checkReadiness checks a secret length that createAuth already enforced** (003-3): Impossible
  case, 9 lines, low risk
  - `apps/auth-server/src/auth.ts`: 118, 145-152
  - Check: apps/auth-server/src/auth.test.ts:127-161 pins the auth field for an open, a disabled and
    a closed state

- **Auth server writes redirects and a page by hand next to its own helpers** (003-13): Repeated
  logic, 3 lines, low risk
  - `apps/auth-server/src/server.ts`: 156-157, 261-262, 302-303
  - Keep: `apps/auth-server/src/server.ts:73`
  - Check: apps/connect-server/src/hosted-auth.test.ts and scripts/check-connect-auth-browser.mjs
    run the sign-in and resume routes

## .github

6 findings, 101 lines.

- **Changelog workflow repeats on push the fragment check that Check already runs** (000-11):
  Repeated test, 6 lines, low risk
  - `.github/workflows/changelog.yml`: 3-4, 24-26, 28
  - Keep: `.github/workflows/check.yml:128`
  - Check: pnpm changelog:check in check.yml:128

- **Both mobile jobs contain the same Maestro cache and install steps** (000-13): Repeated logic, 6
  lines, low risk
  - `.github/workflows/check-mobile.yml`: 67-81, 135-149
  - Check: no test covers this; the Mobile integration workflow runs on the change itself

- **Release draft script sets INCLUDE\_WINDOWS to its current value and writes an unread output**
  (000-16): No effect, 4 lines, low risk
  - `.github/workflows/release-desktop.yml`: 76, 84, 108, 114
  - Check: scripts/packaging/release-verify.test.mjs:218-330 runs this script for schedule, manual,
    paused and stable cases; no case covers the no-changes exit

- **Step ids fpm-cache and signing-files are never read** (000-14): Unused code, 2 lines, low risk
  - `.github/workflows/release-desktop.yml`: 302, 544
  - Check: scripts/packaging/release-verify.test.mjs parses the file

- **Linux release matrix repeats target and an artifact name equal to the runner** (000-15): Unused
  option, 4 lines, medium risk
  - `.github/workflows/release-desktop.yml`: 272, 274, 276, 278
  - Check: scripts/packaging/release-verify.test.mjs parses the matrix; only a release run proves
    the environment value

- **Fifteen jobs repeat pnpm install and save-dependencies after setup-build** (000-12): Repeated
  logic, 79 lines, high risk
  - `.github/workflows/check.yml`: 127, 133-136, 175-179, 200-204, 235-239, 317-321, 360-364,
    388-392, 438-442
  - `.github/workflows/check-mobile.yml`: 49-54, 105-110
  - `.github/workflows/release-mobile.yml`: 95-100
  - `.github/workflows/release-desktop.yml`: 202-206, 340-344, 435-439, 506, 529-533
  - `.github/workflows/runtime-image.yml`: 45
  - `.github/actions/setup-build/action.yml`: 14-19
  - Check: scripts/ci/build-cache.test.mjs and scripts/packaging/release-verify.test.mjs parse these
    files; no test covers the install order

## verification

1 findings, 63 lines.

- **resolveDirectPasteMode is a paste rule that only its own proof test calls** (017-2): Unused
  code, 63 lines, low risk
  - `apps/desktop/electron/palette-apps.ts`: 1027-1041
  - `apps/desktop/electron/task-launcher-verification.test.ts`: 4, 13-16, 19, 48-55
  - `verification/TaskLauncher.lean`: 5-11, 15-20, 25-40, 46-49, 56
  - Check: verification/check.sh (CI job lean) and task-launcher-verification.test.ts

## packages/extension-runtime

1 findings, 37 lines.

- **Computer update state and selection logic is copied between mobile and desktop** (039-1):
  Repeated across packages, 37 lines, medium risk
  - `apps/mobile/src/screens/computer-updates.tsx`: 18-24, 45-57, 61-73, 75-82, 99-125
  - `packages/extension-runtime/src/computer-updates.tsx`: 25-31, 48-61, 74-86, 88-95, 106-134
  - Keep: `apps/mobile/src/screens/computer-updates.tsx:99`
  - Check: test:computer-updates:browser renders both the desktop and the phone component; tsc.

## packages/extension-scm

1 findings, 32 lines.

- **Mobile and desktop usePullDetail combine the six PR sections with the same code** (036-5):
  Repeated across packages, 32 lines, medium risk
  - `apps/mobile/src/scm/pulls/detail/use-pull-detail.ts`: 396-447, 477-484
  - `packages/extension-scm/src/pulls/detail/use-pull-detail.ts`: 661-715, 845-852
  - Check: packages/protocol/src/scm/pulls/pull-sections.test.ts for combine and match;
    test:mobile-pull-handoff:browser and check-pr-read-continuity-browser.mjs (in
    test:integration-scopes:browser) for the composed hooks. No test covers the discovered-revision
    refresh on both platforms.
