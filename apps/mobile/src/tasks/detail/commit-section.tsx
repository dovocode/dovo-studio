import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useRef } from 'react'
import { View } from 'react-native'
import { Effect, Schema } from 'effect'
import { startPolling } from '@dovo/client-runtime'
import {
  canChangeTaskCheckout,
  containerSandboxEnabled,
  gitPrimaryAction,
  mutableStruct,
  responses,
  taskContainerSandbox,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { connectionStatusText } from '../../runtime/connection/runtime-support'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useApplicationState } from '../../runtime/state/application-state'
import { useScreenActive } from '../../runtime/state/app-active'
import { nativeEffect } from '../../runtime/state/native-effect'
import { Text } from '../../ui/content/text'
import { useOpenAppLink } from '../../ui/content/open-link'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { useAction } from '../../ui/controls/use-action'
import { useTheme } from '../../ui/theme'
import {
  computerDraftKey,
  createDetailDrafts,
  useDetailDraft,
} from '../../runtime/state/detail-drafts'
import { detailDraftStorage } from '../../runtime/state/detail-draft-storage'
import { DraftStorageNotice } from '../../ui/content/draft-storage-notice'

// An unsent commit message stays on the device after the app restarts.
const commitDrafts = createDetailDrafts({
  isClean: (draft) => !draft.message,
  persist: {
    name: 'task-commit',
    schema: mutableStruct({ message: Schema.String }),
    storage: detailDraftStorage,
  },
})

const messageSchema = mutableStruct({ message: Schema.String })
const commitSchema = mutableStruct({
  commit: Schema.String,
  pushError: Schema.optional(Schema.String),
})
type GitState = Schema.Schema.Type<typeof responses.gitActionState>

