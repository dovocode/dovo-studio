import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Choice } from '../ui/controls/choice'
import { taskHref } from '../shell/task-route'
import { BotSkillProposals } from './bot-skill-proposals'
import { BotAvatarEditor } from './bot-avatar-editor'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'
import { copyText } from '../ui/content/clipboard'
import { automationHref } from '../shell/source-route'
import { Sheet, useSheetNavigation } from '../ui/layout/sheet'
import { runClientEffect } from '@dovo/client-runtime'
import {
  botDesktopAppIds,
  botDesktopAppNames,
  setBotDesktopApp,
  botResultSchema,
  botTemplateText,
  botLifecyclePresentation,
  defaultBotLookAroundConfig,
  responses,
  botRoutines,
  botWorkInbox,
  botRunStatusLabel,
  workspacePatchResultSchema,
  emptyBotResources,
  nextBotDraftRevision,
  taskResources,
  type Bot,
  type Task,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { useRuntime } from '../runtime/connection/provider'
import { computerDraftKey, detailDraftKey } from '../runtime/state/detail-drafts'
import { HarnessSettings } from '../tasks/detail/harness-settings'
import { Action } from '../ui/controls/action'
import { Text } from '../ui/content/text'
import { BotEditor, type BotText } from './bot-editor'
import { BotResources } from './bot-resources'
import { BotMemory } from './bot-memory'
import { BotWakeupsSection } from './bot-wakeups'
import { BotIntelligenceCard } from './bot-intelligence-card'
import { MobileBotEgressSection } from './bot-egress-section'
import { BotUbuntuApps } from './bot-ubuntu-apps'
import { useAction } from '../ui/controls/use-action'
import { useTheme } from '../ui/theme'

const MobileRemoteDesktop = lazy(async () => ({
  default: (await import('../screens/remote-desktop')).MobileRemoteDesktop,
}))

export type BotSection = 'settings' | 'mcp' | 'skill' | 'memory' | 'routines'

export function BotSettings(props: {
  task: Task
  onClose: () => void
  onDeleted?: () => void
  initialSection?: BotSection
}) {
  const { profile } = useRuntime()
  return (
    <BotSettingsEditor
      key={detailDraftKey(
        profile?.connection ?? null,
        'bot-settings',
        props.task.id,
        props.initialSection ?? 'settings',
      )}
      {...props}
    />
  )
}
function BotSettingsEditor({
  task,
  onClose,
  onDeleted,
  initialSection = 'settings',
}: {
  task: Task
  onClose: () => void
  onDeleted?: () => void
  initialSection?: BotSection
}) {
  const uiText = useInterfaceText()

  const { profile, connected, snapshot, callEffect } = useRuntime()
  const { styles } = useTheme()
  const { act, busy, error } = useAction()
  const [deleting, setDeleting] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [harness, setHarness] = useState(false)
  const [avatar, setAvatar] = useState(false)
  const [resources, setResources] = useState<'mcp' | 'skill' | undefined>(
    initialSection === 'mcp' || initialSection === 'skill' ? initialSection : undefined,
  )
  const [memory, setMemory] = useState(initialSection === 'memory')
  const [routines, setRoutines] = useState(initialSection === 'routines')
  const [desktopOpen, setDesktopOpen] = useState(false)
  const [appsOpen, setAppsOpen] = useState(false)
  const [templateStatus, setTemplateStatus] = useState('')
  const [ack, setAck] = useState<{ before: string; bot: Bot }>()
  const [revision] = useState(task.bot?.revision)
  const title = useRef(task.title)
  const currentRevision = useRef(revision)
  const baseline = useRef(task.bot)
  const bot = ack && task.bot?.revision === ack.before ? ack.bot : task.bot
  const desktopEnabled = bot?.desktop === true
  useEffect(() => {
    if (!desktopEnabled || snapshot?.botDesktopSupported !== true) setDesktopOpen(false)
  }, [desktopEnabled, snapshot?.botDesktopSupported])
  if (!bot) return null
  const lifecycle = botLifecyclePresentation(bot.state, task)
  const acknowledge = (updated: Bot) =>
    setAck({ before: task.bot?.revision ?? bot.revision, bot: updated })
  const saveSetting = (updated: Bot, draft: BotText, retain: (value: Partial<BotText>) => void) => {
    acknowledge(updated)
    // A replay can acknowledge another edit. Never move a draft past that conflict.
    if (
      draft.expectedRevision !== bot.revision ||
      updated.role !== bot.role ||
      updated.responsibilities !== bot.responsibilities ||
      updated.backupAgentId !== bot.backupAgentId ||
      JSON.stringify(updated.backupAgentIds ?? []) !== JSON.stringify(bot.backupAgentIds ?? []) ||
      JSON.stringify(updated.resources ?? emptyBotResources()) !==
        JSON.stringify(bot.resources ?? emptyBotResources())
    )
      return
    currentRevision.current = updated.revision
    baseline.current = updated
    retain({ expectedRevision: updated.revision })
  }
  return (
    <BotEditor
      draftKey={computerDraftKey(profile, 'bot', task.id)}
      busy={busy}
      initial={{
        name: task.title,
        role: bot.role,
        responsibilities: bot.responsibilities,
        backupAgentId: bot.backupAgentId ?? '',
        originalBackupAgentId: bot.backupAgentId ?? '',
        backupAgentIds: bot.backupAgentIds ?? [],
        originalBackupAgentIds: bot.backupAgentIds ?? [],
        expectedRevision: bot.revision,
        resources: bot.resources ?? emptyBotResources(),
        originalName: task.title,
        originalRole: bot.role,
        originalResponsibilities: bot.responsibilities,
      }}
      unavailable={
        !connected
          ? 'Reconnect this computer to save Bot settings.'
          : snapshot?.botsSupported !== true
            ? 'Update this runtime to use Bots.'
            : undefined
      }
      onClose={onClose}
      onSave={async (value, retain) => {
        if (value.name !== (value.originalName ?? title.current)) {
          const renamed = await runClientEffect(
            callEffect(
              '/api/workspace',
              {
                collection: 'tasks',
                action: 'update',
                id: task.id,
                changes: {
                  title: { before: value.originalName ?? title.current, after: value.name },
                },
              },
              workspacePatchResultSchema,
              'PATCH',
            ),
          )
          if (
            renamed.outcome === 'rejected' ||
            renamed.outcome === 'reconciled' ||
            renamed.reconciled
          )
            throw Error('Bot name changed. Your draft is kept. Refresh before saving again.')
          title.current = value.name
          retain({ originalName: value.name })
        }
        if (
          JSON.stringify(value.resources) !==
            JSON.stringify(baseline.current?.resources ?? emptyBotResources()) ||
          value.backupAgentId !==
            (value.originalBackupAgentId ?? baseline.current?.backupAgentId ?? '') ||
          JSON.stringify(value.backupAgentIds ?? []) !==
            JSON.stringify(
              value.originalBackupAgentIds ?? baseline.current?.backupAgentIds ?? [],
            ) ||
          value.role !== (value.originalRole ?? baseline.current?.role) ||
          value.responsibilities !==
            (value.originalResponsibilities ?? baseline.current?.responsibilities)
        ) {
          const baseRevision = value.expectedRevision ?? currentRevision.current
          const result = await runClientEffect(
            callEffect(
              '/api/bots/update',
              {
                id: task.id,
                expectedRevision: baseRevision,
                role: value.role,
                ...(snapshot?.botResourcesSupported ? { resources: value.resources } : {}),
                responsibilities: value.responsibilities,
                ...(snapshot?.botBackupSupported
                  ? { backupAgentId: value.backupAgentId || null }
                  : {}),
                ...(snapshot?.orderedBackupChainSupported
                  ? {
                      backupAgentIds: value.backupAgentIds?.length ? value.backupAgentIds : null,
                    }
                  : {}),
              },
              botResultSchema,
            ),
          )
          acknowledge(result.bot)
          currentRevision.current = result.bot.revision
          baseline.current = result.bot
          retain({
            expectedRevision: result.bot.revision,
            originalRole: result.bot.role,
            originalResponsibilities: result.bot.responsibilities,
            originalBackupAgentId: result.bot.backupAgentId ?? '',
            originalBackupAgentIds: result.bot.backupAgentIds ?? [],
          })
        }
      }}
    >
      {(draft, retain, saving) => (
        <>
          <View style={{ gap: 12 }}>
            <Text accessibilityLiveRegion="polite">
              {uiText(lifecycle.policy)} · {uiText(lifecycle.activity)}
            </Text>
            {lifecycle.queue && <Text>{uiText(lifecycle.queue)}</Text>}
            <Text>{uiText(lifecycle.consequence)}</Text>
            {!connected && <Text>{uiText('This computer is offline. Your draft is kept.')}</Text>}
            {connected && !snapshot?.botsSupported && (
              <Text>{uiText('Update this runtime to manage Bots.')}</Text>
            )}
            {!!error && <Text accessibilityRole="alert">{error}</Text>}
            <Action
              label={bot.state === 'paused' ? uiText('Resume Bot') : uiText('Pause new work')}
              disabled={!connected || busy || saving || !snapshot?.botsSupported}
              onPress={() =>
                act(async () => {
                  const result = await runClientEffect(
                    callEffect(
                      '/api/bots/lifecycle',
                      {
                        id: task.id,
                        action: bot.state === 'paused' ? 'resume' : 'pause',
                        expectedRevision: bot.revision,
                      },
                      botResultSchema,
                    ),
                  )
                  saveSetting(result.bot, draft, retain)
                })
              }
            />
            {snapshot?.botBackupSupported && (
              <>
                <Choice
                  label={uiText('Automatic backup')}
                  value={draft.backupAgentId || 'none'}
                  disabled={!connected || busy}
                  items={[
                    { id: 'none', name: uiText('No backup') },
                    ...(snapshot?.workspace.agents ?? []).map((agent) => ({
                      id: agent.id,
                      name: `${agent.name} · ${agent.model}`,
                    })),
                  ]}
                  onChange={(id) => retain({ backupAgentId: id === 'none' ? '' : id })}
                />
                <Text>
                  <InterfaceText>
                    {
                      'Use this saved agent after a quota or provider outage, only before work starts. Access stays the same. The backup becomes the current model and can have different costs.'
                    }
                  </InterfaceText>
                </Text>
                {snapshot?.orderedBackupChainSupported &&
                  (() => {
                    const agents = snapshot.workspace.agents
                    const chain = draft.backupAgentIds ?? []
                    const available = agents.filter(
                      (agent) => agent.id !== draft.backupAgentId && !chain.includes(agent.id),
                    )
                    return (
                      <View style={{ gap: 8 }}>
                        <Text>{uiText('Ordered failover chain')}</Text>
                        {chain.map((agentId, index) => {
                          const agent = agents.find((entry) => entry.id === agentId)
                          return (
                            <View
                              key={agentId}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                              }}
                            >
                              <Text numberOfLines={1} style={{ flex: 1 }}>
                                {`${index + 1}. ${agent ? `${agent.name} · ${agent.model}` : agentId}`}
                              </Text>
                              <Action
                                secondary
                                label={uiText('Remove')}
                                disabled={!connected || busy}
                                onPress={() =>
                                  retain({ backupAgentIds: chain.filter((id) => id !== agentId) })
                                }
                              />
                            </View>
                          )
                        })}
                        {chain.length < 5 && available.length > 0 && (
                          <Choice
                            label={uiText('Add failover backup')}
                            value="__add__"
                            disabled={!connected || busy}
                            items={[
                              { id: '__add__', name: uiText('Choose agent') },
                              ...available.map((agent) => ({
                                id: agent.id,
                                name: `${agent.name} · ${agent.model}`,
                              })),
                            ]}
                            onChange={(id) => {
                              if (id !== '__add__') retain({ backupAgentIds: [...chain, id] })
                            }}
                          />
                        )}
                      </View>
                    )
                  })()}
              </>
            )}
            {snapshot?.botMentionAutoRunSupported && (
              <Action
                label={
                  bot.autoRunOnMention
                    ? uiText('Auto-run on @mention: On')
                    : uiText('Auto-run on @mention: Off')
                }
                secondary
                disabled={!connected || busy || saving}
                onPress={() =>
                  act(async () => {
                    const result = await runClientEffect(
                      callEffect(
                        '/api/bots/update',
                        {
                          id: task.id,
                          expectedRevision: bot.revision,
                          autoRunOnMention: !bot.autoRunOnMention,
                        },
                        botResultSchema,
                      ),
                    )
                    saveSetting(result.bot, draft, retain)
                  })
                }
              />
            )}
            {snapshot?.botDesktopSupported === true && (
              <View style={{ gap: 6 }}>
                <Action
                  label={
                    desktopEnabled
                      ? uiText('Dedicated computer: On')
                      : uiText('Dedicated computer: Off')
                  }
                  secondary
                  disabled={!connected || busy || saving || !snapshot?.botsSupported}
                  onPress={() =>
                    act(async () => {
                      const result = await runClientEffect(
                        callEffect(
                          '/api/bots/update',
                          { id: task.id, expectedRevision: bot.revision, desktop: !desktopEnabled },
                          botResultSchema,
                        ),
                      )
                      saveSetting(result.bot, draft, retain)
                    })
                  }
                />
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'Docker starts Ubuntu XFCE with Chrome and Cua Driver on the first writable turn. Only desktop access changes. Turning this off keeps the files and restores shared computer settings.'
                    }
                  </InterfaceText>
                </Text>
                {desktopEnabled && (
                  <Action
                    label={uiText('Open Bot computer')}
                    secondary
                    disabled={!connected || busy || saving}
                    onPress={() => setDesktopOpen(true)}
                  />
                )}
                {desktopEnabled && snapshot.botDesktopAppsSupported && (
                  <>
                    <Action
                      label={appsOpen ? uiText('Hide app presets') : uiText('App presets')}
                      secondary
                      onPress={() => setAppsOpen(!appsOpen)}
                    />
                    {appsOpen && (
                      <>
                        <Text style={styles.muted}>
                          {uiText(
                            'Always installs at startup. On demand lets the Bot install for this session. App Center also lets the Bot choose other Ubuntu apps. Save work before installing. The desktop restarts and keeps files.',
                          )}
                        </Text>
                        {botDesktopAppIds.map((id) => (
                          <Choice
                            key={id}
                            row
                            label={botDesktopAppNames[id]}
                            disabled={!connected || busy || saving || !snapshot.botsSupported}
                            value={bot.desktopApps?.[id] ?? 'off'}
                            items={[
                              { id: 'off', name: uiText('Off') },
                              { id: 'always', name: uiText('Always') },
                              { id: 'on-demand', name: uiText('On demand') },
                            ]}
                            onChange={(mode) =>
                              act(async () => {
                                const result = await runClientEffect(
                                  callEffect(
                                    '/api/bots/update',
                                    {
                                      id: task.id,
                                      expectedRevision: bot.revision,
                                      desktopApps: setBotDesktopApp(bot.desktopApps, id, mode),
                                    },
                                    botResultSchema,
                                  ),
                                )
                                saveSetting(result.bot, draft, retain)
                              })
                            }
                          />
                        ))}
                      </>
                    )}
                    {snapshot.botDesktopLifecycleSupported && (
                      <BotUbuntuApps
                        botId={task.id}
                        appCenter={(bot.desktopApps?.center ?? 'off') !== 'off'}
                        disabled={busy || saving}
                      />
                    )}
                  </>
                )}
              </View>
            )}
            <Action label={uiText('Avatar')} secondary onPress={() => setAvatar(true)} />
            <Action
              label={uiText('Harness, model and tool permissions')}
              secondary
              onPress={() => setHarness(true)}
            />
            {snapshot?.botResourcesSupported && (
              <>
                <Action
                  label={uiText('MCP servers')}
                  secondary
                  onPress={() => setResources('mcp')}
                />
                <Action label={uiText('Skills')} secondary onPress={() => setResources('skill')} />
              </>
            )}
            <Action label={uiText('Routines')} secondary onPress={() => setRoutines(true)} />
            <Action label={uiText('Memory')} secondary onPress={() => setMemory(true)} />
            <Action
              label={uiText('Copy Bot template')}
              secondary
              onPress={() => {
                void (async () => {
                  try {
                    const result = await copyText(botTemplateText(task.title, bot))
                    setTemplateStatus(result === 'copied' ? uiText('Bot template copied') : '')
                  } catch {
                    setTemplateStatus(uiText('Could not copy the Bot template.'))
                  }
                })()
              }}
            />
            {!!templateStatus && <Text accessibilityLiveRegion="polite">{templateStatus}</Text>}
            {snapshot?.botLookAroundSupported && (
              <>
                <Action
                  secondary
                  label={
                    bot.lookAround?.enabled ? uiText('Look around: On') : uiText('Look around: Off')
                  }
                  disabled={!connected || busy || saving}
                  onPress={() =>
                    act(async () => {
                      const base = bot.lookAround ?? defaultBotLookAroundConfig('UTC')
                      const result = await runClientEffect(
                        callEffect(
                          '/api/bots/update',
                          {
                            id: task.id,
                            expectedRevision: bot.revision,
                            lookAround: { ...base, enabled: !base.enabled },
                          },
                          botResultSchema,
                        ),
                      )
                      saveSetting(result.bot, draft, retain)
                    })
                  }
                />
                <Action
                  secondary
                  label={uiText('Run Look around now')}
                  disabled={!connected || busy || bot.state === 'paused'}
                  onPress={() =>
                    act(async () => {
                      await runClientEffect(
                        callEffect('/api/bots/look-around/run', { id: task.id }, Schema.Unknown),
                      )
                    })
                  }
                />
              </>
            )}
            <BotIntelligenceCard botId={task.id} />
            <MobileBotEgressSection botId={task.id} />
            <Action
              destructive
              label={uiText('Delete Bot…')}
              secondary
              disabled={
                !connected ||
                busy ||
                !snapshot?.botsSupported ||
                task.status === 'running' ||
                !!task.activeRunId
              }
              onPress={() => setDeleting(true)}
            />
          </View>
          {deleting && (
            <Sheet
              title={uiText('Delete Bot?')}
              busy={busy}
              onClose={() => {
                if (!busy) setDeleting(false)
              }}
            >
              <Text>
                <InterfaceText values={{ value0: task.title }}>
                  {
                    'Permanently delete “{value0}”, its conversation, private memory and local child threads? Repository files and worktrees stay. Saved routines stay, but their Bot jobs need a new target. Stop active work and close terminals first.'
                  }
                </InterfaceText>
              </Text>
              <BotDeletionResult deleted={deleted} busy={busy} onDeleted={onDeleted} />
              {!!error && <Text accessibilityRole="alert">{error}</Text>}
              <Action
                label={uiText('Cancel')}
                secondary
                disabled={busy}
                onPress={() => setDeleting(false)}
              />
              <Action
                destructive
                label={uiText('Delete Bot')}
                disabled={
                  !connected ||
                  busy ||
                  !snapshot?.botsSupported ||
                  task.status === 'running' ||
                  !!task.activeRunId
                }
                onPress={() =>
                  act(async () => {
                    await runClientEffect(
                      callEffect(
                        '/api/tasks/lifecycle',
                        { id: task.id, action: 'delete', removeWorktrees: false },
                        responses.ok,
                      ),
                    )
                    if (mounted.current) setDeleted(true)
                  })
                }
              />
            </Sheet>
          )}
          {avatar && (
            <BotAvatarEditor
              task={{ ...task, bot }}
              onClose={() => setAvatar(false)}
              onSaved={(result) => saveSetting(result.bot, draft, retain)}
            />
          )}
          {harness && <HarnessSettings task={task} onClose={() => setHarness(false)} />}
          {desktopOpen && desktopEnabled && snapshot?.botDesktopSupported === true && (
            <Suspense fallback={null}>
              <MobileRemoteDesktop
                key={task.id}
                botId={task.id}
                botName={task.title}
                onClose={() => setDesktopOpen(false)}
              />
            </Suspense>
          )}
          {memory && <BotMemory taskId={task.id} onClose={() => setMemory(false)} />}
          {routines && (
            <Sheet title={uiText('Routines')} onClose={() => setRoutines(false)}>
              <BotRoutines taskId={task.id} />
            </Sheet>
          )}
          {resources && snapshot?.botResourcesSupported && (
            <BotResources
              kind={resources}
              children={
                resources === 'skill' ? (
                  <BotSkillProposals
                    task={{ ...task, bot }}
                    onSaved={(result) => {
                      acknowledge(result.bot)
                      if (
                        draft.expectedRevision === bot.revision &&
                        JSON.stringify(draft.resources ?? emptyBotResources()) ===
                          JSON.stringify(bot.resources ?? emptyBotResources())
                      ) {
                        currentRevision.current = result.bot.revision
                        baseline.current = result.bot
                        retain({
                          expectedRevision: result.bot.revision,
                          resources: result.bot.resources ?? emptyBotResources(),
                        })
                      }
                    }}
                  />
                ) : undefined
              }
              value={draft.resources ?? emptyBotResources()}
              dirty={
                JSON.stringify(draft.resources ?? emptyBotResources()) !==
                JSON.stringify(baseline.current?.resources ?? emptyBotResources())
              }
              inherited={taskResources(
                {
                  ...task,
                  bot: task.bot ? { ...task.bot, resources: undefined } : undefined,
                  repositoryId: '',
                },
                snapshot.workspace,
                snapshot.defaults,
              )}
              disabled={!connected}
              onClose={() => setResources(undefined)}
              save={async (update) => {
                retain({ resources: update(draft.resources ?? emptyBotResources()) })
              }}
              onCommit={async () => {
                const baseRevision = bot.revision
                const result = await runClientEffect(
                  callEffect(
                    '/api/bots/update',
                    {
                      id: task.id,
                      expectedRevision: baseRevision,
                      resources: draft.resources ?? emptyBotResources(),
                    },
                    botResultSchema,
                  ),
                )
                acknowledge(result.bot)
                currentRevision.current = result.bot.revision
                baseline.current = result.bot
                const nextRevision = nextBotDraftRevision({
                  draftRevision: draft.expectedRevision ?? baseRevision,
                  baseRevision,
                  nextRevision: result.bot.revision,
                  baselineUnchanged:
                    result.bot.role === (draft.originalRole ?? bot.role) &&
                    result.bot.responsibilities ===
                      (draft.originalResponsibilities ?? bot.responsibilities) &&
                    (result.bot.backupAgentId ?? '') ===
                      (draft.originalBackupAgentId ?? bot.backupAgentId ?? ''),
                })
                retain({
                  expectedRevision: nextRevision,
                  resources: result.bot.resources ?? emptyBotResources(),
                })
              }}
            />
          )}
        </>
      )}
    </BotEditor>
  )
}

