import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { responses, type LocalCommit } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { Action } from '../../ui/controls/action'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

export function LocalCommitPicker({
  taskId,
  checkoutId,
  disabled,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  onSelect,
}: {
  taskId: string
  checkoutId?: string
  disabled?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  hideTrigger?: boolean
  onSelect: (commit: LocalCommit) => void
}) {
  const uiText = useInterfaceText()

  const { read, connected, address, token } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      read: runtime.read,
      connected: runtime.connected,
      address: runtime.connection?.address,
      token: runtime.connection?.token,
    }),
    sameRuntimeSlice,
  )
  const { styles, colors, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [cursor, setCursor] = useState<string>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!open) return
    setCursor(undefined)
    setRetry((value) => value + 1)
  }, [open])
  const owner = JSON.stringify([address, token, taskId, checkoutId, cursor, retry])
  const [result, setResult] = useState<{
    key: string
    commits: LocalCommit[]
    hasMore: boolean
    error: string
  }>()
  const current = result?.key === owner ? result : undefined
  useEffect(() => {
    if (!open || !connected) return
    let active = true
    void read(
      '/api/tasks/commits/read',
      { id: taskId, checkoutId, sha: cursor },
      responses.localCommits,
    ).then(
      (page) => {
        if (active) setResult({ ...page, key: owner, error: '' })
      },
      (error: unknown) => {
        if (active)
          setResult({
            key: owner,
            commits: [],
            hasMore: false,
            error: error instanceof Error ? error.message : String(error),
          })
      },
    )
    return () => {
      active = false
    }
  }, [open, connected, read, owner, taskId, checkoutId, cursor])
  return (
    <>
      {!hideTrigger && (
        <Pressable
          testID={uiText('Local commits')}
          accessibilityRole="button"
          accessibilityLabel={uiText('Local commits')}
          accessibilityState={{ disabled: disabled || !connected }}
          disabled={disabled || !connected}
          unstable_pressDelay={0}
          hitSlop={5}
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({
            flexShrink: 0,
            minHeight: 34,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 9,
            borderWidth: hairline,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.selection : colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled || !connected ? 0.45 : 1,
            transform: [{ scale: !disabled && connected && pressed ? 0.98 : 1 }],
          })}
        >
          <Text
            numberOfLines={1}
            style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.text }}
          >
            {uiText('Local commits')}
          </Text>
        </Pressable>
      )}
      {open && (
        <Sheet title={uiText('Review a local commit')} onClose={() => setOpen(false)}>
          <Text style={styles.muted}>
            <InterfaceText>
              {'Changes against the first parent. Merge commits use their first parent.'}
            </InterfaceText>
          </Text>
          <ScrollView style={{ maxHeight: 480 }} keyboardShouldPersistTaps="handled">
            {current?.error ? (
              <View>
                <Text accessibilityRole="alert" style={styles.error}>
                  {current.error}
                </Text>
                <Action
                  secondary
                  label={uiText('Retry commit list')}
                  onPress={() => setRetry((value) => value + 1)}
                />
              </View>
            ) : !current ? (
              <Text>
                <InterfaceText>{'Loading commits…'}</InterfaceText>
              </Text>
            ) : !current.commits.length ? (
              <Text>
                <InterfaceText>{'No commits in this checkout.'}</InterfaceText>
              </Text>
            ) : (
              current.commits.map((commit) => (
                <View key={commit.sha} style={{ paddingVertical: 6 }}>
                  <Action
                    secondary
                    label={`${commit.sha.slice(0, 8)} · ${commit.subject || uiText('(no subject)')}`}
                    onPress={() => {
                      onSelect(commit)
                      setOpen(false)
                    }}
                  />
                  <Text style={styles.muted}>
                    {commit.author} · {new Date(commit.date).toLocaleDateString()}
                  </Text>
                </View>
              ))
            )}
          </ScrollView>
          {current?.hasMore && current.commits.at(-1)?.parents[0] && (
            <Action
              secondary
              label={uiText('Older commits')}
              onPress={() => setCursor(current.commits.at(-1)?.parents[0])}
            />
          )}
        </Sheet>
      )}
    </>
  )
}
