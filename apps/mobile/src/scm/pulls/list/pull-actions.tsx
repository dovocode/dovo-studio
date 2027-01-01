import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { readMobilePreferences } from '../../../runtime/preferences/app-preferences'
import { mobileWorkflow, nativeEffect } from '../../../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect, Schema } from 'effect'
import { useApplicationState } from '../../../runtime/state/application-state'
import { decode, mutableStruct } from '@dovo/protocol'
import {
  computerIntegrationDraftKey,
  createDetailDrafts,
  useDetailDraft,
} from '../../../runtime/state/detail-drafts'
import { detailDraftStorage } from '../../../runtime/state/detail-draft-storage'
import { DraftStorageNotice } from '../../../ui/content/draft-storage-notice'
import { useMemo, useRef } from 'react'
import { Alert, Pressable, View } from 'react-native'
import {
  checkSignal,
  matchingPullSection,
  pullActionSchema,
  pullActionResultSchema,
  pullChecks,
  pullDescriptionTasks,
  togglePullDescriptionTask,
  type PullAction,
  type PullComment,
  type PullDetail,
  type PullSignal,
} from '@dovo/protocol'
import { useRuntime } from '../../../runtime/connection/provider'
import { Sheet, type SheetHandle } from '../../../ui/layout/sheet'
import { Choice } from '../../../ui/controls/choice'
import { Field } from '../../../ui/controls/field'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { Icon } from '../../../ui/controls/icon'
export type PullActionTarget = {
  action: PullAction['action']
  comment?: PullComment
}
// Drafts retain user input only. Each opened sheet targets the revision it was opened against.
// Unsent comments and reviews stay on the device after the app restarts.
const actionDrafts = createDetailDrafts({
  persist: {
    name: 'pull-action',
    schema: mutableStruct({
      title: Schema.String,
      body: Schema.String,
      base: Schema.String,
      reviewers: Schema.String,
      teams: Schema.String,
      event: Schema.String,
      method: Schema.String,
      operation: Schema.String,
    }),
    storage: detailDraftStorage,
  },
})
export function PullActionSheet({
  repositoryId,
  detail,
  liveDetail,
  readiness,
  target,
  onClose,
  onDone,
}: {
  repositoryId: string
  detail: PullDetail
  liveDetail: PullDetail
  readiness?: PullSignal
  target: PullActionTarget
  onClose: () => void
  onDone: () => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const { connected, callEffect, profile, snapshot } = useRuntime()
  const { draft, read, setField, clear, persistence } = useDetailDraft(
    actionDrafts,
    useRef(
      computerIntegrationDraftKey(
        profile,
        snapshot,
        repositoryId,
        undefined,
        'pull-action',
        detail.destination ?? detail.pull.destination,
        detail.pull.repositoryUrl,
        detail.pull.number,
        target.action,
        target.comment?.id,
      ),
    ).current,
    () => {
      const preferred = readMobilePreferences().mergeMethod
      const offered: readonly string[] = detail.capabilities?.mergeMethods ?? []
      return {
        title: detail.pull.title,
        body: target.action === 'edit' ? detail.pull.body : '',
        base: detail.pull.base,
        reviewers: '',
        teams: '',
        event: 'comment',
        operation: 'add',
        method:
          preferred !== 'auto' && offered.includes(preferred) ? preferred : (offered[0] ?? 'merge'),
      }
    },
  )
  const { title, body, base, reviewers, teams, event, method, operation } = draft
  const checklist = useMemo(
    () => (target.action === 'edit' ? pullDescriptionTasks(body) : []),
    [target.action, body],
  )
  const { connectionId, headSha } = detail.pull
  const expectedDestination = detail.destination ?? detail.pull.destination
  const setTitle = (value: string) => setField('title', value)
  const setBody = (value: string) => setField('body', value)
  const setBase = (value: string) => setField('base', value)
  const setReviewers = (value: string) => setField('reviewers', value)
  const setTeams = (value: string) => setField('teams', value)
  const setEvent = (value: string) => setField('event', value)
  const setMethod = (value: string) => setField('method', value)
  const setOperation = (value: string) => setField('operation', value)
  const [busy, setBusy] = useApplicationState(false),
    [error, setError] = useApplicationState('')
  const pending = useRef(false)
  const sheet = useRef<SheetHandle>(null)
  const labels: Record<PullAction['action'], string> = {
    comment: 'Add comment',
    review: 'Submit review',
    reply: 'Reply',
    resolve: target.comment?.resolved ? 'Reopen discussion' : 'Resolve discussion',
    edit: 'Edit pull request',
    reviewers: 'Request reviewers',
    merge: 'Merge pull request',
    draft: detail.pull.draft ? 'Mark ready for review' : 'Convert to draft',
    'auto-merge': detail.pull.autoMergeEnabled ? 'Disable auto-merge' : 'Enable auto-merge',
    'update-branch': 'Update branch',
    close: 'Close pull request',
    reopen: 'Reopen pull request',
  }
  const failedChecks = liveDetail.checks.filter(
    (check) => checkSignal(check.status).tone === 'danger',
  )
  const checksFailed = failedChecks.length > 0 || pullChecks(liveDetail.pull).tone === 'danger'
  const merging =
    target.action === 'merge' || (target.action === 'auto-merge' && !detail.pull.autoMergeEnabled)
  const blocked =
    !connected ||
    !!liveDetail.stale ||
    !!liveDetail.refreshError ||
    (merging &&
      (!matchingPullSection(detail, liveDetail) ||
        (liveDetail.destination ?? liveDetail.pull.destination) !== expectedDestination ||
        liveDetail.pull.connectionId !== connectionId ||
        liveDetail.pull.base !== detail.pull.base ||
        liveDetail.pull.state !== 'open' ||
        liveDetail.pull.draft ||
        (target.action === 'merge' && (checksFailed || readiness?.tone === 'danger'))))
  const submit = () => {
    return runClientEffect(
      mobileWorkflow(function* () {
        if (pending.current || blocked) return
        pending.current = true
        setBusy(true)
        setError('')
        return yield* mobileWorkflow(function* () {
          const input = decode(pullActionSchema, {
            number: detail.pull.number,
            headSha,
            action: target.action,
            body,
            title,
            base: base === detail.pull.base ? undefined : base,
            operation,
            event,
            method,
            reviewers: reviewers
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean),
            teams: teams
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean),
            commentId: target.comment?.id,
            threadId: target.comment?.threadId,
            resolved: !target.comment?.resolved,
            draft: !detail.pull.draft,
            enabled: !detail.pull.autoMergeEnabled,
          })
          const result = yield* callEffect(
            '/api/scm/pulls/action',
            {
              repositoryId,
              ...input,
              expectedDestination,
              connectionId,
            },
            pullActionResultSchema,
          )
          if (target.action === 'review' && result.pendingReviewDecision) {
            setBody('')
            setEvent(result.pendingReviewDecision)
            setError(
              result.message ??
                uiText('Your comment was posted. The review decision still needs confirmation.'),
            )
            onDone()
            return
          }
          clear()
          sheet.current?.dismiss(onDone)
          if (result.status === 'queued')
            Alert.alert(
              uiText('Merge queued'),
              result.message ??
                uiText('The server is processing this merge. Refresh to see its final state.'),
            )
        }).pipe(
          Effect.catch((cause) =>
            nativeEffect(() => {
              setError(cause instanceof Error ? cause.message : String(cause))
            }),
          ),
          Effect.ensuring(
            nativeEffect(() => {
              pending.current = false
              setBusy(false)
            }).pipe(Effect.orDie),
          ),
        )
      }),
    )
  }
  const textAction = ['comment', 'review', 'reply', 'edit'].includes(target.action)
  return (
    <Sheet
      ref={sheet}
      title={labels[target.action]}
      onClose={onClose}
      busy={busy}
      footer={
        <Action
          label={busy ? uiText('Submitting…') : labels[target.action]}
          disabled={busy || blocked}
          onPress={() => void submit()}
        />
      }
    >
      <Text style={styles.muted}>
        #{detail.pull.number} · {detail.pull.title}
      </Text>
      {target.comment && (
        <Text numberOfLines={4} style={styles.muted}>
          {target.comment.author}: {target.comment.body}
        </Text>
      )}
      {target.action === 'edit' && (
        <>
          <Field label={uiText('Title')} value={title} onChangeText={setTitle} editable={!busy} />
          <Field
            label={uiText('Target branch')}
            value={base}
            onChangeText={setBase}
            editable={!busy}
          />
        </>
      )}
      {target.action === 'review' && (
        <Choice
          label={uiText('Review decision')}
          value={event}
          onChange={setEvent}
          disabled={busy}
          items={(detail.capabilities?.reviewDecisions ?? []).map((id) => ({
            id,
            name:
              id === 'approve'
                ? 'Approve'
                : id === 'request-changes'
                  ? 'Request changes'
                  : 'Comment',
          }))}
        />
      )}
      {textAction && (
        <Field
          label={target.action === 'edit' ? uiText('Description') : uiText('Message')}
          multiline
          value={body}
          onChangeText={setBody}
          editable={!busy}
          style={{
            minHeight: 150,
            textAlignVertical: 'top',
          }}
          placeholder={uiText('Markdown supported')}
        />
      )}
      {!!checklist.length && (
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header">{uiText('Description checklist')}</Text>
          {checklist.map((item) => (
            <Pressable
              key={item.offset}
              accessibilityRole="checkbox"
              accessibilityLabel={item.label}
              accessibilityState={{ checked: item.checked, disabled: busy }}
              disabled={busy}
              onPress={() => {
                const current = read().body
                if (current === body)
                  setBody(togglePullDescriptionTask(current, item, !item.checked))
              }}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 }}
            >
              <Icon
                name={item.checked ? 'checkCircle' : 'circle'}
                size={18}
                color={item.checked ? colors.accent : colors.muted}
              />
              <Text style={{ flex: 1 }}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {target.action === 'reviewers' && (
        <>
          <Choice
            label={uiText('Reviewer action')}
            value={operation}
            onChange={setOperation}
            disabled={busy}
            items={[
              {
                id: 'add',
                name: uiText('Add reviewers'),
              },
              {
                id: 'remove',
                name: uiText('Remove reviewers'),
              },
            ]}
          />
          <Field
            label={
              detail.pull.provider === 'azure-devops'
                ? uiText('Reviewer identity IDs, separated by commas')
                : detail.pull.provider === 'bitbucket'
                  ? uiText('Reviewer UUIDs, separated by commas')
                  : uiText('Reviewer usernames, separated by commas')
            }
            value={reviewers}
            onChangeText={setReviewers}
            editable={!busy}
          />
          {!['bitbucket', 'azure-devops'].includes(detail.pull.provider ?? '') && (
            <Field
              label={uiText('Team slugs, separated by commas')}
              value={teams}
              onChangeText={setTeams}
              editable={!busy}
            />
          )}
        </>
      )}
      {merging && (
        <>
          {readiness && <Text style={styles.muted}>{readiness.label}</Text>}
          <Text style={styles.text}>
            <InterfaceText
              values={{
                value0:
                  target.action === 'auto-merge' ? uiText('Automatically merge') : uiText('Merge'),
                value1: detail.pull.head,
                value2: detail.pull.base,
              }}
            >
              {'{value0} {value1} into {value2}?'}
            </InterfaceText>
          </Text>
          <Text style={styles.muted}>
            {target.action === 'auto-merge' ? (
              <>
                <InterfaceText>
                  {
                    'Merge when GitHub’s requirements pass. This also applies to later commits pushed to this PR.'
                  }
                </InterfaceText>
              </>
            ) : detail.pull.provider === 'bitbucket' ? (
              <>
                <InterfaceText values={{ value0: headSha.slice(0, 8) }}>
                  {
                    'Bitbucket merges the current source branch. Studio checks viewed revision {value0} before submitting; later pushes may also be merged. Branch policies still apply.'
                  }
                </InterfaceText>
              </>
            ) : (
              <>
                <InterfaceText values={{ value0: headSha.slice(0, 8) }}>
                  {
                    'The server will enforce branch policies. This submits the revision you reviewed: {value0}.'
                  }
                </InterfaceText>
              </>
            )}
          </Text>
          {checksFailed && (
            <View accessibilityRole="alert" style={{ gap: 2 }}>
              <Text style={[styles.error, { fontWeight: '600' }]}>{uiText('Checks failed')}</Text>
              {!!failedChecks.length && (
                <Text style={styles.error}>
                  {uiText('Failing: {value0}', {
                    value0: failedChecks.map((check) => check.name).join(', '),
                  })}
                </Text>
              )}
              {target.action === 'merge' && (
                <Text style={styles.text}>
                  {uiText('Merging now adds the failing changes to {value0}.', {
                    value0: detail.pull.base,
                  })}
                </Text>
              )}
            </View>
          )}
          <Choice
            label={uiText('Merge method')}
            value={method}
            onChange={setMethod}
            disabled={busy}
            items={(detail.capabilities?.mergeMethods ?? []).map((id) => ({
              id,
              name:
                id === 'squash'
                  ? 'Squash and merge'
                  : id === 'rebase'
                    ? 'Rebase and merge'
                    : 'Merge commit',
            }))}
          />
        </>
      )}
      {target.action === 'close' && (
        <Text style={styles.text}>
          <InterfaceText>{'Close this pull request without merging its changes?'}</InterfaceText>
        </Text>
      )}
      {target.action === 'draft' && (
        <Text style={styles.text}>
          {detail.pull.draft
            ? uiText('Mark this pull request ready and notify its reviewers?')
            : uiText('Return this pull request to draft while work continues?')}
        </Text>
      )}
      {target.action === 'update-branch' && (
        <Text style={styles.muted}>
          <InterfaceText values={{ value0: detail.pull.base }}>
            {
              'Use GitHub Update branch to merge the latest {value0} into this PR. Published commits stay intact. Repository rules determine whether approvals remain valid.'
            }
          </InterfaceText>
        </Text>
      )}
      {target.action === 'auto-merge' && detail.pull.autoMergeEnabled && (
        <Text style={styles.text}>
          <InterfaceText>
            {'Stop automatically merging this pull request when its requirements pass?'}
          </InterfaceText>
        </Text>
      )}
      <DraftStorageNotice persistence={persistence} />
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </Sheet>
  )
}