function BotRoutines({ taskId }: { taskId: string }) {
  const uiText = useInterfaceText()

  const { snapshot, profile } = useRuntime()
  const navigate = useSheetNavigation()
  const task = snapshot?.workspace.tasks.find((t) => t.id === taskId)
  const inbox = task
    ? botWorkInbox(
        task,
        snapshot?.workspace.tasks ?? [],
        snapshot?.workspace.automations ?? [],
        snapshot?.runs ?? [],
        [...(snapshot?.approvals ?? []), ...(snapshot?.questions ?? [])].map(
          (input) => input.taskId,
        ),
        snapshot?.runtimeId,
      )
    : []
  const routines = botRoutines(taskId, snapshot?.workspace.automations ?? [], snapshot?.runs ?? [])
  return (
    <View style={{ gap: 12 }}>
      {task && <BotWakeupsSection task={task} />}
      <Text>
        <InterfaceText>{'Work inbox'}</InterfaceText>
      </Text>
      <Text>
        <InterfaceText>
          {'Workers run separately. Your conversation stays available.'}
        </InterfaceText>
      </Text>
      {inbox.map((item) => (
        <Action
          key={item.key}
          secondary
          disabled={!profile}
          label={item.title + ' · ' + item.status}
          onPress={() => {
            if (profile)
              navigate(() =>
                router.navigate(
                  item.taskId
                    ? taskHref(profile.id, item.taskId)
                    : automationHref(profile.id, item.automationId!, item.runId),
                ),
              )
          }}
        />
      ))}
      {!inbox.length && (
        <Text>
          <InterfaceText>{'No work yet.'}</InterfaceText>
        </Text>
      )}
      <Text>
        <InterfaceText
          values={{
            value0: routines.length
              ? uiText('{value0} {value1} this Bot.', {
                  value0: routines.length,
                  value1: routines.length === 1 ? 'routine uses' : 'routines use',
                })
              : uiText('No routines use this Bot.'),
          }}
        >
          {'Routines are optional. {value0}'}
        </InterfaceText>
      </Text>
      {routines.map(({ flow, triggers, steps, runs }) => (
        <View key={flow.id} style={{ gap: 8 }}>
          <Action
            label={`${flow.name}${flow.enabled ? '' : uiText(' · Disabled')}`}
            secondary
            disabled={!profile}
            onPress={() => {
              if (profile) navigate(() => router.navigate(automationHref(profile.id, flow.id)))
            }}
          />
          <Text>{triggers.join(' · ') || uiText('No trigger configured')}</Text>
          {steps.map((step) => (
            <Text key={step.id}>
              {step.label} ·{' '}
              {step.botJob
                ? uiText('This Bot')
                : step.review
                  ? uiText('Human review')
                  : step.botId
                    ? uiText('Bot job')
                    : uiText('Agent task')}
            </Text>
          ))}
          {!runs.length && (
            <Text>
              <InterfaceText>{'No runs yet.'}</InterfaceText>
            </Text>
          )}
          {runs.slice(0, 3).map((run) => (
            <Action
              key={run.id}
              secondary
              disabled={!profile}
              label={`${botRunStatusLabel(run)} · ${new Date(run.createdAt).toLocaleString()}`}
              onPress={() => {
                if (profile)
                  navigate(() => router.navigate(automationHref(profile.id, flow.id, run.id)))
              }}
            />
          ))}
        </View>
      ))}
      <Action
        label={uiText('Manage routines')}
        secondary
        onPress={() => navigate(() => router.navigate('/settings/automations'))}
      />
    </View>
  )
}

/** Dismiss both native sheets before navigating away from the deleted conversation. */
function BotDeletionResult({
  deleted,
  busy,
  onDeleted,
}: {
  deleted: boolean
  busy: boolean
  onDeleted?: () => void
}) {
  const navigate = useSheetNavigation()
  const handled = useRef(false)
  useEffect(() => {
    if (!deleted || busy || handled.current) return
    handled.current = true
    navigate(() => onDeleted?.())
  }, [deleted, busy, navigate, onDeleted])
  return null
}
