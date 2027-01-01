import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { blockAccessibleNotificationInputs } from '../../notifications/visibility'
import { createDraftStash, restoreStashedText, type StashedDraft } from '@dovo/protocol'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { IconButton } from '../../ui/controls/icon-button'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

const stash = createDraftStash({
  getAllKeys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
})

export function DraftStash(props: {
  scope?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onCountChange?: (count: number) => void
  getText: () => string
  onChange: (text: string) => void
  focus: () => void
  hasAttachments: boolean
  disabled?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const [localOpen, setLocalOpen] = useState(false)
  const open = props.open ?? localOpen
  const setOpen = props.onOpenChange ?? setLocalOpen
  useLayoutEffect(() => {
    if (open) return blockAccessibleNotificationInputs()
  }, [open])
  const [entries, setEntries] = useState<StashedDraft[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef(props)
  latest.current = props
  const sheet = useRef<SheetHandle>(null)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    latest.current.onCountChange?.(entries.length)
  }, [entries.length])
  useEffect(() => {
    if (!props.scope) {
      setEntries([])
      return
    }
    let cancelled = false
    if (open) {
      setError('')
      setBusy(true)
    }
    void stash.list(props.scope).then(
      (rows) => {
        if (!cancelled) {
          setEntries(rows)
          if (open) setBusy(false)
        }
      },
      () => {
        if (!cancelled && open) {
          setError(uiText('Could not read stashed drafts. Your saved data was kept.'))
          setBusy(false)
        }
      },
    )
    return () => {
      cancelled = true
    }
  }, [open, props.scope])
  const save = async () => {
    if (!props.scope || busy || props.disabled) return
    const text = props.getText()
    if (!text.trim()) return
    setBusy(true)
    setError('')
    try {
      await stash.save(props.scope, { id: randomUUID(), text, createdAt: Date.now() })
      if (!active.current) return
      const current = latest.current
      if (!current.disabled && current.getText() === text) current.onChange('')
      const rows = await stash.list(props.scope)
      if (active.current) setEntries(rows)
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : uiText('Could not stash this draft.'))
    } finally {
      if (active.current) setBusy(false)
    }
  }
  const remove = async (id: string) => {
    if (!props.scope || busy) return
    setBusy(true)
    setError('')
    try {
      await stash.remove(props.scope, id)
      const rows = await stash.list(props.scope)
      if (active.current) setEntries(rows)
    } catch {
      if (active.current) setError(uiText('Could not delete the saved draft.'))
    } finally {
      if (active.current) setBusy(false)
    }
  }
  const restoreEntry = async (entry: StashedDraft, mode: 'append' | 'replace' | 'pop') => {
    const current = latest.current
    if (current.disabled || busy) return
    try {
      const nextText =
        mode === 'replace' ? entry.text : restoreStashedText(current.getText(), entry.text)
      current.onChange(nextText)
      if (mode === 'pop' && props.scope) {
        await stash.remove(props.scope, entry.id)
        const rows = await stash.list(props.scope)
        if (active.current) setEntries(rows)
      }
      sheet.current?.dismiss(current.focus)
    } catch {
      if (active.current) setError(uiText('Could not restore the draft. The saved copy was kept.'))
    }
  }
  return (
    <>
      {props.open === undefined && (
        <View style={{ position: 'relative' }}>
          <IconButton
            icon="archive"
            label={
              entries.length > 0
                ? uiText('Stashed drafts ({value0})', { value0: entries.length })
                : uiText('Stashed drafts')
            }
            disabled={props.disabled || !props.scope}
            onPress={() => {
              setOpen(true)
            }}
          />
          {entries.length > 0 && (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 4,
                right: 4,
                minWidth: 18,
                height: 18,
                paddingHorizontal: 4,
                borderRadius: 9,
                backgroundColor: colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.onAccent, fontSize: 12, fontWeight: '700' }}>
                {entries.length > 9 ? '9+' : entries.length}
              </Text>
            </View>
          )}
        </View>
      )}
      {open && (
        <Sheet ref={sheet} title={uiText('Stashed drafts')} onClose={() => setOpen(false)}>
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Text saved on this device for this thread. Append or replace keeps the saved copy; Pop restores and removes it.'
              }
            </InterfaceText>
          </Text>
          {props.hasAttachments && (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'Stashing saves or restores draft text only. Attached files stay in your composer.'
                }
              </InterfaceText>
            </Text>
          )}
          <Action
            label={uiText('Stash current text')}
            disabled={busy || props.disabled || !props.getText().trim()}
            onPress={() => void save()}
          />
          {!busy && !entries.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No stashed drafts yet.'}</InterfaceText>
            </Text>
          )}
          {entries.map((entry) => (
            <View key={entry.id} style={{ gap: 8, paddingVertical: 12 }}>
              <Text numberOfLines={3}>{entry.text}</Text>
              <Text style={styles.muted}>{new Date(entry.createdAt).toLocaleString()}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Action
                  compact
                  secondary
                  label={uiText('Append')}
                  disabled={busy || props.disabled}
                  onPress={() => void restoreEntry(entry, 'append')}
                />
                <Action
                  compact
                  secondary
                  label={uiText('Replace')}
                  disabled={busy || props.disabled}
                  onPress={() => void restoreEntry(entry, 'replace')}
                />
                <Action
                  compact
                  secondary
                  label={uiText('Pop')}
                  disabled={busy || props.disabled}
                  onPress={() => void restoreEntry(entry, 'pop')}
                />
                <Action
                  compact
                  destructive
                  secondary
                  label={uiText('Delete')}
                  disabled={busy}
                  onPress={() => void remove(entry.id)}
                />
              </View>
            </View>
          ))}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </Sheet>
      )}
    </>
  )
}
