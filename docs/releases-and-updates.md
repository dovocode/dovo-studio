# Releases, updates and iPhone Live Activities

Dovo keeps application updates separate from agent adapter updates and runtime data. Neither desktop
updates nor local iPhone installs uninstall the old app or erase pairings. Keep the same bundle ID
and Apple signing team between iPhone builds.

## Desktop

Installed builds use **Dovo Studio → Check for Updates…** (also in Help). The sidebar's **Check for
Updates** panel shows the active release channel. **Settings → General → Updates** has a **Release
channel** dropdown for Stable or Nightly. The choice is saved in `~/.dovo/settings.json` and applies
to sidebar, menu and automatic checks. It defaults to the installed build's channel. Finish
installing a downloaded update before switching channels.

Every update check resolves the selected channel from published GitHub releases. Stable excludes
prereleases; Nightly selects published nightly tags. Drafts never appear in either channel. This
selection also applies without a GitHub login. If the selected channel has no published release, the
check reports the problem and keeps that channel selected.

Release discovery uses only the public GitHub API, without host credentials or cookies. This keeps
unpublished drafts out of the list, including accounts with more than 100 drafts. If the public API
fails or reaches its rate limit, Studio uses published Homebrew metadata. It never switches to an
authenticated release list.

Source launches show **Dovo Studio (Dev)** in the window and menu. The update icon opens release
notes and live download progress, including transferred bytes and speed. After download, choose
**Restart and install** or **Later**. On Windows, confirming the restart installs the update
silently and relaunches the app without the installer wizard. Installation checks the local runtime.
If work is running, choose **Restart and resume** to interrupt it and resume supported tasks, or
**Later** to keep working. The download stays ready. Choosing Later does not install unexpectedly on
quit. If the installer disappeared, Studio downloads it again before preparing the runtime for
restart. Remote updates require an explicit recovery choice before they interrupt active work. The
updater checks active work, closes windows with the existing draft guards, then acquires a runtime
restart lease before stopping the local runtime. The lease blocks new work from paired clients
during shutdown. Cancelling a close prompt does not reserve a restart. An installation failure
restores the runtime and cancels the restart lease. Remote runtimes are not restarted. Source builds
explain how to update the checkout instead of attempting an installer update. Stable and Nightly
have separate app identities and installers but use the same workspace and pairing data. Run one
version's local runtime at a time; opening the other version connects to the existing compatible
runtime without restarting it. Incompatible runtime protocol versions require a runtime update
before the other app can connect.

Update preparation closes Studio document windows with their draft guards. Auxiliary windows such as
Quick task and Needs your input close during the final app quit. A hidden panel cannot block the
restart by turning its close request into a hide action. Update preparation also sets each panel's
quit flag before installation. macOS can close windows before it emits `before-quit`. Recovery
restores the normal hide behavior if installation fails.

Linux Check runs `xvfb-run -a pnpm test:file-drafts:native` to check draft cancellation, document
shutdown and the actual Quick task panel's quit behavior in an isolated Electron profile. This check
does not verify installation or restart on macOS. Test the signed update on a Mac to verify that
boundary.

After an external macOS app replacement, Studio can refresh an older background runtime from the
same app path and release channel. It checks the authenticated runtime, the launchd PID, the exact
entrypoint and the release version. It acquires a restart lease first. Running work defers this
handoff until a later connection or app launch. Studio does not downgrade a newer runtime or stop
another app variant's service. This handoff requires the updated desktop app.

The feed is the public `dovocode/dovo-studio` GitHub repository. A source push alone is not a binary
release. The Release workflow produces:

| Platform | Architectures | Artifacts              | Signing                           |
| -------- | ------------- | ---------------------- | --------------------------------- |
| macOS    | ARM64         | DMG, ZIP, mise archive | Developer ID signed and notarized |
| Windows  | x64           | NSIS EXE installer     | Azure Artifact Signing            |
| Linux    | x64, ARM64    | DEB, RPM, AppImage     | Unsigned                          |

