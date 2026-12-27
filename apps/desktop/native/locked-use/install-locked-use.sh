#!/bin/bash
# Installs Dovo Studio locked computer use. Run as root from the packaged locked-use directory.
# The screen unlock rule changes last. Any earlier failure leaves macOS unlocking untouched.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 022

# Packaging replaces this value with the Developer ID team that signs Dovo Studio.
readonly team_id='__DOVO_TEAM_ID__'
readonly label='com.dovo.studio.locked-use.broker'
readonly plugin='/Library/Security/SecurityAgentPlugins/DovoLockedUse.bundle'
readonly daemon="/Library/LaunchDaemons/$label.plist"
readonly vendor='/Library/Application Support/Dovo Studio'
readonly support="$vendor/locked-use"
readonly broker="$support/dovo-locked-use-broker"
readonly uninstaller="$support/uninstall-locked-use.sh"

fail() {
  echo "$1" >&2
  exit 1
}

[[ "$(id -u)" == 0 ]] || fail 'Run this installer as root.'
[[ "$team_id" =~ ^[A-Z0-9]{10}$ ]] || fail 'This Dovo Studio build is not signed for locked use.'

console_user="$(stat -f %Su /dev/console)"
[[ "$console_user" != root && "$console_user" != loginwindow ]] || fail 'Sign in to this Mac first.'
console_uid="$(id -u "$console_user")"

# Copy first and verify the copies. The source directory can belong to a normal user.
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
stage="$(mktemp -d /private/var/root/dovo-locked-use.XXXXXX)"
installing=false
cleanup() {
  local status=$?
  trap - EXIT
  rm -rf "$stage"
  if [[ "$status" != 0 && "$installing" == true ]]; then
    echo 'Installation failed. Removing the partial installation.' >&2
    /bin/bash "$uninstaller" >&2 || echo "Run \"$uninstaller\" as root to finish the removal." >&2
  fi
  exit "$status"
}
trap cleanup EXIT

for name in DovoLockedUse.bundle dovo-locked-use-broker dovo-locked-use-guard "$label.plist" \
  uninstall-locked-use.sh; do
  ditto "$source_dir/$name" "$stage/$name"
done
chown -R root:wheel "$stage"
chmod -R go-w "$stage"

verify() {
  codesign --verify --strict --deep \
    -R "=anchor apple generic and identifier \"$2\" and certificate leaf[subject.OU] = \"$team_id\"" \
    "$1" || fail "The signature of $(basename "$1") is not valid."
}
verify "$stage/DovoLockedUse.bundle" com.dovo.studio.locked-use.plugin
verify "$stage/dovo-locked-use-broker" "$label"
# The guard stays in the app. The broker checks its signature again on every connection.
verify "$stage/dovo-locked-use-guard" com.dovo.studio.locked-use.guard

# Immediate screen lock via SACLockScreenImmediate works with any Lock Screen delay setting.
# Only fall back to requiring the System Settings toggle if macOS ever removes that symbol.
if ! "$stage/dovo-locked-use-broker" can-lock-immediately; then
  screen_lock="$(launchctl asuser "$console_uid" sudo -u "$console_user" sysadminctl -screenLock status 2>&1)"
  [[ "$screen_lock" == *immediate* ]] ||
    fail 'In System Settings, Lock Screen, require the password immediately after the display turns off.'
fi

# Root runs the broker from this directory, so nobody else may own or replace any part of it.
for path in "$vendor" "$support"; do
  [[ ! -L "$path" ]] || fail "$path is a symbolic link. Remove it first."
  mkdir -p "$path"
  chown root:wheel "$path"
  chmod 755 "$path"
done

mkdir -p /Library/Security/SecurityAgentPlugins
install -o root -g wheel -m 755 "$stage/uninstall-locked-use.sh" "$uninstaller"
installing=true

launchctl bootout "system/$label" 2>/dev/null || true
rm -rf "$plugin"
ditto "$stage/DovoLockedUse.bundle" "$plugin"
install -o root -g wheel -m 755 "$stage/dovo-locked-use-broker" "$broker"
install -o root -g wheel -m 644 "$stage/$label.plist" "$daemon"
launchctl enable "system/$label"
# launchd refuses a new broker until the previous one has stopped.
retry() {
  local attempt
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if "$@"; then return 0; fi
    [[ "$attempt" == 10 ]] || sleep 0.5
  done
  return 1
}
broker_runs() { launchctl print "system/$label" 2>/dev/null | grep 'state = running' >/dev/null; }
retry launchctl bootstrap system "$daemon" || fail 'macOS did not load the locked-use broker.'
retry broker_runs || fail 'macOS did not start the locked-use broker.'

"$broker" install-rule
echo 'Locked computer use is installed.'
