import { useEffect, useMemo, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  activitySchema,
  conversationPageSchema,
  createRuntimeClient,
  readConversationHistory,
  type RuntimeConnection,
  type Task,
} from '@dovo/protocol'
import { Sheet } from '../../ui/layout/sheet'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Switch } from '../../ui/controls/switch'
import { copyText } from '../../ui/content/clipboard'
import { useTheme } from '../../ui/theme'
import type { ToolEvents } from '../conversation/state/tool-events'
import {
  collectExportableMessages,
  completeMarkdownExport,
  readTaskActivityEvents,
  renderMarkdownExportRange,
} from './markdown-export'
import { shareMarkdownExportFile } from './markdown-export-share'

export function MarkdownExportSheet({
  task,
  connection,
  connected,
  onClose,
}: {
  task: Task
  connection?: RuntimeConnection
  connected: boolean
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [loading, setLoading] = useState(Boolean(task.historyBefore && connected && connection))
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadedTask, setLoadedTask] = useState<Task>(task)
  const [includeToolOutput, setIncludeToolOutput] = useState(false)
  const [includeAttachmentNames, setIncludeAttachmentNames] = useState(true)
  const [activityState, setActivityState] = useState<{
    key: string
    events: ToolEvents
    loading: boolean
    error: string | null
  }>({ key: '', events: [], loading: false, error: null })

  useEffect(() => {
    if (!task.historyBefore) {
      setLoadedTask(task)
      setLoading(false)
      setLoadError(null)
      return
    }
    if (!connected || !connection) {
      setLoadedTask(task)
      setLoading(false)
      setLoadError(uiText('Reconnect to include earlier messages in the export.'))
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)
    readConversationHistory(
      task,
      (before, signal) =>
        createRuntimeClient(connection).request(
          '/api/tasks/history',
          { id: task.id, before },
          conversationPageSchema,
          { method: 'POST', signal },
        ),
      controller.signal,
    )
      .then((full) => {
        if (!controller.signal.aborted) {
          setLoadedTask(full)
          setLoading(false)
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadedTask(task)
          setLoadError(error instanceof Error ? error.message : String(error))
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [task, connected, connection, uiText])

  const activityKey = `${loadedTask.id}:${loadedTask.archivedAt ?? ''}:${loadedTask.messages.length}:${loadedTask.turns?.length ?? 0}`

  useEffect(() => {
    if (!includeToolOutput) return
    if (!connected || !connection) {
      setActivityState({
        key: activityKey,
        events: [],
        loading: false,
        error: uiText('Reconnect to include tool output in the export.'),
      })
      return
    }
    if (activityState.key === activityKey && !activityState.loading && !activityState.error) {
      return
    }
    const controller = new AbortController()
    setActivityState((previous) => ({
      key: activityKey,
      events: previous.key === activityKey ? previous.events : [],
      loading: true,
      error: null,
    }))
    const client = createRuntimeClient(connection)
    readTaskActivityEvents(
      loadedTask.id,
      loadedTask.archivedAt ?? undefined,
      async (offset, signal) => {
        const data = await client.request(
          '/api/activity',
          { scope: loadedTask.id, kind: 'task-activity', includeDetails: true, offset },
          activitySchema,
          { method: 'POST', signal },
        )
        return data.events
      },
      controller.signal,
    )
      .then((events) => {
        if (!controller.signal.aborted) {
          setActivityState({ key: activityKey, events, loading: false, error: null })
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setActivityState({
            key: activityKey,
            events: [],
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      })
    return () => controller.abort()
  }, [
    includeToolOutput,
    connected,
    connection,
    loadedTask.id,
    loadedTask.archivedAt,
    activityKey,
    uiText,
  ])

  const collected = useMemo(
    () =>
      collectExportableMessages([
        {
          messages: loadedTask.messages,
          turns: loadedTask.turns,
        },
      ]),
    [loadedTask.messages, loadedTask.turns],
  )

  const total = collected.messages.length
  const [firstIndex, setFirstIndex] = useState(0)
  const [lastIndex, setLastIndex] = useState(Math.max(0, total - 1))

  useEffect(() => {
    setFirstIndex((current) => Math.min(current, Math.max(0, total - 1)))
    setLastIndex(Math.max(0, total - 1))
  }, [total])

  const activityEvents = activityState.key === activityKey ? activityState.events : []
  const loadingActivity =
    includeToolOutput && (activityState.key !== activityKey || activityState.loading)
  const activityError =
    includeToolOutput && activityState.key === activityKey ? activityState.error : null

  const preview = useMemo(
    () =>
      renderMarkdownExportRange(loadedTask, activityEvents, {
        title: loadedTask.title,
        firstIndex,
        lastIndex,
        includeToolOutput,
        includeAttachmentNames,
      }),
    [loadedTask, activityEvents, firstIndex, lastIndex, includeToolOutput, includeAttachmentNames],
  )

  const [sharingFile, setSharingFile] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)

  const confirmCopy = async () => {
    setShareError(null)
    const result = await completeMarkdownExport(preview, {
      confirmed: true,
      writeClipboard: async (text) => {
        await copyText(text)
      },
    })
    if (result === 'copied') {
      AccessibilityInfo.announceForAccessibility(uiText('Copied'))
      onClose()
    }
  }

  const confirmShareFile = async () => {
    if (sharingFile) return
    setSharingFile(true)
    setShareError(null)
    try {
      await shareMarkdownExportFile(loadedTask.title, preview)
      AccessibilityInfo.announceForAccessibility(uiText('Exported Markdown file'))
    } catch (error) {
      setShareError(error instanceof Error ? error.message : String(error))
    } finally {
      setSharingFile(false)
    }
  }

  const actionsDisabled =
    loading || loadingActivity || !!activityError || total === 0 || sharingFile

  return (
    <Sheet
      title={uiText('Export Markdown')}
      onClose={onClose}
      footer={
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}
        >
          <Action label={uiText('Cancel')} variant="ghost" onPress={onClose} />
          <Action
            label={sharingFile ? uiText('Sharing…') : uiText('Share .md file')}
            variant="outline"
            disabled={actionsDisabled}
            onPress={() => void confirmShareFile()}
          />
          <Action
            label={uiText('Copy Markdown')}
            disabled={actionsDisabled}
            onPress={() => void confirmCopy()}
          />
        </View>
      }
    >
      <View style={{ gap: 12 }}>
        {loading && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={colors.muted} />
            <Text style={styles.muted}>{uiText('Loading full conversation history...')}</Text>
          </View>
        )}
        {loadingActivity && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={colors.muted} />
            <Text style={styles.muted}>{uiText('Loading tool output...')}</Text>
          </View>
        )}
        {loadError && <Text style={styles.error}>{loadError}</Text>}
        {activityError && <Text style={styles.error}>{activityError}</Text>}
        {shareError && <Text style={styles.error}>{shareError}</Text>}
        {total > 0 && (
          <View style={{ gap: 8 }}>
            <Text style={styles.muted}>
              {uiText('Messages {value0} to {value1} of {value2}', {
                value0: firstIndex + 1,
                value1: lastIndex + 1,
                value2: total,
              })}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Action
                label={uiText('Earlier start')}
                variant="ghost"
                disabled={firstIndex <= 0}
                onPress={() => setFirstIndex((value) => Math.max(0, value - 1))}
              />
              <Action
                label={uiText('Later start')}
                variant="ghost"
                disabled={firstIndex >= lastIndex}
                onPress={() => setFirstIndex((value) => Math.min(lastIndex, value + 1))}
              />
              <Action
                label={uiText('Earlier end')}
                variant="ghost"
                disabled={lastIndex <= firstIndex}
                onPress={() => setLastIndex((value) => Math.max(firstIndex, value - 1))}
              />
              <Action
                label={uiText('Later end')}
                variant="ghost"
                disabled={lastIndex >= total - 1}
                onPress={() => setLastIndex((value) => Math.min(total - 1, value + 1))}
              />
            </View>
          </View>
        )}
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text>{uiText('Include tool output')}</Text>
          <Switch value={includeToolOutput} onValueChange={setIncludeToolOutput} />
        </View>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text>{uiText('Include attachment names')}</Text>
          <Switch value={includeAttachmentNames} onValueChange={setIncludeAttachmentNames} />
        </View>
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            padding: 10,
          }}
        >
          <Text selectable style={{ fontSize: 12 }}>
            {preview}
          </Text>
        </View>
      </View>
    </Sheet>
  )
}
