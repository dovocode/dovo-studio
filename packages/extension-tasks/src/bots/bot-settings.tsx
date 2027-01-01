import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { BotSkillProposals } from './bot-skill-proposals'
import { BotAvatarEditor } from './bot-avatar-editor'
import { BotResourceEditor } from './bot-resource-editor'
import { botScope } from './bot-scope'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import {
  botDesktopAppIds,
  botDesktopAppNames,
  setBotDesktopApp,
  botResultSchema,
  botTemplateText,
  botLifecyclePresentation,
  defaultBotLookAroundConfig,
  inferBotAutoWakeChecks,
  nextBotDraftRevision,
  responses,
  workspacePatchResultSchema,
  emptyBotResources,
  taskResources,
  type Bot,
  type BotResources,
  type Task,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { useConfirmation, useWorkspace } from '@dovo/studio-core'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Textarea,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@dovo/studio-ui'
import { ComposerHarnessControls } from '../chat/composer/composer-harness-controls'
import { taskActionClient, taskRowPatch } from '../list/task-row-actions'
import {
  BotComputerBar,
  BotComputerLog,
  BotComputerTools,
  BotUbuntuApps,
  useBotComputer,
} from '@dovo/extension-runtime/bot-computer'
import { BotMemory } from './bot-memory'
import { BotRoutines } from './bot-routines'
import { BotEgressSection } from './bot-egress-section'
import { BotIntelligencePanel } from './bot-intelligence-panel'

const RemoteDesktopViewer = lazy(async () => ({
  default: (await import('@dovo/extension-runtime/remote-desktop-viewer')).RemoteDesktopViewer,
}))

type Draft = {
  name: string
  originalName: string
  originalRole: string
  originalResponsibilities: string
  backupAgentId: string
  originalBackupAgentId: string
  backupAgentIds: string[]
  originalBackupAgentIds: string[]
  role: string
  responsibilities: string
  revision: string
}
const drafts = new Map<string, Draft>()
const draftStoragePrefix = 'dovo.bot-settings-draft.v1:'
function readPersistedDraft(scope: string): Draft | undefined {
  const cached = drafts.get(scope)
  if (cached) return cached
  try {
    const raw = globalThis.sessionStorage?.getItem(`${draftStoragePrefix}${scope}`)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Draft
    if (parsed && typeof parsed.name === 'string' && typeof parsed.revision === 'string') {
      drafts.set(scope, parsed)
      return parsed
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return undefined
}
function writePersistedDraft(scope: string, draft: Draft) {
  drafts.set(scope, draft)
  try {
    globalThis.sessionStorage?.setItem(`${draftStoragePrefix}${scope}`, JSON.stringify(draft))
  } catch {
    // Ignore quota or storage errors; in-memory draft remains intact.
  }
}
function clearPersistedDraft(scope: string) {
  drafts.delete(scope)
  try {
    globalThis.sessionStorage?.removeItem(`${draftStoragePrefix}${scope}`)
  } catch {
    // Ignore storage cleanup errors.
  }
}

export function BotSettings({
  task,
  section = 'settings',
  onDeleted,
}: {
  task: Task
  onDeleted?: () => void
  section?: 'settings' | 'mcp' | 'skill' | 'memory' | 'routines'
}) {
  const uiText = useInterfaceText()

  const store = useWorkspace()
  const confirm = useConfirmation()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [ack, setAck] = useState<{ before: string; bot: Bot }>()
  const hostBot = ack && task.bot?.revision === ack.before ? ack.bot : task.bot
  const scope = JSON.stringify([
    botScope(store.snapshot?.runtimeId ?? store.activeRuntimeId, store.connection),
    task.id,
  ])
  const [draft, setDraft] = useState<Draft | undefined>(() => readPersistedDraft(scope))
  const [busy, setBusy] = useState(false)
  const [desktopOpen, setDesktopOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const desktopEnabled = hostBot?.desktop === true
  useEffect(() => {
    if (!desktopEnabled || store.snapshot?.botDesktopSupported !== true) setDesktopOpen(false)
  }, [desktopEnabled, store.snapshot?.botDesktopSupported])
  const computer = useBotComputer(task.id, desktopEnabled && section === 'settings')
  if (!hostBot) return null
  const value = draft ?? {
    name: task.title,
    originalName: task.title,
    originalRole: hostBot.role,
    originalResponsibilities: hostBot.responsibilities,
    backupAgentId: hostBot.backupAgentId ?? '',
    originalBackupAgentId: hostBot.backupAgentId ?? '',
    backupAgentIds: hostBot.backupAgentIds ?? [],
    originalBackupAgentIds: hostBot.backupAgentIds ?? [],
    role: hostBot.role,
    responsibilities: hostBot.responsibilities,
    revision: hostBot.revision,
  }
  const dirty = !!draft
  const supported = store.snapshot?.botsSupported === true
  const disabled = !store.connected || !supported || busy
  const owner = { runtimeId: store.activeRuntimeId, online: store.connected, name: 'This computer' }
  const client = taskActionClient(store, owner)
  const change = (change: Partial<Draft>) => {
    const next = { ...value, ...change }
    writePersistedDraft(scope, next)
    setDraft(next)
    setNotice('')
  }
  const run = async (operation: () => Promise<void>) => {
    if (disabled || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await operation()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const refresh = async () => {
    try {
      await client.refresh()
    } catch (cause) {
      setError(
        `Saved. The computer has not refreshed yet: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }
  const advanceDraftRevision = (baseRevision: string, updated: Bot) => {
    if (!draft || drafts.get(scope) !== draft) return
    const nextRevision = nextBotDraftRevision({
      draftRevision: draft.revision,
      baseRevision,
      nextRevision: updated.revision,
      baselineUnchanged:
        updated.role === draft.originalRole &&
        updated.responsibilities === draft.originalResponsibilities &&
        (updated.backupAgentId ?? '') === draft.originalBackupAgentId &&
        JSON.stringify(updated.backupAgentIds ?? []) ===
          JSON.stringify(draft.originalBackupAgentIds),
    })
    if (nextRevision === draft.revision) return
    const next = { ...draft, revision: nextRevision }
    writePersistedDraft(scope, next)
    setDraft(next)
  }
  const lifecycle = botLifecyclePresentation(hostBot.state, task)
  const saveComputer = (
    changes: { desktop: boolean } | { desktopApps: NonNullable<Bot['desktopApps']> },
  ) =>
    run(async () => {
      const baseRevision = hostBot.revision
      const result = await client.request(
        '/api/bots/update',
        { id: task.id, expectedRevision: baseRevision, ...changes },
        botResultSchema,
      )
      setAck({ before: task.bot?.revision ?? baseRevision, bot: result.bot })
      advanceDraftRevision(baseRevision, result.bot)
      setNotice(
        'desktopApps' in changes
          ? uiText('App preferences saved.')
          : result.bot.desktop === true
            ? uiText('Dedicated computer enabled.')
            : uiText('Dedicated computer disabled.'),
      )
      await refresh()
    })
  return (
    <div className="grid gap-5 p-4 text-sm">
      <div hidden={section !== 'settings'} className="space-y-5">
        <section className="grid gap-2">
          <h2 className="font-semibold">Assistant</h2>
          <div role="status" className="text-xs text-muted-foreground">
            <p>
              {uiText(lifecycle.policy)} · {uiText(lifecycle.activity)}
            </p>
            {lifecycle.queue && <p>{uiText(lifecycle.queue)}</p>}
            <p>{uiText(lifecycle.consequence)}</p>
          </div>
          {!store.connected && <p role="status">This computer is offline. Your draft is kept.</p>}
          {!supported && <p role="status">Update this runtime to manage Bots.</p>}
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() =>
              void run(async () => {
                const baseRevision = hostBot.revision
                const result = await client.request(
                  '/api/bots/lifecycle',
                  {
                    id: task.id,
                    action: hostBot.state === 'paused' ? 'resume' : 'pause',
                    expectedRevision: baseRevision,
                  },
                  botResultSchema,
                )
                setAck({ before: task.bot?.revision ?? baseRevision, bot: result.bot })
                advanceDraftRevision(baseRevision, result.bot)
                await refresh()
              })
            }
          >
            {hostBot.state === 'paused' ? 'Resume Bot' : 'Pause new work'}
          </Button>
        </section>
        <BotAvatarEditor
          task={{ ...task, bot: hostBot }}
          onSaved={(result) => {
            setAck({ before: task.bot?.revision ?? hostBot.revision, bot: result.bot })
            if (
              draft &&
              draft.revision === hostBot.revision &&
              drafts.get(scope) === draft &&
              result.bot.role === draft.originalRole &&
              result.bot.responsibilities === draft.originalResponsibilities &&
              (result.bot.backupAgentId ?? '') === draft.originalBackupAgentId
            ) {
              const next = { ...draft, revision: result.bot.revision }
              writePersistedDraft(scope, next)
              setDraft(next)
            }
            void refresh()
          }}
        />
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              // Keep the revision from the first edit. A concurrent edit must not be overwritten.
              const result = await client.request(
                '/api/bots/update',
                {
                  id: task.id,
                  expectedRevision: value.revision,
                  role: value.role.trim(),
                  responsibilities: value.responsibilities,
                  ...(store.snapshot?.botBackupSupported
                    ? { backupAgentId: value.backupAgentId || null }
                    : {}),
                  ...(store.snapshot?.orderedBackupChainSupported
                    ? {
                        backupAgentIds: value.backupAgentIds.length ? value.backupAgentIds : null,
                      }
                    : {}),
                },
                botResultSchema,
              )
              setAck({ before: task.bot?.revision ?? hostBot.revision, bot: result.bot })
              const acknowledged = {
                ...value,
                revision: result.bot.revision,
                originalRole: result.bot.role,
                originalResponsibilities: result.bot.responsibilities,
                originalBackupAgentId: result.bot.backupAgentId ?? '',
                originalBackupAgentIds: result.bot.backupAgentIds ?? [],
              }
              if (drafts.get(scope) === draft) writePersistedDraft(scope, acknowledged)
              setDraft(acknowledged)
              if (value.name.trim() !== value.originalName) {
                const renamed = await client.request(
                  '/api/workspace',
                  taskRowPatch(
                    { ...task, title: value.originalName },
                    { title: value.name.trim() },
                  ),
                  workspacePatchResultSchema,
                  'PATCH',
                )
                if (renamed.outcome === 'rejected' || renamed.reconciled)
                  throw new Error(
                    'The Bot name changed on this computer. Your draft is kept. Reload its name before trying again.',
                  )
              }
              if (drafts.get(scope) === acknowledged) clearPersistedDraft(scope)
              setDraft(undefined)
              setNotice('Settings saved.')
              await refresh()
            })
          }}
        >
          <fieldset disabled={disabled} className="grid min-w-0 gap-3">
            {store.snapshot?.botBackupSupported && (
              <FormField label="Automatic backup">
                <Select
                  value={value.backupAgentId || 'none'}
                  disabled={disabled}
                  onValueChange={(id) => change({ backupAgentId: id === 'none' ? '' : id })}
                >
                  <SelectTrigger aria-label="Automatic backup">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No backup</SelectItem>
                    {store.workspace.agents.map((agent) => (
                      <SelectItem key={agent.id} value={agent.id}>
                        {agent.name} · {agent.model}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Use this saved agent after a quota or provider outage, only before work starts.
                  Access stays the same. The backup becomes the current model and can have different
                  costs.
                </p>
              </FormField>
            )}
            {store.snapshot?.orderedBackupChainSupported && (
              <div
                role="group"
                aria-label="Ordered failover chain"
                className="grid gap-2 text-xs font-medium text-muted-foreground"
              >
                <span aria-hidden="true">Ordered failover chain</span>
                <div className="space-y-1.5">
                  {value.backupAgentIds.map((agentId, index) => {
                    const agent = store.workspace.agents.find((entry) => entry.id === agentId)
                    const agentLabel = agent ? `${agent.name} · ${agent.model}` : agentId
                    return (
                      <div
                        key={agentId}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-2.5 py-1 text-xs"
                      >
                        <span className="truncate">
                          {index + 1}. {agentLabel}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="size-6 p-0"
                            aria-label={`Move ${agentLabel} up`}
                            disabled={disabled || index === 0}
                            onClick={() => {
                              const copy = [...value.backupAgentIds]
                              ;[copy[index - 1], copy[index]] = [copy[index]!, copy[index - 1]!]
                              change({ backupAgentIds: copy })
                            }}
                          >
                            <ArrowUp aria-hidden="true" className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="size-6 p-0"
                            aria-label={`Move ${agentLabel} down`}
                            disabled={disabled || index === value.backupAgentIds.length - 1}
                            onClick={() => {
                              const copy = [...value.backupAgentIds]
                              ;[copy[index + 1], copy[index]] = [copy[index]!, copy[index + 1]!]
                              change({ backupAgentIds: copy })
                            }}
                          >
                            <ArrowDown aria-hidden="true" className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="size-6 p-0 text-muted-foreground hover:text-destructive"
                            aria-label={`Remove ${agentLabel}`}
                            disabled={disabled}
                            onClick={() =>
                              change({
                                backupAgentIds: value.backupAgentIds.filter((id) => id !== agentId),
                              })
                            }
                          >
                            <X aria-hidden="true" className="size-3" />
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                  {value.backupAgentIds.length < 5 && (
                    <Select
                      value="__add__"
                      disabled={disabled}
                      onValueChange={(nextId) => {
                        if (nextId !== '__add__' && !value.backupAgentIds.includes(nextId))
                          change({ backupAgentIds: [...value.backupAgentIds, nextId] })
                      }}
                    >
                      <SelectTrigger aria-label="Add Bot failover backup">
                        <SelectValue placeholder="Add failover backup…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__add__">Add failover backup…</SelectItem>
                        {store.workspace.agents
                          .filter(
                            (agent) =>
                              agent.id !== value.backupAgentId &&
                              !value.backupAgentIds.includes(agent.id),
                          )
                          .map((agent) => (
                            <SelectItem key={agent.id} value={agent.id}>
                              {agent.name} · {agent.model}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </div>
            )}
            {store.snapshot?.botMentionAutoRunSupported && (
              <div className="flex items-start justify-between gap-3 rounded-md border border-border/70 px-3 py-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-medium text-foreground">
                    {uiText('Auto-run on @mention')}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {uiText(
                      'Start an isolated child thread automatically when this Bot is mentioned in a message.',
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={hostBot.autoRunOnMention ? 'secondary' : 'outline'}
                  disabled={disabled}
                  onClick={() => {
                    void run(async () => {
                      const baseRevision = hostBot.revision
                      const result = await client.request(
                        '/api/bots/update',
                        {
                          id: task.id,
                          expectedRevision: baseRevision,
                          autoRunOnMention: !hostBot.autoRunOnMention,
                        },
                        botResultSchema,
                      )
                      setAck({ before: task.bot?.revision ?? baseRevision, bot: result.bot })
                      advanceDraftRevision(baseRevision, result.bot)
                      setNotice(
                        result.bot.autoRunOnMention
                          ? uiText('Auto-run on @mention enabled.')
                          : uiText('Auto-run on @mention disabled.'),
                      )
                      await refresh()
                    })
                  }}
                >
                  {hostBot.autoRunOnMention ? uiText('On') : uiText('Off')}
                </Button>
              </div>
            )}
            {store.snapshot?.botDesktopSupported === true && (
              <div className="space-y-2 rounded-md border border-border/70 px-3 py-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-medium text-foreground">
                      {uiText('Dedicated computer')}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {uiText(
                        'Docker starts Ubuntu XFCE with Chrome and Cua Driver on the first writable turn. Only desktop access changes. Turning this off keeps the files and restores shared computer settings.',
                      )}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={desktopEnabled ? 'secondary' : 'outline'}
                    aria-label={uiText('Dedicated computer')}
                    aria-pressed={desktopEnabled}
                    disabled={disabled}
                    onClick={() => void saveComputer({ desktop: !desktopEnabled })}
                  >
                    {desktopEnabled ? uiText('On') : uiText('Off')}
                  </Button>
                </div>
                {desktopEnabled && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!store.connected || busy}
                      onClick={() => setDesktopOpen(true)}
                    >
                      {uiText('Open Bot computer')}
                    </Button>
                    {computer.supported ? (
                      <BotComputerBar computer={computer} />
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {uiText('Send the Bot a message to start its desktop before connecting.')}
                      </span>
                    )}
                  </div>
                )}
                {desktopEnabled && <BotComputerLog computer={computer} />}
                {desktopEnabled && store.snapshot?.botDesktopAppsSupported && (
                  <details className="space-y-2 border-t border-border/70 pt-2">
                    <summary className="cursor-pointer text-xs font-medium">
                      {uiText('App presets')}
                    </summary>
                    <p className="text-xs text-muted-foreground">
                      {uiText(
                        'Always installs at startup. On demand lets the Bot install for this session. App Center also lets the Bot choose other Ubuntu apps. Save work before installing. The desktop restarts and keeps files.',
                      )}
                    </p>
                    {botDesktopAppIds.map((id) => (
                      <div key={id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0">{botDesktopAppNames[id]}</span>
                        <Select
                          disabled={disabled}
                          value={hostBot.desktopApps?.[id] ?? 'off'}
                          onValueChange={(mode) =>
                            void saveComputer({
                              desktopApps: setBotDesktopApp(hostBot.desktopApps, id, mode),
                            })
                          }
                        >
                          <SelectTrigger
                            aria-label={botDesktopAppNames[id]}
                            className="w-32 shrink-0"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="off">{uiText('Off')}</SelectItem>
                            <SelectItem value="always">{uiText('Always')}</SelectItem>
                            <SelectItem value="on-demand">{uiText('On demand')}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </details>
                )}
                {desktopEnabled && store.snapshot?.botDesktopAppsSupported && (
                  <BotUbuntuApps computer={computer} enabled={!!hostBot.desktopApps?.center} />
                )}
                {desktopEnabled && <BotComputerTools computer={computer} title={task.title} />}
              </div>
            )}
            <FormField label={uiText('Name')}>
              <Input
                aria-label="Bot name"
                required
                value={value.name}
                onChange={(event) => change({ name: event.target.value })}
              />
            </FormField>
            <FormField label={uiText('Role')}>
              <Input
                aria-label="Bot role"
                required
                maxLength={120}
                value={value.role}
                onChange={(event) => change({ role: event.target.value })}
              />
            </FormField>
            <FormField label={uiText('Responsibilities')}>
              <Textarea
                aria-label="Bot responsibilities"
                maxLength={8000}
                rows={5}
                value={value.responsibilities}
                onChange={(event) => change({ responsibilities: event.target.value })}
              />
            </FormField>
            <Button
              type="submit"
              size="sm"
              disabled={!dirty || !value.name.trim() || !value.role.trim()}
            >
              {busy ? uiText('Saving…') : 'Save settings'}
            </Button>
          </fieldset>
          {dirty && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                clearPersistedDraft(scope)
                setDraft(undefined)
                setError('')
              }}
            >
              Discard settings draft
            </Button>
          )}
        </form>
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() =>
              void run(async () => {
                await copyTextToClipboard(botTemplateText(task.title, hostBot))
                setNotice(uiText('Bot template copied'))
              })
            }
          >
            {uiText('Copy Bot template')}
          </Button>
        </div>
        <section className="grid gap-3">
          <h2 className="font-semibold">Harness, model and tool permissions</h2>
          <ComposerHarnessControls
            task={task}
            disabled={disabled}
            renderControls={({ model, access }) => (
              <div className="grid gap-3">
                {model}
                {access}
              </div>
            )}
          />
          <p className="text-xs text-muted-foreground">
            These are the thread’s actual settings. Changes apply through the existing harness
            controls. Browser sessions follow the runtime’s browser settings.
          </p>
        </section>
        {store.snapshot?.botLookAroundSupported && (
          <section className="grid gap-2 border-t pt-4">
            <h2 className="font-semibold">{uiText('Look around (read-only)')}</h2>
            <p className="text-xs text-muted-foreground">
              {uiText(
                'Proactively inspects connected MCP servers, mail, server updates, skills, and open work strictly read-only and surfaces deduplicated Suggestions in Bot Home.',
              )}
            </p>
            {(() => {
              const checks = inferBotAutoWakeChecks({
                botTitle: task.title,
                role: hostBot.role,
                responsibilities: hostBot.responsibilities,
                instructions: task.harness?.instructions,
                focus: hostBot.lookAround?.focus,
                mcpServers: (hostBot.resources?.mcpServers ?? [])
                  .filter((srv) => srv.enabled)
                  .map((srv) => ({
                    name: srv.name,
                    transport: srv.transport,
                    target: srv.transport === 'http' ? srv.url : srv.command,
                  })),
                skills: (hostBot.resources?.skills ?? [])
                  .filter((skill) => skill.enabled)
                  .map((skill) => ({ name: skill.name, description: skill.description })),
                connectors: [],
                host: store.snapshot?.hostResources
                  ? {
                      pressure: store.snapshot.hostResources.pressure,
                      reasons: store.snapshot.hostResources.reasons,
                    }
                  : undefined,
              })
              return checks.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {checks.slice(0, 6).map((check) => (
                    <span
                      key={check.id}
                      className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro text-secondary-foreground"
                    >
                      {check.label}
                    </span>
                  ))}
                </div>
              ) : null
            })()}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={hostBot.lookAround?.enabled ? 'default' : 'outline'}
                size="sm"
                disabled={disabled}
                onClick={() =>
                  void run(async () => {
                    const base = hostBot.lookAround ?? defaultBotLookAroundConfig('UTC')
                    const res = await client.request(
                      '/api/bots/update',
                      {
                        id: task.id,
                        expectedRevision: hostBot.revision,
                        lookAround: { ...base, enabled: !base.enabled },
                      },
                      botResultSchema,
                    )
                    setAck({ before: task.bot?.revision ?? hostBot.revision, bot: res.bot })
                    setNotice(
                      res.bot.lookAround?.enabled
                        ? 'Look around enabled.'
                        : 'Look around disabled.',
                    )
                  })
                }
              >
                {hostBot.lookAround?.enabled
                  ? uiText('Look around: On')
                  : uiText('Look around: Off')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={disabled || hostBot.state === 'paused'}
                onClick={() =>
                  void run(async () => {
                    await client.request(
                      '/api/bots/look-around/run',
                      { id: task.id },
                      Schema.Unknown,
                    )
                    setNotice('Started read-only Look around pass.')
                  })
                }
              >
                {uiText('Run Look around now')}
              </Button>
            </div>
          </section>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs">
          {notice}
        </p>
      )}
      {(section === 'mcp' || section === 'skill') &&
        store.snapshot?.botResourcesSupported !== true && (
          <p role="status">Update this runtime to manage Bot resources.</p>
        )}
      {store.snapshot?.botResourcesSupported === true &&
        (['mcp', 'skill'] as const).map((kind) => (
          <div key={kind} hidden={section !== kind}>
            <BotResourceEditor
              kind={kind}
              value={hostBot.resources ?? emptyBotResources()}
              inherited={taskResources(
                { ...task, bot: task.bot && { ...task.bot, resources: undefined } },
                store.workspace,
                store.snapshot?.defaults,
              )}
              disabled={disabled}
              onChange={async (resources: BotResources) => {
                if (disabled || lock.current) throw Error('Wait for the current save to finish.')
                lock.current = true
                setBusy(true)
                setError('')
                try {
                  const baseRevision = hostBot.revision
                  const result = await client.request(
                    '/api/bots/update',
                    {
                      id: task.id,
                      expectedRevision: baseRevision,
                      resources,
                    },
                    botResultSchema,
                  )
                  setAck({ before: task.bot?.revision ?? baseRevision, bot: result.bot })
                  advanceDraftRevision(baseRevision, result.bot)
                  await refresh()
                } finally {
                  lock.current = false
                  setBusy(false)
                }
              }}
            />
          </div>
        ))}
      {section === 'skill' && (
        <BotSkillProposals
          key={scope}
          task={{ ...task, bot: hostBot }}
          onSaved={(result) => {
            setAck({ before: task.bot?.revision ?? hostBot.revision, bot: result.bot })
            if (
              draft &&
              draft.revision === hostBot.revision &&
              drafts.get(scope) === draft &&
              result.bot.role === draft.originalRole &&
              result.bot.responsibilities === draft.originalResponsibilities &&
              (result.bot.backupAgentId ?? '') === draft.originalBackupAgentId
            ) {
              const next = { ...draft, revision: result.bot.revision }
              writePersistedDraft(scope, next)
              setDraft(next)
            }
          }}
        />
      )}
      {section === 'settings' && <BotIntelligencePanel botId={task.id} />}
      {section === 'settings' && (
        <BotEgressSection key={`egress:${scope}`} botId={task.id} disabled={disabled} />
      )}
      {section === 'settings' && (
        <section className="grid gap-2 border-t border-destructive/20 pt-4">
          <h2 className="font-semibold text-destructive">Danger zone</h2>
          <p className="text-xs text-muted-foreground">
            Delete this Bot, its conversation, private memory and local child threads. Files and
            worktrees stay. Saved routines stay, but their Bot jobs need a new target. Stop active
            work and close terminals first.
          </p>
          <div>
            <Button
              variant="destructive"
              size="sm"
              disabled={disabled || task.status === 'running' || !!task.activeRunId}
              onClick={() =>
                void run(async () => {
                  if (
                    !(await confirm({
                      title: 'Delete Bot?',
                      description: `Permanently delete “${task.title}”, its conversation, private memory and local child threads? Repository files and worktrees stay. Saved routines stay, but their Bot jobs need a new target.`,
                      confirmLabel: 'Delete Bot',
                      destructive: true,
                    })) ||
                    !mounted.current
                  )
                    return
                  await client.request(
                    '/api/tasks/lifecycle',
                    { id: task.id, action: 'delete', removeWorktrees: false },
                    responses.ok,
                  )
                  clearPersistedDraft(scope)
                  onDeleted?.()
                  await refresh()
                })
              }
            >
              Delete Bot…
            </Button>
          </div>
        </section>
      )}
      {section === 'memory' && <BotMemory key={scope} taskId={task.id} />}
      {section === 'routines' && <BotRoutines taskId={task.id} />}
      {desktopOpen && desktopEnabled && store.snapshot?.botDesktopSupported === true && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDesktopOpen(false)
          }}
        >
          <DialogContent className="flex max-h-[92dvh] max-w-6xl flex-col overflow-hidden">
            <DialogHeader className="shrink-0">
              <DialogTitle>
                {task.title} · {uiText('Bot computer')}
              </DialogTitle>
              <DialogDescription>
                {uiText(
                  'Only sign in to accounts you want this Bot to use. Chrome keeps its profile between sessions.',
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Suspense
                fallback={
                  <p role="status" className="text-sm text-muted-foreground">
                    {uiText('Loading Bot computer viewer…')}
                  </p>
                }
              >
                <RemoteDesktopViewer key={task.id} botId={task.id} />
              </Suspense>
            </div>
            <DialogFooter className="shrink-0">
              <Button type="button" variant="outline" onClick={() => setDesktopOpen(false)}>
                {uiText('Close')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