Standalone server archives support macOS ARM64, Linux x64/ARM64 and Windows x64. Windows checks,
packaging and signing run on Windows x64; Windows ARM64 builds are disabled. Generated mise
definitions include Windows when the release contains its server archive. Each desktop build uses
its native runner and Node 26, packages its matching SQLite/PTY dependencies, and smoke-tests the
bundled runtime and terminal. AppImage uses architecture-specific Linux update metadata. DEB/RPM
users install a new package through their package manager; Check for Updates opens the release
download page. Artifacts are not a promise of compatibility with every historical
Debian/Fedora/CentOS release.

Linux builds use the same desktop identity for Wayland, X11 and packaged launchers. On first launch,
an AppImage registers a user-local launcher and persistent Dovo icon under `$XDG_DATA_HOME` (or
`~/.local/share`). Later launches update its executable path after an AppImage move or upgrade.
Existing user-owned launchers are preserved; DEB/RPM launchers are installed by the package manager.

Source-server updates stage all runtime workspace dependencies, including durable connections and
push. They keep the saved browser bundles from the source snapshot. They do not rebuild desktop-only
browser assets. Installation uses the frozen lockfile and the existing pnpm configuration. The
candidate build and native terminal smoke check finish before the running service changes.

For a standalone Linux server, [the one-command installer](server-setup.md) selects and verifies the
matching server archive, registers the user service, and uses the same command for upgrades.

The Linux installer, managed server updater, desktop release-note reads and WSL runtime installation
reuse `GH_TOKEN`, `GITHUB_TOKEN`, or the host user's existing `gh auth` login, in that order, for
GitHub API metadata. Credential lookup is noninteractive and optional. Tokens stay on the host and
are not sent to archive downloads, public metadata fallbacks or paired clients. Managed Homebrew
upgrades also use this fallback when `HOMEBREW_GITHUB_API_TOKEN` is unset. Browser and mobile
release checks retain their public metadata fallback.

1. Update the root `package.json` version and mobile `app.json` version as appropriate. Run
   `pnpm changelog:release` to move the `changelog.d/` fragments into a new `CHANGELOG.md` section.
   Commit `CHANGELOG.md` and `changelog.d/` with the version change.
