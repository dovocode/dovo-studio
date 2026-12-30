import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { designTokens } from '@dovo/design'
import { runClientEffect } from '@dovo/client-runtime'
import {
  RuntimeRequestError,
  decode,
  mutableStruct,
  responseActionSendSchema,
  responseActionText,
  responseFormDefaults,
  threadActionResultSchema,
  type ResponseActionSend,
  type Task,
  type ThreadAction,
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { useSelectedRuntime } from '../../../runtime/connection/selector'
import {
  computerDraftKey,
  createDetailDrafts,
  useDetailDraft,
  type SavedDraftKey,
} from '../../../runtime/state/detail-drafts'
import { detailDraftStorage } from '../../../runtime/state/detail-draft-storage'
import { DraftStorageNotice } from '../../../ui/content/draft-storage-notice'
import { Schema } from 'effect'
import { Action } from '../../../ui/controls/action'
import { Choice } from '../../../ui/controls/choice'
import { Field } from '../../../ui/controls/field'
import { Icon, type IconName } from '../../../ui/controls/icon'
import { useAction } from '../../../ui/controls/use-action'
import { Text } from '../../../ui/content/text'
import { Sheet, useSheetNavigation } from '../../../ui/layout/sheet'
import { useTheme } from '../../../ui/theme'

type Draft = {
  text: string
  values?: Record<string, string>
  actionId?: string
  attempt?: ResponseActionSend
  stale?: boolean
}
// Edited text and form values stay on the device after the app restarts. `attempt` is a send
// receipt and stays in memory only.
const drafts = createDetailDrafts<Draft>({
  persist: {
    name: 'response-action',
    schema: mutableStruct({
      text: Schema.String,
      values: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      actionId: Schema.optional(Schema.String),
      stale: Schema.optional(Schema.Boolean),
    }),
    storage: detailDraftStorage,
  },
})
export type ActionNoticeAction = {
  /** The short text on the card. */
  label: string
  /** The full name, when the short text needs its subject to stand alone. */
  accessibilityLabel?: string
  /** A way out reads in muted ink. The step forward keeps the accent. */
  quiet?: boolean
  disabled?: boolean
  onPress: () => void
}

/** The thread notice grammar for an action an agent prepared: what it is, its exact text, and
 * the compact action that follows. */
export function ActionNotice({
  icon,
  title,
  detail,
  body,
  note,
  error,
  actions,
  children,
}: {
  icon: IconName
  title: string
  detail?: string
  body?: string
  note?: string
  error?: string
  actions: readonly ActionNoticeAction[]
  children?: ReactNode
}) {
  const { colors, styles, highContrast } = useTheme()
  const line = { fontSize: 13, lineHeight: 18 } as const
  return (
    <View
      style={{
        marginVertical: 4,
        borderRadius: designTokens.radius.card,
        borderWidth: highContrast ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
        <View
          style={{
            flexGrow: 1,
            flexShrink: 1,
            flexBasis: 160,
            minHeight: designTokens.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingLeft: 12,
            paddingRight: 8,
            paddingVertical: 10,
          }}
        >
          <Icon name={icon} size={16} color={colors.muted} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={{ ...line, color: colors.text, fontWeight: '600' }}>
              {title}
            </Text>
            {!!detail && (
              <Text numberOfLines={1} style={{ ...line, color: colors.muted }}>
                {detail}
              </Text>
            )}
          </View>
        </View>
        {actions.map((action) => (
          <Pressable
            key={action.accessibilityLabel ?? action.label}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityState={{ disabled: !!action.disabled }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              minWidth: designTokens.touchTarget,
              marginLeft: 'auto',
              paddingHorizontal: 12,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: designTokens.radius.card,
              opacity: action.disabled ? 0.4 : 1,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Text
              style={{
                ...line,
                color: action.quiet ? colors.muted : colors.accent,
                fontWeight: '600',
              }}
            >
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={{ gap: 6, paddingHorizontal: 12, paddingBottom: 10 }}>
        {!!body && (
          <Text numberOfLines={4} style={{ ...line, color: colors.text }}>
            {body}
          </Text>
        )}
        {!!note && <Text style={{ ...line, color: colors.muted }}>{note}</Text>}
        {!!error && (
          <Text accessibilityRole="alert" style={[styles.error, line]}>
            {error}
          </Text>
        )}
        {children}
      </View>
    </View>
  )
}

type Props = { task: Task; action: ThreadAction; onTerminal?: (id: string) => void }
const selectResponseActionProfile = (runtime: Runtime) => runtime.profile
const selectResponseActionBodyRuntime = (runtime: Runtime) => ({
  responseActionsSupported: runtime.snapshot?.responseActionsSupported === true,
  connected: runtime.connected,
  callEffect: runtime.callEffect,
})
export function ResponseActionCard(props: Props) {
  const profile = useSelectedRuntime(runtimeProvider, selectResponseActionProfile)
  const key = computerDraftKey(profile, 'response-action', props.task.id, props.action.id)
  return <ResponseActionBody key={key} {...props} draftKey={key} />
}
function ResponseActionBody({
  task,
  action,
  onTerminal,
  draftKey: key,
}: Props & { draftKey: SavedDraftKey }) {
  const uiText = useInterfaceText()

  const { responseActionsSupported, connected, callEffect } = useSelectedRuntime(
    runtimeProvider,
    selectResponseActionBodyRuntime,
  )
  const { styles } = useTheme()
  const { act, busy, error } = useAction()
  const navigate = useSheetNavigation()
  const [editing, setEditing] = useState(false)
  const [receipt, setReceipt] = useState<ThreadAction>()
  const { draft, setField, persistence } = useDetailDraft(drafts, key, () => ({
    text: action.prompt,
    values: action.response ? responseFormDefaults(action.response) : {},
  }))
  const current = receipt && receipt.updatedAt >= action.updatedAt ? receipt : action
  const response = current.response
  if (!responseActionsSupported || !response || current.state === 'dismissed') return null
  const operation = response.kind === 'form' ? current.responseReview?.resolved : response
  const prompt = operation?.kind === 'prompt'
  const frozen = !!draft.attempt
  const reviewed = !!current.responseReview && !draft.stale
  const result = current.responseResult
  const review = (actionId = draft.actionId) =>
    act(async () => {
      const dispatch =
        response.kind === 'form' ? { actionId, values: draft.values ?? {} } : undefined
      const result = await runClientEffect(
        callEffect(
          '/api/thread-actions/review',
          {
            sourceTaskId: task.id,
            actionId: action.id,
            ...(dispatch ? { dispatch } : {}),
          },
          threadActionResultSchema,
        ),
      )
      setReceipt(result.action)
      if (!draft.attempt) {
        setField('actionId', actionId)
        setField('stale', false)
        if (
          result.action.responseReview?.resolved.kind === 'prompt' &&
          (draft.actionId !== actionId || draft.stale)
        )
          setField('text', result.action.responseReview.resolved.prompt)
      }
      setEditing(result.action.state === 'prepared')
    })
  const send = () =>
    act(async () => {
      const latest = drafts.read(key) ?? draft
      const attempt =
        latest.attempt ??
        decode(responseActionSendSchema, {
          sourceTaskId: task.id,
          actionId: action.id,
          response: true,
          revision: current.responseReview?.revision ?? '',
          messageId: randomUUID(),
          ...(prompt ? { text: latest.text } : {}),
        })
      if (!drafts.write(key, { ...latest, attempt }))
        throw Error('Save another response action draft before sending.')
      let result
      try {
        result = await runClientEffect(
          callEffect('/api/thread-actions/send', attempt, threadActionResultSchema),
        )
      } catch (cause) {
        if (cause instanceof RuntimeRequestError && cause.mutationRejected)
          drafts.write(key, { ...latest, attempt: undefined, stale: true })
        throw cause
      }
      setReceipt(result.action)
      drafts.remove(key)
      setEditing(false)
    })
  const terminalId = result?.terminalId
  const dismiss = () =>
    act(async () => {
      const result = await runClientEffect(
        callEffect(
          '/api/thread-actions/dismiss',
          { sourceTaskId: task.id, actionId: action.id },
          threadActionResultSchema,
        ),
      )
      setReceipt(result.action)
      drafts.remove(key)
    })
  const sent = current.state === 'sent'
  const actions: ActionNoticeAction[] = sent
    ? [
        ...(terminalId && onTerminal
          ? [
              {
                label: uiText('Open'),
                accessibilityLabel: uiText('Open terminal'),
                onPress: () => navigate(() => onTerminal(terminalId)),
              },
            ]
          : []),
        ...(result?.status === 'running'
          ? [
              {
                label: uiText('Refresh'),
                accessibilityLabel: uiText('Refresh result'),
                disabled: busy || !connected,
                onPress: () => review(),
              },
            ]
          : []),
      ]
    : [
        {
          label: response.kind === 'form' ? uiText('Open') : uiText('Review'),
          accessibilityLabel:
            response.kind === 'form'
              ? uiText('Open form')
              : prompt
                ? uiText('Review prompt')
                : uiText('Review action'),
          disabled: busy || !connected,
          onPress: () => (frozen || response.kind === 'form' ? setEditing(true) : review()),
        },
        {
          label: uiText('Dismiss'),
          accessibilityLabel: uiText('Dismiss response action'),
          quiet: true,
          disabled: busy || !connected || frozen,
          onPress: dismiss,
        },
      ]
  return (
    <ActionNotice
      icon={response.kind === 'command' ? 'terminal' : response.kind === 'mcp' ? 'mcp' : 'reply'}
      title={current.title}
      detail={
        response.kind === 'prompt'
          ? uiText('This thread')
          : response.kind === 'form'
            ? uiText('Custom form')
            : response.kind === 'command'
              ? uiText('Command')
              : uiText('MCP · {value0} · {value1}', {
                  value0: response.server,
                  value1: response.tool,
                })
      }
      body={responseActionText(response)}
      note={
        !sent
          ? undefined
          : result?.status === 'running'
            ? uiText('Running…')
            : prompt
              ? uiText('Sent to this thread')
              : (result?.status ?? uiText('Accepted'))
      }
      error={editing ? undefined : error}
      actions={actions}
    >
      {sent && !!result?.output && (
        <Text selectable style={{ fontSize: 13, lineHeight: 18 }}>
          {result.output}
        </Text>
      )}
      {editing && current.state === 'prepared' && (
        <Sheet
          title={current.title}
          busy={busy}
          onClose={() => setEditing(false)}
          footer={
            <View style={{ gap: 8 }}>
              {!frozen && (response.kind !== 'form' || !!draft.actionId) && (
                <Action
                  label={uiText('Refresh review')}
                  secondary
                  disabled={busy || !connected}
                  onPress={() => review()}
                />
              )}
              <Action
                wide
                label={
                  busy
                    ? uiText('Sending…')
                    : frozen
                      ? uiText('Retry')
                      : prompt
                        ? uiText('Send to thread')
                        : uiText('Run action')
                }
                disabled={
                  busy || !connected || (!frozen && (!reviewed || (prompt && !draft.text.trim())))
                }
                onPress={send}
              />
            </View>
          }
        >
          <View style={{ gap: 16 }}>
            {response.kind === 'form' && (
              <>
                <Text style={styles.muted}>{response.description}</Text>
                {response.fields.map((field) =>
                  field.type === 'choice' ? (
                    <Choice
                      key={field.id}
                      label={field.label}
                      value={draft.values?.[field.id] ?? ''}
                      items={[
                        { id: '', name: uiText('Choose…') },
                        ...(field.options ?? []).map((option) => ({
                          id: option.value,
                          name: option.label,
                        })),
                      ]}
                      disabled={busy || frozen}
                      onChange={(value) => {
                        setField('values', { ...draft.values, [field.id]: value })
                        setField('stale', true)
                      }}
                    />
                  ) : (
                    <Field
                      key={field.id}
                      label={field.label + (field.required ? ' *' : '')}
                      value={draft.values?.[field.id] ?? ''}
                      multiline={field.type === 'multiline'}
                      maxLength={4000}
                      editable={!busy && !frozen}
                      onChangeText={(value) => {
                        setField('values', { ...draft.values, [field.id]: value })
                        setField('stale', true)
                      }}
                    />
                  ),
                )}
                {response.actions.map((item) => (
                  <Action
                    key={item.id}
                    label={uiText('Review {value0}', { value0: item.title })}
                    secondary
                    disabled={busy || frozen || !connected}
                    onPress={() => review(item.id)}
                  />
                ))}
              </>
            )}
            {operation && (
              <>
                <Text>
                  {prompt
                    ? uiText('Destination: this thread')
                    : uiText('Runs on this thread’s computer')}
                </Text>
                {!!current.responseReview?.directory && (
                  <Text selectable style={styles.muted}>
                    <InterfaceText values={{ value0: current.responseReview.directory }}>
                      {'Directory: {value0}'}
                    </InterfaceText>
                  </Text>
                )}
                <Text>{current.responseReview?.description}</Text>
                {prompt ? (
                  <Field
                    label={uiText('Prompt')}
                    multiline
                    value={draft.text}
                    editable={!busy && !frozen}
                    maxLength={20000}
                    onChangeText={(text) => setField('text', text)}
                  />
                ) : (
                  <Text selectable accessibilityLabel={uiText('Exact action')}>
                    {responseActionText(operation)}
                  </Text>
                )}
              </>
            )}
            {operation && !prompt && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Run executes this exact action once. Commands use a new terminal. MCP results stay on this card.'
                  }
                </InterfaceText>
              </Text>
            )}
            {frozen && (
              <Text>
                <InterfaceText>
                  {
                    'The request may have reached the computer. Retry checks the same receipt and will not run a direct action twice.'
                  }
                </InterfaceText>
              </Text>
            )}
            {!!draft.stale && (
              <Text>
                <InterfaceText>
                  {'Refresh the review before running. Your prompt stays.'}
                </InterfaceText>
              </Text>
            )}
            <DraftStorageNotice persistence={persistence} />
            {!!error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
          </View>
        </Sheet>
      )}
    </ActionNotice>
  )
}
