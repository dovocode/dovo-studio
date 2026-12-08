import { useMemo, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { FlatList, Pressable, View } from 'react-native'
import {
  planAttentionBulkAction,
  projectAttentionInbox,
  type AttentionBulkAction,
  type AttentionEntry,
  type AttentionRuntimeSource,
} from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

type InboxFilter = 'all' | 'needs-you' | 'bots' | 'finished'

export function MobileActivityInbox({
  sources,
  onOpenEntry,
  onSettleTask,
}: {
  sources: readonly AttentionRuntimeSource[]
  onOpenEntry: (entry: AttentionEntry) => void
  onSettleTask?: (runtimeId: string, taskId: string) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [readKeys, setReadKeys] = useState<string[]>([])
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([])
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [notice, setNotice] = useState('')

  const allEntries = useMemo(
    () => projectAttentionInbox({ sources, readKeys, dismissedKeys }),
    [sources, readKeys, dismissedKeys],
  )
  const visibleEntries = useMemo(() => {
    if (filter === 'needs-you') {
      return allEntries.filter((e) => e.kind !== 'finished-turn')
    }
    if (filter === 'bots') return allEntries.filter((e) => e.isBot || Boolean(e.botFamilyId))
    if (filter === 'finished') return allEntries.filter((e) => e.kind === 'finished-turn')
    return allEntries
  }, [allEntries, filter])

  const runBulk = async (action: AttentionBulkAction) => {
    const plan = planAttentionBulkAction(visibleEntries, selectedKeys, action)
    if (action === 'mark-read') {
      setReadKeys((prev) => Array.from(new Set([...prev, ...plan.appliedKeys])))
    } else if (action === 'dismiss') {
      setDismissedKeys((prev) => Array.from(new Set([...prev, ...plan.appliedKeys])))
    } else if (action === 'settle' && onSettleTask) {
      for (const key of plan.appliedKeys) {
        const entry = visibleEntries.find((item) => item.key === key)
        if (entry?.taskId) await onSettleTask(entry.runtimeId, entry.taskId)
      }
    }
    setSelectedKeys([])
    if (plan.skippedKeys.length) {
      setNotice(Object.values(plan.skippedReasons)[0] ?? '')
    } else {
      setNotice('')
    }
  }

  const filters: { id: InboxFilter; label: string }[] = [
    { id: 'all', label: uiText('All') },
    { id: 'needs-you', label: uiText('Needs you') },
    { id: 'bots', label: uiText('Bots') },
    { id: 'finished', label: uiText('Finished') },
  ]

  return (
    <View style={{ flex: 1, gap: 10 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 16 }}>
        {filters.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => setFilter(item.id)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: filter === item.id ? colors.accent : colors.border,
              backgroundColor: filter === item.id ? colors.elevated : colors.surface,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600' }}>{item.label}</Text>
          </Pressable>
        ))}
      </View>

      {selectedKeys.length > 0 && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
            paddingHorizontal: 16,
            alignItems: 'center',
          }}
        >
          <Action label={uiText('Mark read')} onPress={() => void runBulk('mark-read')} />
          <Action label={uiText('Dismiss')} onPress={() => void runBulk('dismiss')} />
          {!!onSettleTask && (
            <Action label={uiText('Settle')} onPress={() => void runBulk('settle')} />
          )}
          <Action secondary label={uiText('Clear')} onPress={() => setSelectedKeys([])} />
        </View>
      )}

      {!!notice && (
        <Text style={[styles.muted, { paddingHorizontal: 16, fontSize: 12 }]}>{notice}</Text>
      )}

      <FlatList
        data={visibleEntries}
        keyExtractor={(item) => item.key}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
        ListEmptyComponent={
          <Text style={styles.muted}>
            {uiText('All caught up. Approvals, Bot decisions, and finished threads appear here.')}
          </Text>
        }
        renderItem={({ item }) => {
          const selected = selectedKeys.includes(item.key)
          return (
            <Pressable
              onLongPress={() =>
                setSelectedKeys((prev) =>
                  prev.includes(item.key)
                    ? prev.filter((k) => k !== item.key)
                    : [...prev, item.key],
                )
              }
              onPress={() => {
                if (selectedKeys.length > 0) {
                  setSelectedKeys((prev) =>
                    prev.includes(item.key)
                      ? prev.filter((k) => k !== item.key)
                      : [...prev, item.key],
                  )
                  return
                }
                setReadKeys((prev) => (prev.includes(item.key) ? prev : [...prev, item.key]))
                onOpenEntry(item)
              }}
              style={{
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: selected ? colors.accent : colors.border,
                backgroundColor: selected ? colors.elevated : colors.surface,
                opacity: item.read ? 0.72 : 1,
                gap: 4,
              }}
            >
              <Text style={{ fontWeight: '600', fontSize: 14 }}>{item.title}</Text>
              <Text style={styles.muted} numberOfLines={2}>
                {item.subtitle}
              </Text>
              <Text style={[styles.muted, { fontSize: 11 }]}>
                {item.offline
                  ? `${item.runtimeName} · ${uiText('Last saved state')}`
                  : item.runtimeName}
              </Text>
            </Pressable>
          )
        }}
      />
    </View>
  )
}