export function CommitSection({ task }: { task: Task }) {
  const uiText = useInterfaceText()

  const openLink = useOpenAppLink(task.id)
  const { styles } = useTheme()
  const { connected, connectionError, profile, defaults, repo, readEffect, callEffect } =
    useSelectedRuntime(runtimeProvider, (runtime) => ({
      connected: runtime.connected,
      connectionError: runtime.error,
      profile: runtime.profile,
      defaults: runtime.snapshot?.defaults,
      repo: runtime.snapshot?.workspace.repositories.find((item) => item.id === task.repositoryId),
      readEffect: runtime.readEffect,
      callEffect: runtime.callEffect,
    }))
  const screenActive = useScreenActive()
  const { act, busy, error } = useAction()
  const [suggestion, setSuggestion] = useApplicationState('')
  const [status, setStatus] = useApplicationState('')
  const ready =
    connected &&
    !!repo &&
    !repo.kind &&
    !task.example &&
    !(task.execution === 'worktree' && !task.existingWorktreePath && canChangeTaskCheckout(task))
  const key = JSON.stringify([
    profile?.id,
    profile?.connection.address,
    task.id,
    task.repositoryId,
    repo?.path,
    task.execution,
    task.existingWorktreePath,
    task.checkoutBranch,
  ])
  const draftKey = computerDraftKey(profile, 'task-commit', key)
  const { draft, setField, persistence } = useDetailDraft(commitDrafts, draftKey, () => ({
    message: '',
  }))
  const message = draft.message
  const setMessage = (message: string) => setField('message', message)
  const [result, setResult] = useApplicationState<{
    key: string
    state: GitState | null
    error: string
  } | null>(null)
  const target = useRef({ key, readEffect })
  target.current = { key, readEffect }
  const reads = useRef(0)
  const current = result?.key === key ? result : null
  const git = current?.state ?? null
  const refresh = useCallback(
    () =>
      Effect.suspend(() => {
        const read = ++reads.current
        const matches = () =>
          target.current.key === key &&
          target.current.readEffect === readEffect &&
          read === reads.current
        return readEffect(
          '/api/scm/action-state',
          { repositoryId: task.repositoryId, taskId: task.id },
          responses.gitActionState,
        ).pipe(
          Effect.tap((state) =>
            Effect.sync(() => {
              if (matches()) setResult({ key, state, error: '' })
            }),
          ),
          Effect.tapError((cause) =>
            Effect.sync(() => {
              if (matches())
                setResult((previous) => ({
                  key,
                  state: previous?.key === key ? previous.state : null,
                  error: cause.message,
                }))
            }),
          ),
        )
      }),
    [key, readEffect, task.repositoryId, task.id],
  )
  useEffect(() => {
    if (!ready || !screenActive) return
    const polling = startPolling(refresh(), {
      interval: 15_000,
      // refresh exposes failures beside the controls for both polling and explicit reads.
      onError: () => {},
    })
    return () => {
      void polling.stop()
    }
  }, [ready, screenActive, refresh])
  const idle = ready && !!git && !current?.error && !busy && task.status !== 'running'
  const pullUrl = task.pullRequest?.url ?? task.linkedPullRequests?.[0]?.url
  const primary = gitPrimaryAction(git, !!pullUrl)
  const commit = (push: boolean) =>
    act(() => {
      const submitted = commitDrafts.read(draftKey)
      return (
        message.trim()
          ? Effect.succeed({ message: message.trim() })
          : callEffect('/api/tasks/commit-message', { id: task.id }, messageSchema)
      ).pipe(
        Effect.flatMap(({ message }) =>
          callEffect('/api/tasks/commit', { id: task.id, message, push }, commitSchema),
        ),
        Effect.tap((value) =>
          Effect.sync(() => {
            if (commitDrafts.read(draftKey) === submitted) setMessage('')
            setStatus(
              value.pushError
                ? `Committed ${value.commit.slice(0, 8)}, but push failed: ${value.pushError}`
                : `Committed ${value.commit.slice(0, 8)}${push ? ' and pushed' : ''}.`,
            )
          }),
        ),
        Effect.ensuring(refresh().pipe(Effect.catch(() => Effect.void))),
      )
    })
  const push = () =>
    act(() =>
      callEffect(
        '/api/scm/push',
        { repositoryId: task.repositoryId, taskId: task.id },
        responses.ok,
      ).pipe(
        Effect.tap(() => Effect.sync(() => setStatus('Branch pushed'))),
        Effect.ensuring(refresh().pipe(Effect.catch(() => Effect.void))),
      ),
    )
  const primaryAction = () => {
    setStatus('')
    if (primary === 'Open PR' && pullUrl) act(() => nativeEffect(() => openLink(pullUrl)))
    else if (primary === 'Push branch') push()
    else commit(primary === 'Commit & push')
  }
  if (!repo || repo.kind || task.example) return null
  return (
    <View style={[styles.card, { gap: 8 }]}>
      <Field
        label={uiText('Commit message')}
        value={message}
        onChangeText={setMessage}
        multiline
        maxLength={4000}
        editable={!busy}
      />
      {!!suggestion && (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>
            <InterfaceText>{'Generated message'}</InterfaceText>
          </Text>
          <Text selectable style={styles.text}>
            {suggestion}
          </Text>
          <Action
            label={uiText('Use generated message')}
            disabled={busy}
            onPress={() => {
              setMessage(suggestion)
              setSuggestion('')
            }}
          />
          <Action secondary label={uiText('Keep my message')} onPress={() => setSuggestion('')} />
        </View>
      )}
      <View style={styles.row}>
        <Action
          secondary
          label={uiText('Write message')}
          disabled={!idle || !git?.dirty}
          onPress={() =>
            act(() =>
              callEffect('/api/tasks/commit-message', { id: task.id }, messageSchema).pipe(
                Effect.tap((value) =>
                  Effect.sync(() => {
                    if (!commitDrafts.read(draftKey)?.message.trim()) setMessage(value.message)
                    else setSuggestion(value.message)
                  }),
                ),
              ),
            )
          }
        />
        <Action
          secondary
          label={uiText('Commit all')}
          disabled={!idle || !git?.dirty || !message.trim()}
          onPress={() => {
            setStatus('')
            commit(false)
          }}
        />
        <Action
          label={busy ? uiText('Working…') : primary}
          icon={primary === 'Open PR' ? 'pulls' : 'changes'}
          disabled={
            primary === 'Open PR' ? busy : !idle || (!git?.dirty && primary !== 'Push branch')
          }
          onPress={primaryAction}
        />
        <Action
          secondary
          label={uiText('Refresh Git status')}
          icon="refresh"
          disabled={!ready || busy}
          onPress={() => act(refresh)}
        />
      </View>
      {containerSandboxEnabled(taskContainerSandbox(task, defaults, repo)) && (
        <Text style={styles.muted}>
          {uiText(
            'Git hooks do not run for commits in a sandboxed thread. The agent can change files that hooks run.',
          )}
        </Text>
      )}
      {!git && (
        <Text style={styles.muted}>
          {ready
            ? uiText('Checking Git status…')
            : connected
              ? uiText('Git checkout is unavailable.')
              : connectionStatusText({ connected, error: connectionError }, uiText)}
        </Text>
      )}
      {git && !git.dirty && primary !== 'Push branch' && primary !== 'Open PR' && (
        <Text style={styles.muted}>
          {git.behind
            ? uiText('Branch is behind its upstream. Update it before pushing.')
            : uiText('No changes to commit or push.')}
        </Text>
      )}
      {!!status && <Text style={styles.muted}>{status}</Text>}
      <DraftStorageNotice persistence={persistence} />
      {!!(error || current?.error) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error || current?.error}
        </Text>
      )}
    </View>
  )
}
