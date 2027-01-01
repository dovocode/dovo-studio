import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useId, useMemo, useState } from 'react'
import {
  defaultGithubTrigger,
  defaultMcpEventTrigger,
  defaultPipelineWait,
  githubEventChoices,
  automationScheduleChoices,
  automationRruleChoices,
  projectDisplayName,
} from '@dovo/protocol'
import {
  resolveScopedAgents,
  type RuntimeDefaults,
  defaultTaskHarness,
  resolveTaskAgent,
  decode,
  taskHarnessSchema,
} from '@dovo/protocol'
import { ChoicePicker, HarnessFields, LinkedCheckoutEditor } from '@dovo/studio-ui'
import {
  formatDateTime,
  type AutomationData,
  type AutomationNode,
  type Workspace,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { automationInputSources, type Automation } from '@dovo/protocol'
import { Button, Checkbox, FormField, Input, Textarea } from '@dovo/studio-ui'
import {
  localSystemTimezone,
  previewAutomationSchedule,
  supportedIanaTimezones,
  validateJsonText,
} from './automation-refinements'
export function NodeInspector({
  node,
  flow,
  workspace,
  defaults,
  onChange,
  onDelete,
}: {
  node: AutomationNode
  flow: Automation
  workspace: Workspace
  defaults?: RuntimeDefaults
  onChange: (data: AutomationData) => void
  onDelete: () => void
}) {
  const uiText = useInterfaceText()

  const data = node.data
  const snapshot = useSelectedWorkspace((store: WorkspaceContextValue) => store.snapshot)
  const bots = workspace.tasks.filter(
    (task) => task.bot && !task.archivedAt && !task.replica && !task.delegation,
  )
  const [customSchedule, setCustomSchedule] = useState(false)
  const tzListId = useId()
  const systemTimezone = useMemo(() => localSystemTimezone(), [])
  const timezoneChoices = useMemo(() => supportedIanaTimezones(), [])
  const schedulePreview = useMemo(
    () =>
      data.kind === 'trigger' && data.trigger === 'schedule'
        ? previewAutomationSchedule(data.schedule, data.timezone || systemTimezone, 3)
        : { runs: [] as string[], error: '' },
    [data.kind, data.trigger, data.schedule, data.timezone, systemTimezone],
  )
  const mcpArgsValidation = useMemo(
    () => validateJsonText(data.mcpEvent?.argumentsJson ?? '{}', true),
    [data.mcpEvent?.argumentsJson],
  )
  const resultSchemaValidation = useMemo(
    () => validateJsonText(data.resultSchema ?? '', true),
    [data.resultSchema],
  )
  const agents = resolveScopedAgents(
    defaults,
    workspace.repositories.find((repo) => repo.id === data.repositoryId),
    workspace.agents,
  )
  const field = (patch: Partial<AutomationData>) => onChange({ ...data, ...patch })
  const wait = data.pipelineWait ?? defaultPipelineWait
  const sources = data.pipelineWait
    ? automationInputSources(flow, node.id).filter(({ data }) => data.resultSchema !== undefined)
    : []
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-xs">
      <h2 className="font-medium">
        {data.pipelineWait ? 'Configure CI wait' : `Configure ${data.kind}`}
      </h2>
      <FormField label={uiText('Name')}>
        <Input value={data.label} onChange={(event) => field({ label: event.target.value })} />
      </FormField>
      {data.kind === 'trigger' && (
        <>
          <FormField label="Trigger">
            <ChoicePicker
              aria-label="Trigger"
              value={data.trigger}
              onValueChange={(selection) => {
                const value = selection
                if (
                  value === 'manual' ||
                  value === 'schedule' ||
                  value === 'once' ||
                  value === 'webhook' ||
                  value === 'github' ||
                  (value === 'mcp-event' && snapshot?.mcpEventTriggersSupported)
                )
                  field({
                    trigger: value,
                    ...(value === 'github'
                      ? { github: data.github ?? { ...defaultGithubTrigger } }
                      : {}),
                    ...(value === 'mcp-event'
                      ? { mcpEvent: data.mcpEvent ?? defaultMcpEventTrigger }
                      : {}),
                  })
              }}
            >
              <option value="manual">Manual</option>
              <option value="schedule">Schedule</option>
              <option value="once">One time</option>
              <option value="webhook">External webhook</option>
              <option value="github">GitHub event</option>
              {snapshot?.mcpEventTriggersSupported && <option value="mcp-event">MCP event</option>}
              {data.trigger === 'mcp-event' && !snapshot?.mcpEventTriggersSupported && (
                <option value="mcp-event" disabled>
                  MCP event · Update runtime
                </option>
              )}
            </ChoicePicker>
          </FormField>
          {data.trigger === 'once' && (
            <>
              <FormField label="Run at">
                <Input
                  aria-label="Run at"
                  type="datetime-local"
                  value={data.runAt ?? ''}
                  onChange={(event) => field({ runAt: event.target.value })}
                />
              </FormField>
              <div className="flex items-end gap-1.5">
                <div className="min-w-0 flex-1">
                  <FormField label="Time zone">
                    <Input
                      list={tzListId}
                      value={data.timezone}
                      onChange={(event) => field({ timezone: event.target.value })}
                    />
                  </FormField>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => field({ timezone: systemTimezone })}
                >
                  Use local
                </Button>
              </div>
              <p className="text-muted-foreground">
                Runs once at this time, or when this computer next comes online. The trigger turns
                off after the run starts.
              </p>
            </>
          )}
          {data.trigger === 'schedule' && (
            <>
              <FormField label="Schedule preset">
                <ChoicePicker
                  aria-label="Schedule preset"
                  value={
                    !customSchedule &&
                    [
                      ...automationScheduleChoices,
                      ...(snapshot?.automationRruleSupported ? automationRruleChoices : []),
                    ].some((item) => item.id === data.schedule)
                      ? data.schedule
                      : 'custom'
                  }
                  onValueChange={(value) => {
                    setCustomSchedule(value === 'custom')
                    if (value !== 'custom') field({ schedule: value })
                  }}
                >
                  {[
                    ...automationScheduleChoices.filter((item) => item.id !== 'custom'),
                    ...(snapshot?.automationRruleSupported ? automationRruleChoices : []),
                    ...automationScheduleChoices.filter((item) => item.id === 'custom'),
                  ].map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </ChoicePicker>
              </FormField>
              <FormField
                label={
                  snapshot?.automationRruleSupported
                    ? 'Cron or RRULE expression'
                    : 'Cron expression'
                }
              >
                <Input
                  value={data.schedule}
                  placeholder={
                    snapshot?.automationRruleSupported
                      ? '0 9 * * 1-5 or FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0'
                      : '0 9 * * 1-5'
                  }
                  onChange={(event) => field({ schedule: event.target.value })}
                />
              </FormField>
              <div className="flex items-end gap-1.5">
                <div className="min-w-0 flex-1">
                  <FormField label="Time zone">
                    <Input
                      list={tzListId}
                      value={data.timezone}
                      onChange={(event) => field({ timezone: event.target.value })}
                    />
                  </FormField>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => field({ timezone: systemTimezone })}
                >
                  Use local
                </Button>
              </div>
              {data.schedule.trim() && (
                <div className="rounded-md bg-muted/40 p-2 text-micro">
                  {schedulePreview.error ? (
                    <p role="alert" className="text-destructive">
                      {schedulePreview.error}
                    </p>
                  ) : schedulePreview.runs.length > 0 ? (
                    <div className="space-y-0.5 text-muted-foreground">
                      <p className="font-medium text-foreground">Next scheduled runs</p>
                      {schedulePreview.runs.map((iso) => (
                        <p key={iso} className="tabular-nums">
                          {formatDateTime(iso)}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}
          <datalist id={tzListId}>
            {timezoneChoices.map((tz) => (
              <option key={tz} value={tz} />
            ))}
          </datalist>
          {data.trigger === 'mcp-event' && snapshot?.mcpEventTriggersSupported && (
            <>
              <FormField label="MCP server">
                <Input
                  aria-label="MCP server"
                  value={data.mcpEvent?.server ?? ''}
                  onChange={(event) =>
                    field({
                      mcpEvent: {
                        ...(data.mcpEvent ?? defaultMcpEventTrigger),
                        server: event.target.value,
                      },
                    })
                  }
                />
              </FormField>
              <FormField label="Event name">
                <Input
                  aria-label="Event name"
                  value={data.mcpEvent?.name ?? ''}
                  onChange={(event) =>
                    field({
                      mcpEvent: {
                        ...(data.mcpEvent ?? defaultMcpEventTrigger),
                        name: event.target.value,
                      },
                    })
                  }
                />
              </FormField>
              <div className="space-y-1">
                <FormField label="Event arguments (JSON)">
                  <Textarea
                    aria-label="Event arguments (JSON)"
                    className="font-mono text-xs"
                    value={data.mcpEvent?.argumentsJson ?? '{}'}
                    onChange={(event) =>
                      field({
                        mcpEvent: {
                          ...(data.mcpEvent ?? defaultMcpEventTrigger),
                          argumentsJson: event.target.value,
                        },
                      })
                    }
                  />
                </FormField>
                <div className="flex items-center justify-between gap-2 text-micro">
                  {mcpArgsValidation.valid ? (
                    <span className="text-muted-foreground">Valid JSON</span>
                  ) : (
                    <span role="alert" className="text-destructive">
                      {mcpArgsValidation.error}
                    </span>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={
                      !mcpArgsValidation.valid || !(data.mcpEvent?.argumentsJson ?? '').trim()
                    }
                    onClick={() => {
                      if (mcpArgsValidation.valid) {
                        field({
                          mcpEvent: {
                            ...(data.mcpEvent ?? defaultMcpEventTrigger),
                            argumentsJson: mcpArgsValidation.formatted,
                          },
                        })
                      }
                    }}
                  >
                    Format JSON
                  </Button>
                </div>
              </div>
            </>
          )}
          {data.trigger === 'github' &&
            (() => {
              const github = data.github ?? defaultGithubTrigger
              const update = (patch: Partial<typeof github>) =>
                field({ github: { ...github, ...patch } })
              const hasActor = github.event !== 'pull_request.synchronized'
              return (
                <>
                  <FormField label="GitHub host">
                    <Input
                      value={github.host}
                      placeholder="github.com"
                      onChange={(event) => update({ host: event.target.value })}
                    />
                  </FormField>
                  <FormField label="GitHub repository">
                    <Input
                      value={github.repository}
                      placeholder="owner/repository"
                      onChange={(event) => update({ repository: event.target.value })}
                    />
                  </FormField>
                  <FormField label="Event">
                    <ChoicePicker
                      aria-label="GitHub event"
                      value={github.event}
                      onValueChange={(value) => {
                        const choice = githubEventChoices.find((item) => item.id === value)
                        if (choice)
                          update({
                            event: choice.id,
                            ...(choice.id === 'pull_request.synchronized'
                              ? { actor: '', requireWriteAccess: false }
                              : {}),
                          })
                      }}
                    >
                      {githubEventChoices.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </ChoicePicker>
                  </FormField>
                  <FormField label="Label filter (optional)">
                    <Input
                      value={github.label}
                      onChange={(event) => update({ label: event.target.value })}
                    />
                  </FormField>
                  {hasActor && (
                    <>
                      <FormField label="Actor login (optional)">
                        <Input
                          value={github.actor}
                          placeholder="octocat"
                          onChange={(event) => update({ actor: event.target.value })}
                        />
                      </FormField>
                      <label className="flex items-center gap-2">
                        <Checkbox
                          checked={github.requireWriteAccess}
                          onCheckedChange={(checked) =>
                            update({ requireWriteAccess: checked === true })
                          }
                        />
                        Require actor write access
                      </label>
                    </>
                  )}
                  <p className="text-muted-foreground">
                    Uses the runtime host’s gh login. Polls every minute while this computer is
                    running. Existing events are not replayed when enabling a trigger.
                  </p>
                  {github.event === 'pull_request.synchronized' && (
                    <p className="text-muted-foreground">
                      Detects changes to the PR head after its first observation. Pushes between
                      polls are combined; GitHub does not expose the pusher here.
                    </p>
                  )}
                  {github.event === 'discussion.updated' && (
                    <p className="text-muted-foreground">
                      Detects the latest discussion edit; multiple edits between polls are combined.
                    </p>
                  )}
                </>
              )
            })()}
          <p className="text-muted-foreground">
            Enable triggers to schedule this flow, watch GitHub events or accept authenticated
            webhook deliveries. Triggers run on the selected computer.
          </p>
        </>
      )}
      {data.kind === 'task' && (
        <>
          {(snapshot?.automationStepPoolsSupported || data.stepPool) && (
            <>
              <FormField label="Shared step pool (optional)">
                <Input
                  value={data.stepPool?.name ?? ''}
                  maxLength={120}
                  disabled={!snapshot?.automationStepPoolsSupported}
                  onChange={(event) => {
                    const name = event.target.value
                    field({
                      stepPool: name.trim()
                        ? { name, limit: data.stepPool?.limit ?? 1 }
                        : undefined,
                    })
                  }}
                />
              </FormField>
              {data.stepPool && (
                <FormField label="Concurrent steps">
                  <Input
                    type="number"
                    min={1}
                    value={data.stepPool.limit || ''}
                    disabled={!snapshot?.automationStepPoolsSupported}
                    onChange={(event) =>
                      field({
                        stepPool: { name: data.stepPool!.name, limit: Number(event.target.value) },
                      })
                    }
                  />
                </FormField>
              )}
              {!snapshot?.automationStepPoolsSupported && (
                <p className="text-muted-foreground">
                  Update this runtime to edit shared step pools.
                </p>
              )}
            </>
          )}
          {(snapshot?.botsSupported || data.botId) && (
            <FormField label="Thread target">
              <ChoicePicker
                aria-label="Routine thread target"
                value={data.botId ?? ''}
                disabled={!snapshot?.botsSupported}
                onValueChange={(botId) => field({ botId: botId || undefined })}
              >
                <option value="">New thread for each run</option>
                {data.botId && !bots.some((task) => task.id === data.botId) && (
                  <option value={data.botId} disabled>
                    Unavailable Bot · {data.botId}
                  </option>
                )}
                {bots.map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.title}
                    {task.bot?.state === 'paused' ? ' · Paused' : ''}
                  </option>
                ))}
              </ChoicePicker>
            </FormField>
          )}
          {data.botId ? (
            <p className="text-muted-foreground">
              Run work in an isolated worker and report back to this Bot. The Bot’s current harness,
              model and tool permissions apply. A paused Bot cannot run routines. Resume it before
              running this routine.
            </p>
          ) : (
            <>
              <HarnessFields
                agents={agents}
                selectedAgentId={data.agentId || undefined}
                onSelectAgent={(agentId) => {
                  const agent = agents.find((entry) => entry.id === agentId)
                  if (agent)
                    field({
                      agentId,
                      harness: decode(taskHarnessSchema, agent),
                      agentOverrides: undefined,
                    })
                }}
                value={decode(
                  taskHarnessSchema,
                  resolveTaskAgent({ ...data, id: node.id }, agents) ?? defaultTaskHarness('codex'),
                )}
                onChange={(harness) => field({ agentId: '', agentOverrides: undefined, harness })}
              />
              <FormField label="Repository">
                <ChoicePicker
                  aria-label="Repository"
                  value={data.repositoryId}
                  onValueChange={(selection) => field({ repositoryId: selection })}
                >
                  {workspace.repositories.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.name}
                    </option>
                  ))}
                </ChoicePicker>
              </FormField>
              <FormField label="Working directory">
                <ChoicePicker
                  aria-label="Working directory"
                  value={data.execution ?? 'main'}
                  onValueChange={(selection) => {
                    const execution = selection
                    if (execution === 'main' || execution === 'worktree') field({ execution })
                  }}
                >
                  <option value="main">Project checkout</option>
                  <option value="worktree">Dedicated thread worktree</option>
                </ChoicePicker>
              </FormField>
              <LinkedCheckoutEditor
                value={data.linkedCheckouts ?? []}
                onChange={(linkedCheckouts) => field({ linkedCheckouts })}
              />
            </>
          )}
          <FormField label="Instructions">
            <Textarea
              rows={7}
              value={data.objective}
              onChange={(event) => field({ objective: event.target.value })}
            />
          </FormField>
          <div className="space-y-1">
            <FormField label={uiText('Result schema (optional)')}>
              <Textarea
                aria-label={uiText('Result schema (optional)')}
                className="font-mono text-xs"
                rows={4}
                maxLength={32000}
                value={data.resultSchema ?? ''}
                disabled={!snapshot?.automationStepResultsSupported}
                onChange={(event) => field({ resultSchema: event.target.value || undefined })}
              />
            </FormField>
            {!!data.resultSchema?.trim() && (
              <div className="flex items-center justify-between gap-2 text-micro">
                {resultSchemaValidation.valid ? (
                  <span className="text-muted-foreground">Valid JSON</span>
                ) : (
                  <span role="alert" className="text-destructive">
                    {resultSchemaValidation.error}
                  </span>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={
                    !snapshot?.automationStepResultsSupported || !resultSchemaValidation.valid
                  }
                  onClick={() => {
                    if (resultSchemaValidation.valid) {
                      field({ resultSchema: resultSchemaValidation.formatted })
                    }
                  }}
                >
                  Format JSON
                </Button>
              </div>
            )}
            <p className="text-muted-foreground">
              {snapshot?.automationStepResultsSupported
                ? uiText('Enter a JSON Schema for the final reply. Leave blank to keep plain text.')
                : uiText('Update this runtime to validate step results.')}
            </p>
          </div>
          <fieldset disabled={!snapshot?.automationStepInputsSupported} className="space-y-2">
            <legend>Inputs from preceding tasks</legend>
            {!snapshot?.automationStepInputsSupported && (
              <p>Update this runtime to pass step results and files.</p>
            )}
            {automationInputSources(flow, node.id).map((source) => (
              <label key={source.id} className="flex items-center gap-2">
                <Checkbox
                  checked={data.inputFrom?.includes(source.id) ?? false}
                  onCheckedChange={(checked) =>
                    field({
                      inputFrom:
                        checked === true
                          ? [...(data.inputFrom ?? []), source.id]
                          : data.inputFrom?.filter((id) => id !== source.id),
                    })
                  }
                />
                {source.data.label}
              </label>
            ))}
            <label className="flex items-center gap-2">
              <Checkbox
                checked={data.inputFiles ?? false}
                onCheckedChange={(checked) => field({ inputFiles: checked === true })}
              />
              Include result files
            </label>
          </fieldset>
        </>
      )}
      {data.kind === 'review' &&
        !data.pipelineWait &&
        (snapshot?.automationReviewPromptSupported ? (
          <>
            <FormField label="Review instructions">
              <Textarea
                value={data.reviewPrompt?.instructions ?? ''}
                maxLength={4000}
                onChange={(event) =>
                  field({
                    reviewPrompt: { ...data.reviewPrompt, instructions: event.target.value },
                  })
                }
              />
            </FormField>
            <FormField label="Review link">
              <Input
                value={data.reviewPrompt?.link ?? ''}
                maxLength={2000}
                onChange={(event) =>
                  field({ reviewPrompt: { ...data.reviewPrompt, link: event.target.value } })
                }
              />
            </FormField>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={data.reviewPrompt?.requireReason ?? false}
                onCheckedChange={(checked) =>
                  field({
                    reviewPrompt: { ...data.reviewPrompt, requireReason: checked === true },
                  })
                }
              />
              Require a reason for the decision
            </label>
          </>
        ) : (
          <p className="text-muted-foreground">
            Update this runtime to add review instructions, a link, or a required reason.
          </p>
        ))}
      {data.pipelineWait &&
        (snapshot?.automationPipelineWaitSupported ? (
          <>
            <FormField label="GitHub project">
              <ChoicePicker
                aria-label="GitHub project"
                value={data.repositoryId}
                onValueChange={(repositoryId) => field({ repositoryId })}
              >
                <option value="">Select a project</option>
                {workspace.repositories
                  .filter((repo) => !repo.kind)
                  .map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {projectDisplayName(repo)}
                    </option>
                  ))}
              </ChoicePicker>
            </FormField>
            {(sources.length > 0 || wait.resultStepId) && (
              <FormField label="Attempt source">
                <ChoicePicker
                  aria-label="Attempt source"
                  value={wait.resultStepId ?? ''}
                  onValueChange={(resultStepId) =>
                    field({
                      pipelineWait: {
                        ...wait,
                        resultStepId: resultStepId || undefined,
                        url: resultStepId ? '' : wait.url,
                      },
                    })
                  }
                >
                  <option value="">Enter a URL</option>
                  {sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.data.label}
                    </option>
                  ))}
                </ChoicePicker>
              </FormField>
            )}
            {wait.resultStepId ? (
              <p className="text-muted-foreground">
                The upstream task must return the attempt URL as a JSON string.
              </p>
            ) : (
              <FormField label="GitHub Actions attempt URL">
                <Input
                  aria-label="GitHub Actions attempt URL"
                  maxLength={512}
                  value={wait.url}
                  placeholder="https://github.com/owner/repo/actions/runs/123/attempts/1"
                  onChange={(event) =>
                    field({ pipelineWait: { ...wait, url: event.target.value } })
                  }
                />
              </FormField>
            )}
            <FormField label="Timeout (minutes)">
              <Input
                aria-label="Timeout (minutes)"
                type="number"
                min={1}
                max={1440}
                value={wait.timeoutMinutes || ''}
                onChange={(event) =>
                  field({ pipelineWait: { ...wait, timeoutMinutes: Number(event.target.value) } })
                }
              />
            </FormField>
          </>
        ) : (
          <p className="text-muted-foreground">Update this runtime to wait for CI.</p>
        ))}
      <Button variant="outline" size="sm" onClick={onDelete}>
        Delete node
      </Button>
    </div>
  )
}
