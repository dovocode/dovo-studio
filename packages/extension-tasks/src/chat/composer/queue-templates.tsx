import { useMemo, useState, type ReactNode } from 'react'
import {
  extractTemplateVariables,
  queueTemplateSource,
  randomUUID,
  responses,
  substituteTemplateVariables,
  type Task,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { useQueueTemplates } from '@dovo/studio-core/queue-templates'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'

export { extractTemplateVariables, substituteTemplateVariables }

export function QueueTemplates({
  task,
  children,
  finalFocus,
}: {
  task: Task
  finalFocus?: () => HTMLElement | null
  children: (action?: { disabled: boolean; open: boolean; show: () => void }) => ReactNode
}) {
  const text = useInterfaceText()
  const { request, connected, queueTemplatesSupported, repository, taskQueue } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      request: store.request,
      connected: store.connected,
      queueTemplatesSupported: store.snapshot?.queueTemplatesSupported === true,
      repository: store.workspace.repositories.find((project) => project.id === task.repositoryId),
      taskQueue: store.workspace.tasks.find((item) => item.id === task.id)?.queue,
    }))
  const hasRepository = Boolean(repository)
  const templates = useQueueTemplates(task.id, task.repositoryId, request, request)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState('')
  const [variableInputs, setVariableInputs] = useState<Record<string, string>>({})
  const [stagingCustom, setStagingCustom] = useState(false)
  const [stageError, setStageError] = useState('')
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
        await request(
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
          ? { disabled: !connected, open: templates.open, show: templates.show }
          : undefined,
      )}
      {available && templates.open && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) templates.close()
          }}
        >
          <DialogContent
            className="flex max-h-[85dvh] flex-col overflow-hidden"
            finalFocus={finalFocus}
          >
            <DialogHeader className="shrink-0">
              <DialogTitle>{text('Queue templates')}</DialogTitle>
              <DialogDescription>
                {text('Add editable messages in order. The queue stays paused until you run it.')}
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
              {(templates.error || stageError) && (
                <p role="alert" className="text-destructive">
                  {stageError || templates.error}
                </p>
              )}
              {(templates.busy || stagingCustom) && <p role="status">{text('Working…')}</p>}
              {templates.templates === undefined && templates.error && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void templates.refresh()}
                >
                  {text('Retry')}
                </Button>
              )}
              {templates.templates?.length === 0 && (
                <p>{text('No queue templates for this project.')}</p>
              )}
              {!!templates.templates?.length && (
                <ChoicePicker
                  aria-label={text('Template')}
                  value={templates.selected?.id ?? ''}
                  onValueChange={(id) => {
                    setDeleting('')
                    setStageError('')
                    templates.select(id)
                  }}
                  disabled={disabled}
                >
                  {templates.templates.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </ChoicePicker>
              )}
              {templates.selected && (
                <>
                  {variables.length > 0 && (
                    <div className="space-y-2 rounded-md border border-border-hairline bg-surface-inset/50 p-2.5">
                      <p className="text-micro font-medium text-muted-foreground">
                        Template variables
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {variables.map((variable) => (
                          <label key={variable} className="space-y-1 text-xs">
                            <span className="font-mono text-micro text-muted-foreground">
                              {`{{${variable}}}`}
                            </span>
                            <Input
                              value={resolvedValues[variable] ?? ''}
                              placeholder={defaultValues[variable] || `Value for ${variable}`}
                              disabled={disabled}
                              className="h-7 text-xs"
                              onChange={(event) =>
                                setVariableInputs((prev) => ({
                                  ...prev,
                                  [variable]: event.target.value,
                                }))
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <ol className="list-decimal space-y-2 pl-6">
                    {previewSteps.map((step, index) => (
                      <li key={index} className="whitespace-pre-wrap break-words">
                        {step}
                      </li>
                    ))}
                  </ol>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" disabled={disabled} onClick={() => void handleStage()}>
                      {text('Add template to queue')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => {
                        if (confirmDelete) void templates.remove()
                        else if (templates.selected) setDeleting(templates.selected.id)
                      }}
                    >
                      {text(confirmDelete ? 'Confirm delete' : 'Delete template')}
                    </Button>
                    {confirmDelete && (
                      <Button type="button" variant="ghost" onClick={() => setDeleting('')}>
                        {text('Cancel')}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
            <form
              className="shrink-0 space-y-2 border-t pt-3"
              onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (source && name.trim() && !disabled)
                  void templates.save(name, source.fingerprint)
              }}
            >
              <label htmlFor={`queue-template-name-${task.id}`}>{text('Template name')}</label>
              <Input
                id={`queue-template-name-${task.id}`}
                value={name}
                maxLength={80}
                disabled={!source || disabled}
                onChange={(event) => setName(event.target.value)}
              />
              {!source && (
                <p className="text-sm text-muted-foreground">
                  {text('Queue plain-text messages to save a template.')}
                </p>
              )}
              <Button
                type="submit"
                variant="outline"
                disabled={!name.trim() || !source || disabled}
              >
                {text('Save queue as template')}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
