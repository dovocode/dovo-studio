import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useLayoutEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { File, Paths } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import {
  conversationPageSchema,
  createRuntimeClient,
  threadContextSnapshot,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { SafeModal } from '../../ui/layout/safe-modal'
import { Text } from '../../ui/content/text'
import { SearchField } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { IconButton } from '../../ui/controls/icon-button'
import { useTheme } from '../../ui/theme'
import { blockAccessibleNotificationInputs } from '../../notifications/visibility'
import type { AttachmentAsset } from './attachment-picker'

const selectMobilePickerRuntime = (runtime: Runtime) => ({
  profile: runtime.profile,
  activeId: runtime.activeId,
  connected: runtime.connected,
})

const selectMobilePickerTasks = (runtime: Runtime) => runtime.snapshot?.workspace.tasks

function ThreadContextModalList({
  taskId,
  query,
  disabled,
  onSelect,
}: {
  taskId: string
  query: string
  disabled: boolean
  onSelect: (task: Task) => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const tasks = useSelectedRuntime(runtimeProvider, selectMobilePickerTasks)
  const lowered = query.toLowerCase()
  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {(tasks ?? [])
        .filter(
          (task) =>
            task.id !== taskId && !task.example && task.title.toLowerCase().includes(lowered),
        )
        .map((task) => (
          <Pressable
            key={task.id}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => onSelect(task)}
            style={{ paddingVertical: 14 }}
          >
            <Text style={{ color: colors.text }}>{task.title || uiText('Untitled thread')}</Text>
          </Pressable>
        ))}
    </ScrollView>
  )
}

export function ThreadContextPicker({
  taskId,
  disabled,
  attachmentBusy = false,
  upload,
  open: controlledOpen,
  onOpenChange,
}: {
  taskId: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  disabled: boolean
  attachmentBusy?: boolean
  upload: (assets: AttachmentAsset[], signal: AbortSignal) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const { profile, activeId, connected } = useSelectedRuntime(
    runtimeProvider,
    selectMobilePickerRuntime,
  )
  const { colors } = useTheme()
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const setOpen = onOpenChange ?? setLocalOpen
  useLayoutEffect(() => {
    if (open) return blockAccessibleNotificationInputs()
  }, [open])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    if (open) setError('')
  }, [open])
  const operation = useRef<AbortController | null>(null)
  useLayoutEffect(
    () => () => {
      operation.current?.abort()
    },
    [activeId, profile?.connection, taskId, disabled],
  )
  const close = () => {
    operation.current?.abort()
    setOpen(false)
  }
  const attach = async (source: Task) => {
    if (!profile || !connected || operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError('')
    let file: File | undefined
    try {
      const client = createRuntimeClient(profile.connection)
      const transcript = await threadContextSnapshot(
        source,
        (before, signal) =>
          client.request('/api/tasks/history', { id: source.id, before }, conversationPageSchema, {
            method: 'POST',
            signal,
          }),
        controller.signal,
      )
      if (controller.signal.aborted) return
      file = new File(Paths.cache, `thread-context-${randomUUID()}.md`)
      await file.write(transcript.text)
      if (controller.signal.aborted) return
      await upload(
        [{ uri: file.uri, name: transcript.name, mimeType: 'text/markdown' }],
        controller.signal,
      )
      if (!controller.signal.aborted) setOpen(false)
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (file?.exists) file.delete()
      if (operation.current === controller) {
        operation.current = null
        setBusy(false)
      }
    }
  }
  return (
    <>
      {controlledOpen === undefined && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Attach thread context')}
          disabled={disabled || attachmentBusy || !connected}
          onPress={() => setOpen(true)}
          style={{
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled || attachmentBusy || !connected ? 0.5 : 1,
          }}
        >
          <Icon name="newChat" size={20} color={colors.muted} />
        </Pressable>
      )}
      <SafeModal visible={open} animationType="slide" onRequestClose={close}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={{ flex: 1, padding: 16, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text
                accessibilityRole="header"
                style={{
                  flex: 1,
                  minWidth: 0,
                  color: colors.text,
                  fontSize: 20,
                  fontWeight: '600',
                }}
              >
                <InterfaceText>{'Attach thread context'}</InterfaceText>
              </Text>
              <IconButton label={uiText('Close')} icon="close" variant="bordered" onPress={close} />
            </View>
            <Text style={{ color: colors.muted }}>
              <InterfaceText>
                {
                  'Attach a snapshot from this computer, up to 5 MB. Review it before sending; existing attachments are listed by name only.'
                }
              </InterfaceText>
            </Text>
            <SearchField
              label={uiText('Search threads')}
              value={query}
              onChangeText={setQuery}
              placeholder={uiText('Search threads')}
            />
            {error ? (
              <Text accessibilityRole="alert" style={{ color: colors.error }}>
                {error}
              </Text>
            ) : null}
            {open ? (
              <ThreadContextModalList
                taskId={taskId}
                query={query}
                disabled={busy || disabled || attachmentBusy || !connected}
                onSelect={(task) => void attach(task)}
              />
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </SafeModal>
    </>
  )
}
