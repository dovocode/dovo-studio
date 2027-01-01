import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runClientEffect } from '@dovo/client-runtime'
import { designTokens } from '@dovo/design'
import { MAX_ATTACHMENT_BYTES, isImageAttachment, threadStartResultSchema } from '@dovo/protocol'
import { randomUUID } from 'expo-crypto'
import { File } from 'expo-file-system'
import { Effect } from 'effect'
import { useEffect, useMemo, useRef } from 'react'
import { Image, Pressable, TextInput, useWindowDimensions, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { CreationTarget } from '../../runtime/connection/creation-target'
import { useRuntime, useRuntimeRef } from '../../runtime/connection/provider'
import { useApplicationState } from '../../runtime/state/application-state'
import { mobileWorkflow, nativeEffect } from '../../runtime/state/native-effect'
import { shareMessageId, type ShareEdit } from '../../shell/shared-inbox'
import { sharedTextLimit } from '../../shell/shared-message'
import type { ShortcutInput } from '../../shell/shortcuts'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { SearchField } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { optimizeAttachmentImage } from '../composer/optimize-attachment-image'
import { NewTask } from './new-task'
import {
  defaultShareThread,
  resolveShareThreadSubmit,
  selectShareThreads,
  type OpenThreadRef,
  type ShareSubmitIntent,
} from './share-to-thread'

export function ShareInboxSheet({
  initial,
  preferredThread,
  saveShare,
  onDone,
  onCancel,
  onRetryShare,
}: {
  initial: ShortcutInput
  saveShare: (id: string, edit: ShareEdit) => Promise<void>
  preferredThread: OpenThreadRef | null
  onDone: (runtimeId: string, taskId: string) => void
  onCancel: () => void
  onRetryShare: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { height: windowHeight } = useWindowDimensions()
  const noteMaxHeight = Math.max(88, Math.min(160, Math.round(windowHeight * 0.22)))
  const runtime = useRuntime()
  const runtimeRef = useRuntimeRef()

  const targetThreadId =
    initial.destination?.kind === 'existing' ? initial.destination.threadId : initial.targetThreadId
  const targetRuntimeId = initial.destination?.runtimeId ?? initial.targetRuntimeId
  const effectivePreferredThread = useMemo<OpenThreadRef | null>(
    () =>
      targetThreadId && targetRuntimeId
        ? { runtimeId: targetRuntimeId, taskId: targetThreadId }
        : preferredThread,
    [targetThreadId, targetRuntimeId, preferredThread],
  )
  const allCandidates = useMemo(
    () => selectShareThreads(runtime.overviews, effectivePreferredThread, ''),
    [runtime.overviews, effectivePreferredThread],
  )
  const [destination, setDestination] = useApplicationState<'existing' | 'new'>(
    () =>
      initial.destination?.kind ??
      (targetThreadId || allCandidates.length > 0 ? 'existing' : 'new'),
  )
  const [creating, setCreating] = useApplicationState(false)
  const [query, setQuery] = useApplicationState('')
  const [note, setNote] = useApplicationState(initial.text)
  const defaultKey =
    defaultShareThread(allCandidates, {
      threadId: targetThreadId,
      runtimeId: targetRuntimeId,
    })?.key ?? ''
  const [selectedKey, setSelectedKey] = useApplicationState(defaultKey)
  // A share can open Dovo before its computers connect. Keep the first match after that, because
  // new activity reorders the list while the user reads it.
  useEffect(() => {
    if (!selectedKey && defaultKey) setSelectedKey(defaultKey)
  }, [selectedKey, defaultKey, setSelectedKey])
  const [busyIntent, setBusyIntent] = useApplicationState<ShareSubmitIntent | null>(null)
  const [error, setError] = useApplicationState('')

  // Stable IDs per attempt so retrying after a transient failure never duplicates attachments or messages.
  const uploadedAttachmentIds = useRef(new Map<string, string>())
  const submitting = useRef(false)

  const candidates = useMemo(
    () => selectShareThreads(runtime.overviews, effectivePreferredThread, query),
    [runtime.overviews, effectivePreferredThread, query],
  )

  const selected = allCandidates.find((item) => item.key === selectedKey) ?? null

  const selectedVisible =
    !!selected && candidates.slice(0, 25).some((item) => item.key === selected.key)
  const files = initial.files ?? []
  const tooLong = note.length > sharedTextLimit
  const blocked = tooLong || (!!initial.shareError && (!initial.shareOverflow || !initial.text))
  const canSubmit = selectedVisible && !blocked && !busyIntent
  const trimmedNote = note.trim()
  const hasPayload = trimmedNote.length > 0 || files.length > 0
  const submitPlan = selected ? resolveShareThreadSubmit(selected.task, selected.snapshot) : null
  const connectedWorkspace = (runtimeId: string) => {
    const current = runtimeRef.current.overviews.find((entry) => entry.profile.id === runtimeId)
    if (!current?.connected || !current.snapshot) throw new Error(uiText('Computer offline'))
    return current.snapshot.workspace
  }

  if (creating) {
    return (
      <CreationTarget
        alwaysChoose
        initialRuntimeId={
          initial.destination?.kind === 'new' ? initial.destination.runtimeId : undefined
        }
        title={uiText('New thread from share')}
        onClose={() => setCreating(false)}
      >
        {(runtimeId) => (
          <View style={{ gap: 8 }}>
            <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
              <Action
                label={uiText('Send to existing thread instead')}
                variant="outline"
                compact
                onPress={() => {
                  setCreating(false)
                  setDestination('existing')
                }}
              />
            </View>
            <NewTask
              initial={{ ...initial, text: note, shareError: undefined }}
              beforeCreate={async (repositoryId) => {
                await saveShare(initial.id, {
                  text: note,
                  repositoryId,
                  destination: { kind: 'new', runtimeId },
                })
                if (
                  !connectedWorkspace(runtimeId).repositories.some(
                    (repo) => repo.id === repositoryId,
                  )
                ) {
                  throw new Error(uiText('Choose an available project before opening the chat.'))
                }
              }}
              onRetryShare={onRetryShare}
              onCreated={(id) => onDone(runtimeId, id)}
              onCancel={() => setCreating(false)}
            />
          </View>
        )}
      </CreationTarget>
    )
  }

  const submitToThread = (intent: ShareSubmitIntent) => {
    if (!selected || !submitPlan || !canSubmit || submitting.current) return
    if (intent === 'queue' ? !submitPlan.canQueue : !submitPlan.canSend) return
    if (!hasPayload) {
      setError(uiText('Add a message or shared attachment before sending.'))
      return
    }
    submitting.current = true
    setBusyIntent(intent)
    setError('')

    const retryId = shareMessageId(initial, selected, intent, note)
    const messageId = retryId ?? randomUUID()
    const uploadIds = files.map(
      (_, index) => (retryId && initial.shareAttempt?.uploadIds?.[index]) || randomUUID(),
    )
    const { action, request, runId } = submitPlan.buildRequest(intent)
    const temporaryFiles: File[] = []
    const ensureAvailable = () => {
      if (
        !connectedWorkspace(selected.runtimeId).tasks.some(
          (task) => task.id === selected.taskId && !task.archived && !task.archivedAt,
        )
      ) {
        throw new Error(
          uiText(
            'The thread you chose is not available yet. Wait for its computer to connect, or choose another thread.',
          ),
        )
      }
    }

    void runClientEffect(
      mobileWorkflow(function* () {
        yield* nativeEffect(() =>
          saveShare(initial.id, {
            text: note,
            destination: {
              kind: 'existing',
              threadId: selected.taskId,
              runtimeId: selected.runtimeId,
            },
            shareAttempt: { intent, messageId, ...(uploadIds.length ? { uploadIds } : {}) },
          }),
        )
        const attachmentIds: string[] = []
        for (const [index, sharedFile] of files.entries()) {
          const uploadId = uploadIds[index]
          const existingId = uploadedAttachmentIds.current.get(uploadId)
          if (existingId) {
            attachmentIds.push(existingId)
            continue
          }
          const isImage = isImageAttachment({
            id: sharedFile.id,
            name: sharedFile.name,
            mime: sharedFile.mimeType ?? '',
            size: 0,
          })
          const prepared = isImage
            ? yield* nativeEffect(() =>
                optimizeAttachmentImage({
                  uri: sharedFile.uri,
                  name: sharedFile.name,
                  mimeType: sharedFile.mimeType,
                }),
              )
            : {
                uri: sharedFile.uri,
                name: sharedFile.name,
                mimeType: sharedFile.mimeType,
              }
          const file = new File(prepared.uri)
          if (prepared.uri !== sharedFile.uri) temporaryFiles.push(file)
          if (file.size > MAX_ATTACHMENT_BYTES) {
            throw new Error(uiText('{value0} is larger than 5 MB.', { value0: prepared.name }))
          }
          const data = yield* nativeEffect(() => file.base64())
          ensureAvailable()
          const uploaded = yield* runtime.requestAttachmentEffect(
            selected.profile,
            {
              taskId: selected.taskId,
              detached: true,
              id: uploadId,
              name: prepared.name,
              data,
            },
            false,
          )
          uploadedAttachmentIds.current.set(uploadId, uploaded.attachment.id)
          attachmentIds.push(uploaded.attachment.id)
        }

        const basePayload = {
          id: selected.taskId,
          messageId,
          text: trimmedNote,
          attachmentIds,
        }

        const sendWithRequest = (encoded: typeof request) => {
          ensureAvailable()
          if (encoded.endpoint === '/api/tasks/steer') {
            return runtime.readRuntimeEffect(
              selected.profile,
              '/api/tasks/steer',
              { ...basePayload, runId },
              threadStartResultSchema,
            )
          }
          return runtime.readRuntimeEffect(
            selected.profile,
            '/api/tasks/message',
            {
              ...basePayload,
              ...(encoded.queueOnly ? { queueOnly: true } : {}),
              ...(encoded.sendNow ? { sendNow: true } : {}),
              ...(encoded.preserveQueuePause ? { preserveQueuePause: true } : {}),
            },
            threadStartResultSchema,
          )
        }

        yield* sendWithRequest(request).pipe(
          Effect.catchIf(
            (cause) => Boolean(submitPlan.resolveFallback(action, cause)),
            (cause) => {
              const fallback = submitPlan.resolveFallback(action, cause)!
              return sendWithRequest(fallback)
            },
          ),
        )

        yield* runtime.refreshRuntimeEffect(selected.profile).pipe(Effect.catch(() => Effect.void))
        onDone(selected.runtimeId, selected.taskId)
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            for (const temp of temporaryFiles) {
              try {
                if (temp.exists) temp.delete()
              } catch {
                // Best-effort temp cleanup.
              }
            }
          }),
        ),
        Effect.catch((cause) =>
          Effect.sync(() => {
            submitting.current = false
            setBusyIntent(null)
            setError(cause instanceof Error ? cause.message : String(cause))
          }),
        ),
      ),
    )
  }

  const footer = (
    <View style={{ gap: 8 }}>
      {destination === 'new' ? (
        <Action
          wide
          label={uiText('Continue')}
          disabled={
            blocked ||
            !hasPayload ||
            !runtime.overviews.some((entry) => entry.connected && entry.snapshot)
          }
          onPress={() => setCreating(true)}
        />
      ) : (
        selected &&
        submitPlan && (
          <>
            <Text style={styles.text}>{[selected.title, selected.computerName].join(' · ')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {submitPlan.primaryIntent === 'queue' && submitPlan.canQueue ? (
                <>
                  <View style={{ flex: 1 }}>
                    <Action
                      wide
                      label={
                        busyIntent === 'queue' ? uiText('Queueing…') : uiText('Queue on thread')
                      }
                      disabled={!hasPayload || !canSubmit}
                      onPress={() => submitToThread('queue')}
                    />
                  </View>
                  {submitPlan.canSend && (
                    <Action
                      variant="outline"
                      label={
                        busyIntent === 'send' ? uiText('Sending…') : uiText(submitPlan.sendLabel)
                      }
                      disabled={!hasPayload || !canSubmit}
                      onPress={() => submitToThread('send')}
                    />
                  )}
                </>
              ) : (
                <>
                  {submitPlan.canSend && (
                    <View style={{ flex: 1 }}>
                      <Action
                        wide
                        label={
                          busyIntent === 'send'
                            ? uiText('Sending…')
                            : uiText(
                                submitPlan.sendLabel === 'Send'
                                  ? 'Send to thread'
                                  : submitPlan.sendLabel,
                              )
                        }
                        disabled={!hasPayload || !canSubmit}
                        onPress={() => submitToThread('send')}
                      />
                    </View>
                  )}
                  {submitPlan.canQueue && (
                    <Action
                      variant="outline"
                      label={busyIntent === 'queue' ? uiText('Queueing…') : uiText('Queue')}
                      disabled={!hasPayload || !canSubmit}
                      onPress={() => submitToThread('queue')}
                    />
                  )}
                </>
              )}
            </View>
          </>
        )
      )}
    </View>
  )

  return (
    <Sheet
      title={uiText('Share to Dovo')}
      busy={Boolean(busyIntent)}
      onClose={onCancel}
      footer={footer}
    >
      {/* Destination toggle */}
      <View
        style={{
          flexDirection: 'row',
          backgroundColor: colors.surface,
          borderRadius: designTokens.radius.control,
          borderWidth: 1,
          borderColor: colors.border,
          padding: 3,
          gap: 4,
        }}
      >
        {(
          [
            { id: 'existing' as const, label: uiText('Existing thread') },
            { id: 'new' as const, label: uiText('New thread') },
          ] as const
        ).map((tab) => {
          const active = destination === tab.id
          return (
            <Pressable
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              disabled={Boolean(busyIntent)}
              onPress={() => setDestination(tab.id)}
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: designTokens.radius.control - 2,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? colors.selection : 'transparent',
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: active ? '600' : '500',
                  color: active ? colors.accent : colors.muted,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          )
        })}
      </View>

      {/* Shared files + editable text/link note */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: designTokens.radius.card,
          borderWidth: 1,
          borderColor: colors.border,
          padding: 12,
          gap: 10,
        }}
      >
        {files.length > 0 && (
          <ScrollView horizontal contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
            {files.map((file) => {
              const isImg = isImageAttachment({
                id: file.id,
                name: file.name,
                mime: file.mimeType ?? '',
                size: 0,
              })
              return isImg ? (
                <View
                  key={file.id}
                  style={{
                    width: 68,
                    height: 68,
                    borderRadius: 10,
                    overflow: 'hidden',
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                  }}
                >
                  <Image
                    accessible
                    source={{ uri: file.uri }}
                    accessibilityLabel={uiText('Shared image {value0}', { value0: file.name })}
                    style={{ width: '100%', height: '100%' }}
                    resizeMode="cover"
                  />
                </View>
              ) : (
                <View
                  key={file.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                    maxWidth: 200,
                  }}
                >
                  <Icon name="attach" size={14} color={colors.muted} />
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 13, color: colors.text, flexShrink: 1 }}
                  >
                    {file.name}
                  </Text>
                </View>
              )
            })}
          </ScrollView>
        )}

        <TextInput
          value={note}
          onChangeText={setNote}
          editable={!busyIntent}
          multiline
          accessibilityLabel={
            files.length > 0
              ? uiText('Add a note for the agent (optional)…')
              : uiText('Message or link to send…')
          }
          placeholder={
            files.length > 0
              ? uiText('Add a note for the agent (optional)…')
              : uiText('Message or link to send…')
          }
          placeholderTextColor={colors.muted}
          style={{
            minHeight: files.length > 0 ? 52 : 76,
            maxHeight: noteMaxHeight,
            color: colors.text,
            fontSize: 15,
            lineHeight: 20,
            textAlignVertical: 'top',
            padding: 0,
          }}
        />
      </View>

      {tooLong && (
        <Text accessibilityRole="alert" style={styles.error}>
          {uiText('Shared text is too long. Share up to 12,000 characters.')}
        </Text>
      )}
      {!!initial.shareError && (!initial.shareOverflow || !initial.text) && (
        <Text style={styles.error}>{initial.shareError}</Text>
      )}
      {!!initial.shareError && initial.shareRetryable !== false && (
        <Action label={uiText('Retry shared files')} secondary onPress={onRetryShare} />
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}

      {destination === 'existing' && (
        <>
          {!!(targetThreadId || selectedKey) && !selected && (
            <Text accessibilityRole="alert" style={styles.muted}>
              {uiText(
                'The thread you chose is not available yet. Wait for its computer to connect, or choose another thread.',
              )}
            </Text>
          )}
          {/* Thread search & picker */}
          <SearchField
            label={uiText('Search threads')}
            value={query}
            onChangeText={setQuery}
            placeholder={uiText('Filter by thread, project, or computer')}
          />

          {candidates.length === 0 ? (
            <View style={{ gap: 10, paddingVertical: 8 }}>
              <Text style={styles.muted}>
                {allCandidates.length === 0
                  ? uiText('No active threads found on connected computers.')
                  : uiText('No threads match your search.')}
              </Text>
              <Action
                disabled={Boolean(busyIntent)}
                label={uiText('Create new thread instead')}
                variant="outline"
                onPress={() => setDestination('new')}
              />
            </View>
          ) : (
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: designTokens.radius.card,
                borderWidth: 1,
                borderColor: colors.border,
                overflow: 'hidden',
              }}
            >
              {candidates.slice(0, 25).map((item, idx) => {
                const isSelected = selected?.key === item.key
                const statusText = item.running
                  ? item.queueCount > 0
                    ? uiText('Working · {value0} queued', { value0: item.queueCount })
                    : uiText('Working')
                  : item.queueCount > 0
                    ? item.queuePaused
                      ? uiText('{value0} queued (paused)', { value0: item.queueCount })
                      : uiText('{value0} queued', { value0: item.queueCount })
                    : item.isPreferred
                      ? uiText('Current thread')
                      : ''
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                    disabled={Boolean(busyIntent)}
                    onPress={() => {
                      setSelectedKey(item.key)
                      setError('')
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 14,
                      paddingVertical: 11,
                      backgroundColor: isSelected ? colors.selection : 'transparent',
                      borderBottomWidth: idx < Math.min(candidates.length, 25) - 1 ? 1 : 0,
                      borderBottomColor: colors.border,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 14,
                          fontWeight: isSelected ? '600' : '500',
                          color: isSelected ? colors.accent : colors.text,
                        }}
                      >
                        {item.title}
                      </Text>
                      <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
                        {[item.projectName, item.computerName, statusText]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                    {isSelected && <Icon name="check" size={16} color={colors.accent} />}
                  </Pressable>
                )
              })}
            </View>
          )}
        </>
      )}
    </Sheet>
  )
}
