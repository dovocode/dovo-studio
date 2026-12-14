import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  taskPullStatusFor,
  pullStatusLabel,
  forgePullTarget,
  pullRepositoryIdentity,
  taskPullLinks,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { Text } from '../../ui/content/text'
import { PullRequestIcon } from '../../ui/content/pull-request-icon'
import { useLinkOrigin } from '../../ui/content/link-origin'
import { openAppLink } from '../../ui/content/open-link'
import { useTheme } from '../../ui/theme'
import { PullDetail } from '../../scm/pulls/detail/pull-detail'

export function TaskLinkedPullSheet({
  task,
  initialUrl,
  onClose,
}: {
  task: Task
  initialUrl?: string
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const origin = useLinkOrigin(task.id)
  const snapshotRepositories = useSelectedRuntime(
    runtimeProvider,
    (runtime) => runtime.snapshot?.workspace.repositories,
    Object.is,
  )
  const { colors, styles } = useTheme()
  const [error, setError] = useState('')
  const links = taskPullLinks(task)
  const sheet = useRef<SheetHandle>(null)
  const destination = (url: string) => {
    const repositories = snapshotRepositories?.filter((repo) => !repo.kind) ?? []
    const target = forgePullTarget(
      url,
      repositories.map((repo) => ({ identity: pullRepositoryIdentity(repo) })),
    )
    const matches = target
      ? repositories.filter((repo) => pullRepositoryIdentity(repo) === target.identity)
      : []
    const repository =
      matches.find((repo) => repo.id === task.repositoryId) ??
      (matches.length === 1 ? matches[0] : undefined)
    if (matches.length > 1 && !repository) return null
    return target
      ? {
          repositoryId: repository?.id ?? target.url,
          number: target.number,
          tab: target.tab,
          fragment: target.fragment,
          navigationUrl: target.navigationUrl,
        }
      : null
  }
  const [selected, setSelected] = useState(() => (initialUrl ? destination(initialUrl) : null))
  const open = (url: string) => {
    const target = destination(url)
    if (target) setSelected(target)
    else {
      setError('')
      sheet.current?.dismiss(() => {
        void openAppLink(url, false, origin).catch((cause) => setError(String(cause)))
      })
    }
  }
  return (
    <Sheet
      ref={sheet}
      title={uiText('Linked pull requests')}
      scrollable={!selected}
      onClose={onClose}
    >
      {selected ? (
        <PullDetail
          key={`${selected.repositoryId}:${selected.number}`}
          repositoryId={selected.repositoryId}
          number={selected.number}
          initialTab={selected.tab}
          initialFragment={selected.fragment}
          initialNavigationUrl={selected.navigationUrl}
          backLabel="Back to linked PRs"
          embedded
          onBack={() => setSelected(null)}
        />
      ) : (
        <View style={{ gap: 12 }}>
          {links.map((pull) => (
            <Pressable
              key={pull.url}
              accessibilityRole="button"
              accessibilityLabel={uiText('Open PR #{value0}: {value1}', {
                value0: pull.number,
                value1: pull.title,
              })}
              onPress={() => open(pull.url)}
              style={[
                styles.card,
                {
                  borderRadius: 24,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 16,
                },
              ]}
            >
              <PullRequestIcon
                state={taskPullStatusFor(task, pull.url)?.state}
                draft={taskPullStatusFor(task, pull.url)?.draft}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: 16 }}>
                  {pull.title}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {taskPullStatusFor(task, pull.url)
                    ? pullStatusLabel(taskPullStatusFor(task, pull.url)!)
                    : `#${pull.number}`}{' '}
                  · {pull.repositoryUrl.replace(/^https?:\/\//, '')}
                </Text>
              </View>
            </Pressable>
          ))}
          {!links.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No pull requests linked to this thread.'}</InterfaceText>
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </View>
      )}
    </Sheet>
  )
}
