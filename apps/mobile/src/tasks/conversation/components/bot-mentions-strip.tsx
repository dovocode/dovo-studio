import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { randomUUID } from 'expo-crypto'
import { latestTaskTurn, responses, taskIsWorking, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../../runtime/connection/provider'
import { taskHref } from '../../../shell/task-route'
import { Text } from '../../../ui/content/text'
import { Icon } from '../../../ui/controls/icon'
import { useTheme } from '../../../ui/theme'

export function BotMentionsStrip({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { snapshot, profile, connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [runningId, setRunningId] = useState('')

  const tasks = snapshot?.workspace.tasks ?? []
  const children = useMemo(
    () =>
      tasks.filter(
        (candidate) => !candidate.archivedAt && candidate.botMention?.sourceTaskId === task.id,
      ),
    [tasks, task.id],
  )

  if (!children.length) return null

  const botName = (botId: string) =>
    tasks.find((candidate) => candidate.id === botId)?.title ?? uiText('Bot')

  const runChild = (childId: string) => {
    if (!connected || runningId) return
    setRunningId(childId)
    void call(
      '/api/tasks/message',
      {
        id: childId,
        messageId: randomUUID(),
        text: 'Respond to the @mention in the conversation above.',
        attachmentIds: [],
      },
      responses.ok,
    ).finally(() => setRunningId(''))
  }

  return (
    <View style={{ gap: 6, paddingHorizontal: 20, paddingBottom: 8 }}>
      {children.map((child) => {
        const working = taskIsWorking(child)
        const hasTurn = Boolean(latestTaskTurn(child))
        const status = working
          ? uiText('Working')
          : child.status === 'failed'
            ? uiText('Failed')
            : hasTurn
              ? uiText('Ready')
              : uiText('Saved')
        return (
          <View
            key={child.id}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: colors.surface,
              borderWidth: 0.5,
              borderColor: colors.border,
            }}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (profile) router.push(taskHref(profile.id, child.id))
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}
            >
              <Icon name="bot" size={15} color={working ? colors.accent : colors.muted} />
              <Text numberOfLines={1} style={[styles.text, { fontWeight: '600', flexShrink: 1 }]}>
                {`@${botName(child.botMention!.botId)}`}
              </Text>
              <Text style={styles.muted}>{status}</Text>
            </Pressable>
            {!working && !hasTurn && (
              <Pressable
                accessibilityRole="button"
                disabled={!connected || runningId === child.id}
                onPress={() => runChild(child.id)}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: colors.accent,
                  opacity: pressed || !connected ? 0.65 : 1,
                })}
              >
                <Text style={[styles.muted, { color: colors.onAccent, fontWeight: '600' }]}>
                  {uiText('Run')}
                </Text>
              </Pressable>
            )}
          </View>
        )
      })}
    </View>
  )
}
