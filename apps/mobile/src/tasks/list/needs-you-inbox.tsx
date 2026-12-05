import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import {
  attentionInboxCounts,
  buildAttentionInbox,
  filterAttentionInbox,
  type AttentionInboxFilter,
  type AttentionInboxItem,
  type AttentionInboxKind,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { taskHref } from '../../shell/task-route'
import { openQuickCapture } from '../creation/quick-capture'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

const KIND_ICON: Record<AttentionInboxKind, IconName> = {
  approval: 'error',
  question: 'info',
  ci_failure: 'error',
  bot_wakeup: 'bot',
  pr_ready: 'pulls',
  review: 'checkCircle',
}

const KIND_LABEL: Record<AttentionInboxKind, string> = {
  approval: 'Approval',
  question: 'Question',
  ci_failure: 'CI failed',
  bot_wakeup: 'Bot wake-up',
  pr_ready: 'PR ready',
  review: 'Review',
}

export function NeedsYouInboxBar() {
  const uiText = useInterfaceText()
  const { overviews } = useRuntime()
  const { colors, styles } = useTheme()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<AttentionInboxFilter>('all')

  const items = useMemo(() => buildAttentionInbox(overviews), [overviews])
  const counts = useMemo(() => attentionInboxCounts(items), [items])
  const visible = useMemo(() => filterAttentionInbox(items, filter), [items, filter])

  const openItem = (item: AttentionInboxItem) => {
    setOpen(false)
    const href = taskHref(
      item.runtimeId,
      item.taskId,
      item.kind === 'question' ? item.requestId : undefined,
      undefined,
      undefined,
      undefined,
      item.kind === 'approval' ? item.requestId : undefined,
    )
    router.push(href)
  }

  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        {items.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Needs you')}
            onPress={() => setOpen(true)}
            style={({ pressed }) => ({
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 9,
              borderRadius: 12,
              backgroundColor: colors.surface,
              borderWidth: 0.5,
              borderColor: colors.border,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Icon name="unread" size={16} color={colors.accent} />
              <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Needs you')}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {counts.blocking > 0 && (
                <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
                  {uiText('{value0} blocking', { value0: String(counts.blocking) })}
                </Text>
              )}
              <Text style={[styles.muted, { fontWeight: '600' }]}>{String(counts.total)}</Text>
              <Icon name="next" size={15} color={colors.muted} />
            </View>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Quick capture')}
          onPress={openQuickCapture}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 12,
            paddingVertical: 9,
            borderRadius: 12,
            backgroundColor: colors.surface,
            borderWidth: 0.5,
            borderColor: colors.border,
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <Icon name="fast" size={15} color={colors.accent} />
          {!items.length && (
            <Text style={[styles.muted, { fontWeight: '600', color: colors.text }]}>
              {uiText('Quick capture')}
            </Text>
          )}
        </Pressable>
      </View>

      {open && (
        <Sheet title={uiText('Needs you')} onClose={() => setOpen(false)}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {(
              [
                ['all', uiText('All'), counts.total],
                ['blocking', uiText('Blocking'), counts.blocking],
                ['ci_pr', uiText('CI & PRs'), counts.ciPr],
                ['bots_threads', uiText('Bots & threads'), counts.botsThreads],
              ] as const
            ).map(([key, label, count]) => {
              const active = filter === key
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => setFilter(key)}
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
                  <Text
                    style={[
                      styles.muted,
                      {
                        color: active ? colors.onAccent : colors.text,
                        fontWeight: active ? '600' : '500',
                      },
                    ]}
                  >
                    {label}
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      {
                        color: active ? colors.onAccent : colors.muted,
                        opacity: active ? 0.85 : 1,
                      },
                    ]}
                  >
                    {String(count)}
                  </Text>
                </Pressable>
              )
            })}
          </View>

          {!visible.length ? (
            <Text style={[styles.muted, { paddingVertical: 16, textAlign: 'center' }]}>
              {uiText('Nothing waiting on you right now.')}
            </Text>
          ) : (
            <View style={{ gap: 6 }}>
              {visible.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  onPress={() => openItem(item)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    borderRadius: 12,
                    backgroundColor: colors.surface,
                    borderWidth: 0.5,
                    borderColor: colors.border,
                    opacity: pressed ? 0.72 : 1,
                  })}
                >
                  <Icon
                    name={KIND_ICON[item.kind]}
                    size={16}
                    color={
                      item.kind === 'approval' || item.kind === 'question'
                        ? colors.accent
                        : item.kind === 'ci_failure'
                          ? colors.error
                          : colors.muted
                    }
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text numberOfLines={1} style={[styles.text, { fontWeight: '600', flex: 1 }]}>
                        {item.title}
                      </Text>
                      <Text style={styles.muted}>{uiText(KIND_LABEL[item.kind])}</Text>
                    </View>
                    <Text numberOfLines={2} style={styles.muted}>
                      {item.summary}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </Sheet>
      )}
    </>
  )
}
