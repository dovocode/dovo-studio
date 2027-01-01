import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  extractTemplateVariables,
  queueTemplateSource,
  responses,
  substituteTemplateVariables,
  type Task,
} from '@dovo/protocol'
import { useQueueTemplates } from '@dovo/studio-core/queue-templates'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { randomUUID } from 'expo-crypto'
import { View } from 'react-native'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Action } from '../../ui/controls/action'
import type { MenuAction } from '../../ui/controls/action-menu'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

export function QueueTemplates({
  task,
  children,
}: {
  task: Task
  children: (action?: MenuAction) => ReactNode
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { queueTemplatesSupported, repository, taskQueue, connected, read, call } =
    useSelectedRuntime(runtimeProvider, (runtime: Runtime) => ({
      queueTemplatesSupported: runtime.snapshot?.queueTemplatesSupported === true,
      repository: runtime.snapshot?.workspace.repositories.find(
        (project) => project.id === task.repositoryId,
      ),
      taskQueue: runtime.snapshot?.workspace.tasks.find((item) => item.id === task.id)?.queue,
      connected: runtime.connected,
      read: runtime.read,
      call: runtime.call,
    }))
  const hasRepository = Boolean(repository)
  const templates = useQueueTemplates(task.id, task.repositoryId, read, call)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState('')
  const [variableInputs, setVariableInputs] = useState<Record<string, string>>({})
  const [stagingCustom, setStagingCustom] = useState(false)
  const [stageError, setStageError] = useState('')

  useEffect(() => {
    setName('')
    setDeleting('')
    setVariableInputs({})
    setStageError('')
  }, [task.repositoryId])

  const available =
    queueTemplatesSupported &&
    !task.archived &&
    !task.archivedAt &&
    !task.machineHandoff &&
    hasRepository
  const source = templates.open ? queueTemplateSource(taskQueue ?? []) : undefined
  const disabled = templates.busy || stagingCustom || !connected
  const confirmDelete = deleting === templates.selected?.id

  const variables = useMemo(
    () => extractTemplateVariables(templates.selected?.steps ?? []),
    [templates.selected],
  )
  const defaultValues = useMemo<Record<string, string>>(
    () => ({
      branch: task.checkoutBranch || repository?.branch || '',
      project: repository?.name || '',
      file: task.files?.[0]?.path || '',
      selection: '',
    }),
    [task.checkoutBranch, task.files, repository?.branch, repository?.name],
  )
  const resolvedValues = useMemo(() => {
    const next: Record<string, string> = {}
    for (const variable of variables) {
      next[variable] =
        variableInputs[variable] !== undefined
          ? variableInputs[variable]
          : (defaultValues[variable] ?? '')
    }
    return next
  }, [variables, variableInputs, defaultValues])
  const previewSteps = useMemo(
    () => substituteTemplateVariables(templates.selected?.steps ?? [], resolvedValues),
    [templates.selected, resolvedValues],
  )
  const hasSubstitutedChanges = useMemo(
    () =>
      Boolean(templates.selected) &&
      previewSteps.some((step, idx) => step !== templates.selected?.steps[idx]),
    [templates.selected, previewSteps],
  )

  const handleStage = async () => {
    if (!templates.selected || disabled) return
    setStageError('')
    if (!hasSubstitutedChanges) {
      await templates.stage()
      return
    }
    setStagingCustom(true)
    try {
      for (const step of previewSteps) {
        await call(
          '/api/tasks/message',
          { id: task.id, messageId: randomUUID(), text: step, mode: 'queue' },
          responses.ok,
        )
      }
      templates.close()
    } catch (cause) {
      setStageError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setStagingCustom(false)
    }
  }

  return (
    <>
      {children(
        available
          ? {
              title: uiText('Queue templates'),
              label: uiText('Queue templates'),
              icon: 'checklist',
              disabled: !connected,
              onPress: templates.show,
            }
          : undefined,
      )}
      {available && templates.open && (
        <Sheet title={uiText('Queue templates')} onClose={templates.close}>
          <View style={{ gap: 10 }}>
            <Text style={styles.muted}>
              {uiText('Add editable messages in order. The queue stays paused until you run it.')}
            </Text>
            {(templates.error || stageError) && (
              <Text style={styles.error} accessibilityLiveRegion="polite">
                {stageError || templates.error}
              </Text>
            )}
            {(templates.busy || stagingCustom) && (
              <Text accessibilityLiveRegion="polite">{uiText('Working…')}</Text>
            )}
            {templates.templates === undefined && templates.error && (
              <Action
                secondary
                label={uiText('Retry')}
                disabled={disabled}
                onPress={() => void templates.refresh()}
              />
            )}
            {templates.templates?.length === 0 && (
              <Text>{uiText('No queue templates for this project.')}</Text>
            )}
            {!!templates.templates?.length && (
              <Choice
                label={uiText('Template')}
                items={templates.templates.map(({ id, name }) => ({ id, name }))}
                value={templates.selected?.id ?? ''}
                disabled={disabled}
                onChange={(id) => {
                  setDeleting('')
                  setStageError('')
                  templates.select(id)
                }}
              />
            )}
            {templates.selected && (
              <>
                {variables.length > 0 && (
                  <View
                    style={{
                      gap: 8,
                      padding: 10,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    }}
                  >
                    <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
                      {uiText('Template variables')}
                    </Text>
                    {variables.map((variable) => (
                      <Field
                        key={variable}
                        label={`{{${variable}}}`}
                        value={resolvedValues[variable] ?? ''}
                        placeholder={
                          defaultValues[variable] ||
                          uiText('Value for {value0}', { value0: variable })
                        }
                        editable={!disabled}
                        onChangeText={(value) =>
                          setVariableInputs((prev) => ({
                            ...prev,
                            [variable]: value,
                          }))
                        }
                      />
                    ))}
                  </View>
                )}
                {previewSteps.map((step, index) => (
                  <Text key={index}>
                    {index + 1}. {step}
                  </Text>
                ))}
                <Action
                  label={uiText('Add template to queue')}
                  disabled={disabled}
                  onPress={() => void handleStage()}
                />
                <Action
                  secondary
                  destructive
                  label={uiText(confirmDelete ? 'Confirm delete' : 'Delete template')}
                  disabled={disabled}
                  onPress={() => {
                    if (confirmDelete) void templates.remove()
                    else if (templates.selected) setDeleting(templates.selected.id)
                  }}
                />
                {confirmDelete && (
                  <Action secondary label={uiText('Cancel')} onPress={() => setDeleting('')} />
                )}
              </>
            )}
            <Field
              label={uiText('Template name')}
              value={name}
              onChangeText={setName}
              maxLength={80}
              editable={!!source && !disabled}
            />
            {!source && (
              <Text style={styles.muted}>
                {uiText('Queue plain-text messages to save a template.')}
              </Text>
            )}
            <Action
              secondary
              label={uiText('Save queue as template')}
              disabled={!name.trim() || !source || disabled}
              onPress={() => {
                if (source) void templates.save(name, source.fingerprint)
              }}
            />
          </View>
        </Sheet>
      )}
    </>
  )
}
