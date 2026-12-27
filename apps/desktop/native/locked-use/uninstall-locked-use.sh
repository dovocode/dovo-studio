#!/bin/bash
# Removes Dovo Studio locked computer use. It needs no other Dovo file, so it also works for
# recovery over SSH or from another administrator account:
#   sudo bash "/Library/Application Support/Dovo Studio/locked-use/uninstall-locked-use.sh"
# It edits only Dovo's entry in the screen unlock rule, and it does that before it removes files.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077

readonly right='system.login.screensaver'
readonly entry='com.dovo.studio.locked-use'
readonly label='com.dovo.studio.locked-use.broker'
readonly buddy='/usr/libexec/PlistBuddy'

fail() {
  echo "$1" >&2
  exit 1
}

[[ "$(id -u)" == 0 ]] || fail 'Run this uninstaller as root.'

work="$(mktemp -d /private/var/root/dovo-locked-use.XXXXXX)"
trap 'rm -rf "$work"' EXIT
rule="$work/rule.plist"

# Prints the position of Dovo's entry, or nothing. Sets `count` to the number of entries.
find_entry() {
  local name
  position=''
  count=0
  while name="$("$buddy" -c "Print :rule:$count" "$rule" 2>/dev/null)"; do
    if [[ "$name" == "$entry" ]]; then position="$count"; fi
    count=$((count + 1))
  done
}

security authorizationdb read "$right" >"$rule" 2>/dev/null ||
  fail 'macOS could not read the screen unlock rule. Nothing was removed.'
find_entry
if [[ -n "$position" ]]; then
  [[ "$count" -gt 1 ]] || fail 'Dovo is the only unlock entry. Restore use-login-window-ui first.'
  "$buddy" -c "Delete :rule:$position" "$rule"
  if [[ "$count" == 2 ]]; then
    # The installer added these two keys. A single remaining entry does not need them.
    "$buddy" -c 'Delete :k-of-n' "$rule" 2>/dev/null || true
    "$buddy" -c 'Delete :tries' "$rule" 2>/dev/null || true
  fi
  security authorizationdb write "$right" <"$rule" 2>/dev/null ||
    fail 'macOS refused the restored unlock rule. Nothing was removed.'
  security authorizationdb read "$right" >"$rule" 2>/dev/null ||
    fail 'macOS could not confirm the restored unlock rule. No files were removed.'
  find_entry
  [[ -z "$position" ]] || fail 'The unlock rule still names Dovo. No files were removed.'
fi
security authorizationdb remove "$entry" 2>/dev/null || true

launchctl bootout "system/$label" 2>/dev/null || true
rm -f "/Library/LaunchDaemons/$label.plist"
rm -rf /Library/Security/SecurityAgentPlugins/DovoLockedUse.bundle
# This directory holds the broker, the enrolled devices and the installed copy of this script.
rm -rf '/Library/Application Support/Dovo Studio/locked-use'
rmdir '/Library/Application Support/Dovo Studio' 2>/dev/null || true
echo 'Locked computer use is removed.'
