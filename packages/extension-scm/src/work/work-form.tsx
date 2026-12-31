import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useVerifiedRead } from '../connections/verified-read'
import { integrationMutationError } from '../connections/mutation-error'
import { useWorkDraftText, clearWorkDraft } from './work-drafts'
import { useApplicationState } from '@dovo/studio-core/state'
import { decode, runtimeComputerName } from '@dovo/protocol'
import { issueEditInput, issueLabel } from '@dovo/studio-core'
import { useEffect, useId, useMemo, useRef } from 'react'
import { Schema } from 'effect'
import {
  useWorkspace,
  appendUniqueRows,
  RequestScope,
  forgeWorkOptionsSchema,
  forgeIssueCreateSchema,
  forgeIssueActionSchema,
  forgePipelineActionSchema,
  forgeDefinitionsSchema,
  forgeWorkResultSchema,
  type ForgeIssueDetail,
  type ForgeWorkOptions,
  type ForgeWorkResult,
} from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  Input,
  Textarea,
  FormField,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'

export function WorkForm({
  kind,
  available = true,
  repositoryId,
  jiraSourceId,
  issue: initialIssue,
  initialRef = '',
  initialDefinition,
  options,
  onClose,
  onDone,
}: {
  available?: boolean
  kind: 'create' | 'edit' | 'comment' | 'run' | 'transition'
  repositoryId?: string
  jiraSourceId?: string
  issue?: ForgeIssueDetail['issue']
  initialRef?: string
  initialDefinition?: string
  options: ForgeWorkOptions
  onClose: () => void
  onDone: (message: string, result?: ForgeWorkResult) => void
}) {
  const uiText = useInterfaceText()

  const refHelpId = useId()
  const inputsHelpId = useId()
  const {
    request,
    connected: online,
    activeRuntimeId,
    connection,
    workspace,
    runtimes,
    snapshot,
  } = useWorkspace()
  const connected = online && available
  const destination = initialIssue?.destination ?? options.destination
  const draftScope = [
    activeRuntimeId,
    connection?.address,
    kind,
    repositoryId,
    jiraSourceId,
    initialIssue?.id,
    destination,
    ...(kind === 'run' ? [initialDefinition, initialRef] : []),
    workspace.repositories.find((item) => item.id === repositoryId)?.forge,
    (() => {
      const source = workspace.jiraSources?.find((item) => item.id === jiraSourceId)
      return source ? [source.id, source.site, source.project] : undefined
    })(),
  ]
  const [{ draftKey, persistentComment }] = useApplicationState(() => {
    const persistentComment = kind === 'comment' && !!destination && !!initialIssue?.id
    return {
      draftKey: JSON.stringify(persistentComment ? draftScope : [...draftScope, connection]),
      persistentComment,
    }
  })
  const target = useMemo(
    () =>
      jiraSourceId
        ? {
            jiraSourceId,
          }
        : {
            repositoryId,
          },
    [jiraSourceId, repositoryId],
  )
  const readRequest = useVerifiedRead(target)
  const [expectedDestination] = useApplicationState(
    initialIssue?.destination ?? options.destination,
  )
  const [targetDescription] = useApplicationState(() => {
    const repository = workspace.repositories.find((item) => item.id === repositoryId)
    const source = workspace.jiraSources?.find((item) => item.id === jiraSourceId)
    const project = jiraSourceId
      ? source
        ? `${source.name || 'Jira'} · ${source.project}`
        : jiraSourceId
      : repository?.name || repositoryId || 'Unknown project'
    const remote = jiraSourceId
      ? source?.site
      : repository?.forge?.repository || repository?.gitIdentity
    const computer = runtimeComputerName(
      runtimes.find((item) => item.profile.id === activeRuntimeId) ?? { snapshot },
    )
    return `${project}${remote ? ` (${remote})` : ''} using ${computer}`
  })
  const [issue] = useApplicationState(initialIssue)
  const [title, setTitle] = useWorkDraftText(
    draftKey,
    'title',
    kind === 'edit' ? (issue?.title ?? '') : '',
  )
  const [body, setBody] = useWorkDraftText(
    draftKey,
    'body',
    kind === 'edit' ? (issue?.body ?? '') : '',
    persistentComment,
  )
  const [type, setType] = useWorkDraftText(
    draftKey,
    'type',
    options.issueTypes[0] ?? (options.provider === 'jira' ? 'Task' : 'Issue'),
  )
  const [state, setState] = useWorkDraftText(draftKey, 'state', issue?.state ?? '')
  const [assignees, setAssignees] = useWorkDraftText(
    draftKey,
    'assignees',
    issue?.assignees.join(', ') ?? '',
  )
  const [labels, setLabels] = useWorkDraftText(draftKey, 'labels', issue?.labels.join(', ') ?? '')
  const [definition, setDefinition] = useWorkDraftText(
      draftKey,
      'definition',
      initialDefinition ?? '',
    ),
    [ref, setRef] = useWorkDraftText(draftKey, 'ref', initialRef),
    [inputs, setInputs] = useWorkDraftText(draftKey, 'inputs', '{}')
  const [definitions, setDefinitions] = useApplicationState<
    Schema.Schema.Type<typeof forgeDefinitionsSchema> | undefined
  >(undefined)
  const [definitionsLoading, setDefinitionsLoading] = useApplicationState(kind === 'run')
  const [definitionsRevision, retryDefinitions] = useApplicationState(0)
  const definitionRequests = useRef(new RequestScope())
  const definitionPending = useRef(false)
  const [issueStates, setIssueStates] = useApplicationState(options.issueStates)
  useEffect(() => {
    if (kind !== 'edit' || options.provider !== 'azure-devops' || !issue) return
    let current = true
    void readRequest(
      '/api/scm/work/options',
      {
        ...target,
        type: issue.type,
        area: 'issues',
      },
      forgeWorkOptionsSchema,
    )
      .then((v) => {
        if (current) setIssueStates(v.issueStates)
      })
      .catch((e) => {
        if (current) setError(String(e))
      })
    return () => {
      current = false
    }
  }, [kind, options.provider, issue, target, readRequest])
  const [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false)
  const pending = useRef(false)
  useEffect(() => {
    if (kind !== 'run') return
    const current = definitionRequests.current.begin()
    definitionPending.current = true
    setDefinitionsLoading(true)
    setError('')
    void readRequest(
      '/api/scm/work/pipelines/definitions',
      {
        repositoryId,
      },
      forgeDefinitionsSchema,
    )
      .then((value) => {
        if (current()) {
          setDefinitions(value)
          setDefinition((chosen) => chosen || value.items[0]?.id || '')
        }
      })
      .catch((error) => {
        if (current()) setError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (current()) {
          definitionPending.current = false
          setDefinitionsLoading(false)
        }
      })
    return () => definitionRequests.current.cancel()
  }, [kind, repositoryId, readRequest, definitionsRevision])
  const moreDefinitions = async () => {
    if (!definitions?.next || definitionPending.current || busy || !connected) return
    definitionPending.current = true
    const current = definitionRequests.current.begin()
    setDefinitionsLoading(true)
    setError('')
    try {
      const value = await readRequest(
        '/api/scm/work/pipelines/definitions',
        {
          repositoryId,
          cursor: definitions.next,
        },
        forgeDefinitionsSchema,
      )
      if (current())
        setDefinitions({
          ...value,
          items: appendUniqueRows(definitions.items, value.items),
        })
    } catch (error) {
      if (current()) setError(error instanceof Error ? error.message : String(error))
    } finally {
      if (current()) {
        definitionPending.current = false
        setDefinitionsLoading(false)
      }
    }
  }
  const split = (v: string) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  const submit = async () => {
    if (
      pending.current ||
      !connected ||
      (kind === 'run' && (!definitions || definitionPending.current))
    )
      return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const data =
        kind === 'transition'
          ? {
              action: 'edit',
              id: issue?.id,
              revision: issue?.revision,
              state,
            }
          : kind === 'run'
            ? {
                action: 'run',
                definition,
                ref,
                inputs: decode(
                  Schema.Record(Schema.String, Schema.mutableKey(Schema.String)),
                  JSON.parse(inputs),
                ),
              }
            : kind === 'comment'
              ? {
                  action: 'comment',
                  id: issue?.id,
                  revision: issue?.revision,
                  body,
                }
              : kind === 'edit' && issue
                ? issueEditInput(issue, {
                    title,
                    body,
                    state,
                    ...(options.assignees
                      ? {
                          assignees: split(assignees),
                        }
                      : {}),
                    ...(options.labels
                      ? {
                          labels: split(labels),
                        }
                      : {}),
                  })
                : {
                    title,
                    body,
                    type,
                    assignees: split(assignees),
                    labels: split(labels),
                  }
      const result = await request(
        '/api/scm/work/' +
          (kind === 'run'
            ? 'pipelines/action'
            : kind === 'create'
              ? 'issues/create'
              : 'issues/action'),
        {
          ...target,
          expectedDestination,
          ...(kind === 'run'
            ? decode(forgePipelineActionSchema, data)
            : kind === 'create'
              ? decode(forgeIssueCreateSchema, data)
              : decode(forgeIssueActionSchema, data)),
        },
        forgeWorkResultSchema,
      )
      clearWorkDraft(draftKey, persistentComment ? { submitted: body } : undefined)
      onDone(result.message, result)
    } catch (e) {
      setError(integrationMutationError(e))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {kind === 'transition'
              ? 'Change Jira status'
              : kind === 'run'
                ? 'Run pipeline'
                : kind === 'comment'
                  ? 'Add comment'
                  : kind === 'edit'
                    ? 'Edit issue'
                    : 'New issue'}
          </DialogTitle>
          <DialogDescription className="break-words">
            {issue
              ? `${issueLabel(issue.id)} · ${issue.title}`
              : kind === 'run'
                ? `Run a pipeline for ${targetDescription}.`
                : options.provider === 'jira'
                  ? `Create an issue in ${targetDescription}. Linking it to a Dovo project is optional.`
                  : `Create an issue in ${targetDescription}.`}
          </DialogDescription>
        </DialogHeader>
        {!connected && (
          <p role="status" className="shrink-0 text-xs text-muted-foreground">
            {available
              ? 'Offline · Your draft is kept here. Reconnect this computer to send it.'
              : 'This source connection changed. Your original draft is kept; reopen the form from the source to continue.'}
          </p>
        )}
        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <fieldset className="grid gap-4" disabled={busy || !available}>
              {kind === 'transition' ? (
                <FormField label="New Jira status">
                  <Input
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder="In Progress"
                  />
                  <p className="text-xs text-muted-foreground">
                    Current status: {issue?.state}. Enter a status allowed by this issue's Jira
                    workflow; Jira validates the transition.
                  </p>
                </FormField>
              ) : kind === 'run' ? (
                <>
                  <FormField label="Pipeline">
                    {definitions?.manual ? (
                      <Input
                        required
                        value={definition}
                        onChange={(e) => setDefinition(e.target.value)}
                      />
                    ) : (
                      <ChoicePicker
                        aria-label="Pipeline"
                        value={definition}
                        onValueChange={setDefinition}
                      >
                        {definition &&
                          !definitions?.items.some((item) => item.id === definition) && (
                            <option value={definition}>{definition} · Selected run</option>
                          )}
                        {definitions?.items.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </ChoicePicker>
                    )}
                  </FormField>
                  <p className="text-xs text-muted-foreground">{definitions?.hint}</p>
                  {definitions?.next && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={definitionsLoading}
                      onClick={() => void moreDefinitions()}
                    >
                      More pipelines
                    </Button>
                  )}
                  {!definitions && !definitionsLoading && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => retryDefinitions((value) => value + 1)}
                    >
                      Retry pipelines
                    </Button>
                  )}
                  <FormField label="Branch or ref">
                    <Input
                      aria-label="Branch or ref"
                      aria-describedby={refHelpId}
                      required
                      value={ref}
                      placeholder="main or refs/heads/release"
                      onChange={(e) => setRef(e.target.value)}
                    />
                    <p id={refHelpId} className="text-xs text-muted-foreground">
                      Starts with the selected run’s ref or the project branch when available.
                      Choose the branch, tag or ref to run; this field is required.
                    </p>
                  </FormField>
                  <FormField label="Inputs (optional JSON)">
                    <Textarea
                      aria-label="Inputs (optional JSON)"
                      aria-describedby={inputsHelpId}
                      rows={3}
                      value={inputs}
                      onChange={(e) => setInputs(e.target.value)}
                    />
                    <p id={inputsHelpId} className="text-xs text-muted-foreground">
                      Use input names defined by this pipeline and string values, for example{' '}
                      <code>{'{"input_name": "value"}'}</code>. Keep <code>{'{}'}</code> to send no
                      inputs. The pipeline validates required inputs.
                    </p>
                  </FormField>
                </>
              ) : (
                <>
                  {kind !== 'comment' && (
                    <FormField label={uiText('Title')}>
                      <Input required value={title} onChange={(e) => setTitle(e.target.value)} />
                    </FormField>
                  )}
                  <FormField
                    label={
                      kind === 'edit' && issue?.bodyFormat === 'html'
                        ? 'Description (original HTML)'
                        : uiText('Description')
                    }
                  >
                    <Textarea
                      required={kind === 'comment'}
                      rows={6}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                    />
                  </FormField>
                  {kind === 'create' &&
                    options.provider === 'jira' &&
                    options.issueTypes.length === 0 && (
                      <FormField label="Issue type">
                        <Input
                          required
                          value={type}
                          onChange={(e) => setType(e.target.value)}
                          placeholder="Task"
                        />
                      </FormField>
                    )}
                  {kind === 'create' && options.issueTypes.length > 1 && (
                    <FormField label={uiText('Type')}>
                      <ChoicePicker aria-label="Issue type" value={type} onValueChange={setType}>
                        {options.issueTypes.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </ChoicePicker>
                    </FormField>
                  )}
                  {kind === 'edit' && issueStates.length > 0 && (
                    <FormField label="State">
                      <ChoicePicker aria-label="Issue state" value={state} onValueChange={setState}>
                        {issueStates.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </ChoicePicker>
                    </FormField>
                  )}
                  {kind !== 'comment' && options.assignees && (
                    <FormField
                      label={
                        options.provider === 'jira'
                          ? 'Assignee account ID'
                          : 'Assignees (comma separated)'
                      }
                    >
                      <Input value={assignees} onChange={(e) => setAssignees(e.target.value)} />
                      {options.provider === 'jira' && (
                        <p className="text-xs text-muted-foreground">
                          {issue?.assigneeNames?.length
                            ? `Currently ${issue.assigneeNames.join(', ')}. `
                            : ''}
                          Jira uses account IDs. Leave empty to unassign.
                        </p>
                      )}
                    </FormField>
                  )}
                  {kind !== 'comment' && options.labels && (
                    <FormField label="Labels (comma separated)">
                      <Input value={labels} onChange={(e) => setLabels(e.target.value)} />
                    </FormField>
                  )}
                </>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="break-words text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="mt-4 flex shrink-0 justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {uiText('Cancel')}
            </Button>
            <Button
              type="submit"
              disabled={
                busy ||
                !available ||
                !connected ||
                (kind === 'run' && (!definitions || definitionsLoading))
              }
            >
              {busy
                ? uiText('Saving…')
                : kind === 'create'
                  ? 'Create issue'
                  : kind === 'comment'
                    ? 'Post comment'
                    : kind === 'transition'
                      ? 'Change status'
                      : kind === 'run'
                        ? 'Run pipeline'
                        : uiText('Save changes')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
