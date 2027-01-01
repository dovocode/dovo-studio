import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { randomUUID } from 'expo-crypto'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Platform, View } from 'react-native'
import {
  clearUnpinnedClipboard,
  DEFAULT_KEYBOARD_CONFIG,
  isSavedPromptSnippet,
  removeClipboardEntry,
  removeSnippet,
  STARTER_SNIPPETS,
  toggleClipboardPin,
  upsertSnippet,
  type KeyboardClipboardEntry,
  type KeyboardConfig,
  type KeyboardGifProvider,
  type KeyboardHapticStrength,
  type KeyboardKeyHeight,
  type KeyboardLanguage,
  type KeyboardSnippet,
  type KeyboardSnippetCategory,
} from '../keyboard/keyboard-store'
import {
  exportSnippetsToJson,
  filterKeyboardClipboard,
  filterKeyboardSnippets,
  inferSnippetCategory,
  mergeImportedSnippets,
  parseImportedSnippetsJson,
  type KeyboardSnippetCategoryFilter,
} from './mobile-refinements'
import { Chip, chipRow } from '../ui/controls/chip'
import { AppScrollView as HorizontalScrollView } from '../ui/layout/scroll'
import {
  clearLearnedKeyboardPredictions,
  getKeyboardStatus,
  openSystemKeyboardSettings,
  readKeyboardClipboardHistory,
  readKeyboardClipboardSyncState,
  readKeyboardConfig,
  readKeyboardSnippets,
  showAndroidInputMethodPicker,
  updateKeyboardSnippets,
  writeKeyboardClipboardHistory,
  writeKeyboardClipboardSyncState,
  writeKeyboardConfig,
  writePendingKeyboardDictation,
  type KeyboardClipboardSyncState,
  type NativeKeyboardStatus,
} from '../keyboard/keyboard-native'
import {
  disableClipboardSharing,
  enableClipboardSharing,
  exchangeClipboardHistory,
  listClipboardSyncRuntimes,
  queueClipboardRemoval,
} from '../keyboard/keyboard-clipboard-sync'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useDictation } from '../tasks/composer/use-dictation'
import { copyText } from '../ui/content/clipboard'
import { Text } from '../ui/content/text'
import { ScreenHeader } from '../ui/layout/screen-header'
import { SettingsAction, SettingsChoice, SettingsField } from './settings-controls'
import { SettingsGroup, SettingsSwitchRow } from './settings-group'
import { SettingsScrollView, SettingsSearchContext } from './settings-search'
import { SettingsPage, useSettingsTheme } from './settings-theme'

