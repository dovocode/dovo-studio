import { useState } from 'react'
import { View } from 'react-native'
import {
  approvalRequestText,
  notificationQuestion,
  questionRequestText,
  responses,
  type CaptainCrewDecision,
} from '@dovo/protocol'
import { questionAnswerPayload } from '@dovo/studio-core/needs-you'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useRuntime, type Runtime } from '../../runtime/connection/provider'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'
import { SecureInputCard } from '../detail/task-secure-inputs'

function findOwnerOverview(overviews: Runtime['overviews'], decision: CaptainCrewDecision) {
  return overviews.find(
    (entry) =>
      (decision.profileId && entry.profile.id === decision.profileId) ||
      entry.snapshot?.runtimeId === decision.runtimeId ||
      entry.profile.connection.runtimeId === decision.runtimeId ||
      entry.profile.id === decision.runtimeId,
  )
}

/** Inline Crew and Watching decisions routed directly to each owning computer. */
export function CaptainDecisionList({
  decisions,
  embedded = false,
}: {
  decisions: readonly CaptainCrewDecision[]
  embedded?: boolean
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  if (!decisions.length) return null
  return (
    <View style={{ gap: 8, marginBottom: embedded ? 0 : 12 }}>
      {!embedded && (
        <Text accessibilityRole="header" style={styles.caption}>
          {uiText('Needs you')} · {decisions.length}
        </Text>
      )}
      {decisions.map((decision) => (
        <CaptainDecisionCard key={decision.key} decision={decision} />
      ))}
    </View>
  )
}

function CaptainDecisionCard({ decision }: { decision: CaptainCrewDecision }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const runtime = useRuntime()
  const owner = findOwnerOverview(runtime.overviews, decision)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState('')

  const openThread = () => {
    const targetRuntimeId = owner?.profile.id ?? decision.profileId ?? runtime.activeId
    if (!targetRuntimeId) return
    router.push(taskHref(targetRuntimeId, decision.threadId))
  }

  const sendToOwner = async (path: string, input: unknown) => {
    if (busy) return
    if (!owner || !owner.connected) {
      setError(uiText('Connect the owning computer to answer this request.'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await runtime.readRuntime(owner.profile, path, input, responses.ok)
      await runtime.refreshRuntime(owner.profile).catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  if (decision.kind === 'secure-input' && decision.secureInput && owner) {
    return (
      <View style={[styles.card, { padding: 10, gap: 6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon
            name={decision.tier === 'watching' ? 'preview' : 'agents'}
            size={13}
            color={colors.muted}
          />
          <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 12 }]}>
            {decision.tier === 'watching' ? uiText('Watching') : uiText('Crew')} ·{' '}
            {decision.threadTitle} · {decision.computerName}
          </Text>
        </View>
        <SecureInputCard
          input={decision.secureInput}
          connection={owner.profile.connection}
          connected={owner.connected}
        />
      </View>
    )
  }

  const quick = decision.question ? notificationQuestion(decision.question.prompt) : undefined
  const detail = decision.approval
    ? approvalRequestText(decision.approval)
    : decision.question
      ? questionRequestText(decision.question)
      : undefined
  const allowOnce = decision.approval ? decision.approval.scopes?.once !== false : false

  const submitApproval = (choice: 'approve' | 'deny') =>
    void sendToOwner('/api/approvals', {
      id: decision.requestId,
      allow: choice === 'approve',
      decision: choice,
    })

  const submitAnswer = (value: string) => {
    const payload =
      decision.kind === 'question' &&
      questionAnswerPayload({ requestId: decision.requestId, question: quick }, value)
    if (payload) void sendToOwner('/api/tasks/answer', payload)
  }

  return (
    <View style={[styles.card, { padding: 12, gap: 8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon
          name={decision.tier === 'watching' ? 'preview' : 'agents'}
          size={13}
          color={colors.warning}
        />
        <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 12 }]}>
          {decision.tier === 'watching' ? uiText('Watching') : uiText('Crew')} ·{' '}
          {decision.threadTitle} · {decision.computerName}
        </Text>
      </View>
      <Text style={[styles.text, { fontWeight: '600' }]}>
        {decision.kind === 'secure-input' ? uiText('Secure input requested') : decision.title}
      </Text>
      {detail && detail !== decision.title ? (
        <Text numberOfLines={4} style={styles.muted}>
          {detail}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {decision.kind === 'approval' && owner?.connected ? (
          <>
            {allowOnce && (
              <Action
                label={uiText('Approve once')}
                disabled={busy}
                onPress={() => submitApproval('approve')}
              />
            )}
            <Action
              secondary
              label={uiText('Deny')}
              disabled={busy}
              onPress={() => submitApproval('deny')}
            />
          </>
        ) : null}
        {quick?.mode === 'choice' && owner?.connected
          ? quick.choices.map((choice) => (
              <Action
                key={choice.value}
                secondary
                label={choice.label}
                disabled={busy}
                onPress={() => submitAnswer(choice.value)}
              />
            ))
          : null}
        <Action secondary label={uiText('Open thread')} onPress={openThread} />
      </View>
      {quick?.mode === 'text' && owner?.connected ? (
        <View style={{ gap: 6 }}>
          <Field
            hideLabel
            label={uiText('Answer {value0}', { value0: decision.title })}
            placeholder={uiText('Type your answer')}
            value={answer}
            onChangeText={setAnswer}
          />
          <Action
            label={uiText('Send answer')}
            disabled={busy || !answer.trim()}
            onPress={() => submitAnswer(answer)}
          />
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.muted, { color: colors.error }]}>
          {error}
        </Text>
      ) : null}
    </View>
  )
}
