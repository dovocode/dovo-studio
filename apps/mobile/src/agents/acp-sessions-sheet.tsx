import { acpSessionsSchema, responses, type AcpInstallation } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, View } from 'react-native'
import { useRuntime } from '../runtime/connection/provider'
import { taskHref } from '../shell/task-route'
import { Action } from '../ui/controls/action'
import { Text } from '../ui/content/text'
import { Sheet, useSheetNavigation, type SheetHandle } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { acpSessionRows, type AcpSession } from './acp-sessions'

type Page = typeof acpSessionsSchema.Type

/** The sessions that an ACP agent keeps on this computer, with the Dovo thread of each one. */
export function AcpSessionsSheet({
  installation,
  onClose,
}: {
  installation: AcpInstallation
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { call, connected, profile, snapshot } = useRuntime()
  const sheet = useRef<SheetHandle>(null)
  const navigateFromSettings = useSheetNavigation()
  const [page, setPage] = useState<Page>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(
    (cursor?: string) =>
      call('/api/agents/acp/sessions', { id: installation.id, cursor }, acpSessionsSchema, 'POST'),
    [call, installation.id],
  )
  const run = useCallback(async (work: () => Promise<Page>) => {
    setBusy(true)
    setError('')
    try {
      setPage(await work())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    if (connected) void run(() => load())
  }, [connected, load, run])

  const open = (taskId: string) => {
    if (profile)
      sheet.current?.dismiss(() =>
        navigateFromSettings(() => router.push(taskHref(profile.id, taskId))),
      )
  }
  const remove = ({ sessionId, title }: AcpSession) =>
    Alert.alert(
      uiText('Delete agent session?'),
      `${title || sessionId}\n\n${uiText('This permanently removes the agent’s saved session context.')}`,
      [
        { text: uiText('Cancel'), style: 'cancel' },
        {
          text: uiText('Delete'),
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              await call(
                '/api/agents/acp/sessions/delete',
                { id: installation.id, sessionId },
                responses.ok,
                'POST',
              )
              return load()
            }),
        },
      ],
    )
  const disabled = !connected || busy
  const rows = acpSessionRows(page?.sessions ?? [], snapshot?.workspace.tasks ?? [])
  return (
    <Sheet
      ref={sheet}
      title={uiText('{value0} sessions', { value0: installation.name })}
      onClose={onClose}
    >
      <View style={{ gap: 8 }}>
        <Action
          secondary
          label={uiText('Refresh agent sessions')}
          disabled={disabled}
          onPress={() => void run(() => load())}
        />
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {busy && !page && <Text style={styles.muted}>{uiText('Loading…')}</Text>}
        {page && !rows.length && (
          <Text style={styles.muted}>{uiText('This agent has no saved sessions.')}</Text>
        )}
        {rows.map(({ session, task }) => (
          <View key={session.sessionId} style={[styles.card, { gap: 4 }]}>
            <Text style={styles.text}>{session.title || session.sessionId}</Text>
            <Text numberOfLines={2} style={styles.muted}>
              {session.cwd}
              {session.updatedAt ? ` · ${new Date(session.updatedAt).toLocaleString()}` : ''}
            </Text>
            {task ? (
              // The computer refuses to delete a session that a thread still uses.
              <Action label={uiText('Open thread')} onPress={() => open(task.id)} />
            ) : (
              page?.canDelete && (
                <Action
                  destructive
                  secondary
                  label={uiText('Delete session')}
                  disabled={disabled}
                  onPress={() => remove(session)}
                />
              )
            )}
          </View>
        ))}
        {!!page?.nextCursor && (
          <Action
            secondary
            label={uiText('Load more sessions')}
            disabled={disabled}
            onPress={() =>
              void run(async () => {
                const next = await load(page.nextCursor)
                return { ...next, sessions: [...page.sessions, ...next.sessions] }
              })
            }
          />
        )}
        {rows.some(({ task }) => !task) && (
          <Text style={styles.muted}>
            {uiText(
              'A session without a thread was started outside Dovo. This computer cannot import it yet.',
            )}
          </Text>
        )}
      </View>
    </Sheet>
  )
}