export default function KeyboardSettingsScreen() {
  const uiText = useInterfaceText()
  const { colors, styles } = useSettingsTheme()
  const settingsAnchor = useContext(SettingsSearchContext)

  const [status, setStatus] = useState<NativeKeyboardStatus>({
    supported: Platform.OS !== 'web',
    enabled: false,
    fullAccessLikely: Platform.OS === 'android',
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
  })
  const { profiles, overviews, readRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      profiles: runtime.profiles,
      overviews: runtime.overviews,
      readRuntime: runtime.readRuntime,
    }),
    sameRuntimeSlice,
  )
  const syncRuntimes = listClipboardSyncRuntimes(profiles, overviews)
  const supportedSyncRuntimes = syncRuntimes.filter((item) => item.supportsEncryptedClipboard)

  const [config, setConfig] = useState<KeyboardConfig>(DEFAULT_KEYBOARD_CONFIG)
  const [clipboard, setClipboard] = useState<readonly KeyboardClipboardEntry[]>([])
  const [clipboardSync, setClipboardSync] = useState<KeyboardClipboardSyncState | null>(null)
  const [selectedSyncRuntimeId, setSelectedSyncRuntimeId] = useState('')
  const [clipboardSyncBusy, setClipboardSyncBusy] = useState(false)
  const [clipboardSyncNotice, setClipboardSyncNotice] = useState('')
  const [snippets, setSnippets] = useState<readonly KeyboardSnippet[]>([])
  const [snippetTitle, setSnippetTitle] = useState('')
  const [snippetShortcut, setSnippetShortcut] = useState('')
  const [snippetBody, setSnippetBody] = useState('')
  const [snippetCategory, setSnippetCategory] = useState<KeyboardSnippetCategory>('general')
  const [libraryQuery, setLibraryQuery] = useState('')
  const [snippetCategoryFilter, setSnippetCategoryFilter] =
    useState<KeyboardSnippetCategoryFilter>('all')
  const [importOpen, setImportOpen] = useState(false)
  const [importJsonDraft, setImportJsonDraft] = useState('')
  const [backupNotice, setBackupNotice] = useState('')
  const [backupError, setBackupError] = useState('')
  const [dictationDraft, setDictationDraft] = useState('')
  const [dictationNotice, setDictationNotice] = useState('')
  const [gifKeyDraft, setGifKeyDraft] = useState('')
  const [gifKeySavedNotice, setGifKeySavedNotice] = useState('')
  const [predictionResetNotice, setPredictionResetNotice] = useState('')

  const dictation = useDictation()

  const refreshAll = useCallback(async () => {
    const [nextStatus, nextConfig, nextClipboard, nextSync, nextSnippets] = await Promise.all([
      getKeyboardStatus(),
      readKeyboardConfig(),
      readKeyboardClipboardHistory(),
      readKeyboardClipboardSyncState(),
      readKeyboardSnippets(),
    ])
    setStatus(nextStatus)
    setConfig(nextConfig)
    setGifKeyDraft(nextConfig.gifApiKey ?? '')
    setClipboard(nextClipboard)
    setClipboardSync(nextSync)
    if (nextSync?.runtimeId) {
      setSelectedSyncRuntimeId(nextSync.runtimeId)
    }
    setSnippets(nextSnippets)
  }, [])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const updateConfig = useCallback(
    async (patch: Partial<KeyboardConfig>) => {
      const next: KeyboardConfig = { ...config, ...patch }
      setConfig(next)
      await writeKeyboardConfig(next)
    },
    [config],
  )

  const handleLanguageChange = useCallback(
    (value: string) => {
      const language: KeyboardLanguage = value === 'nl' ? 'nl' : 'en'
      void updateConfig({
        language,
        secondaryLanguage: language === 'en' ? 'nl' : 'en',
      })
    },
    [updateConfig],
  )

  const handleTogglePin = useCallback(
    async (id: string) => {
      const next = toggleClipboardPin(clipboard, id)
      setClipboard(next)
      await writeKeyboardClipboardHistory(next)
    },
    [clipboard],
  )

  const handleDeleteClip = useCallback(
    async (id: string) => {
      const target = clipboard.find((item) => item.id === id)
      const next = removeClipboardEntry(clipboard, id)
      setClipboard(next)
      await writeKeyboardClipboardHistory(next)
      if (target?.source === 'synced' && clipboardSync?.enabled) {
        const queued = await queueClipboardRemoval(id)
        if (!queued?.enabled) return
        setClipboardSync(queued)
        const host = supportedSyncRuntimes.find((item) => item.runtimeId === queued.runtimeId)
        if (host?.online) {
          try {
            const res = await exchangeClipboardHistory({
              profile: host.profile,
              syncState: queued,
              readRuntime,
            })
            setClipboard(res.entries)
            setClipboardSync(res.syncState)
          } catch {
            // The queued removal goes with the next sync.
          }
        }
      }
    },
    [clipboard, clipboardSync, supportedSyncRuntimes, readRuntime],
  )

  const resolveSyncHost = useCallback(
    (runtimeId?: string) => {
      const id = runtimeId || selectedSyncRuntimeId || clipboardSync?.runtimeId || ''
      return (
        supportedSyncRuntimes.find((item) => item.runtimeId === id) ??
        supportedSyncRuntimes.find((item) => item.online && item.supportsAutoSync) ??
        supportedSyncRuntimes[0] ??
        null
      )
    },
    [selectedSyncRuntimeId, clipboardSync?.runtimeId, supportedSyncRuntimes],
  )

  const handleToggleClipboardSharing = useCallback(
    async (enabled: boolean) => {
      if (clipboardSyncBusy) return
      setClipboardSyncBusy(true)
      setClipboardSyncNotice('')
      try {
        if (!enabled) {
          const next = await disableClipboardSharing()
          setClipboardSync(next)
          setClipboardSyncNotice(
            uiText('Stopped sharing clipboard history. Local clips were kept.'),
          )
          return
        }
        const host = resolveSyncHost()
        if (!host) {
          setClipboardSyncNotice(
            uiText('Pair and update a computer that supports encrypted clipboard sync first.'),
          )
          return
        }
        if (!host.online) {
          setClipboardSyncNotice(uiText('Connect to the selected computer before enabling sync.'))
          return
        }
        if (!host.supportsAutoSync) {
          setClipboardSyncNotice(
            uiText('Update the selected computer to enable automatic encrypted clipboard sync.'),
          )
          return
        }
        setSelectedSyncRuntimeId(host.runtimeId)
        const state = await enableClipboardSharing({
          profile: host.profile,
          runtimeId: host.runtimeId,
          runtimeName: host.name,
          autoShare: clipboardSync?.autoShare ?? true,
          readRuntime,
        })
        const pushEntries = state.autoShare
          ? clipboard.filter((item) => item.source === 'local').slice(0, 10)
          : []
        const res = await exchangeClipboardHistory({
          profile: host.profile,
          syncState: state,
          readRuntime,
          pushEntries,
        })
        setClipboard(res.entries)
        setClipboardSync(res.syncState)
        setClipboardSyncNotice(
          uiText('Connected to {name} · Vault {vault}', {
            name: host.name,
            vault: res.syncState.vault.slice(0, 8),
          }),
        )
      } catch (error) {
        setClipboardSyncNotice(
          error instanceof Error ? error.message : uiText('Could not start clipboard sync.'),
        )
      } finally {
        setClipboardSyncBusy(false)
      }
    },
    [clipboardSyncBusy, resolveSyncHost, clipboardSync?.autoShare, readRuntime, clipboard, uiText],
  )

  const handleToggleAutoShare = useCallback(
    async (autoShare: boolean) => {
      if (!clipboardSync) return
      const next: KeyboardClipboardSyncState = { ...clipboardSync, autoShare }
      setClipboardSync(next)
      await writeKeyboardClipboardSyncState(next)
    },
    [clipboardSync],
  )

  const handleSelectSyncHost = useCallback(
    async (runtimeId: string) => {
      setSelectedSyncRuntimeId(runtimeId)
      if (!clipboardSync?.enabled || clipboardSync.runtimeId === runtimeId) return
      const host = resolveSyncHost(runtimeId)
      if (!host || !host.online || !host.supportsAutoSync) {
        setClipboardSyncNotice(uiText('Selected computer must be online to switch sync.'))
        return
      }
      setClipboardSyncBusy(true)
      setClipboardSyncNotice('')
      try {
        const state = await enableClipboardSharing({
          profile: host.profile,
          runtimeId: host.runtimeId,
          runtimeName: host.name,
          autoShare: clipboardSync.autoShare,
          readRuntime,
        })
        const res = await exchangeClipboardHistory({
          profile: host.profile,
          syncState: state,
          readRuntime,
        })
        setClipboard(res.entries)
        setClipboardSync(res.syncState)
        setClipboardSyncNotice(
          uiText('Connected to {name} · Vault {vault}', {
            name: host.name,
            vault: res.syncState.vault.slice(0, 8),
          }),
        )
      } catch (error) {
        setClipboardSyncNotice(
          error instanceof Error ? error.message : uiText('Could not switch sync computer.'),
        )
      } finally {
        setClipboardSyncBusy(false)
      }
    },
    [clipboardSync, resolveSyncHost, readRuntime, uiText],
  )

  const handleSyncClipboardNow = useCallback(
    async (pushEntries: readonly KeyboardClipboardEntry[] = []) => {
      if (clipboardSyncBusy || !clipboardSync?.enabled) return
      const host = resolveSyncHost(clipboardSync.runtimeId)
      if (!host?.online) {
        setClipboardSyncNotice(uiText('Sync computer is offline.'))
        return
      }
      setClipboardSyncBusy(true)
      setClipboardSyncNotice('')
      try {
        const res = await exchangeClipboardHistory({
          profile: host.profile,
          syncState: clipboardSync,
          readRuntime,
          pushEntries,
        })
        setClipboard(res.entries)
        setClipboardSync(res.syncState)
        setClipboardSyncNotice(
          pushEntries.length > 0
            ? uiText('Shared clip to {name}.', { name: host.name })
            : uiText('Synced with {name}.', { name: host.name }),
        )
      } catch (error) {
        setClipboardSyncNotice(
          error instanceof Error ? error.message : uiText('Clipboard sync failed.'),
        )
      } finally {
        setClipboardSyncBusy(false)
      }
    },
    [clipboardSyncBusy, clipboardSync, resolveSyncHost, readRuntime, uiText],
  )

  const handleClearUnpinned = useCallback(async () => {
    const next = clearUnpinnedClipboard(clipboard)
    setClipboard(next)
    await writeKeyboardClipboardHistory(next)
  }, [clipboard])

  const handleResetLearnedPredictions = useCallback(async () => {
    await clearLearnedKeyboardPredictions()
    setPredictionResetNotice(uiText('Cleared learned words and next-word history.'))
  }, [uiText])

  const handleAddSnippet = useCallback(async () => {
    const title = snippetTitle.trim()
    const text = snippetBody.trim()
    if (!title || !text) return
    setSnippetTitle('')
    setSnippetShortcut('')
    setSnippetBody('')
    setSnippets(
      await updateKeyboardSnippets((current) =>
        upsertSnippet(current, {
          id: randomUUID(),
          title,
          text,
          shortcut: snippetShortcut.trim() || undefined,
          category: snippetCategory,
        }),
      ),
    )
  }, [snippetTitle, snippetBody, snippetShortcut, snippetCategory])

  const handleExportSnippets = useCallback(async () => {
    setBackupError('')
    const json = exportSnippetsToJson(snippets)
    await copyText(json)
    setBackupNotice(uiText('Copied'))
  }, [snippets, uiText])

  const handleImportSnippets = useCallback(async () => {
    setBackupNotice('')
    setBackupError('')
    const parsed = parseImportedSnippetsJson(importJsonDraft)
    if (parsed.error) {
      setBackupError(parsed.error)
      return
    }
    let added = 0
    const next = await updateKeyboardSnippets((current) => {
      const merged = mergeImportedSnippets(current, parsed.snippets, () => randomUUID())
      added = merged.addedCount
      return merged.next
    })
    setSnippets(next)
    setImportJsonDraft('')
    setImportOpen(false)
    setBackupNotice(`${uiText('Saved')} (${added})`)
  }, [importJsonDraft, uiText])

  const filteredClipboard = filterKeyboardClipboard(clipboard, libraryQuery)
  const filteredSnippets = filterKeyboardSnippets(snippets, libraryQuery, snippetCategoryFilter)
  const categoryLabels: Readonly<Record<KeyboardSnippetCategory, string>> = {
    general: uiText('General'),
    prompt: uiText('Prompt'),
    code: uiText('Code'),
    review: uiText('Review'),
    reply: uiText('Reply'),
  }

  const handleAddStarters = useCallback(async () => {
    setSnippets(
      await updateKeyboardSnippets((current) =>
        STARTER_SNIPPETS.reduce(
          (next, starter) => upsertSnippet(next, { ...starter, id: randomUUID() }),
          current,
        ),
      ),
    )
  }, [])

  const handleDeleteSnippet = useCallback(async (id: string) => {
    setSnippets(await updateKeyboardSnippets((current) => removeSnippet(current, id)))
  }, [])

  const handleStartDictation = useCallback(async () => {
    setDictationNotice('')
    setDictationDraft('')
    await dictation.start({
      onResult: (text) => setDictationDraft(text),
      onFinish: (text) => {
        const trimmed = text.trim()
        setDictationDraft(trimmed)
        if (!trimmed) return
        void (async () => {
          await writePendingKeyboardDictation({
            id: randomUUID(),
            text: trimmed,
            createdAt: new Date().toISOString(),
          })
          await copyText(trimmed).catch(() => {})
          setDictationNotice(
            uiText('Saved for Dovo Keyboard. Return to your app and tap Insert dictation.'),
          )
        })()
      },
    })
  }, [dictation, uiText])

  const autoDictateStarted = useRef(false)
  useEffect(() => {
    if (settingsAnchor !== 'dictate') {
      autoDictateStarted.current = false
      return
    }
    if (autoDictateStarted.current || !dictation.available) return
    autoDictateStarted.current = true
    void handleStartDictation()
  }, [settingsAnchor, dictation.available, handleStartDictation])

  const isDictating = dictation.isStarting || dictation.isRecording || dictation.isStopping
  const statusLabel = status.enabled
    ? status.platform === 'ios' && !status.fullAccessLikely
      ? uiText('Enabled (Allow Full Access for clipboard, Quick AI, and threads)')
      : uiText('Enabled and ready')
    : uiText('Not enabled yet in system settings')

  const setupSteps =
    Platform.OS === 'ios'
      ? uiText(
          'Open iOS Settings → Dovo Studio → Keyboards, turn on Dovo Keyboard, and enable Allow Full Access for clipboard history, Quick AI, and Quick-Start Thread.',
        )
      : uiText(
          'Open Android Input Method Settings, enable Dovo Keyboard, and pick it from the keyboard switcher.',
        )

  return (
    <SettingsPage>
      <View style={styles.screen}>
        <ScreenHeader title={uiText('System keyboard')} scrollUnder />
        <SettingsScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
          <SettingsGroup title={uiText('Setup')} description={setupSteps}>
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}>
              <Text style={styles.text}>{uiText('Keyboard status')}</Text>
              <Text style={styles.muted}>{statusLabel}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                <SettingsAction
                  label={uiText('Open keyboard settings')}
                  onPress={() => void openSystemKeyboardSettings()}
                />
                {Platform.OS === 'android' ? (
                  <SettingsAction
                    label={uiText('Switch keyboard')}
                    onPress={() => void showAndroidInputMethodPicker()}
                  />
                ) : null}
                <SettingsAction
                  label={uiText('Refresh status')}
                  onPress={() => void refreshAll()}
                />
              </View>
            </View>
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Keyboard dictation')}
            description={
              settingsAnchor === 'dictate'
                ? uiText('Tap Start dictation to capture voice for Dovo Keyboard.')
                : uiText('Dictate here when triggered from the keyboard mic button.')
            }
          >
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}>
              {dictationDraft ? <Text style={styles.text}>{dictationDraft}</Text> : null}
              {dictationNotice ? (
                <Text style={{ color: colors.accent, fontSize: 13 }}>{dictationNotice}</Text>
              ) : null}
              {dictation.error ? (
                <Text style={{ color: colors.error, fontSize: 13 }}>{dictation.error}</Text>
              ) : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {isDictating ? (
                  <SettingsAction
                    label={uiText('Finish dictation')}
                    onPress={() => dictation.stop()}
                  />
                ) : (
                  <SettingsAction
                    label={uiText('Start keyboard dictation')}
                    onPress={() => void handleStartDictation()}
                  />
                )}
              </View>
            </View>
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Layout & typing')}
            description={uiText(
              'Tune key height, number row, typing helpers, and haptic feedback.',
            )}
          >
            <SettingsChoice
              label={uiText('Primary keyboard language')}
              value={config.language}
              onChange={handleLanguageChange}
              items={[
                { id: 'en', name: uiText('English (EN)') },
                { id: 'nl', name: uiText('Dutch (NL)') },
              ]}
            />
            <SettingsChoice
              label={uiText('Key height')}
              value={config.keyHeight}
              onChange={(value) => {
                const keyHeight: KeyboardKeyHeight =
                  value === 'compact' || value === 'tall' ? value : 'normal'
                void updateConfig({ keyHeight })
              }}
              items={[
                { id: 'compact', name: uiText('Compact') },
                { id: 'normal', name: uiText('Normal') },
                { id: 'tall', name: uiText('Tall') },
              ]}
            />
            <SettingsChoice
              label={uiText('Haptic feedback')}
              value={config.hapticStrength}
              onChange={(value) => {
                const hapticStrength: KeyboardHapticStrength =
                  value === 'off' || value === 'medium' ? value : 'light'
                void updateConfig({
                  hapticStrength,
                  hapticFeedback: hapticStrength !== 'off',
                })
              }}
              items={[
                { id: 'off', name: uiText('Off') },
                { id: 'light', name: uiText('Light') },
                { id: 'medium', name: uiText('Medium') },
              ]}
            />
            <SettingsSwitchRow
              label={uiText('Show number row')}
              value={config.showNumberRow}
              onValueChange={(value) => void updateConfig({ showNumberRow: value })}
            />
            <SettingsSwitchRow
              label={uiText('Key pop-up preview')}
              value={config.keyPreviewPopup}
              onValueChange={(value) => void updateConfig({ keyPreviewPopup: value })}
            />
            <SettingsSwitchRow
              label={uiText('Auto-correction')}
              value={config.autoCorrection}
              onValueChange={(value) => void updateConfig({ autoCorrection: value })}
            />
            <SettingsSwitchRow
              label={uiText('Auto-capitalization')}
              value={config.autoCapitalization}
              onValueChange={(value) => void updateConfig({ autoCapitalization: value })}
            />
            <SettingsSwitchRow
              label={uiText('Double-space period')}
              value={config.doubleSpacePeriod}
              onValueChange={(value) => void updateConfig({ doubleSpacePeriod: value })}
            />
            <SettingsSwitchRow
              label={uiText('Spacebar cursor trackpad')}
              value={config.spacebarTrackpad}
              onValueChange={(value) => void updateConfig({ spacebarTrackpad: value })}
            />
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Suggestions & toolbar')}
            description={uiText(
              'Choose which suggestions and Dovo tools appear in the keyboard bar.',
            )}
          >
            <SettingsSwitchRow
              label={uiText('Show word suggestions')}
              value={config.showSuggestions}
              onValueChange={(value) => void updateConfig({ showSuggestions: value })}
            />
            <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SettingsAction
                  label={uiText('Reset learned words')}
                  onPress={() => void handleResetLearnedPredictions()}
                />
              </View>
              {predictionResetNotice ? (
                <Text style={{ color: colors.accent, fontSize: 12 }}>{predictionResetNotice}</Text>
              ) : null}
            </View>
            <SettingsSwitchRow
              label={uiText('Expand iOS text replacements')}
              value={config.textReplacements}
              onValueChange={(value) => void updateConfig({ textReplacements: value })}
            />
            <SettingsSwitchRow
              label={uiText('Clipboard & OTP quick-paste bar')}
              value={config.quickPasteBar}
              onValueChange={(value) => void updateConfig({ quickPasteBar: value })}
            />
            <SettingsSwitchRow
              label={uiText('Capture clipboard history')}
              value={config.clipboardCaptureEnabled}
              onValueChange={(value) => void updateConfig({ clipboardCaptureEnabled: value })}
            />
            <SettingsSwitchRow
              label={uiText('Show keyboard toolbar')}
              value={config.showToolbar}
              onValueChange={(value) => void updateConfig({ showToolbar: value })}
            />
            <SettingsSwitchRow
              label={uiText('Show dictation in keyboard')}
              value={config.dictationEnabled}
              onValueChange={(value) => void updateConfig({ dictationEnabled: value })}
            />
            <SettingsSwitchRow
              label={uiText('Show Quick AI in keyboard')}
              value={config.quickAiEnabled}
              onValueChange={(value) => void updateConfig({ quickAiEnabled: value })}
            />
            <SettingsSwitchRow
              label={uiText('Show Quick-Start Thread in keyboard')}
              value={config.quickThreadEnabled}
              onValueChange={(value) => void updateConfig({ quickThreadEnabled: value })}
            />
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Emoji & GIF search')}
            description={uiText(
              'Emoji search works offline. KLIPY is free for GIF search (built-in when configured at build time, or paste your own KLIPY / GIPHY API key below).',
            )}
          >
            <SettingsChoice
              label={uiText('GIF provider')}
              value={config.gifProvider === 'giphy' ? 'giphy' : 'klipy'}
              onChange={(value) => {
                const gifProvider: KeyboardGifProvider = value === 'giphy' ? 'giphy' : 'klipy'
                void updateConfig({ gifProvider })
              }}
              items={[
                { id: 'klipy', name: uiText('KLIPY (Free)') },
                { id: 'giphy', name: uiText('GIPHY') },
              ]}
            />
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
              <SettingsField
                label={uiText('GIF API key')}
                value={gifKeyDraft}
                onChangeText={(value) => {
                  setGifKeyDraft(value)
                  setGifKeySavedNotice('')
                }}
                placeholder={uiText('Paste free API key (optional)')}
              />
              {gifKeySavedNotice ? (
                <Text style={{ color: colors.accent, fontSize: 13 }}>{gifKeySavedNotice}</Text>
              ) : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SettingsAction
                  label={uiText('Save GIF key')}
                  onPress={() => {
                    const trimmed = gifKeyDraft.trim()
                    void updateConfig({ gifApiKey: trimmed || undefined }).then(() => {
                      setGifKeySavedNotice(
                        trimmed
                          ? uiText('Saved GIF API key for Dovo Keyboard.')
                          : uiText('Cleared GIF API key.'),
                      )
                    })
                  }}
                />
                {config.gifApiKey ? (
                  <SettingsAction
                    label={uiText('Clear key')}
                    onPress={() => {
                      setGifKeyDraft('')
                      void updateConfig({ gifApiKey: undefined }).then(() => {
                        setGifKeySavedNotice(uiText('Cleared GIF API key.'))
                      })
                    }}
                  />
                ) : null}
              </View>
            </View>
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Shared clipboard')}
            description={uiText(
              'End-to-end encrypted clipboard sharing with Desktop and your paired computers.',
            )}
          >
            <SettingsSwitchRow
              first
              label={uiText('Share clipboard across devices')}
              value={clipboardSync?.enabled === true}
              onValueChange={(value) => void handleToggleClipboardSharing(value)}
              disabled={clipboardSyncBusy}
            />
            {clipboardSync?.enabled ? (
              <SettingsSwitchRow
                label={uiText('Auto-share copied clips')}
                value={clipboardSync.autoShare}
                onValueChange={(value) => void handleToggleAutoShare(value)}
                disabled={clipboardSyncBusy}
              />
            ) : null}
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
              {supportedSyncRuntimes.length > 0 ? (
                <SettingsChoice
                  label={uiText('Sync computer')}
                  value={
                    selectedSyncRuntimeId ||
                    clipboardSync?.runtimeId ||
                    supportedSyncRuntimes[0]?.runtimeId ||
                    ''
                  }
                  onChange={(value) => void handleSelectSyncHost(value)}
                  items={supportedSyncRuntimes.map((item) => ({
                    id: item.runtimeId,
                    name: item.online ? item.name : `${item.name} (${uiText('Offline')})`,
                  }))}
                />
              ) : (
                <Text style={styles.muted}>
                  {uiText(
                    'Connect to a paired computer that supports encrypted clipboard sync to share clips across devices.',
                  )}
                </Text>
              )}
              {clipboardSync?.enabled ? (
                <Text style={styles.muted}>
                  {uiText('Connected to {name} · Vault {vault}', {
                    name: clipboardSync.runtimeName || uiText('Paired computer'),
                    vault: clipboardSync.vault.slice(0, 8),
                  })}
                </Text>
              ) : null}
              {clipboardSyncNotice ? (
                <Text style={{ color: colors.accent, fontSize: 13 }}>{clipboardSyncNotice}</Text>
              ) : null}
              {clipboardSync?.enabled ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <SettingsAction
                    label={clipboardSyncBusy ? uiText('Syncing…') : uiText('Sync now')}
                    onPress={() => void handleSyncClipboardNow()}
                    disabled={clipboardSyncBusy}
                  />
                </View>
              ) : null}
            </View>
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Clipboard history')}
            description={uiText('Pinned items stay at the top and survive cleanup.')}
          >
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
              <SettingsField
                label={uiText('Search')}
                value={libraryQuery}
                onChangeText={setLibraryQuery}
                placeholder={uiText('Search…')}
              />
              {filteredClipboard.length === 0 ? (
                <Text style={styles.muted}>
                  {uiText(
                    'No clipboard entries yet. Copied text appears here and in Dovo Keyboard.',
                  )}
                </Text>
              ) : (
                <>
                  {filteredClipboard.slice(0, 20).map((entry) => (
                    <View
                      key={entry.id}
                      style={{
                        borderWidth: 1,
                        borderColor: colors.border,
                        borderRadius: 10,
                        padding: 10,
                        gap: 6,
                      }}
                    >
                      <Text style={styles.muted} numberOfLines={1}>
                        {entry.source === 'synced'
                          ? `${uiText('Synced')} · ${entry.sourceLabel ?? clipboardSync?.runtimeName ?? uiText('Paired computer')}`
                          : uiText('This device')}
                      </Text>
                      <Text style={styles.text} numberOfLines={2}>
                        {entry.text}
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {clipboardSync?.enabled && entry.source !== 'synced' ? (
                          <SettingsAction
                            label={uiText('Share')}
                            onPress={() => void handleSyncClipboardNow([entry])}
                            disabled={clipboardSyncBusy}
                          />
                        ) : null}
                        <SettingsAction
                          label={entry.pinned ? uiText('Unpin') : uiText('Pin')}
                          onPress={() => void handleTogglePin(entry.id)}
                        />
                        <SettingsAction
                          label={uiText('Copy')}
                          onPress={() => void copyText(entry.text)}
                        />
                        <SettingsAction
                          label={uiText('Delete')}
                          onPress={() => void handleDeleteClip(entry.id)}
                        />
                      </View>
                    </View>
                  ))}
                  <SettingsAction
                    label={uiText('Clear unpinned history')}
                    onPress={() => void handleClearUnpinned()}
                  />
                </>
              )}
            </View>
          </SettingsGroup>

          <SettingsGroup
            title={uiText('Pinned snippets')}
            description={uiText('One-tap templates available from the keyboard toolbar.')}
          >
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
              <SettingsField
                label={uiText('Snippet title')}
                value={snippetTitle}
                onChangeText={setSnippetTitle}
                placeholder={uiText('e.g. PR review prompt')}
              />
              <SettingsField
                label={uiText('Shortcut (optional)')}
                value={snippetShortcut}
                onChangeText={setSnippetShortcut}
                placeholder="/review"
              />
              <SettingsField
                label={uiText('Snippet text')}
                value={snippetBody}
                onChangeText={setSnippetBody}
                placeholder={uiText('Text to insert when tapped')}
                multiline
              />
              <SettingsChoice
                label={uiText('Category')}
                value={snippetCategory}
                items={[
                  { id: 'general', name: categoryLabels.general },
                  { id: 'prompt', name: categoryLabels.prompt },
                  { id: 'code', name: categoryLabels.code },
                  { id: 'review', name: categoryLabels.review },
                  { id: 'reply', name: categoryLabels.reply },
                ]}
                onChange={(value) => setSnippetCategory(value as KeyboardSnippetCategory)}
              />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SettingsAction
                  label={uiText('Save snippet')}
                  onPress={() => void handleAddSnippet()}
                />
                {!snippets.some((snippet) => !isSavedPromptSnippet(snippet)) ? (
                  <SettingsAction
                    label={uiText('Add starter snippets')}
                    onPress={() => void handleAddStarters()}
                  />
                ) : null}
                <SettingsAction
                  label={uiText('Export {value0}', { value0: 'JSON' })}
                  onPress={() => void handleExportSnippets()}
                />
                <SettingsAction
                  label={
                    importOpen ? uiText('Cancel') : uiText('Import {value0}', { value0: 'JSON' })
                  }
                  onPress={() => {
                    setImportOpen((current) => !current)
                    setBackupError('')
                  }}
                />
              </View>
              {importOpen && (
                <View style={{ gap: 8 }}>
                  <SettingsField
                    label={uiText('Backup & restore')}
                    value={importJsonDraft}
                    onChangeText={setImportJsonDraft}
                    placeholder="{ }"
                    multiline
                  />
                  <SettingsAction
                    label={uiText('Save')}
                    onPress={() => void handleImportSnippets()}
                  />
                </View>
              )}
              {!!backupNotice && (
                <Text style={{ color: colors.accent, fontSize: 13 }}>{backupNotice}</Text>
              )}
              {!!backupError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {backupError}
                </Text>
              )}
              <HorizontalScrollView
                horizontal
                persistentScrollbar={false}
                style={[chipRow, { flexGrow: 0 }]}
                contentContainerStyle={{ gap: 6 }}
              >
                <Chip
                  label={uiText('All')}
                  selected={snippetCategoryFilter === 'all'}
                  onPress={() => setSnippetCategoryFilter('all')}
                />
                {(['prompt', 'code', 'review', 'reply', 'general'] as const).map((cat) => (
                  <Chip
                    key={cat}
                    label={categoryLabels[cat]}
                    selected={snippetCategoryFilter === cat}
                    onPress={() =>
                      setSnippetCategoryFilter((current) => (current === cat ? 'all' : cat))
                    }
                  />
                ))}
              </HorizontalScrollView>
              {filteredSnippets.map((snippet) => {
                const resolvedCategory = inferSnippetCategory(snippet)
                return (
                  <View
                    key={snippet.id}
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 10,
                      padding: 10,
                      gap: 4,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.text, { flex: 1 }]}>
                        {snippet.shortcut
                          ? `${snippet.title} (${snippet.shortcut})`
                          : snippet.title}
                      </Text>
                      <Text style={[styles.muted, { fontSize: 12 }]}>
                        {categoryLabels[resolvedCategory]}
                      </Text>
                    </View>
                    <Text style={styles.muted} numberOfLines={2}>
                      {snippet.text}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                      {isSavedPromptSnippet(snippet) ? (
                        <Text style={styles.muted}>{uiText('Saved prompts')}</Text>
                      ) : (
                        <SettingsAction
                          label={uiText('Delete')}
                          onPress={() => void handleDeleteSnippet(snippet.id)}
                        />
                      )}
                    </View>
                  </View>
                )
              })}
            </View>
          </SettingsGroup>
        </SettingsScrollView>
      </View>
    </SettingsPage>
  )
}
