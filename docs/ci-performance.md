# CI performance

Check retains the full Linux tests, native browser checks, macOS runtime checks and design audit.
Desktop publication still requires Check and signed, notarized, verified release artifacts from the
same commit. Mobile integration and manual mobile releases remain separate.

## Build reuse

`node scripts/ci/workspace-task.mjs build` caches a complete workspace build; use `typecheck` for
the complete workspace typecheck. Both use explicit source globs in `vite.config.ts`; native
compiler children cannot be traced reliably on every Linux host. The ordinary `pnpm build` and
`pnpm typecheck` commands remain available for uncached verification. Update the input/output lists
when introducing a generated output or a build input outside the existing source trees. The cache
restores both browser viewers, including the JSON viewer imported by Electron. Build environment
variables and the renderer source commit are fingerprinted too. The wrapper removes invocation IDs
and browser-check settings before starting Vite, so these do not leak back into nested build
fingerprints.

The desktop package runs browser-viewer generation and `vp build` directly. Its former additional
`vp run bundle` cache wrapper caused nested esbuild spawns to fail with `EINVAL` on the review Linux
host under both Node 24 and 26. Complete workspace caching remains at the explicit CI boundary
above; standalone desktop builds execute their steps without another task-cache wrapper.

Jobs build only what they use. The `check`, `native-checks` and `browser` jobs run the complete
`pnpm build`. Unit shards run `pnpm build:unit`, which leaves out the site, web, desktop and
Storybook bundles because no unit test reads them. Design-system shards run `pnpm design:build`. Add
an output to the narrower build before a test in that job starts to read it.

These jobs do not use the task cache. The `ci-build` fingerprint contains the source commit, so a
new commit always misses. Each run still added about 90 MB to every shard's archive. On 25 December
2026 four browser archives held 988 MB each, and the repository exceeded GitHub's 10 GB cache limit.
GitHub then evicted dependency, Gradle and dictation caches that later jobs needed. The `check` job
keeps the cache for `ci-typecheck`, which has no commit in its fingerprint. The macOS, Windows and
release jobs keep it for their per-package builds.

Browser shards reuse the mobile, browser viewer and MCP app assets from the workspace build. They
still run every registered check, including generator validation such as
`build-image-editor.mjs --check`. Full local verification reuses the outputs built by `pnpm verify`.

## TypeScript reuse

`tsconfig.base.json` turns on incremental mode, so a repeated typecheck only does the work that
changed. Typechecks keep their state in each package's `node_modules/.cache/typescript`. Package
builds keep theirs in `dist/build.tsbuildinfo`. The two must stay separate, and the build state must
stay inside `dist`: TypeScript emits nothing when the state says that the output is current, so
deleting `dist` has to delete the state too. Packaging leaves `*.tsbuildinfo` out of releases and
build digests.

## Browser scheduling

Local `pnpm test:browser` builds once before starting up to four shards. Override the shard count
with `--jobs 1` through `--jobs 4`. With multiple local shards, `DOVO_BROWSER_TIMINGS` gets a
zero-based shard suffix before the filename extension, for example `timings-0.json`.

In CI each shard runs three suites side by side with `--lanes 3`. Most browser checks wait on pages
more than they compute, so one suite leaves a four-core runner partly idle. A suite's own checks
stay in order. Output from each check prints as one block when the check ends. The suites in
`exclusiveBrowserSuites` assert latency or frame rate, so they run alone after the lanes finish. Add
a suite there if it gains a similar assertion. `--lanes` defaults to 1.

The browser registry is assigned longest-first using `scripts/ci/browser-durations.json`. Newly
registered suites use the median measured duration and are included automatically. Each shard emits
an actual duration summary and a `browser-timings-N` artifact, including partial results on failure.
The artifact records each check's exit status and attempts. A retry runs only the failed check, so
earlier generators and successful checks keep their results. If a check still fails, the shard stops
that suite, runs the remaining suites and exits with a failure. Refresh the estimates after
meaningful changes to suite timings:

```sh
gh run download RUN_ID --pattern 'browser-timings-*' --dir /tmp/dovo-browser-timings
node scripts/ci/update-browser-durations.mjs /tmp/dovo-browser-timings/*/*.json
node scripts/run-browser-suites.mjs 0 4 --list
```

The local `pnpm verify:push` gate checks mobile Sheet layout, Bot screens, draft transitions, mobile
history cache recovery, checkpoint attachments, project file previews, desktop queue staging, and
PDF recovery. These checks exercise the fixture exports used by those browser suites. The gate also
executes the production iOS Metro module fixture to catch failures during module import. Run
`pnpm test:browser --jobs 4` for the full browser matrix locally.

The design-system matrix has four shards covering every story and hosted page in both themes and
viewports, including accessibility checks. In CI `run-design-system-lanes.mjs` splits each shard
into three finer shards and runs them side by side. Together they own exactly the original shard's
cases. The browser registry runs catalog interactions once. See [design-system.md](design-system.md)
for the local selection commands.

## Mobile integration

Expo's Android template gives Gradle a 2 GB heap. In run
[51671869302](https://github.com/dovocode/dovo-studio/actions/runs/51671869302) R8 collected garbage
for 26 minutes and then ran out of memory. The `setup-android-build` action raises the heap to 6 GB
for the integration and beta release jobs through Gradle's user-level properties.

The iOS job uses the runner image's own Java 17, so an Adoptium outage cannot fail it. The simulator
boots while the app builds. The job waits for it only before installation.

## Native packaging and system dependencies

Native dictation bundles are cached separately using the pinned upstream source, helper source,
build recipe, target architecture, compiler and SDK. A restored binary's fingerprint, hash and
license notices are checked before reuse. Signing, notarization and signature verification always
run for a release. Packaging stage durations, including separate Mac signing and notarization, are
written to the job summary.

Linux CI bounds apt download retries and timeouts. Chromium setup has a four-minute attempt budget.
If setup stalls on an Azure or regional EC2 Ubuntu mirror, the installer switches to Ubuntu's
primary archive for the final attempt. The dependency installer runs in a root-owned systemd service
with a four-minute runtime limit and a ten-second shutdown budget. Control-group cleanup stops
detached apt/dpkg descendants and waits for them before repairing dpkg; a process-group timeout
alone can leave the database locked. Fallback updates both conventional source files and hosted
Ubuntu's mirror-list files. Browser downloads run as the runner user, preserving cache ownership.
Package signatures and Chromium's sandbox stay enabled.

The baseline Check run
[40553363177](https://github.com/dovocode/dovo-studio/actions/runs/40553363177) spent 19 minutes in
the design audit and up to 11 minutes 45 seconds installing Chromium's system dependencies. The
paired [Mac release](https://github.com/dovocode/dovo-studio/actions/runs/40553372342) took 18
minutes, with 9 minutes 12 seconds inside the previously combined signing/notarization phase.
Compare fresh CI timings against these measurements; warm-cache gains require a successful first
cache save.
