import { InterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { runClientEffect } from '@dovo/client-runtime'
import { Schema } from 'effect'
import {
  botCreateSchema,
  botTemplateTextLimit,
  fillFromBotTemplate,
  botResultSchema,
  decode,
  mutableStruct,
  resolveTaskDefaults,
  runtimeComputerName,
  runtimeReachability,
  RuntimeRequestError,
  sameRuntimeConnection,
  type BotCreate,
  type RuntimeConnection,
  type RuntimeOverview,
} from '@dovo/protocol'
import { RuntimeScope, useRuntime, type Runtime } from '../runtime/connection/provider'
import { createDetailDrafts, deviceDraftKey, useDetailDraft } from '../runtime/state/detail-drafts'
import { detailDraftStorage } from '../runtime/state/detail-draft-storage'
import { DraftStorageNotice } from '../ui/content/draft-storage-notice'
import { Sheet } from '../ui/layout/sheet'
import { Action } from '../ui/controls/action'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { useAction } from '../ui/controls/use-action'
import { useTheme } from '../ui/theme'
import { Field } from '../ui/controls/field'
import { BotFields } from './bot-fields'
import { MobileBotTemplateGallery } from './bot-template-gallery'

/** A request that may have reached its runtime. Body, computer and pairing stay frozen. */
type PendingCreate = { runtimeId: string; connection: RuntimeConnection; input: BotCreate }
/** The text belongs to the user, not to a computer. A host change keeps it intact. */
type CreateDraft = {
  name: string
  role: string
  responsibilities: string
  firstTask: string
  templateId?: string
  runtimeId?: string
  pending?: PendingCreate
}
// The text stays on the device after the app restarts. The pending request holds a pairing and
// a send receipt, so it stays in memory only.
const drafts = createDetailDrafts<CreateDraft>({
  isClean: (draft) =>
    !draft.pending && !draft.name && !draft.role && !draft.responsibilities && !draft.firstTask,
  persist: {
    name: 'bot-create',
    schema: mutableStruct({
      name: Schema.String,
      role: Schema.String,
      responsibilities: Schema.String,
      firstTask: Schema.String,
      runtimeId: Schema.optional(Schema.String),
    }),
    storage: detailDraftStorage,
  },
})
const draftKey = deviceDraftKey('new-bot')
const emptyDraft = (): CreateDraft => ({ name: '', role: '', responsibilities: '', firstTask: '' })

type BotText = Pick<CreateDraft, 'name' | 'role' | 'responsibilities'>
/** Optional examples. A starter fills only empty fields and never replaces typed text. */
const starters: { label: string; text: BotText }[] = [
  {
    label: 'Release',
    text: {
      name: 'Release assistant',
      role: 'Keep releases ready to ship.',
      responsibilities:
        'Investigate failed checks.\nPrepare release notes.\nAsk before publishing.',
    },
  },
  {
    label: 'Research',
    text: {
      name: 'Research assistant',
      role: 'Find clear answers to open questions.',
      responsibilities:
        'Collect sources for each question.\nCompare options and their trade-offs.\nSay what is still uncertain.',
    },
  },
  {
    label: 'Daily brief',
    text: {
      name: 'Daily brief',
      role: 'Show what needs attention each day.',
      responsibilities:
        'Review open work and recent changes.\nList blockers and decisions that are due.\nKeep each brief short.',
    },
  },
]
const textFields = ['name', 'role', 'responsibilities'] as const

/** `offline` is neutral. `action` means the user must update or refresh this computer. */
type HostStatus = {
  ready: boolean
  tone: 'ready' | 'offline' | 'action'
  label: string
  detail: string
}
function hostStatus(entry: RuntimeOverview): HostStatus {
  if (runtimeReachability(entry) === 'offline')
    return {
      ready: false,
      tone: 'offline',
      label: 'Offline',
      detail: 'Reconnect this computer to create a Bot.',
    }
  if (!entry.connected || !entry.snapshot)
    return {
      ready: false,
      tone: 'offline',
      label: 'Connecting',
      detail: 'Wait for this computer to finish syncing.',
    }
  if (!entry.snapshot.botsSupported)
    return {
      ready: false,
      tone: 'action',
      label: 'Update required',
      detail: 'Update this runtime to create Bots.',
    }
  if (!entry.snapshot.workspace.repositories.some((repository) => repository.kind === 'scratch'))
    return {
      ready: false,
      tone: 'action',
      label: 'Not ready',
      detail: 'This computer cannot safely start a Bot. Refresh its runtime and try again.',
    }
  return { ready: true, tone: 'ready', label: 'Online', detail: '' }
}

/** Whether a frozen request can be sent again without risking a second Bot. */
function pendingStatus(
  pending: PendingCreate,
  entry: RuntimeOverview | undefined,
  name: string,
  uiText: ReturnType<typeof useInterfaceText>,
) {
  if (!entry)
    return {
      retry: false,
      message: uiText(
        '{value0} was removed. The earlier request may already have created this Bot.',
        { value0: name },
      ),
    }
  // The request stays bound to its exact pairing. A replacement pairing never inherits it.
  if (!sameRuntimeConnection(pending.connection, entry.profile.connection))
    return {
      retry: false,
      message: uiText(
        '{value0} was paired again, so Dovo will not resend the earlier request. It may already have created this Bot. Check the Bots on {value0} first.',
        { value0: name },
      ),
    }
  if (!entry.connected || !entry.snapshot)
    return {
      retry: false,
      message: uiText('Reconnect {value0} to retry. Your request is kept.', { value0: name }),
    }
  if (!entry.snapshot.botsSupported)
    return {
      retry: false,
      message: uiText('Update {value0} to retry. Your request is kept.', { value0: name }),
    }
  return {
    retry: true,
    message: uiText(
      'Retry sends the original request to {value0}. This prevents a duplicate Bot.',
      { value0: name },
    ),
  }
}

/** Only an unset destination gets a default: the active computer when ready, else the first ready one. */
function defaultHost(runtime: Runtime) {
  const ready = runtime.overviews.filter((entry) => hostStatus(entry).ready)
  return (ready.find((entry) => entry.profile.id === runtime.activeId) ?? ready[0])?.profile.id
}

/** A reply belongs to the draft only while it still holds this exact request and pairing. */
function holds(current: CreateDraft | undefined, request: PendingCreate) {
  const pending = current?.pending
  return (
    !!pending &&
    pending.input.requestId === request.input.requestId &&
    pending.runtimeId === request.runtimeId &&
    sameRuntimeConnection(pending.connection, request.connection)
  )
}

export function CreateBot({
  onClose,
  onCreated,
}: {
  onClose: () => void
  /** `runtimeId` is the computer that received the request, not the current selection. */
  onCreated: (id: string, runtimeId: string) => void
}) {
  const uiText = useInterfaceText()

  const runtime = useRuntime()
  const { colors, styles } = useTheme()
  const { draft, setField, initializeField, clear, persistence } = useDetailDraft(
    drafts,
    draftKey,
    emptyDraft,
  )
  const { busy, error, act } = useAction()
  const [choosing, setChoosing] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [usingTemplate, setUsingTemplate] = useState(false)
  const [template, setTemplate] = useState('')
  const [templateError, setTemplateError] = useState('')
  const mounted = useRef(true)
  const overviews = useRef(runtime.overviews)
  overviews.current = runtime.overviews
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const pending = draft.pending
  const fallback = defaultHost(runtime)
  // Fix the default once, so a later status change never moves the Bot to another computer. A
  // default is not an edit, so a saved draft that loads after it keeps its text and computer.
  useEffect(() => {
    if (!draft.runtimeId && !draft.pending && fallback) initializeField('runtimeId', fallback)
  }, [draft.runtimeId, draft.pending, fallback, initializeField])
  const targetId = pending?.runtimeId ?? draft.runtimeId ?? fallback
  const target = runtime.overviews.find((entry) => entry.profile.id === targetId)
  const targetName = target ? runtimeComputerName(target) : 'This computer'
  const status = target ? hostStatus(target) : undefined
  const frozen = pending ? pendingStatus(pending, target, targetName, uiText) : undefined
  useEffect(() => {
    if (!pending) setDiscarding(false)
  }, [pending])
  const blocked = frozen
    ? frozen.message
    : !target
      ? targetId
        ? uiText('The selected computer is no longer paired. Choose another computer.')
        : runtime.overviews.length
          ? uiText('No paired computer is ready. Choose a computer when one is online.')
          : uiText('Pair a computer to create a Bot.')
      : status?.ready
        ? undefined
        : status && uiText(status.detail)
  const canCreate =
    !busy &&
    !!target &&
    !!draft.name.trim() &&
    !!draft.role.trim() &&
    (frozen ? frozen.retry : !!status?.ready)

  const submit = (host: Runtime) =>
    act(async () => {
      const current = drafts.read(draftKey) ?? draft
      const profile = host.profile
      if (!profile || !current.name.trim() || !current.role.trim()) return
      let request = current.pending
      if (request) {
        // Retry only on the exact pairing that may have received the first attempt.
        if (
          request.runtimeId !== profile.id ||
          !sameRuntimeConnection(request.connection, profile.connection)
        )
          throw Error('This computer was paired again. Dovo will not resend the earlier request.')
      } else {
        const repository = host.snapshot?.workspace.repositories.find(
          (item) => item.kind === 'scratch',
        )
        if (!host.snapshot?.botsSupported || !repository)
          throw Error('This computer cannot safely start a Bot. Refresh its runtime and try again.')
        // Fresh IDs and this host's own defaults. Nothing carries over from another computer.
        request = {
          runtimeId: profile.id,
          connection: profile.connection,
          input: decode(botCreateSchema, {
            requestId: randomUUID(),
            createTask: {
              ...resolveTaskDefaults(host.snapshot.defaults, undefined),
              id: randomUUID(),
              title: current.name.trim(),
              repositoryId: repository.id,
              execution: 'main',
              worktreeFromOrigin: false,
              setupCommand: undefined,
              submodules: undefined,
              agentId: '',
              status: 'draft',
              createdAt: new Date().toISOString(),
              messages: [],
              files: [],
              draft: current.firstTask,
              example: false,
            },
            role: current.role.trim(),
            responsibilities: current.responsibilities,
            ...(current.templateId && host.snapshot?.botTemplatesV2Supported
              ? { templateId: current.templateId }
              : {}),
          }),
        }
      }
      const sent = request
      setField('pending', sent)
      const owns = () => holds(drafts.read(draftKey), sent)
      try {
        const result = await runClientEffect(
          host.callEffect('/api/bots/create', sent.input, botResultSchema),
        )
        await host.refresh()
        // A late reply must not close or redirect a draft that has moved on.
        if (!owns()) return
        // Without the open sheet, the current pairing cannot be checked. Keep the frozen
        // request: a retry on the same pairing replays this request ID and returns the same Bot.
        if (!mounted.current) return
        const receiver = overviews.current.find((entry) => entry.profile.id === sent.runtimeId)
        if (!receiver || !sameRuntimeConnection(receiver.profile.connection, sent.connection))
          throw Error(
            'The Bot was created, but its computer was paired again or removed. Dovo kept your text. Open the Bot from that computer’s Bots.',
          )
        clear()
        onCreated(result.id, sent.runtimeId)
      } catch (failure) {
        if (failure instanceof RuntimeRequestError && failure.mutationRejected === true && owns())
          setField('pending', undefined)
        throw failure
      }
    })

  return (
    <Sheet
      title={uiText('New Bot')}
      busy={busy}
      onClose={onClose}
      footer={
        <View style={{ gap: 8 }}>
          <DraftStorageNotice persistence={persistence} />
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          {!!blocked && !discarding && (
            <Text accessibilityRole={frozen ? undefined : 'alert'} style={styles.muted}>
              {blocked}
            </Text>
          )}
          {pending && !frozen?.retry && !discarding && (
            <Action
              destructive
              label={uiText('Discard earlier request')}
              secondary
              disabled={busy}
              onPress={() => setDiscarding(true)}
            />
          )}
          {pending && !frozen?.retry && discarding && (
            <View
              accessibilityRole="alert"
              style={[styles.card, { gap: 10, borderColor: colors.warning }]}
            >
              <Text style={styles.text}>
                {uiText(
                  'The earlier request may already have created this Bot on {value0}. Check its Bots first. A new request can make a second Bot.',
                  { value0: targetName },
                )}
              </Text>
              <Action
                label={uiText('Keep earlier request')}
                secondary
                disabled={busy}
                onPress={() => setDiscarding(false)}
              />
              <Action
                destructive
                label={uiText('Discard and allow a new request')}
                secondary
                disabled={busy}
                onPress={() => setField('pending', undefined)}
              />
            </View>
          )}
          {target ? (
            <RuntimeScope runtimeId={target.profile.id}>
              <CreateButton retry={!!pending} disabled={!canCreate} onPress={submit} />
            </RuntimeScope>
          ) : (
            <Action
              label={pending ? uiText('Retry Create Bot') : uiText('Create Bot')}
              wide
              disabled
              onPress={() => undefined}
            />
          )}
          <Text style={[styles.muted, { textAlign: 'center' }]}>
            <InterfaceText>
              {'You can change the model and tool permissions in Bot settings later.'}
            </InterfaceText>
          </Text>
        </View>
      }
    >
      <View style={{ gap: 20 }}>
        <View style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={styles.largeTitle}>
            <InterfaceText>{'Create your Bot'}</InterfaceText>
          </Text>
          <Text style={[styles.text, { color: colors.muted }]}>
            <InterfaceText>
              {'Start with one useful task. Review the result before adding routines.'}
            </InterfaceText>
          </Text>
        </View>
        <RunsOn
          overviews={runtime.overviews}
          selected={target}
          locked={!!pending}
          disabled={busy}
          open={choosing && !pending}
          onToggle={() => setChoosing(!choosing)}
          onSelect={(id) => {
            setField('runtimeId', id)
            setChoosing(false)
          }}
        />
        <View style={{ gap: 8 }}>
          <Field
            label={uiText('First task · optional')}
            multiline
            value={draft.firstTask}
            onChangeText={(value) => setField('firstTask', value)}
            editable={!busy && !pending}
            maxLength={120000}
          />
          <Text style={styles.muted}>
            {uiText(
              'Opens as a draft in your Bot. Review and send it when ready. Add a routine after you have a useful result.',
            )}
          </Text>
        </View>
        <Starters
          draft={draft}
          disabled={busy || !!pending}
          onFill={(text) => {
            for (const field of textFields)
              if (!draft[field].trim() && text[field]) setField(field, text[field])
          }}
          onSelectTemplateId={(id) => setField('templateId', id)}
        />
        <Action
          label={uiText('Use a Bot template')}
          secondary
          disabled={busy || !!pending}
          onPress={() => setUsingTemplate((shown) => !shown)}
        />
        {usingTemplate && (
          <View style={{ gap: 8 }}>
            <Field
              label={uiText('Bot template')}
              multiline
              maxLength={botTemplateTextLimit}
              value={template}
              editable={!busy && !pending}
              onChangeText={(text) => {
                setTemplate(text)
                setTemplateError('')
              }}
            />
            <Action
              label={uiText('Fill empty fields')}
              secondary
              disabled={busy || !!pending || !template.trim()}
              onPress={() => {
                try {
                  const result = fillFromBotTemplate(template, draft)
                  for (const key of textFields)
                    if (result[key] !== draft[key]) setField(key, result[key])
                  setTemplate('')
                  setTemplateError('')
                  setUsingTemplate(false)
                } catch {
                  setTemplateError(uiText('Paste a valid Dovo Bot template.'))
                }
              }}
            />
            {templateError && (
              <Text accessibilityRole="alert" style={styles.error}>
                {templateError}
              </Text>
            )}
          </View>
        )}
        <View style={[styles.card, { padding: 16, gap: 0 }]}>
          <BotFields
            {...draft}
            disabled={busy || !!pending}
            onName={(value) => setField('name', value)}
            onRole={(value) => setField('role', value)}
            onResponsibilities={(value) => setField('responsibilities', value)}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <Icon name="checkCircle" size={18} color={colors.success} />
          <Text style={[styles.muted, { flex: 1, fontSize: 15, lineHeight: 21 }]}>
            <InterfaceText>
              {
                'Each Bot gets one lasting conversation, private memory, routines and tools. Closing this sheet keeps your text.'
              }
            </InterfaceText>
          </Text>
        </View>
      </View>
    </Sheet>
  )
}

/** Optional starter roles. Shown only while at least one field is still empty. */
function Starters({
  draft,
  disabled,
  onFill,
  onSelectTemplateId,
}: {
  draft: BotText
  disabled: boolean
  onFill: (text: BotText) => void
  onSelectTemplateId?: (id: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  if (textFields.every((field) => draft[field].trim())) return null
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.muted}>
        <InterfaceText>{'Optional: start from a suggested role'}</InterfaceText>
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {starters.map((starter) => (
          <Pressable
            key={starter.label}
            accessibilityRole="button"
            accessibilityLabel={uiText('Use {value0} starter', { value0: uiText(starter.label) })}
            accessibilityHint={uiText('Fills only the empty fields.')}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => onFill(starter.text)}
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: 'center',
              paddingHorizontal: 16,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.surface,
              opacity: disabled ? 0.5 : 1,
              maxWidth: '100%',
            })}
          >
            <Text style={[styles.text, { fontSize: 15 }]}>{uiText(starter.label)}</Text>
          </Pressable>
        ))}
      </View>
      <MobileBotTemplateGallery
        onSelectTemplate={(template) => {
          onFill({
            name: template.name,
            role: template.role,
            responsibilities: template.responsibilities,
          })
          onSelectTemplateId?.(template.id)
        }}
        onSelectImportPlan={(plan) =>
          onFill({
            name: plan.suggestedName,
            role: plan.suggestedRole,
            responsibilities: plan.suggestedResponsibilities,
          })
        }
      />
    </View>
  )
}

