import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  createLauncherTask,
  launcherDefaultAgent,
  responses,
  SCRATCH_PROJECT_ID,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

type Listener = () => void
const listeners = new Set<Listener>()

export function openQuickCapture() {
  for (const listener of listeners) listener()
}

export function QuickCaptureSheet() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    listeners.add(show)
    return () => {
      listeners.delete(show)
    }
  }, [])
  if (!open) return null
  return <QuickCaptureContent onClose={() => setOpen(false)} />
}

function QuickCaptureContent({ onClose }: { onClose: () => void }) {
  const uiText = useInterfaceText()
  const { snapshot, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [text, setText] = useState('')
  const [targetBotId, setTargetBotId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const bots = useMemo(
    () =>
      (snapshot?.workspace.tasks ?? []).filter(
        (task) => task.bot && !task.archivedAt && !task.replica,
      ),
    [snapshot?.workspace.tasks],
  )

  const send = () => {
    const trimmed = text.trim()
    if (!trimmed || sending || !snapshot) return
    setSending(true)
    setError('')
    const messageId = randomUUID()
    if (targetBotId) {
      void call(
        '/api/tasks/message',
        {
          id: targetBotId,
          messageId,
          text: trimmed,
          attachmentIds: [],
        },
        responses.ok,
      )
        .then(() => {
          setText('')
          onClose()
        })
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
        .finally(() => setSending(false))
      return
    }

    const repos = snapshot.workspace.repositories
    const repository = repos.find((repo) => repo.id === SCRATCH_PROJECT_ID) ?? repos[0]
    if (!repository) {
      setSending(false)
      setError(uiText('Connect a computer to start a thread.'))
      return
    }
    const id = randomUUID()
    const agent = launcherDefaultAgent(snapshot, repository, true)
    const created = createLauncherTask(snapshot, repository, agent, trimmed, id)
    const title = trimmed.split('\n')[0]!.slice(0, 80)
    void call(
      '/api/tasks/message',
      {
        id,
        messageId,
        text: trimmed,
        attachmentIds: [],
        createTask: created,
        selectProject: repos.some((repo) => repo.id !== SCRATCH_PROJECT_ID),
        initialTitle: { before: created.title, after: title },
      },
      responses.ok,
    )
      .then(() => {
        setText('')
        onClose()
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setSending(false))
  }

  return (
    <Sheet title={uiText('Quick capture')} onClose={onClose} busy={sending}>
      <View style={{ gap: 10 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6 }}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => setTargetBotId(null)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: !targetBotId ? colors.accent : colors.surface,
              borderWidth: !targetBotId ? 0 : 0.5,
              borderColor: colors.border,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Icon name="magic" size={14} color={!targetBotId ? colors.onAccent : colors.muted} />
            <Text
              style={[
                styles.muted,
                {
                  color: !targetBotId ? colors.onAccent : colors.text,
                  fontWeight: !targetBotId ? '600' : '500',
                },
              ]}
            >
              {uiText('Auto project')}
            </Text>
          </Pressable>
          {bots.map((bot) => {
            const active = targetBotId === bot.id
            return (
              <Pressable
                key={bot.id}
                accessibilityRole="button"
                onPress={() => setTargetBotId(bot.id)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: active ? colors.accent : colors.surface,
                  borderWidth: active ? 0 : 0.5,
                  borderColor: colors.border,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Icon name="bot" size={14} color={active ? colors.onAccent : colors.muted} />
                <Text
                  style={[
                    styles.muted,
                    {
                      color: active ? colors.onAccent : colors.text,
                      fontWeight: active ? '600' : '500',
                    },
                  ]}
                >
                  {bot.title}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>

        <TextInput
          autoFocus
          multiline
          value={text}
          onChangeText={setText}
          placeholder={uiText('Capture a task, idea, or note…')}
          placeholderTextColor={colors.muted}
          style={[
            styles.text,
            {
              minHeight: 88,
              maxHeight: 180,
              padding: 12,
              borderRadius: 12,
              backgroundColor: colors.surface,
              borderWidth: 0.5,
              borderColor: colors.border,
              textAlignVertical: 'top',
            },
          ]}
        />

        {!!error && (
          <Text accessibilityRole="alert" style={[styles.muted, { color: colors.error }]}>
            {error}
          </Text>
        )}

        <Pressable
          accessibilityRole="button"
          disabled={!text.trim() || sending || !snapshot}
          onPress={send}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: 11,
            borderRadius: 12,
            backgroundColor: colors.accent,
            opacity: !text.trim() || sending || !snapshot ? 0.45 : pressed ? 0.8 : 1,
          })}
        >
          <Icon name="send" size={15} color={colors.onAccent} />
          <Text style={[styles.text, { color: colors.onAccent, fontWeight: '600' }]}>
            {sending ? uiText('Sending…') : uiText('Send')}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  )
}
