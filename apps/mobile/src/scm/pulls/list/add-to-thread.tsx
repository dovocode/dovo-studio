import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useEffectEvent } from 'react'
import { watchRuntimeSettled } from '@dovo/protocol'
import { projectDisplayName, runtimeComputerName } from '@dovo/protocol'
import { useApplicationState } from '../../../runtime/state/application-state'
import { useRuntime } from '../../../runtime/connection/provider'
import { responses, type PullSummary } from '@dovo/protocol'
import { Sheet } from '../../../ui/layout/sheet'
import { SearchField } from '../../../ui/controls/field'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { Pressable, View } from 'react-native'
import { AppFlatList as FlatList } from '../../../ui/layout/scroll'

export function AddPullsToThread({
  pulls,
  onClose,
}: {
  pulls: PullSummary[]
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { colors } = useTheme()

  const { overviews, readRuntime, refreshRuntime } = useRuntime()
  const connections = JSON.stringify(overviews.map((runtime) => runtime.profile.connection))
  const subscribe = useEffectEvent(() =>
    overviews
      .map((runtime) => runtime.profile.connection)
      .map((connection) => watchRuntimeSettled(connection)),
  )
  useEffect(() => {
    const stops = subscribe()
    return () => stops.forEach((stop) => stop())
  }, [connections])
  const [search, setSearch] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const threads = overviews
    .flatMap((runtime) =>
      (runtime.snapshot?.workspace.tasks ?? [])
        .filter((task) => !task.example && !task.archivedAt)
        .map((task) => ({
          task,
          runtime,
          project: projectDisplayName(
            runtime.snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId),
          ),
        })),
    )
    .filter(({ task, runtime, project }) =>
      `${task.title} ${project} ${runtimeComputerName(runtime)}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    )
  const add = async (thread: (typeof threads)[number]) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await readRuntime(
        thread.runtime.profile,
        '/api/scm/pulls/link-thread',
        {
          id: thread.task.id,
          pulls: pulls.map((pull) => ({
            number: pull.number,
            url: pull.url,
            title: pull.title,
            provider: pull.provider ?? 'github',
            repositoryUrl: pull.url.replace(
              /\/(?:-\/)?(?:pull|pulls|pull-requests|pullrequest|merge_requests)\/\d+\/?(?:[?#].*)?$/i,
              '',
            ),
          })),
        },
        responses.ok,
      )
      await refreshRuntime(thread.runtime.profile)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet
      title={uiText('Add {value0} to thread', {
        value0: pulls.length === 1 ? 'PR' : `${pulls.length} PRs`,
      })}
      busy={busy}
      scrollable={false}
      footer={<Action label={uiText('Cancel')} secondary disabled={busy} onPress={onClose} />}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <View style={{ flex: 1, gap: 12 }}>
        <Text style={{ color: colors.muted }}>
          <InterfaceText>{'Choose any thread. Its checkout stays the same.'}</InterfaceText>
        </Text>
        <SearchField
          label={uiText('Search threads to link')}
          placeholder={uiText('Search threads, projects or computers…')}
          value={search}
          onChangeText={setSearch}
        />
        <FlatList
          data={threads}
          keyExtractor={(thread) => JSON.stringify([thread.runtime.profile.id, thread.task.id])}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          style={{ flex: 1 }}
          renderItem={({ item: thread }) => (
            <Pressable
              accessibilityRole="button"
              disabled={busy || !thread.runtime.connected}
              onPress={() => void add(thread)}
              style={{
                paddingVertical: 12,
                gap: 4,
                opacity: busy || !thread.runtime.connected ? 0.5 : 1,
              }}
            >
              <Text numberOfLines={2}>{thread.task.title}</Text>
              <Text style={{ color: colors.muted }}>
                {thread.project} · {runtimeComputerName(thread.runtime)}
                {thread.runtime.connected ? '' : uiText(' · Offline')}
              </Text>
            </Pressable>
          )}
          ListEmptyComponent={
            <Text>
              <InterfaceText>{'No matching threads.'}</InterfaceText>
            </Text>
          }
        />
        {!!error && <Text style={{ color: colors.error }}>{error}</Text>}
      </View>
    </Sheet>
  )
}