/** Rendered inside the selected host's RuntimeScope, so the request uses that pairing. */
function CreateButton({
  retry,
  disabled,
  onPress,
}: {
  retry: boolean
  disabled: boolean
  onPress: (host: Runtime) => void
}) {
  const uiText = useInterfaceText()

  const host = useRuntime()
  return (
    <Action
      label={retry ? uiText('Retry Create Bot') : uiText('Create Bot')}
      wide
      disabled={disabled}
      onPress={() => onPress(host)}
    />
  )
}

function RunsOn({
  overviews,
  selected,
  locked,
  disabled,
  open,
  onToggle,
  onSelect,
}: {
  overviews: RuntimeOverview[]
  selected: RuntimeOverview | undefined
  locked: boolean
  disabled: boolean
  open: boolean
  onToggle: () => void
  onSelect: (runtimeId: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const name = selected ? runtimeComputerName(selected) : uiText('Choose a computer')
  const status = selected ? hostStatus(selected) : undefined
  return (
    <View style={[styles.card, { padding: 4, gap: 0 }]}>
      <Text style={[styles.muted, { paddingHorizontal: 12, paddingTop: 10, fontSize: 15 }]}>
        <InterfaceText>{'Runs on'}</InterfaceText>
      </Text>
      <Pressable
        testID="Runs on"
        accessibilityRole="button"
        accessibilityLabel={uiText('Runs on {value0}, {value1}{value2}', {
          value0: name,
          value1: status ? uiText(status.label) : uiText('Unavailable'),
          value2: locked ? '' : uiText('. Change computer'),
        })}
        accessibilityState={{ expanded: open, disabled: disabled || locked }}
        disabled={disabled || locked}
        onPress={onToggle}
        style={({ pressed }) => ({
          minHeight: 60,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 12,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.selection,
            flexShrink: 0,
          }}
        >
          <Icon
            name={runtimeIconName(selected?.snapshot?.runtimeIcon)}
            size={22}
            color={colors.text}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={[styles.text, { fontSize: 17, fontWeight: '700' }]}>{name}</Text>
          {status && <StatusLine status={status} />}
        </View>
        {!locked && (
          <View style={{ flexShrink: 0, transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <Icon name="down" size={20} color={colors.muted} />
          </View>
        )}
      </Pressable>
      {!locked && (
        <Text style={[styles.muted, { paddingHorizontal: 12, paddingBottom: 10 }]}>
          <InterfaceText>{'This computer hosts your Bot and runs its work.'}</InterfaceText>
        </Text>
      )}
      {locked && (
        <Text style={[styles.muted, { paddingHorizontal: 12, paddingBottom: 8 }]}>
          <InterfaceText>{'The computer stays fixed until this request finishes.'}</InterfaceText>
        </Text>
      )}
      {open && (
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={uiText('Choose a computer')}
          style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 }}
        >
          {overviews.map((entry) => {
            const entryStatus = hostStatus(entry)
            const entryName = runtimeComputerName(entry)
            const checked = entry.profile.id === selected?.profile.id
            return (
              <Pressable
                key={entry.profile.id}
                testID={`Run on ${entryName}`}
                accessibilityRole="radio"
                accessibilityLabel={`${entryName}, ${uiText(entryStatus.label)}`}
                accessibilityState={{ checked, disabled: disabled || !entryStatus.ready }}
                disabled={disabled || !entryStatus.ready}
                onPress={() => onSelect(entry.profile.id)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 12,
                  backgroundColor: pressed || checked ? colors.selection : 'transparent',
                })}
              >
                <Icon
                  name={runtimeIconName(entry.snapshot?.runtimeIcon)}
                  size={18}
                  color={colors.muted}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text
                    style={[styles.text, { color: entryStatus.ready ? colors.text : colors.muted }]}
                  >
                    {entryName}
                  </Text>
                  <StatusLine status={entryStatus} />
                </View>
                <View style={{ width: 24, flexShrink: 0, alignItems: 'center' }}>
                  {checked && <Icon name="check" size={18} color={colors.accent} />}
                </View>
              </Pressable>
            )
          })}
        </View>
      )}
    </View>
  )
}

function StatusLine({ status }: { status: HostStatus }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          flexShrink: 0,
          backgroundColor: { ready: colors.success, offline: colors.muted, action: colors.warning }[
            status.tone
          ],
        }}
      />
      <Text style={[styles.muted, { flexShrink: 1 }]}>{uiText(status.label)}</Text>
    </View>
  )
}
