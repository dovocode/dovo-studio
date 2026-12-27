# macOS locked computer use

Lets an agent keep working on a locked Mac after a paired device signs one approval. There is no
standing permission: every unlock needs a new signature.

> **Status:** Verified on macOS 27.4 (`arm64`) with Developer ID signing, hardened runtime,
> `k-of-n: 1` `system.login.screensaver` coexistence, ad-hoc client rejection, and immediate relock
> via `SACLockScreenImmediate` with a 300-second Lock Screen delay. Complete the remaining notarized
> and Intel checks below during release verification.

## How one unlock works

1. The runtime creates a challenge with a 256-bit nonce that expires after two minutes.
2. An enrolled device signs `lockedUseCanonicalPayload(challenge)` with its Ed25519 key.
3. The runtime verifies the signature, then Dovo Studio starts `dovo-locked-use-guard session`.
4. The root broker verifies the signature again and stores the nonce as spent.
5. The guard covers every display, blocks local input and reports to the broker twice a second.
6. The guard sleeps and wakes the display. macOS evaluates `system.login.screensaver`, which asks
   the plug-in, which asks the broker. The broker allows one unlock.
7. The Mac locks when the turn ends, someone touches it, five minutes pass, or any part stops.

| Component                      | Runs as                             | Decides                                                                     |
| ------------------------------ | ----------------------------------- | --------------------------------------------------------------------------- |
| `DovoLockedUsePlugin.m`        | root, in Apple's authorization host | Nothing. It passes on the broker's answer or denies.                        |
| `dovo-locked-use-broker.swift` | root LaunchDaemon                   | Signatures, nonces, enrolled keys, rule edits, crash relock                 |
| `dovo-locked-use-guard.swift`  | the signed-in user                  | Privacy screen, local input, lock confirmation, user presence at enrollment |
| `dovo-locked-use-core.swift`   | in both tools                       | Pure rules, tested on Linux                                                 |

A denial falls through to `use-login-window-ui`, so Touch ID, Apple Watch and the password still
work.

## Limits

- Enrollment asks for Touch ID or the Mac password. Other processes of the same user can start the
  guard, so the signed guard asks for presence itself.
- The approval text on the phone (`purpose`) is not part of the signed payload.
- The administrator prompt runs `install-locked-use.sh` from the app. A process that can change the
  app can change that script, so install only from a signed copy in `/Applications`.
- After an approval the broker waits five seconds before it trusts a locked reading, because macOS
  can still be opening the Mac.
- If macOS never confirms a lock, the guard keeps the displays covered and local input blocked. Use
  SSH to run the uninstaller, or restart the Mac.
- If the guard is gone and display sleep does not lock the Mac, the broker stops after 120 attempts.
  That can happen when the owner turns off the immediate lock during a grant.

## Build and test

`prepareLockedUse({ rootDir, platform, arch, signIdentity })` in `scripts/packaging/locked-use.mjs`
builds the bundle on a Mac into `work/locked-use/darwin-<arch>/bundle`. It takes the team ID from
the identity, or from `APPLE_TEAM_ID` when the identity does not end with one. It does not sign.
Without an identity the installer refuses to run.

```sh
node --test scripts/packaging/locked-use.test.mjs
```

The tests run on Linux and macOS. They compile the Swift core when `swiftc` is present, and they run
both shell scripts against stand-ins for the macOS tools.

## Sign

`lockedUseSigningEntries(appPath, rootDir)` lists each file, its identifier and its entitlements.
`lockedUseEntitlementsForPath(filePath, rootDir)` answers osx-sign's `optionsForFile`. Sign with a
Developer ID and the hardened runtime. Never use the app's `entitlements.mac.plist` here, because it
disables library validation. The broker accepts only a guard signed by its own team, so an ad hoc
build cannot connect.

## Remove or recover

```sh
sudo bash "/Library/Application Support/Dovo Studio/locked-use/uninstall-locked-use.sh"
```

The script needs no other Dovo file. It removes Dovo's entry from the unlock rule before it deletes
anything. Keep SSH enabled on a test Mac so you can run it when the screen does not unlock.

## Hardware checklist

Use a spare Mac with a second administrator account, SSH access and a backup of
`security authorizationdb read system.login.screensaver`. Test Apple Silicon and Intel, on each
macOS version you support.

Build and trust:

- [ ] `prepareLockedUse` compiles without warnings, and `codesign -dvvv` shows the three
      identifiers.
- [ ] The notarized app passes `spctl`, and all entitlements are empty.
- [ ] `log stream --predicate 'process == "authd"'` shows which process hosts the plug-in. Compare
      its code identifier with the requirement in `ListenerDelegate`. A wrong one denies every
      unlock.
- [ ] An ad hoc signed copy of the guard gets no reply from the broker.

Unlock:

- [ ] First, on its own: add the rule by hand and confirm that `loginwindow` evaluates
      `system.login.screensaver`, resolves the `com.dovo.studio.locked-use` entry and calls the
      plug-in. Do not enable locked use in production until this spike passes on every supported
      macOS version.
- [ ] Sleeping and waking the display makes macOS evaluate the rule again without a key press.
- [ ] Password, Touch ID and Apple Watch still unlock with the broker running, stopped and deleted.
- [ ] A denied evaluation adds no visible delay or error to the login window.
- [ ] The desktop is never visible between the unlock and the privacy screen. Record it with a
      camera.
- [ ] `sharingType = .none` keeps the cover out of Cua Driver screenshots on each macOS version.
- [ ] Clicks and keys from Cua Driver arrive in the app and do not trip the input guard.

Lock again:

- [ ] A key, click, trackpad touch, scroll or media key locks the Mac and never reaches an app.
- [ ] `kill -9` of the guard, and a key press, right after the plug-in allows the unlock still end
      with a locked Mac. Repeat with delays from 0 to 2 seconds.
- [ ] `kill -9` of the guard, broker, runtime and Dovo Studio each lead to a locked Mac.
- [ ] Plugging in, removing and closing displays keeps every display covered.
- [ ] A restart during a grant returns to a normal login window.
- [ ] Fast user switching during a grant denies the unlock.

Install and remove:

- [ ] Install, uninstall, then compare the rule with the backup. Only macOS timestamps may differ.
- [ ] A macOS update that resets the rule shows an error in Settings and leaves unlocking normal.
- [ ] Installation refuses a Mac with a managed unlock rule or a delayed screen lock.
