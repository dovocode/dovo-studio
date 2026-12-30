# Dependency security backports

The lockfile keeps compatible upstream fixes for shell-quote (1.12.0), compression (1.8.2),
prosemirror-view (1.42.6) and KaTeX (0.18.2).

These packages currently have no published upstream fix for the listed advisory. pnpm applies the
checked-in patches on install; version-based `pnpm audit` still lists their original versions.

- **sprintf-js 1.1.3 — GHSA-hp3w-g68c-fv3c:** clamp numeric `e`, `f`, `g` precision to ECMAScript's
  valid native formatter range (maximum 100; minimum 1 for `g`). Ordinary formatting is unchanged;
  excessive precision produces bounded output rather than a native range failure.

`braces@3.0.3` is no longer in the dependency tree, so its security backport patch is retired.
Node-forge now uses upstream 1.4.5. Its RSA validation and TLS fixes need no local patch.

Run `node --test scripts/packaging/security-backports.test.mjs` for adversarial RSA signatures,
nested patterns and excessive numeric precision. Replace backports with compatible upstream fixes
when available, then rerun these regressions and the package checks. Do not suppress audit findings
without checking the applied patch and its fixture.

# Compatibility patches and version constraints

- **@react-native/gradle-plugin 0.88.2** requests Java 17 for all four projects. On JDK 17, skip
  downloading the Foojay resolver so an outage cannot block Android builds before compilation. Other
  JVMs still load the pinned resolver to provision JDK 17. To verify, use a Gradle cache with the
  Android dependencies available and Foojay absent. Run
  `./gradlew --offline :app:assembleRelease -PreactNativeArchitectures=x86_64` in the generated
  `apps/mobile/android` directory with JDK 17. Recheck the toolchain version on React Native
  upgrades.
- **@ubjs/node 0.31.0-3:** rewrite Electron `*.asar/` (and `*.asar\`) native library paths to
  `*.asar.unpacked/` when the unpacked file exists on disk so OS `dlopen()` inside
  `UniffiNativeModule.open()` loads `@trycua/cua-driver-*` shared libraries (`.dylib`/`.so`/`.dll`)
  from `app.asar.unpacked` instead of failing with `ENOTDIR` (`errno=20`) against `app.asar`. Verify
  with `node --test scripts/packaging/cua-driver.test.mjs`. Replace when upstream `@ubjs/node`
  resolves unpacked Electron ASAR paths natively.
- **expo-modules-core 58.2.3:** retains the local compatibility patch ported cleanly from 58.2.1.
- **expo-quick-actions 6.0.2:** specify explicit `<Any?, String?>` type arguments on
  `Function("setIcon")` in `ExpoAppIconModule.kt` so Kotlin 2.x does not fail reified type inference
  on the `String`/`Boolean`/`null` return union during Android release compilation.
- **@electron/osx-sign 1.3.3:** add opt-in bounded signing concurrency (Dovo uses four), retaining
  the upstream per-file signer and validation. Canonicalize and deduplicate framework symlink paths,
  finish each depth before parents, sign the root app last, and drain active tasks on failure before
  builder retries. The default remains sequential. Apply to CommonJS, ESM and their declarations.
  Verify with `node --test scripts/packaging/mac-parallel-signing.test.mjs`; macOS CI also signs and
  verifies a real nested fixture ad hoc. Replace this patch when upstream offers equivalent
  scheduling.
- **electron-chrome-extensions 4.10.0:** return the caller's tab from `tabs.getCurrent`, leaving
  popups and background workers without a tab. Ignore URL fragments in `tabs.query`. Expose
  `tabs.captureVisibleTab`, `tabs.getZoom`, `tabs.setZoom`, `tabs.getZoomSettings`,
  `tabs.setZoomSettings`, `tabs.duplicate`, `tabs.detectLanguage`, `tabs.highlight`, `alarms`,
  `bookmarks`, `browsingData`, `contextMenus.update`,
  `browserAction.{enable,disable,isEnabled,setBadgeTextColor,getBadgeTextColor}`, `fontSettings`,
  `idle`, `management`, `power`, `readingList`, `runtime.getPlatformInfo`, `search`, `sessions`,
  `storage.session`, `system.{cpu,display,memory,storage}`, and `topSites` through
  `invokeBrowserAPI`. Preserve the active tab when adding a background tab, and ask Studio to select
  the tab when an extension calls `tabs.update` with `active: true`. Let preferred-size events size
  action popups. Proton Pass depends on this to size its viewport. Apply to CommonJS and ESM. Verify
  with `node apps/desktop/scripts/check-browser-extensions-native.mjs` and the optional
  `--1password` and `--proton` runs.
- **werift 0.29.4 (patch retired):** upstream now supports `iceGatheringCompletion: 'standard'`
  natively on `RTCPeerConnection` and settles ICE checklists after late end-of-candidates signals
  (bounded by `incomingCheckTimeout`). The former 266-line `werift@0.29.3.patch` is retired. Verify
  with `peer-ice-engine.test.ts`, `peer-connections.test.ts` and
  `pnpm test:peer-connection:browser`. Set `DOVO_TEST_TURN_BINARY` for real coturn UDP/TCP/TLS
  coverage.
- **react-native-enriched-markdown 1.2.0:** retain live accessibility geometry and query predicate
  evaluation. Upstream now coalesces streaming renders. The patch also blocks an apply callback if
  rendering becomes disabled while its work is pending, and preserves horizontal table scroll offset
  across `layoutSubviews` / RTL `onLayout` passes when `horizontalOverflow` is `0`. Verify with
  `node scripts/check-mobile-markdown-highlighting.mjs`.
- **node-pty 1.2.0-beta.19:** dispose the Windows ConPTY output worker on socket close, including an
  exit with no final data. This keeps the existing prerelease line needed by the runtime.
- **expo-modules-autolinking 58.1.0:** keep the bounded 30-second Apple module scan. Cold CI hosts
  can exceed the upstream five-second deadline.
- **react-native-webview 14.0.1:** its declaration defaults extra props to `undefined`, making
  `WebViewProps & P` resolve to `never`. Default to `unknown` so normal props and typed refs work.
  The workspace mobile typecheck exercises the consumers; runtime behavior is unchanged.
- **prosemirror-markdown 1.14.1:** upstream now imports `Token` directly from `markdown-it`, so the
  former 1.13.9 patch is retired. The workspace override keeps its tokenizer on Markdown-it 15.
- **iOS scenes:** use Expo 58's `ExpoAppSceneDelegate` for native startup and lifecycle forwarding.
  Dovo's scene plugin only seeds the cold-start quick-action URL before React starts. Run
  `expo prebuild --no-install --platform ios` to verify generated projects.
- **Mobile React, AsyncStorage and gesture handler:** use the latest stable packages with Expo 58.
  AsyncStorage 3's default export retains access to the existing legacy store. Verify a native
  simulator build when changing this set; Expo's version check reports differences from its tested
  baseline.
- **ACP SDK 2:** use its `/unstable` v1 entrypoint consistently to retain negotiated subagents and
  session features. The local callback boundary derives its request types from the SDK handler maps;
  no legacy SDK implementation interface is required.

Expo 58 removes the dependency on decode-uri-component 0.2.2, so its security backport is retired.
The remaining version-based audit reports are covered by the security regressions above.

Vite Plus 1.2's forced task caching causes native compiler/esbuild subprocesses to fail with
`spawn EINVAL` on Node 26/Linux. Build and typecheck explicitly disable task caching while retaining
Vite Plus task ordering; restore caching after upstream supports these subprocesses.
