import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { Button, Input, SettingRow, SettingsGroup, Toggle } from '@dovo/studio-ui'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { DesktopKeyringStatus } from '../electron/linux-keyring-fallback'

const shortcutKey = 'dovo.desktop.globalShortcuts'
const listen = (refresh: () => void) => {
  window.addEventListener('storage', refresh)
  return () => window.removeEventListener('storage', refresh)
}
export function useGlobalShortcuts() {
  return useSyncExternalStore(listen, () => {
    try {
      const saved = localStorage.getItem(shortcutKey)
      return saved === null ? window.dovo.platform === 'darwin' : saved === 'true'
    } catch {
      return window.dovo.platform === 'darwin'
    }
  })
}

export function DesktopSettings() {
  const preferences = useAppPreferences()
  const globalShortcuts = useGlobalShortcuts()
  const modifier = window.dovo.platform === 'darwin' ? 'Cmd' : 'Ctrl'
  const [keyring, setKeyring] = useState<DesktopKeyringStatus | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [keyringError, setKeyringError] = useState<string | null>(null)
  const [keyringBusy, setKeyringBusy] = useState(false)

  useEffect(() => {
    if (window.dovo.platform !== 'linux' || !window.dovo.keyring) return
    let active = true
    void window.dovo.keyring
      .status()
      .then((status) => {
        if (active) setKeyring(status)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const unlockFallback = async () => {
    if (!window.dovo.keyring) return
    setKeyringBusy(true)
    setKeyringError(null)
    try {
      const next = await window.dovo.keyring.unlockPassphrase(passphrase)
      setKeyring(next)
      setPassphrase('')
    } catch (error) {
      setKeyringError(error instanceof Error ? error.message : 'Could not unlock keystore.')
    } finally {
      setKeyringBusy(false)
    }
  }

  const lockFallback = async () => {
    if (!window.dovo.keyring) return
    setKeyringBusy(true)
    setKeyringError(null)
    try {
      setKeyring(await window.dovo.keyring.lock())
    } catch (error) {
      setKeyringError(error instanceof Error ? error.message : 'Could not lock keystore.')
    } finally {
      setKeyringBusy(false)
    }
  }

  return (
    <SettingsGroup title="Desktop">
      <SettingRow
        label="Global Studio shortcuts"
        description={`Open Report a problem with ${modifier}+Shift+. and the Decision Deck with ${modifier}+Alt+A from any app.`}
      >
        <Toggle
          label="Global Studio shortcuts"
          checked={globalShortcuts}
          onChange={(enabled) => {
            try {
              localStorage.setItem(shortcutKey, String(enabled))
            } catch {
              // Storage can fail when quota is exhausted or blocked; still notify listeners.
            }
            window.dispatchEvent(
              new StorageEvent('storage', { key: shortcutKey, newValue: String(enabled) }),
            )
          }}
        />
      </SettingRow>
      <SettingRow
        label="Skip routine finished turns"
        description="Keep enabled alerts for questions, approvals, mentions and failures."
      >
        <Toggle
          label="Skip routine finished turns"
          checked={preferences.notifySkipFinishedTurns}
          onChange={(notifySkipFinishedTurns) => updateAppPreferences({ notifySkipFinishedTurns })}
        />
      </SettingRow>
      {window.dovo.platform === 'linux' && keyring && !keyring.osKeyringAvailable && (
        <SettingRow
          label="Linux secret storage fallback"
          description={
            keyring.fallbackUnlocked
              ? `Active backend: passphrase-encrypted Dovo keystore (system backend: ${keyring.backend}).`
              : (keyring.guidance ??
                `System keyring backend (${keyring.backend}) is unencrypted. Start gnome-keyring or KWallet, or unlock the opt-in passphrase keystore.`)
          }
        >
          <div className="flex flex-col items-end gap-2">
            {keyring.fallbackUnlocked ? (
              <Button
                size="sm"
                variant="outline"
                disabled={keyringBusy}
                onClick={() => void lockFallback()}
              >
                Lock keystore
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  placeholder="Passphrase (8+ chars)"
                  className="h-8 w-44 text-xs"
                  aria-label="Keystore passphrase"
                />
                <Button
                  size="sm"
                  disabled={keyringBusy || passphrase.trim().length < 8}
                  onClick={() => void unlockFallback()}
                >
                  Unlock
                </Button>
              </div>
            )}
            {keyringError && <p className="text-xs text-destructive">{keyringError}</p>}
          </div>
        </SettingRow>
      )}
    </SettingsGroup>
  )
}