2. Verify with `pnpm check`, `pnpm typecheck`, `pnpm test` and `pnpm build`.
3. Configure Mac-only GitHub Actions secrets: `MAC_CERTIFICATE` (Developer ID `.p12` as base64),
   `MAC_CERTIFICATE_PASSWORD`, `MAC_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
   and `APPLE_TEAM_ID`. Do not commit signing material. Configure the Windows signing environment as
   described in [Windows signing setup](windows-signing.md). Linux needs no signing credentials.
4. Run **Release** manually with a matching `vX.Y.Z` tag, or push that tag. All jobs build the
   selected commit. For a manual Stable build, select the commit the existing Stable tag points to.
   The workflow rejects a tag with a different source before creating the draft. All packaging and
   signing jobs use the verified commit. The workflow verifies every expected architecture and
   format, checks each update feed against the actual installer bytes, and records the source and
   asset SHA-256 digests in `dovo-release-manifest.json`. On Linux, this verifies the AppImage and
   any DEB and RPM packages listed in the feed for that architecture. The verify-only run checks the
   published tag and asset metadata against that manifest. Published releases whose tagged source
   predates the manifest use the historical asset list for verify-only and keep the original
   distribution targets. Verification checks the published update feeds and available asset digests.
   These releases have no build manifest linking the downloaded bytes to the tagged source. The
   draft notes start with the version's `CHANGELOG.md` section, followed by the notes that GitHub
   generates. The workflow stops if fragments remain in `changelog.d/`. Inspect the artifacts and
   publish the draft only after native installation tests. Homebrew, mise and container distribution
   verify the published tag and asset digests before preparing downloads.
5. On an older install, exercise download, Later, restart/install and retained runtime data.

The Web Studio production entry serves the client build beside the server build. Keep `serve.mjs`
and both `dist` folders when packaging the web app. The production browser check loads the emitted
JavaScript and CSS and verifies immutable cache headers on fingerprinted files.

Check runs the full build, lint, typechecks and test suite on Linux, with separate macOS and Windows
native/process tests. New pushes cancel superseded Check runs. Release jobs install and build once
per native platform, deploy one private production runtime, then package desktop and server in
parallel. The extracted Windows server still exercises setup, start, status and stop.

On macOS, up to four independent binaries sign concurrently within each nesting level, with children
completed before enclosing bundles and the root app signed last. The pinned `@electron/osx-sign`
patch serializes `Contents/MacOS` executables so bundle inspection cannot race temporary signing
files, deduplicates framework symlink aliases and waits for in-flight signatures before reporting a
failure or allowing builder retries. Identity selection, entitlements, timestamps, hardened runtime
and strict verification stay with the existing signer. In the bundled runtime, Mach-O files and
explicit signing targets get their own signatures. The enclosing app signature seals runtime data
such as images and model weights. When `codesign` reports a missing timestamp, the signer retries
that file twice with the same signing options, after delays of one and two seconds. Notarization and
stapling follow successful signing. The temporary notarization ZIP uses compression level 1 to
reduce local compression time. Distributed ZIP/DMG compression is unchanged. After stapling, the
mise archive runs alongside DMG and update ZIP creation. Release summaries separately time
notarization signature checks, ZIP creation, upload plus Apple processing, and stapling. Apple
processing and upload remain one timed command; these timings do not imply control over Apple's
queue or a guaranteed release speedup.

Both workflows cache the pnpm package store and registry metadata. Metadata entries refresh daily;
frozen-lockfile supply-chain checks remain enabled. Release jobs also cache Node headers and
Electron packaging downloads, separated by job, operating system, architecture and Node version.
Build and typecheck tasks use Vite Task's content-validated cache, scoped to exact Node versions and
lockfiles. Release jobs use that cache for the API and desktop dependencies, then build the desktop
app for the checked-out commit. The desktop content stamp checks that commit along with the source
and output hashes. Tests, packaging, signing and notarization always run.

To inspect local cache hits, repeat `pnpm build` or `pnpm typecheck`, then run
`pnpm exec vp run --last-details`. Compare warm GitHub job timings as well as restore/save costs
before changing package-store caching; large native stores can take longer to restore than small
task results. Cold runs after dependency or toolchain updates remain necessary.

The Release workflow checks `main` every three hours at minute 17 UTC and can be run manually at any
time with an empty tag to build a nightly. Daytime scheduled runs (`17 5,8,11,14,17,20,23 * * *`
UTC) and default manual nightly runs (`include_windows: false`) package macOS and Linux only. The
once-per-night `17 2 * * *` UTC schedule (as well as stable `v*` tags and explicit manual runs with
`include_windows: true`) includes Windows x64 packaging, Azure Artifact Signing (subject to the
5,000 signing-actions/month bucket in [Windows signing setup](windows-signing.md)) and Windows
verification. Daytime triggers build only when application commits exist since the most recent
published Stable or Nightly release on `main`; the nightly Windows schedule builds when application
commits exist since the most recent published release that included Windows assets.

Daytime triggers also skip the build when Check already failed, timed out or was cancelled for that
exact commit, because publication needs a passing Check. They still build when Check passed, is
running, or has no readable result. If you rerun Check and it passes, the next scheduled run builds
the nightly. GitHub can start scheduled runs hours late, so run **Release** with an empty tag to
build it sooner. The `17 2 * * *` UTC run and manual runs do not look at Check before they build.

Distribution-only commits in `Formula` and `Casks` are ignored; failed drafts do not advance the
baseline. Pushes to `main` run checks but no longer start release builds. Nightlies publish as
`vX.Y.Z-nightly.N` after all expected platform artifacts and the Check workflow pass verification.
**Publish nightly** reacts to completion of either workflow and validates the exact commit and
release provenance before publishing; a slow Check run leaves a verified draft pending. Retry
publication of a verified manifest-bearing draft with
`gh workflow run publish-nightly.yml -f sha=COMMIT_SHA`. For a draft created before manifest
verification, run **Release** again from the current default branch with an empty tag. That builds a
fresh Nightly with a new tag and waits for Check on its exact commit. Already-published tags are
skipped to avoid duplicate distribution runs. If distribution dispatch fails after publication,
rerun Distribution directly with that tag. Nightly releases are GitHub prereleases and do not
replace the latest Stable release. Their release notes start with the `changelog.d/` fragments added
since the previous published nightly. Without new fragments, highlights from commit titles come
first. The notes then list commit messages since that nightly, including direct commits to main.
Failed draft builds do not advance that baseline. They include separate signed **Dovo Studio
(Nightly)** Mac bundles, Linux installers, server archives, update metadata, Homebrew definitions, a
pinned mise config, and (on nightly Windows runs) signed Windows x64 installers and server archives.
The Stable release remains an explicit review and publish step. When preparing the next Stable
version, update the `version_prefix` for both Nightly tools in `distribution/mise.toml` to the new
base version.

Use Node 26, `pnpm build`, then `pnpm exec node scripts/packaging/package-desktop.mjs` on the target
OS and architecture. Append `--dir` for an unpacked build. Linux packaging requires Ruby/FPM and RPM
tools. Only macOS publishing with `--publish` requires a Developer ID identity and notarization
credentials. The workflow uses native GitHub-hosted ARM runners; repository/plan eligibility must
allow those runner labels. Local Windows builds remain unsigned. Release Windows apps and installers
are built and signed on Windows x64; update hashes are generated afterward. Signing establishes
publisher identity, but does not guarantee that SmartScreen will never prompt.

To reproduce the shared release staging locally, set `DOVO_PREPARED_RUNTIME` to a new absolute
directory, run `pnpm run package:prepare-runtime`, then `pnpm run package:platform` with the same
environment. Keep `DOVO_RELEASE_VERSION` and `DOVO_RELEASE_CHANNEL` consistent across both commands.
The prepared runtime is checked against compiled inputs, release version, Node, OS and architecture;
it is private staging within one build, rather than a persistent dependency cache.

Model downloads use at most three attempts for HTTP 500, 502, 503 and 504 responses, with waits of
one and two seconds. After a GitHub download gateway error, retries use the public release asset API
for the same release and file. CI uses its workflow token only for GitHub API requests. The
downloader removes it before following asset redirects. Public downloads also work without a token.
Each file must still match its pinned size and SHA-256 checksum. Other HTTP errors and checksum
errors stop packaging.

Electron preparation uses the same download fallback and the checksum in the locked Electron npm
package. Run `node scripts/packaging/prepare-electron.mjs` to prepare its verified archive in
Electron's cache. Native CI checks use that cache. Desktop packaging extracts the verified archive
directly, so it does not need a second checksum download from GitHub.

The signed macOS job uses macOS 26 and Xcode 26.2 for the Icon Composer asset. Its preflight
compiles the real icon and verifies both `Assets.car` and the legacy `.icns` output; checking the
compiler version alone does not detect incompatible host frameworks. `app-builder-lib@26.18.0`
includes the upstream signing fix that uses the generated keychain password for permissions rather
than the certificate-export password. The local backport is retired; the signing regression test
continues to verify this behavior.

On macOS, local packaging uses an available Developer ID Application identity so updates keep the
same Keychain identity. Set `CSC_NAME` to select a specific identity. Without one, local builds fall
back to ad hoc signing and macOS may ask for Keychain access again after an update. Set
`CSC_IDENTITY_AUTO_DISCOVERY=false` for a local ad hoc verification build without selecting a saved
identity; published updates still require the Developer ID.

## Mobile beta pipeline

A pnpm patch for `react-native-webrtc@155.0.1` lets R8 remove the unused `Dav1dDecoderJni` adapter
bundled in the M155 Android AAR without its decoder interface. All other WebRTC JNI classes remain
kept, and R8's missing-class checks remain enabled. Recheck the patch against the upstream AAR when
updating WebRTC.

**Mobile beta release** runs only by manual dispatch. It requires successful **Check** and **Mobile
integration** workflows for the exact source commit, builds signed iOS and/or Android artifacts, and
publishes a separate `mobile-vVERSION-beta.BUILD` GitHub prerelease with verified commit/checksum
provenance. Optional uploads target TestFlight/Google Play testing using the existing private
credentials. Desktop releases never trigger mobile builds, and mobile integration failures do not
hold desktop publication. Store processing, external beta review and public-link enrollment remain
distinct from successful uploads. Android uploads default to draft until the testing setup is ready;
production tracks are disabled. See
[mobile beta releases](mobile-beta-testing.md#manual-mobile-beta-releases) for environment secrets,
manual builds without store uploads, increasing build numbers and initial store setup.

## Local iPhone updates

Local device installs remain supported alongside
[TestFlight and Play beta builds](mobile-beta-testing.md). Settings → Updates & about shows the
installed version, build number, channel and source commit. It offers matching Stable/Nightly
desktop release notes, platform-specific beta-store links and the local iPhone install flow. No EAS
Update service is required.

For agent-assisted updates, configure a
[Device Hub deployment Mac](design/browser-and-devices.md#deploy-dovo-studio-to-a-physical-iphone)
once. The agent can build, install and check launch from the thread.

```sh
git pull --ff-only
pnpm install --frozen-lockfile
# Obtain the device identifier from Xcode or this command:
xcrun devicectl list devices
# Use the Apple team selected in Xcode; keep it stable across installs:
DOVO_APPLE_TEAM_ID=YOUR_TEAM_ID pnpm mobile:update -- --device YOUR_IPHONE_UDID
```

Requires a Mac with Xcode, its signed-in Apple account, CocoaPods, Developer Mode on the phone, and
a trusted, connected and unlocked iPhone. The script builds shared packages, regenerates the native
iOS project including the widget extension, installs Pods, makes a Release build and installs it
over the existing application. It stops on errors and does not uninstall an old version. Both
`com.dovo.studio` and `com.dovo.studio.ExpoWidgetsTarget` need signing with the shared app group
`group.com.dovo.studio`. Live Activities need a new native install; reloading JavaScript is
insufficient.

Compilation uses the generic iOS destination. A known iPhone can disconnect while the app builds.
Installation still requires that same trusted iPhone to be connected and unlocked. The signed app
stays in `work/mobile-update-build/Build/Products/Release-iphoneos/DovoStudio.app` if installation
cannot finish. Install that file with
`xcrun devicectl device install app --device YOUR_IPHONE_UDID PATH_TO_DovoStudio.app` after the
phone reconnects.

## Live Activities

On iOS, up to three running task turns appear on the Lock Screen and Dynamic Island. Activities show
a short thread title, current action, project, host device, elapsed time, queued-message count and
Working/Needs input/Done/Failed/Stopped status. Each card shows how many threads are active on its
host; Dynamic Island shows the count or an Input indicator. Tapping opens the thread on its owning
computer. The first task message, project/device selection, provider locking and custom-agent
settings are the same flows as desktop.

Activity IDs survive app restarts. A dismissed activity is not recreated for the same turn.
Finishing work ends its activity; removing a saved computer or disabling Live Activities ends its
local cards. Use Settings → Updates & about to disable them. Thread titles and short current-action
summaries are visible on the Lock Screen. Full messages, tool output and approval details are not
included.

Activities start while Dovo is open and receives task snapshots. With a push-capable iOS build, the
runtime keeps them updated and ends them while the app is suspended using the existing
[notification relay](notification-relay.md). Tasks started entirely while the app is closed do not
create a new activity remotely; push-to-start is not enabled.

### Background delivery

Sign in on the phone to use managed Connect delivery, or configure the standalone notification relay
on each task host. Apple credentials stay on the relay. The phone gives each paired runtime a
delivery grant scoped to the activity, native token, task turn and Apple environment. No account
session or relay secret is shared with the runtime. The Live Activities switch is independent of
ordinary notifications and their system permission.

Use a native build with `DOVO_APPLE_TEAM_ID` and push signing enabled. ActivityKit tokens and
frequent updates are enabled by default; `DOVO_LIVE_ACTIVITY_PUSH=0` opts out. For a local-only
build, `DOVO_PUSH_NOTIFICATIONS=0` disables push capabilities. Existing foreground updates continue
to work without a delivery service. Unchanged background content refreshes every three minutes and
is marked stale after five minutes without an update. Apple delivery remains best effort.

Progress changes use the latest state and update at most once every 30 seconds. Status changes and
end events bypass this limit. Direct APNs and updated notification relays send ordinary progress at
low priority. Input requests and end events remain high priority. Update both the app and its
runtime for local and background batching. Managed delivery also needs an updated relay for low
priority; batching still applies with older relays. Battery savings have not been measured.

Existing direct runtime APNs configuration remains available as a standalone fallback:

```sh
export DOVO_APNS_KEY_PATH=/private/path/AuthKey.p8
export DOVO_APNS_KEY_ID=YOUR_KEY_ID
export DOVO_APNS_TEAM_ID=YOUR_TEAM_ID
export DOVO_APNS_BUNDLE_ID=com.dovo.studio
export DOVO_APNS_ENVIRONMENT=sandbox
```

Use sandbox for development-signed installs and production for distribution-signed apps. Start a
task with Dovo open, lock the phone, and verify input-needed, completion and failure updates.
Authenticated `GET /api/live-activities/status` reports configuration/delivery problems for that
paired device. Routine progress updates do not generate notification banners; ordinary push
notifications are reserved for input needed, failure and completion.

Per-activity push tokens and scoped grants are excluded from workspace snapshots and request logs.
Registrations expire within eight hours. Revoking a paired device stops runtime delivery. Disabling
Live Activities, removing a computer or dismissing a card prunes its managed grant on the next
foreground sync, including for offline computers. Signing out or account-session expiry revokes
session grants. The runtime coalesces unchanged states, retries failures with a bounded cooldown,
and deletes invalid registrations. LAN/VPN runtime connections continue to support HTTP.

## Standalone runtimes and adapters

For a managed server, pull source then use `pnpm server update --data-dir /path/to/runtime`. This
stages/builds the new runtime, validates it, backs up SQLite, switches the managed process and rolls
back on startup failure. See [server setup](server-setup.md) for ownership and recovery details.
`pnpm server doctor --check-updates` checks adapter versions independently of app releases. Settings
→ Devices & runtime checks the published release for each saved server and shows its changelog and
installed version. A thread shows an update indicator for its execution host. Servers installed by
the Linux one-command installer or a managed Homebrew service can update from Settings; their
downloads are staged and verified while the current runtime stays online, then the service restarts
after active work finishes. Source, mise and externally managed servers show the release and use
their existing host upgrade procedure. Servers built before this feature need one host-side update
before they can report their installed release and accept in-app updates.

References: [Expo Widgets](https://docs.expo.dev/versions/latest/sdk/widgets/),
[electron-builder updates](https://www.electron.build/docs/features/auto-update/).

## Homebrew and mise

The release workflow builds standalone server archives for macOS arm64, Linux arm64/x64 and Windows
x64, with Node 26 and native dependencies included. Windows archives are ZIPs with a
`bin/dovo-server.cmd` launcher; macOS/Linux use tar.gz. Linux archives are built on Ubuntu 24.04
(glibc); Alpine/musl is not supported. Agent CLIs and Git remain host tools, so existing signed-in
accounts and project directories work.

For installation, service setup and pairing, see the [Homebrew guide](server-setup.md#homebrew). A
source push does not make downloadable installers. The `Release` workflow creates a draft containing
server archives, the signed desktop ZIP/DMG and a desktop mise archive. Publish only after all jobs
succeed. `Update Homebrew, mise and container distribution` then computes SHA-256 hashes, attaches
`mise.toml` and `SHA256SUMS`, and commits `Formula/` and `Casks/` to the default branch. It refuses
incomplete or older releases. Earlier tags without a Dockerfile still support Homebrew and mise
backfill. For tags with a Dockerfile, the container job builds `ghcr.io/dovocode/dovo-server` for
`linux/amd64` and `linux/arm64` from the published Linux server archives. It checks the amd64 image
first, then pushes the version tag and `latest` for Stable or `nightly` for Nightly. Only that job
has `packages: write`. The Runtime image workflow also builds and checks both architectures on
native runners. Its standalone smoke script accepts the candidate image and an optional previous
image already on the host. It checks that the original device credential and saved draft survive
container replacement. With only the candidate image, it checks a same-image restart. Set the
repository Actions variable `DOVO_RUNTIME_IMAGE_BASELINE` to a published multi-architecture Dovo
image digest to exercise a version change on both native runners. See
[Docker](server-setup.md#docker). The same repository acts as the tap; no separate tap token is
needed. If branch protection disallows the bot push, apply the generated definitions through your
normal PR flow. The workflow can be rerun with a published tag.

```sh
brew tap dovocode/studio https://github.com/dovocode/dovo-studio
brew install dovocode/studio/dovo-server
brew install --cask dovocode/studio/dovo-studio
brew install dovocode/studio/dovo-server-nightly
brew install --cask dovocode/studio/dovo-studio-nightly

