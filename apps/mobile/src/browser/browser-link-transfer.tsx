import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import {
  browserTransferResult,
  browserTransferVault,
  browserWebLink,
  type BrowserLink as Link,
  type BrowserTransfer,
  type browserTransferRequest,
} from '@dovo/protocol'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { browserCopy } from './browser-copy'

type Vault = Awaited<ReturnType<typeof browserTransferVault>>
type Session = { key: Vault; copy: BrowserTransfer; links: Link[] }

export function MobileBrowserTransfer({
  runtimeId,
  computer,
  page,
  exchange,
  onOpen,
  supportsAuto = false,
  fetchKey,
}: {
  runtimeId: string
  computer: string
  page: Link
  exchange: (
    body: typeof browserTransferRequest.Type,
    schema: typeof browserTransferResult,
  ) => Promise<BrowserTransfer>
  onOpen: (link: Link) => void
  supportsAuto?: boolean
  fetchKey?: () => Promise<string>
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [expanded, setExpanded] = useState(false)
  const [pass, setPass] = useState('')
  const [manual, setManual] = useState(false)
  const [session, setSession] = useState<Session>()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  const running = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const run = async (action: () => Promise<Session>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    setPass('')
    setQuery('')
    try {
      const next = await action()
      if (active.current) setSession(next)
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : 'Check the transfer again.')
    } finally {
      running.current = false
      if (active.current) setBusy(false)
    }
  }
  async function check(overridePassphrase?: string) {
    const key = await browserTransferVault(overridePassphrase ?? pass, runtimeId)
    if (!active.current) throw new Error('Transfer closed.')
    const copy = await exchange({ action: 'read', vault: key.vault }, browserTransferResult)
    return {
      key,
      copy,
      links: copy ? key.open(copy).links.flatMap((item) => browserWebLink(item) ?? []) : [],
    }
  }
  const link = browserWebLink(page)
  if (!expanded)
    return (
      <Action secondary label={browserCopy.encryptedTransfer} onPress={() => setExpanded(true)} />
    )
  const matches =
    session?.links.filter((item) =>
      [item.url, item.title, item.folder ?? '']
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ) ?? []
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.text}>{browserCopy.encryptedTransferTitle(computer)}</Text>
      {!session ? (
        supportsAuto && fetchKey && !manual ? (
          <>
            <Action
              label={busy ? uiText('Connecting…') : browserCopy.checkTransfer}
              disabled={busy}
              onPress={() =>
                void run(async () => check('dovo-auto-transfer:' + (await fetchKey())))
              }
            />
            <Action secondary label={uiText('Manual')} onPress={() => setManual(true)} />
          </>
        ) : (
          <>
            <Text style={styles.muted}>{browserCopy.encryptedTransferHint}</Text>
            <Field
              label={browserCopy.transferPassphrase}
              secureTextEntry
              autoCorrect={false}
              autoComplete="off"
              maxLength={512}
              value={pass}
              onChangeText={setPass}
              editable={!busy}
            />
            <Action
              label={browserCopy.checkTransfer}
              disabled={busy || pass.trim().length < 12}
              onPress={() => void run(() => check())}
            />
            {supportsAuto && fetchKey && (
              <Action secondary label={uiText('Automatic')} onPress={() => setManual(false)} />
            )}
          </>
        )
      ) : session.copy ? (
        <>
          <Text style={styles.muted}>{browserCopy.transferSummary(session.links.length)}</Text>
          <Field label={browserCopy.searchTransferredLinks} value={query} onChangeText={setQuery} />
          {matches.slice(0, 10).map((item, i) => (
            <View key={i} style={{ gap: 4 }}>
              <Text style={styles.text} numberOfLines={2}>
                {item.title}
              </Text>
              {!!item.folder && (
                <Text style={styles.muted} numberOfLines={1}>
                  {item.folder}
                </Text>
              )}
              <Text style={styles.muted} numberOfLines={2}>
                {item.url}
              </Text>
              <Action
                secondary
                label={browserCopy.openOnThisDevice(new URL(item.url).host)}
                disabled={busy}
                onPress={() => onOpen(item)}
              />
            </View>
          ))}
          {matches.length > 10 && (
            <Text style={styles.muted}>{browserCopy.showingTransferredSubset(matches.length)}</Text>
          )}
          <Action
            secondary
            destructive
            label={browserCopy.removeTransfer}
            disabled={busy}
            onPress={() =>
              void run(async () => {
                const copy = await exchange(
                  { action: 'remove', vault: session.key.vault, previous: session.copy!.version },
                  browserTransferResult,
                )
                return { key: session.key, copy, links: [] }
              })
            }
          />
        </>
      ) : (
        <>
          <Text style={styles.muted}>{browserCopy.noSavedTransfer}</Text>
          {link && (
            <>
              <Text style={styles.muted}>{browserCopy.sendCurrentPageHint}</Text>
              <Text style={styles.text}>{link.url}</Text>
              <Action
                label={browserCopy.sendCurrentPage}
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    const key = session.key
                    const box = key.seal({ kind: 'tabs', links: [link] })
                    const copy = await exchange(
                      { action: 'save', vault: key.vault, previous: null, box },
                      browserTransferResult,
                    )
                    if (!copy) throw new Error('Check the transfer again.')
                    return {
                      key,
                      copy,
                      links: key.open(copy).links.flatMap((item) => browserWebLink(item) ?? []),
                    }
                  })
                }
              />
            </>
          )}
        </>
      )}
      {busy && <Text style={styles.muted}>{browserCopy.checkingTransfer}</Text>}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Action
        secondary
        label={browserCopy.lockTransfer}
        disabled={busy}
        onPress={() => {
          setExpanded(false)
          setSession(undefined)
          setPass('')
          setQuery('')
          setError('')
        }}
      />
    </View>
  )
}