dovo-server setup --host local
dovo-server start
dovo-server pair
```

The server uses `~/.dovo` by default; `--data-dir` selects another workspace. Installing or removing
a package does not delete data or pairings. This formula uses Dovo's managed background process, not
`brew services`. For updates, finish active work, run `dovo-server stop`, then
`brew upgrade dovocode/studio/dovo-server` and `dovo-server start`. Desktop users can use
`brew upgrade --cask dovocode/studio/dovo-studio` or the app's updater.

For mise, merge the relevant entries from [distribution/mise.toml](../distribution/mise.toml) into
your personal or project mise config. The two aliases select different assets from the same GitHub
release, and `bin_path` exposes `dovo-server` and `dovo-studio` without exposing bundled Node.
Nightly entries select prereleases and expose `dovo-server-nightly` and `dovo-studio-nightly`. On
Linux and Windows, select only `dovo-server`. The `dovo-studio` command launches its versioned macOS
app bundle. Use `mise install`, then `mise exec -- dovo-server --help` or
`mise exec -- dovo-studio`. `mise upgrade dovo-server` / `mise upgrade dovo-studio` select newer
releases. Stop the server before upgrading and start it again afterward; close the desktop app
before replacing its version. For strictly pinned deployment, use the release's attached
`mise.toml`, which includes exact versions and platform-specific SHA-256 checksums. The pinned HTTP
entries update by adopting a newer release config, while the GitHub aliases support release
discovery. Use `mise lock` to lock alias downloads.

Package-manager installs deliberately do not invoke the source checkout's `dovo-server update` flow
or redirect to a previously staged source release. Their selected package controls the server
version. Test a locally built archive with `pnpm run package:server` under Node 26. Generate
tap/checksum metadata with
`node scripts/packaging/generate-distribution.mjs release release/distribution VERSION`.

Installer references: [Homebrew taps](https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap),
[mise GitHub backend](https://mise.jdx.dev/dev-tools/backends/github.html).

### Configure Mac signing from this Mac

In Keychain Access → My Certificates, locate **Developer ID Application: Dovocode (VDXV4YX2UK)**.
Expand it to confirm the private key exists, then export that identity as a password-protected
`.p12`. Do not export all identities or the Apple Development certificate. Keep the file outside the
repository.

At [Apple Account](https://account.apple.com), create an app-specific password under Sign-In and
Security → App-Specific Passwords, named “Dovo GitHub notarization”. Run the following in Terminal
from the repository:

```sh
python3 scripts/setup-mac-signing.py
```

The helper checks the exported certificate, Team ID, expiry and private-key presence before
uploading the six required secrets directly to `dovocode/dovo-studio`. Password prompts are hidden;
secret values go to `gh secret set` over stdin, never command arguments or logs. It does not
validate the Apple account credentials: the release job verifies notarization with Apple. It
requires `gh` to already be signed in with permission to manage this repository's Actions secrets.

### Remote and batch upgrades

Desktop **Settings → Devices & runtime** and mobile **Computers** show a Computer updates panel.
Check releases, review each host's release notes, then update one computer or select several and use
**Update selected**. Each host reports its own download progress and failure; one failure does not
stop the remaining requests. Offline computers and hosts with running work cannot be updated.

Dovo-managed Linux archive servers prepare the update, verify it, then restart. Their update helper
runs in a separate systemd user service so stopping Dovo does not stop the updater. Clients keep
probing the saved connection during the interruption and verify the installed version before marking
an upgrade complete, including when a newer release was installed during recovery. Package-manager
and externally launched servers still require their host's upgrade flow. Supported signed desktop
apps (macOS, Windows, and Linux AppImage) must be open on the host to accept remote updates. They
download first and wait for **Restart and install** or **Restart selected desktops**. A desktop
upgrade also upgrades its bundled runtime; it is one installation, not two separate upgrades. If the
initiating desktop is selected for restart, its command is sent last.

A lost download or restart reply triggers status checks rather than resending the command. If the
host reports that it did not accept the request, retry explicitly. Errors remain visible until a
retry or verified recovery. Linux hosts also compare saved helper progress with their running
release, so a successful upgrade does not remain stuck if the helper missed its final status write.

Remote desktop control goes through the existing authenticated runtime connection, including HTTP
LAN/VPN connections. The native updater exposes only a private loopback bridge with an owner-only
credential file. It does not expose that credential to paired clients. After installing this release
once on a desktop host, the remote controls become available to its paired devices.

A separately installed server can also update a desktop app running under the same OS user. The app
publishes its private bridge in `~/.dovo/desktop-update-host.json`, including its installed version.
Computer updates lists **Server** and **Desktop** independently; updating the desktop does not
replace or restart the separately installed server. The desktop target stays visible during its
restart, and completion checks the app's version rather than the server's version. Both the host app
and server need this release once before standalone-server discovery is available.

## Update path regression checks

```sh
pnpm --filter @dovo/api... -r build
pnpm exec vp test apps/desktop/electron/updates.test.ts apps/desktop/electron/local-runtime.test.ts apps/desktop/electron/background-runtime.test.ts apps/desktop/electron/remote-updates.test.ts apps/api/src/server-update.test.ts apps/api/src/server-update-recovery.test.ts apps/api/src/server-remote-update.test.ts packages/runtime/src/http/desktop-updates.integration.test.ts
```

The desktop lifecycle tests use Electron and launchd adapters. They check ownership, active work,
channel selection, close cancellation and failure recovery. They do not run a signed installer on
macOS or Windows. A Linux staged-source check also installed the frozen dependencies, built the
candidate and started its real runtime and native terminal. Physical iOS installation and
interaction need a new native build and a device check.
