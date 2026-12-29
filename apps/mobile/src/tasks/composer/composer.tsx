import { designTokens } from '@dovo/design'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useNextPrompt } from '@dovo/studio-core/next-prompt'
import { useOperationGuard } from '../../runtime/state/use-operation-guard'
import { prepareRuntimeSideThread, finishRuntimeSideThread } from '../draft/runtime-drafts'
import { router } from 'expo-router'
import { taskHref } from '../../shell/task-route'
import { ActionMenu, type MenuAction, type MenuAnchor } from '../../ui/controls/action-menu'
import { blockAccessibleNotificationInputs } from '../../notifications/visibility'
import { randomUUID } from 'expo-crypto'
import { useForkDraft } from './use-fork-draft'
import { ThreadContextPicker } from './thread-context-picker'
import { DraftSyncNotice, draftSyncMenuActions } from './draft-sync-notice'
import { DraftStash } from './draft-stash'
import { draftStashScope } from '@dovo/protocol'
import { contentColumn } from '../../ui/layout/content-column'
import { TurnModelControls } from './turn-model-controls'
import { StartThreadDetailsDrawer } from '../creation/start-thread-details-drawer'
import { PermissionsSheet } from './permissions-sheet'
import {
  agentTurnSettings,
  applyTurnSettings,
  fileSizeLabel,
  harnessDisplayName,
  modelDisplayName,
  permissionPolicyLabel,
  planModeIssue,
  reasoningShortLabel,
  resolveThreadComposerActions,
  selectedCatalogModel,
  serviceTierValue,
  isFastServiceTier,
  modelReasoningLevels,
  supportsAccess,
  taskInputVisible,
  type Agent,
} from '@dovo/protocol'
import { permissionPolicyUIIssue } from '../../agents/permission-policy'
import { FileDropTarget } from './file-drop-target'
import { MachineHandoffNotice } from '../detail/machine-handoff-notice'
import { changeTaskProject, changeTaskAutoProject } from '@dovo/protocol'
import { taskUndoBackupId } from '@dovo/protocol'
import { projectPrompts } from '@dovo/protocol'
import { useModelCatalog } from '../../agents/use-model-catalog'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { CheckoutChoice } from '../creation/checkout-choice'
import { ThreadSandboxChoice, ThreadSandboxSheet } from '../detail/thread-sandbox'
import { LinkedCheckoutEditor } from '../detail/linked-projects'
import { TaskMachineSelector } from '../creation/task-machine-selector'
import { WorktreeBasePicker } from '../creation/worktree-base-picker'
import { useApplicationState } from '../../runtime/state/application-state'
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
} from 'react-native-reanimated'
import {
  COMPOSER_AGENT_LINE,
  ComposerAgentLine,
  ComposerAgentTray,
  useComposerActive,
  type ComposerAgentSummary,
} from './composer-agent-controls'
import { Surface } from '../../ui/layout/surface'
import { RuntimeIcon } from '../../ui/content/runtime-icon'
import { MessageAttachments } from '../conversation/components/message-attachments'
import { MobileStagedUploadsStrip } from './staged-uploads-strip'
import type { StagedAttachment } from '@dovo/protocol'
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  View,
} from 'react-native'
import { Text } from '../../ui/content/text'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from 'react'
import {
  REVIEW_PROMPT,
  isAntigravityHarness,
  contextMeter,
  responses,
  taskCompactionRequest,
  stoppedChildVersion,
  taskResources,
  resolveScopedAgents,
  composerBotAvatarSignature,
  composerReferenceBots,
  composerReferenceStudioItems,
  composerStudioItemsSignature,
  defaultDictationPreferencePatch,
  dictationModelList,
  parseBotAvatarSignature,
  parseStudioItemsSignature,
  resolveDictationModel,
  runtimeComputerName,
  containerSandboxEnabled,
  taskContainerSandbox,
  worktreeChoicesSchema,
  type WorktreeChoices,
  type Task,
  type Repository,
} from '@dovo/protocol'
import { Effect, Schema } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import type { BackgroundStart } from '../conversation/state/use-actions'
import { useConversationControls } from '../conversation/state/provider'
import { Action } from '../../ui/controls/action'
import { ComposerField } from './composer-field'
import { DictationWaveform } from './dictation-waveform'
import { dismissComposerKeyboard } from './native-composer-input'
import { COMPOSER_PADDING } from './composer-columns'
import { ComposerActivity } from './composer-activity'
import { QueueTemplates } from './queue-templates'
import { ComposerHistoryGesture } from './composer-history-gesture'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { Icon } from '../../ui/controls/icon'
import { IconButton } from '../../ui/controls/icon-button'
import type { DraftSelection } from './dictation-draft'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { HarnessSettings } from '../detail/harness-settings'
import {
  taskHarnessChanges,
  taskHarnessLabel,
  taskHarnessSelection,
} from '../creation/harness-choices'
import { CarComposer } from './car-composer'
import {
  FileMentions,
  type ComposerCommandId,
  type EffortMenu,
} from '../conversation/components/file-mentions'
import {
  sameRuntimeFields,
  useRuntimeSelector,
  type useRuntime,
} from '../../runtime/connection/provider'
import { useAction } from '../../ui/controls/use-action'
import {
  updateMobilePreferences,
  useCarMode,
  useMobilePreferences,
} from '../../runtime/preferences/app-preferences'
type ComposerRuntimeSelection = {
  call: ReturnType<typeof useRuntime>['call']
  commandCall: ReturnType<typeof useRuntime>['callEffect']
  activeId: ReturnType<typeof useRuntime>['activeId']
  legacyDraftRuntimeId: ReturnType<typeof useRuntime>['legacyDraftRuntimeId']
  botAvatarSig: string
  studioItemsSig: string
  dictationDevicesSig: string
  machineName: string
  multipleMachines: boolean
}

let lastComposerRuntimeInput: {
  snapshot: ReturnType<typeof useRuntime>['snapshot']
  overviews: ReturnType<typeof useRuntime>['overviews']
  activeId: ReturnType<typeof useRuntime>['activeId']
  call: ReturnType<typeof useRuntime>['call']
  callEffect: ReturnType<typeof useRuntime>['callEffect']
  legacyDraftRuntimeId: ReturnType<typeof useRuntime>['legacyDraftRuntimeId']
} | null = null
let lastComposerRuntimeSelection: ComposerRuntimeSelection | null = null

const selectComposerRuntime = (
  runtime: ReturnType<typeof useRuntime>,
): ComposerRuntimeSelection => {
  if (
    lastComposerRuntimeInput &&
    lastComposerRuntimeSelection &&
    lastComposerRuntimeInput.snapshot === runtime.snapshot &&
    lastComposerRuntimeInput.overviews === runtime.overviews &&
    lastComposerRuntimeInput.activeId === runtime.activeId &&
    lastComposerRuntimeInput.call === runtime.call &&
    lastComposerRuntimeInput.callEffect === runtime.callEffect &&
    lastComposerRuntimeInput.legacyDraftRuntimeId === runtime.legacyDraftRuntimeId
  )
    return lastComposerRuntimeSelection
  const selection: ComposerRuntimeSelection = {
    call: runtime.call,
    commandCall: runtime.callEffect,
    activeId: runtime.activeId,
    legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
    botAvatarSig: composerBotAvatarSignature(
      composerReferenceBots([
        ...(runtime.snapshot
          ? [
              {
                runtimeId: runtime.snapshot.runtimeId ?? runtime.activeId ?? 'local',
                tasks: runtime.snapshot.workspace.tasks,
              },
            ]
          : []),
        ...(runtime.overviews ?? []).map((owner) => ({
          runtimeId:
            owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
          tasks: owner.snapshot?.workspace.tasks,
        })),
      ]),
    ),
    studioItemsSig: composerStudioItemsSignature(
      composerReferenceStudioItems([
        ...(runtime.snapshot
          ? [
              {
                runtimeId: runtime.snapshot.runtimeId ?? runtime.activeId ?? 'local',
                name: (() => {
                  const activeOwner = (runtime.overviews ?? []).find(
                    (owner) => owner.profile.id === runtime.activeId,
                  )
                  return activeOwner || runtime.snapshot.runtimeHost
                    ? runtimeComputerName({
                        profile: activeOwner?.profile,
                        snapshot: runtime.snapshot ?? activeOwner?.snapshot,
                      })
                    : undefined
                })(),
                runtimeIcon: runtime.snapshot.runtimeIcon,
                tasks: runtime.snapshot.workspace.tasks,
              },
            ]
          : []),
        ...(runtime.overviews ?? []).map((owner) => ({
          runtimeId:
            owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
          name: runtimeComputerName(owner),
          runtimeIcon: owner.snapshot?.runtimeIcon,
          tasks: owner.snapshot?.workspace.tasks,
        })),
      ]),
    ),
    dictationDevicesSig: JSON.stringify(
      (runtime.overviews ?? []).map((owner) => ({
        runtimeId:
          owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
        name: runtimeComputerName(owner),
        connected: owner.connected,
        supported: owner.snapshot?.runtimeDictationSupported === true,
        modelSelection: owner.snapshot?.dictationModelSelectionSupported === true,
      })),
    ),
    machineName: (() => {
      const activeOwner = (runtime.overviews ?? []).find(
        (owner) => owner.profile.id === runtime.activeId,
      )
      return activeOwner || runtime.snapshot?.runtimeHost
        ? runtimeComputerName({
            profile: activeOwner?.profile,
            snapshot: runtime.snapshot ?? activeOwner?.snapshot,
          })
        : ''
    })(),
    multipleMachines: (runtime.overviews ?? []).length > 1,
  }
  lastComposerRuntimeInput = {
    snapshot: runtime.snapshot,
    overviews: runtime.overviews,
    activeId: runtime.activeId,
    call: runtime.call,
    callEffect: runtime.callEffect,
    legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
  }
  lastComposerRuntimeSelection = selection
  return selection
}

export function Composer({
  task,
  onAsk,
  onSelectRemote,
  onStartInBackground,
  renderAbove,
  floatOverContent = false,
  onHistoryBrowsingChange,
  questionId,
  secureInputActive = true,
}: {
  task: Task
  onStartInBackground?: (configuration: Task, attemptId: string) => BackgroundStart
  renderAbove?: (setup: ReactNode, startModes?: ReactNode, bottomInset?: number) => ReactNode
  floatOverContent?: boolean
  onHistoryBrowsingChange?: (browsing: boolean) => void
  questionId?: string
  secureInputActive?: boolean
  onAsk?: (chatId?: string) => void
  onSelectRemote?: (
    runtimeId: string,
    repository: Repository,
    text: string,
    autoProject?: boolean,
    autoProjectExecution?: Task['autoProjectExecution'],
  ) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const { colors, styles, reduceMotion } = useTheme()
  const [floatingHeight, setFloatingHeight] = useState(132)
  const {
    showContextUsage,
    minimalComposer,
    showPlanButton,
    defaultDictationRuntimeId,
    runtimeDictationIds,
    dictationModelId,
    modelMentionStickyReasoning,
  } = useMobilePreferences()
  const motion = reduceMotion ? ReduceMotion.Always : ReduceMotion.System
  const transition = LinearTransition.duration(280)
    .easing(Easing.bezier(0.22, 1, 0.36, 1))
    .reduceMotion(motion)
  const reveal = FadeIn.duration(180).delay(60).reduceMotion(motion)
  const conceal = FadeOut.duration(120).reduceMotion(motion)

  const insets = useSafeAreaInsets()
  const { actions, send, stop } = useConversationControls()
  const {
    connected,
    snapshot,
    draft,
    composerHistory,
    dictation,
    busy: actionBusy,
    stopping,
    error,
    act,
    attaching,
    setAttaching,
    attachmentPicker,
    serverUploads,
    agent,
    firstMessage,
    checkoutEditable: engineCheckoutEditable,
    hasInput,
    canSend,
    submitting,
    defaultSendMode,
    stageSupported,
    patch,
    editing,
    cancelEdit,
    turnSettings,
    setTurnSettings,
    plan,
    planSupported,
    setPlan,
  } = actions
  useLayoutEffect(() => {
    onHistoryBrowsingChange?.(composerHistory.active)
  }, [composerHistory.active, onHistoryBrowsingChange])
  useLayoutEffect(() => () => onHistoryBrowsingChange?.(false), [onHistoryBrowsingChange])
  useEffect(() => {
    if (Platform.OS !== 'android' || !composerHistory.active) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      composerHistory.cancel()
      return true
    })
    return () => back.remove()
  }, [composerHistory.active, composerHistory.cancel])
  const nextTurnControls =
    !task.bot &&
    !!snapshot?.queuedTurnSettingsSupported &&
    !!agent &&
    (!!editing || task.status === 'running' || !!task.queue?.length || !!turnSettings)
  const composerAgent =
    agent && nextTurnControls ? applyTurnSettings(agent, turnSettings ?? undefined) : agent
  const { modelName, catalog: modelCatalog } = useModelCatalog(composerAgent)
  const modelLabel = taskHarnessLabel(
    nextTurnControls && turnSettings ? { ...task, modelSelection: undefined } : task,
    composerAgent,
    snapshot?.acpInstallations,
    modelName,
    modelCatalog?.harness?.name,
  )
  const automaticModel =
    !(nextTurnControls && turnSettings) &&
    (task.modelSelection === 'auto' || task.modelSelection === 'smart')
  const selectedModel =
    modelCatalog && selectedCatalogModel(modelCatalog, composerAgent?.model ?? '')
  const reasoning = automaticModel
    ? task.modelSelectionDifficulty || 'auto'
    : composerAgent?.reasoning || selectedModel?.defaultReasoning
  const reasoningLabel = reasoning
    ? (() => {
        const short = reasoningShortLabel(reasoning)
        return short !== reasoning
          ? short
          : (modelReasoningLevels(modelCatalog, composerAgent?.model ?? '').find(
              (effort) => effort.id === reasoning,
            )?.name ?? reasoning)
      })()
    : 'Default'
  const agentSummary: ComposerAgentSummary = {
    agent: composerAgent,
    automatic:
      !(nextTurnControls && turnSettings) &&
      (task.modelSelection === 'auto' || task.modelSelection === 'smart')
        ? task.modelSelection
        : undefined,
    model: modelLabel,
    reasoning: reasoningLabel,
    ultra: reasoning === 'ultra',
    fast: isFastServiceTier(serviceTierValue(composerAgent?.serviceTier)),
  }
  const pendingHarness = turnSettings ? undefined : task.pendingHarness?.harness
  const nextAgentSummary: ComposerAgentSummary =
    composerAgent && pendingHarness
      ? {
          agent: { ...composerAgent, ...pendingHarness },
          model:
            modelDisplayName(pendingHarness.model ?? '') ||
            harnessDisplayName(pendingHarness, snapshot?.acpInstallations),
          reasoning: reasoningShortLabel(pendingHarness.reasoning || 'default'),
          ultra: pendingHarness.reasoning === 'ultra',
          fast: isFastServiceTier(serviceTierValue(pendingHarness.serviceTier)),
        }
      : agentSummary
  const {
    call,
    commandCall,
    activeId,
    legacyDraftRuntimeId,
    botAvatarSig,
    studioItemsSig,
    dictationDevicesSig,
    machineName,
    multipleMachines,
  } = useRuntimeSelector(selectComposerRuntime, sameRuntimeFields)
  const dictationMenuActions = useMemo<MenuAction[]>(() => {
    let devices: Array<{
      runtimeId: string
      name: string
      connected: boolean
      supported: boolean
      modelSelection: boolean
    }> = []
    try {
      devices = dictationDevicesSig ? JSON.parse(dictationDevicesSig) : []
    } catch {
      devices = []
    }
    const activeRuntimeTarget =
      defaultDictationRuntimeId ?? (runtimeDictationIds?.length ? runtimeDictationIds[0] : null)
    const activeComputer = activeRuntimeTarget
      ? (devices.find((entry) => entry.runtimeId === activeRuntimeTarget) ?? null)
      : null
    const activeModel = resolveDictationModel(dictationModelId)
    const items: MenuAction[] = [
      {
        title: uiText('This phone (On-device speech)'),
        label: uiText('This phone (On-device speech)'),
        icon: !activeRuntimeTarget ? 'check' : 'phone',
        disabled: false,
        onPress: () => updateMobilePreferences(defaultDictationPreferencePatch(null)),
      },
      ...devices.map((entry) => {
        const selected = activeRuntimeTarget === entry.runtimeId
        const title = entry.connected
          ? entry.name
          : uiText('{value0} · Offline', { value0: entry.name })
        return {
          title,
          label: uiText('Use {value0} for dictation', { value0: entry.name }),
          icon: selected ? ('check' as const) : ('device' as const),
          disabled: false,
          onPress: () => updateMobilePreferences(defaultDictationPreferencePatch(entry.runtimeId)),
        }
      }),
    ]
    if (activeComputer?.modelSelection) {
      for (const model of dictationModelList) {
        const selected = activeModel.id === model.id
        items.push({
          title: `${model.name} · ${model.sizeLabel}`,
          label: uiText('Use {value0} speech model', { value0: model.name }),
          icon: selected ? 'check' : 'waveform',
          disabled: false,
          onPress: () => updateMobilePreferences({ dictationModelId: model.id }),
        })
      }
    }
    items.push({
      title: uiText('Speech settings'),
      label: uiText('Speech settings'),
      icon: 'settings',
      disabled: false,
      onPress: () => router.push('/settings/speech'),
    })
    return items
  }, [
    dictationDevicesSig,
    defaultDictationRuntimeId,
    runtimeDictationIds,
    dictationModelId,
    uiText,
  ])
  const stashRuntimeId = activeId
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([])
  const stagedFiles = useRef(new Map<string, StagedAttachment>())
  const retryStageAttachment = useCallback(
    (clientAttachmentId: string) => {
      const entry = [...stagedFiles.current.entries()].find(
        ([, item]) => item.clientAttachmentId === clientAttachmentId,
      )
      if (!entry) return
      const [key, existing] = entry
      const retrying: StagedAttachment = {
        ...existing,
        state: 'uploading',
        updatedAt: new Date().toISOString(),
      }
      stagedFiles.current.set(key, retrying)
      setStagedAttachments(Array.from(stagedFiles.current.values()))
      void call('/api/tasks/attachments/stage', retrying, Schema.Unknown)
        .then(() => {
          const latest = stagedFiles.current.get(key)
          if (latest && latest.state === 'uploading') {
            stagedFiles.current.set(key, {
              ...latest,
              state: 'ready',
              updatedAt: new Date().toISOString(),
            })
            setStagedAttachments(Array.from(stagedFiles.current.values()))
          }
        })
        .catch(() => {
          const latest = stagedFiles.current.get(key)
          if (latest && latest.state === 'uploading') {
            stagedFiles.current.set(key, {
              ...latest,
              state: 'failed',
              updatedAt: new Date().toISOString(),
            })
            setStagedAttachments(Array.from(stagedFiles.current.values()))
          }
        })
    },
    [call],
  )
  useEffect(() => {
    // Publishing a stage can refresh the draft with new copies of the same files.
    const previous = stagedFiles.current
    const current = new Map<string, StagedAttachment>()
    const files =
      connected && snapshot?.stagedAttachmentUploadsSupported ? actions.draftAttachments : undefined
    const now = new Date().toISOString()
    for (const file of files ?? []) {
      const key = JSON.stringify([activeId, actions.threadScope, task.id, file.id])
      const last = previous.get(key)
      if (!attaching && last?.state === 'failed') {
        current.set(key, last)
        continue
      }
      const state = attaching && last?.state !== 'ready' ? 'uploading' : 'ready'
      if (last?.state === state) {
        current.set(key, last)
        continue
      }
      const item: StagedAttachment = {
        id: file.id,
        clientAttachmentId: file.id,
        draftId: task.id,
        taskId: task.id,
        name: file.name,
        mimeType: file.mime ?? 'application/octet-stream',
        sizeBytes: file.size ?? 0,
        state,
        createdAt: last?.createdAt ?? now,
        updatedAt: now,
      }
      current.set(key, item)
      void call('/api/tasks/attachments/stage', item, Schema.Unknown).catch(() => {
        const latest = stagedFiles.current.get(key)
        if (latest === item) {
          stagedFiles.current.set(key, {
            ...latest,
            state: 'failed',
            updatedAt: new Date().toISOString(),
          })
          setStagedAttachments(Array.from(stagedFiles.current.values()))
        }
      })
    }
    stagedFiles.current = current
    const next = Array.from(current.values())
    if (
      next.length !== stagedAttachments.length ||
      next.some((item, index) => item !== stagedAttachments[index])
    ) {
      setStagedAttachments(next)
    }
  }, [
    connected,
    snapshot?.stagedAttachmentUploadsSupported,
    activeId,
    actions.threadScope,
    stagedAttachments,
    actions.draftAttachments,
    attaching,
    task.id,
    call,
  ])
  const checkoutEditable = !task.bot && engineCheckoutEditable
  const checkoutAction = useAction()
  const [turnModelOpen, setTurnModelOpen] = useApplicationState(false)
  const turnModelSheet = useRef<SheetHandle>(null)
  const [advanced, setAdvanced] = useApplicationState(false)
  useEffect(() => setAdvanced(false), [task.id, task.repositoryId, setAdvanced])
  const [machineMoving, setMachineMoving] = useApplicationState(false)
  const [linkingProjects, setLinkingProjects] = useApplicationState(false)
  const linkedProjectsAction = useAction()
  const [asideCreating, setAsideCreating] = useState(false)
  const [asideBusy, setAsideBusy] = useState(false)
  const asideRequest = useRef(false)
  const asideAttempt = useRef<{ id: string; text: string } | undefined>(undefined)
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const fork = useForkDraft({
    task,
    draft,
    turnSettings,
    disabled:
      actionBusy ||
      machineMoving ||
      checkoutAction.busy ||
      asideCreating ||
      linkedProjectsAction.busy ||
      attaching ||
      dictation.active ||
      !!editing ||
      !!(agent && permissionPolicyUIIssue(agent, snapshot?.permissionPolicySupported === true)),
  })
  const busy =
    actionBusy ||
    machineMoving ||
    fork.busy ||
    checkoutAction.busy ||
    asideCreating ||
    linkedProjectsAction.busy
  const modelSettingsDisabled =
    busy ||
    (!!editing && !nextTurnControls) ||
    (task.status === 'running' &&
      !nextTurnControls &&
      !(task.bot && snapshot?.pendingBotHarnessSupported)) ||
    !!task.archivedAt
  const [focused, setFocused] = useApplicationState(false),
    [trayFocused, setTrayFocused] = useState(false),
    [settings, setSettings] = useApplicationState(false),
    [permissionsOpen, setPermissionsOpen] = useApplicationState(false),
    [sandboxOpen, setSandboxOpen] = useApplicationState(false),
    [permissionsError, setPermissionsError] = useState(''),
    [checkout, setCheckout] = useApplicationState(false)
  const [draftTools, setDraftTools] = useState<'stash' | 'context'>()
  const toolsTrigger = useRef<ComponentRef<typeof View>>(null)
  const messageTrigger = useRef<ComponentRef<typeof View>>(null)
  const [toolsAnchor, setToolsAnchor] = useState<MenuAnchor | null>(null)
  const [effortMenu, setEffortMenu] = useState<EffortMenu | null>(null)
  const [messageActions, setMessageActions] = useState<MenuAnchor | null>(null)
  useEffect(
    () => setMessageActions(null),
    [task.id, task.status, editing?.messageId, stashRuntimeId],
  )
  useEffect(() => {
    setDraftTools(undefined)
    setToolsAnchor(null)
  }, [task.id, stashRuntimeId])
  const repository = snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId)
  const composerResources = taskResources(
    {
      ...task,
      repositoryId: task.bot ? '' : task.repositoryId,
      botMention: snapshot?.botInvocationResourcesSupported ? task.botMention : undefined,
      ...(turnSettings?.harness && {
        agentId: '',
        agentOverrides: undefined,
        harness: turnSettings.harness,
      }),
    },
    {
      agents: snapshot?.workspace.agents ?? [],
      repositories: snapshot?.workspace.repositories ?? [],
      tasks: snapshot?.workspace.tasks,
    },
    snapshot?.defaults,
  )
  // Resource names are stable during streaming; do not rerender the native input for output.
  const skillNames = composerResources.skills.map((skill) => skill.name).join('\n')
  const serverNames = composerResources.mcpServers
    .filter((server) => server.enabled)
    .map((server) => server.name)
    .join('\n')
  const agentRepository = task.bot ? undefined : repository
  const chipResources = useMemo(
    () => ({
      skills: skillNames ? skillNames.split('\n').map((name) => ({ name })) : [],
      mcpServers: serverNames
        ? serverNames.split('\n').map((name) => ({ name, enabled: true }))
        : [],
      agents: resolveScopedAgents(
        snapshot?.defaults,
        agentRepository,
        snapshot?.workspace.agents ?? [],
      ),
      bots: parseBotAvatarSignature(botAvatarSig),
      studioItems: parseStudioItemsSignature(studioItemsSig),
    }),
    [
      skillNames,
      serverNames,
      snapshot?.defaults,
      agentRepository,
      snapshot?.workspace.agents,
      botAvatarSig,
      studioItemsSig,
    ],
  )
  // Prefetch harness availability while the composer is open so opening the model sheet is instant.
  useHarnessAvailability(
    task.bot ? undefined : task.repositoryId,
    chipResources.agents,
    containerSandboxEnabled(taskContainerSandbox(task, snapshot?.defaults, agentRepository)),
    { taskId: task.id },
    connected && !task.archivedAt && !task.archived,
  )
  const [draftFocus, setDraftFocus] = useState<string>()
  const selection = useRef<DraftSelection | undefined>(undefined)
  const [caret, setCaret] = useState(0)
  const focus = useCallback(() => {
    setFocused(true)
    // The request is met. Keeping it would open the keyboard again when the field remounts.
    setDraftFocus(undefined)
  }, [setFocused])
  const blur = useCallback(() => setFocused(false), [setFocused])
  const select = useCallback(
    (value: DraftSelection) => {
      selection.current = value
      setCaret(value.end)
    },
    [setCaret],
  )
  const meter = contextMeter(task)
  const nextPrompt = useNextPrompt({
    task,
    enabled:
      !task.bot &&
      connected &&
      snapshot?.promptSuggestionsEnabled === true &&
      !draft.text.trim() &&
      !actions.draftAttachments?.length &&
      !attaching &&
      !dictation.active &&
      !editing &&
      !submitting,
    scope: actions.threadScope,
    request: call,
  })
  const type = useCallback(
    (text: string) => {
      if (
        !task.bot &&
        nextPrompt.text &&
        draft.text.length === 0 &&
        (text === ' ' || text === '\t')
      ) {
        draft.update(nextPrompt.text, 'keyboard')
        nextPrompt.dismiss()
        return
      }
      draft.update(text, 'keyboard')
    },
    [draft, nextPrompt, task.bot],
  )
  const asideCurrent = useOperationGuard(JSON.stringify([activeId, task.id, draft.key]))
  const askAside = async (text: string) => {
    if (
      !!editing ||
      !!draft.pendingFork ||
      !!draft.pendingRestore ||
      !onAsk ||
      !connected ||
      !draft.ready ||
      busy ||
      asideRequest.current ||
      dictation.active ||
      task.archivedAt
    )
      return
    if (!text.trim()) {
      onAsk()
      return
    }
    if (text.length > 20000) {
      Alert.alert(
        uiText('Side chat message too long'),
        uiText('Side chat drafts can contain up to 20,000 characters.'),
      )
      return
    }
    asideRequest.current = true
    setAsideBusy(true)
    setAsideCreating(true)
    try {
      if (!activeId) throw new Error('Choose the thread’s computer first.')
      if (!asideAttempt.current || asideAttempt.current.text !== text)
        asideAttempt.current = { id: randomUUID(), text }
      const id = await prepareRuntimeSideThread(
        activeId,
        task.id,
        asideAttempt.current.id,
        text,
        text,
        legacyDraftRuntimeId,
      )
      if (!asideCurrent()) return
      const chat = await call(
        '/api/tasks/side-thread/create',
        { id: task.id, childId: id, objective: text },
        mutableStruct({ id: Schema.String }),
      )
      await finishRuntimeSideThread(activeId, task.id, id)
      if (!asideCurrent() || latestDraft.current.key !== draft.key) return
      if (latestDraft.current.key === draft.key && latestDraft.current.text === text)
        draft.update('')
      asideAttempt.current = undefined
      dismissComposerKeyboard()
      router.push(taskHref(activeId, chat.id))
    } catch (cause) {
      Alert.alert(
        uiText('Could not start side chat'),
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      asideRequest.current = false
      setAsideBusy(false)
      setAsideCreating(false)
    }
  }
  const commandAction = useAction()
  const compactDisabled =
    !connected ||
    busy ||
    commandAction.busy ||
    task.status === 'running' ||
    !!task.archived ||
    !!task.archivedAt ||
    !task.sessionId ||
    !!task.queue?.length
  const hasGit = !!repository && !repository.kind
  const notificationBlocked = !!(
    turnModelOpen ||
    checkout ||
    settings ||
    linkingProjects ||
    messageActions ||
    toolsAnchor ||
    attachmentPicker.editor
  )
  useLayoutEffect(() => {
    if (notificationBlocked) return blockAccessibleNotificationInputs()
  }, [notificationBlocked])
  const checkoutLabel = task.existingWorktreePath
    ? `Existing worktree · ${task.existingWorktreePath.split(/[\\/]/).at(-1)}`
    : task.execution === 'worktree'
      ? `New worktree${task.worktreeBaseBranch ? ` · ${task.worktreeBaseBranch}` : ''}`
      : `Local checkout${repository?.branch ? ` · ${repository.branch}` : ''}`
  const worktreeAction = useAction()
  const [worktrees, setWorktrees] = useApplicationState<WorktreeChoices | null>(null)
  const [choosingWorktree, setChoosingWorktree] = useApplicationState(false)
  const loadWorktrees = () => {
    setChoosingWorktree(true)
    worktreeAction.act(() =>
      commandCall(
        '/api/scm/worktrees/choices',
        { repositoryId: task.repositoryId },
        worktreeChoicesSchema,
      ).pipe(Effect.tap((list) => Effect.sync(() => setWorktrees(list)))),
    )
  }
  useEffect(() => {
    if (commandAction.error) Alert.alert(uiText('Could not run the command'), commandAction.error)
  }, [commandAction.error])
  const runCommand = (id: ComposerCommandId) => {
    if (id === 'compact') {
      const { path, input } = taskCompactionRequest(
        task,
        randomUUID(),
        snapshot?.queuePausePreservationSupported === true,
      )
      return commandAction.act(() => commandCall(path, input, responses.ok))
    }
    if (id === 'review')
      return commandAction.act(() =>
        commandCall(
          '/api/tasks/message',
          { id: task.id, messageId: randomUUID(), text: REVIEW_PROMPT, review: true },
          responses.ok,
        ),
      )
    if (id === 'new-session')
      return Alert.alert(
        uiText('Start a new agent session?'),
        uiText('The next message starts the agent fresh, with this conversation as context.'),
        [
          { text: uiText('Cancel'), style: 'cancel' },
          {
            text: uiText('Start fresh'),
            onPress: () =>
              commandAction.act(() =>
                commandCall('/api/tasks/new-session', { id: task.id }, responses.ok),
              ),
          },
        ],
      )
  }
  const backupTurnId = taskUndoBackupId(task)
  const car = useCarMode()
  // Car mode starts with speech; the regular composer is one tap away for a passenger.
  const [typing, setTyping] = useApplicationState(false)
  const active = useComposerActive(
    focused ||
      trayFocused ||
      hasInput ||
      !!editing ||
      attaching ||
      serverUploads.uploads.length > 0 ||
      dictation.active ||
      composerHistory.active ||
      turnModelOpen ||
      settings ||
      permissionsOpen ||
      sandboxOpen,
  )
  // Model and access stay visible for a first message. A thread in progress rests as one row,
  // unless its next message runs with other settings or cannot run at all.
  const startingThread = firstMessage && task.status === 'draft'
  const agentIssue =
    composerAgent &&
    permissionPolicyUIIssue(composerAgent, snapshot?.permissionPolicySupported === true)
  const nextTurnOverride = !!pendingHarness || (nextTurnControls && !!turnSettings)
  const restingAgentLine = !startingThread && (nextTurnOverride || !!agentIssue)
  const fieldEditable =
    !actions.backgroundSubmitting &&
    draft.ready &&
    (!busy ||
      (submitting &&
        !editing &&
        !machineMoving &&
        !fork.busy &&
        !checkoutAction.busy &&
        !asideCreating &&
        !linkedProjectsAction.busy)) &&
    !dictation.active &&
    !task.archivedAt
  const showOptions = !minimalComposer || active
  const canBrowseHistory =
    composerHistory.available &&
    !composerHistory.loading &&
    !busy &&
    !attaching &&
    !dictation.active
  const canAskAside =
    !task.bot &&
    !task.sideThread &&
    !editing &&
    !!onAsk &&
    task.messages.length > 0 &&
    connected &&
    !busy &&
    !asideBusy &&
    draft.ready &&
    !dictation.active &&
    !task.archivedAt &&
    !draft.pendingFork &&
    !draft.pendingRestore
  const showFork = !task.bot && hasGit && !!task.repositoryId
  const actionPolicy =
    actions.actionPolicy ??
    resolveThreadComposerActions({
      threadKind: task.bot ? 'bot' : 'normal',
      botPaused: task.bot?.state === 'paused',
      running: task.status === 'running',
      stopping,
      queueCount: task.queue?.length ?? 0,
      queuePaused: task.queuePaused === true,
      headPaused: task.queue?.[0]?.paused === true,
      hasMessages: task.messages.length > 0,
      isDraftStatus: task.status === 'draft' || (task.status as string) === 'idle',
      hasTurnSettings: Boolean(turnSettings),
      planMode: plan,
      pendingSteer: Boolean(task.queue?.some((item) => item.steering)),
      preferredRunningAction: 'queue',
      stoppedChildResume: stoppedChildVersion(task) !== undefined,
      capabilities: {
        directMessageSupported: snapshot?.directMessageSupported === true,
        promptQueueStagingSupported: stageSupported,
        queuePausePreservationSupported: snapshot?.queuePausePreservationSupported === true,
      },
    })
  const showBackgroundStart =
    !!onStartInBackground &&
    !editing &&
    !task.messages.length &&
    actionPolicy.bucket === 'idle_empty'
  const backgroundStartActions: MenuAction[] = showBackgroundStart
    ? [
        {
          title: actions.backgroundSubmitting
            ? uiText('Starting in background…')
            : uiText('Start in background'),
          label: uiText('Start in background'),
          icon: 'sendBackground' as const,
          disabled: machineMoving || !canSend || !actions.canStartInBackground || fork.busy,
          onPress: () => {
            if (!onStartInBackground) return
            const configuration = {
              ...task,
              draftTurnSettings: actions.turnSettings ?? undefined,
              draftPlan: actions.plan,
            }
            send('queue', (attemptId) => onStartInBackground(configuration, attemptId))
          },
        },
      ]
    : []
  const isRunningBucket =
    actionPolicy.bucket === 'running' || actionPolicy.bucket === 'running_stopping'
  const forkMenuActions: MenuAction[] =
    showFork && (stageSupported || isRunningBucket)
      ? [
          {
            title: uiText('Fork'),
            label: uiText('Fork'),
            icon: 'changes' as const,
            disabled: !canSend || busy || !!turnSettings || plan,
            onPress: fork.start,
          },
        ]
      : []
  const pausedQueueActions: MenuAction[] =
    actionPolicy.bucket === 'idle_paused_queue'
      ? [
          ...(actionPolicy.allowedActions.includes('sendNow')
            ? [
                {
                  title: uiText('Send now'),
                  label: uiText('Send now'),
                  icon: 'send' as const,
                  disabled: !canSend || busy,
                  onPress: () => send('direct'),
                },
              ]
            : []),
          ...(actionPolicy.allowedActions.includes('queue')
            ? [
                {
                  title: uiText('Add to queue'),
                  label: uiText('Add to queue'),
                  icon: 'queue' as const,
                  disabled: !canSend || busy,
                  onPress: () => send('stage'),
                },
              ]
            : []),
        ]
      : []
  const runningMenuActions: MenuAction[] = isRunningBucket
    ? [
        {
          title: uiText('Queue follow-up'),
          label: uiText('Queue follow-up'),
          icon: 'queue' as const,
          disabled: !canSend || busy,
          onPress: () => send('queue'),
        },
        ...(actionPolicy.bucket === 'running'
          ? [
              {
                title: uiText('Steer agent'),
                label: uiText('Steer agent'),
                icon: 'steer' as const,
                disabled: !canSend || busy || !actionPolicy.canSteer,
                onPress: () => send('steer'),
              },
            ]
          : []),
        {
          title: uiText('Stop'),
          label: uiText('Stop'),
          icon: 'stop' as const,
          disabled: !connected || stopping || machineMoving,
          onPress: stop,
        },
      ]
    : []
  const messageMenuActions: MenuAction[] = [
    ...backgroundStartActions,
    ...pausedQueueActions,
    ...forkMenuActions,
    ...runningMenuActions,
  ]
  const showMessageMenu = !editing && messageMenuActions.length > 0
  const draftMenuActions: Array<MenuAction & { botAllowed?: boolean }> = [
    {
      title: uiText('Message history'),
      label: uiText('Message history'),
      icon: 'history',
      disabled: !canBrowseHistory,
      onPress: composerHistory.begin,
    },
    ...(!task.bot && planSupported && !showPlanButton
      ? [
          {
            title: plan ? uiText('Turn off Plan') : uiText('Plan'),
            label: uiText('Plan'),
            icon: 'checklist' as const,
            disabled: busy || !!task.archivedAt || (!plan && !!planModeIssue(agent)),
            onPress: () => setPlan(!plan),
          },
        ]
      : []),
    ...(
      [
        { source: 'camera', title: uiText('Camera'), icon: 'camera' },
        { source: 'photos', title: uiText('Photos'), icon: 'fileImage' },
        { source: 'files', title: uiText('Files'), icon: 'attach' },
      ] as const
    ).map(({ source, title, icon }) => ({
      title,
      label: title,
      icon,
      botAllowed: true,
      disabled:
        (!!editing && !snapshot?.fullTurnSettingsSupported) ||
        !connected ||
        busy ||
        attaching ||
        dictation.active ||
        !!task.archivedAt,
      onPress: () => attachmentPicker.select(source),
    })),
    {
      title: uiText('Upload file to server'),
      label: uiText('Upload file to server'),
      icon: 'attach',
      botAllowed: true,
      disabled:
        !connected ||
        busy ||
        attaching ||
        dictation.active ||
        !!task.archivedAt ||
        !snapshot?.serverFileUploadsSupported,
      onPress: serverUploads.pickFiles,
    },
    {
      title: uiText('Paste Image'),
      label: uiText('Paste Image'),
      icon: 'fileImage',
      botAllowed: true,
      disabled:
        (!!editing && !snapshot?.fullTurnSettingsSupported) ||
        !connected ||
        busy ||
        attaching ||
        dictation.active ||
        !!task.archivedAt,
      onPress: attachmentPicker.pasteImage,
    },
    ...draftSyncMenuActions(actions.draftSync, uiText),
    {
      title: uiText('Stashed drafts'),
      label: uiText('Stashed drafts'),
      icon: 'save',
      disabled:
        !stashRuntimeId ||
        !!editing ||
        busy ||
        !draft.ready ||
        dictation.active ||
        !!task.archivedAt ||
        !!task.archived ||
        !!task.example,
      onPress: () => setDraftTools('stash'),
    },
    {
      title: uiText('Attach thread context'),
      label: uiText('Attach thread context'),
      icon: 'chat',
      disabled:
        !connected ||
        !!editing ||
        busy ||
        !draft.ready ||
        attaching ||
        !!task.archivedAt ||
        !!task.archived ||
        !!task.example,
      onPress: () => setDraftTools('context'),
    },
  ]
  const visibleDraftMenuActions: MenuAction[] = task.bot
    ? draftMenuActions.filter((item) => item.botAllowed)
    : draftMenuActions
  const canDictate = draft.ready && !busy && !task.archivedAt && !attaching
  const dictationStatus = dictation.isStarting
    ? 'Starting microphone…'
    : dictation.isStopping
      ? 'Finishing dictation…'
      : dictation.isRecording
        ? 'Listening…'
        : dictation.state?.status === 'cleaning'
          ? 'Cleaning up…'
          : dictation.state?.status === 'failed'
            ? 'Original kept. Cleanup unavailable.'
            : dictation.state?.status === 'done'
              ? 'Dictation cleaned up'
              : ''
  const selectProject = async (repository: Repository, autoProject?: boolean) => {
    if (latestDraft.current.pendingFork)
      throw new Error('Resolve the pending fork before changing its project or computer')
    const next = {
      ...(autoProject
        ? changeTaskAutoProject(
            task,
            snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId),
            repository,
            snapshot?.defaults,
            snapshot?.workspace.agents,
            snapshot?.autoProjectModelSelection ?? 'inherit',
          )
        : changeTaskProject(
            task,
            snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId),
            repository,
            snapshot?.defaults,
            snapshot?.workspace.agents,
          )),
      autoProject,
      autoProjectExecution: autoProject ? task.autoProjectExecution : undefined,
    }
    const fields = [
      'repositoryId',
      'autoProject',
      'autoProjectExecution',
      'agentId',
      'agentOverrides',
      'harness',
      'harnessCustomized',
      'modelSelection',
      'execution',
      'setupCommand',
      'worktreeFromOrigin',
      'worktreeIncludeChanges',
      'existingWorktreePath',
      'worktreeBaseBranch',
    ] as const
    await patch(
      Object.fromEntries(
        fields.map((field) => [field, { before: task[field] ?? null, after: next[field] ?? null }]),
      ),
    )
  }
  const canDirectPermissions =
    !task.bot &&
    !!composerAgent &&
    (!nextTurnControls || snapshot?.fullTurnSettingsSupported === true)
  const permissionsDisabled = modelSettingsDisabled || (!connected && !nextTurnControls)
  const scopedAgents = useMemo(
    () =>
      resolveScopedAgents(
        snapshot?.defaults,
        task.bot ? undefined : repository,
        snapshot?.workspace.agents ?? [],
      ),
    [snapshot?.defaults, task.bot, repository, snapshot?.workspace.agents],
  )
  const applyPermissions = (next: Agent) => {
    if (permissionsDisabled) return
    const issue = permissionPolicyUIIssue(next, snapshot?.permissionPolicySupported === true)
    if (issue) {
      setPermissionsError(issue)
      return
    }
    if (!supportsAccess(next.provider, next.permission)) {
      setPermissionsError('This access mode is unavailable for this harness.')
      return
    }
    setPermissionsError('')
    if (nextTurnControls) {
      setTurnSettings(agentTurnSettings(next, true))
      return
    }
    const changes = taskHarnessChanges(task, taskHarnessSelection(task), next)
    act(() => patch(changes))
  }
  const showStartModes =
    !task.bot && !!renderAbove && firstMessage && task.status === 'draft' && checkoutEditable
  const startModeDisabled =
    (!connected && !onSelectRemote) ||
    busy ||
    !draft.ready ||
    attaching ||
    dictation.active ||
    !!draft.pendingFork ||
    !!task.archivedAt ||
    !!task.archived ||
    !!task.example ||
    !!task.pullRequest ||
    !!task.workItem ||
    !!actions.draftAttachments?.length
  const setupSheet = useRef<SheetHandle>(null)
  const serverPickerRef = useRef<(() => void) | null>(null)
  const afterSetup = (open: () => void) => {
    if (setupSheet.current) setupSheet.current.dismiss(open)
    else open()
  }
  const targetSelector = (
    renderControls?: ComponentProps<typeof TaskMachineSelector>['renderControls'],
    openServersRef?: ComponentProps<typeof TaskMachineSelector>['openServersRef'],
  ) => (
    <TaskMachineSelector
      renderControls={renderControls}
      openServersRef={openServersRef}
      present={afterSetup}
      task={task}
      text={draft.text}
      readText={async () =>
        actions.composerInput?.current
          ? await actions.composerInput.current.readText().catch(() => latestDraft.current.text)
          : latestDraft.current.text
      }
      disabled={startModeDisabled}
      onMoving={setMachineMoving}
      onSelectRemote={
        onSelectRemote
          ? async (...args) => {
              if (latestDraft.current.pendingFork)
                throw new Error('Resolve the pending fork before changing its computer')
              return onSelectRemote(...args)
            }
          : undefined
      }
      onAuto={async () => {
        const repository = snapshot?.workspace.repositories.find((repo) => repo.kind === 'scratch')
        if (!repository) throw new Error('The private thread folder is unavailable.')
        await selectProject(repository, true)
      }}
      onProjectChange={async (repository, preserveAuto) => {
        if (repository.id === task.repositoryId && (preserveAuto || !task.autoProject)) return
        await selectProject(repository, preserveAuto ? task.autoProject : undefined)
      }}
    />
  )
  const startSandboxSupported = showStartModes && snapshot?.containerSandboxSupported === true
  const startSandboxEnabled =
    startSandboxSupported &&
    containerSandboxEnabled(taskContainerSandbox(task, snapshot?.defaults, repository))
  const startRuntimeVisible = showStartModes && (multipleMachines || !!machineName)
  const startSandboxColor = startSandboxEnabled ? colors.accent : colors.muted
  const machineSelector = showStartModes ? null : targetSelector()
  const startModes = showStartModes
    ? targetSelector(
        (_project, _server, scope) => (
          <View style={{ width: '100%', maxWidth: 420, alignItems: 'center', gap: 10 }}>
            {scope}
            {(startRuntimeVisible || startSandboxSupported) && (
              <View
                testID="Start thread runtime controls"
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                }}
              >
                {startRuntimeVisible && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Task server')}
                    accessibilityValue={{ text: machineName }}
                    accessibilityState={{ disabled: startModeDisabled }}
                    disabled={startModeDisabled}
                    onPress={() => {
                      if (dictation.active) dictation.stop()
                      dismissComposerKeyboard()
                      serverPickerRef.current?.()
                    }}
                    style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', flexShrink: 1 }}
                  >
                    <Surface glass interactive={!startModeDisabled} borderRadius={999}>
                      <View
                        style={{
                          minWidth: 44,
                          minHeight: 34,
                          opacity: startModeDisabled ? 0.5 : 1,
                          paddingHorizontal: 12,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <RuntimeIcon icon={snapshot?.runtimeIcon} size={13} color={colors.muted} />
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 12,
                            fontWeight: '500',
                            color: colors.muted,
                            flexShrink: 1,
                          }}
                        >
                          {machineName}
                        </Text>
                        <Icon name="down" size={10} color={colors.muted} />
                      </View>
                    </Surface>
                  </Pressable>
                )}
                {startSandboxSupported && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Container sandbox')}
                    accessibilityValue={{
                      text: startSandboxEnabled ? uiText('Mise sandbox') : uiText('Host'),
                    }}
                    accessibilityState={{ disabled: startModeDisabled || !connected }}
                    disabled={startModeDisabled || !connected}
                    onPress={() => {
                      if (dictation.active) dictation.stop()
                      dismissComposerKeyboard()
                      setSandboxOpen(true)
                    }}
                    style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}
                  >
                    <Surface
                      glass
                      interactive={!(startModeDisabled || !connected)}
                      borderRadius={999}
                    >
                      <View
                        style={{
                          minWidth: 44,
                          minHeight: 34,
                          opacity: startModeDisabled || !connected ? 0.5 : 1,
                          paddingHorizontal: 12,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <Icon
                          name={startSandboxEnabled ? 'stack' : 'device'}
                          size={13}
                          color={startSandboxColor}
                        />
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 12, fontWeight: '500', color: startSandboxColor }}
                        >
                          {startSandboxEnabled ? uiText('Sandbox') : uiText('Host')}
                        </Text>
                        <Icon name="down" size={10} color={startSandboxColor} />
                      </View>
                    </Surface>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        ),
        serverPickerRef,
      )
    : null
  const dockedStartDetails = showStartModes
    ? targetSelector((project) => (
        <StartThreadDetailsDrawer
          task={task}
          repository={repository}
          snapshot={snapshot}
          connected={connected}
          focused={focused}
          busy={startModeDisabled}
          hasGit={hasGit}
          checkoutLabel={checkoutLabel}
          permissionLabel={composerAgent ? uiText(permissionPolicyLabel(composerAgent)) : undefined}
          projectControl={project}
          sheetRef={setupSheet}
          onOpenLinkProjects={() => afterSetup(() => setLinkingProjects(true))}
          onOpenCheckout={() => afterSetup(() => setCheckout(true))}
          onOpenPermissions={
            canDirectPermissions
              ? () =>
                  afterSetup(() => {
                    setPermissionsError('')
                    setPermissionsOpen(true)
                  })
              : undefined
          }
          onChangeAutoExecution={(value) =>
            void checkoutAction.run(() =>
              patch({
                autoProjectExecution: {
                  before: task.autoProjectExecution ?? null,
                  after: value ?? null,
                },
              }),
            )
          }
        />
      ))
    : null
  const setup =
    checkoutEditable ||
    (!task.bot && task.execution === 'worktree' && task.pullRequest && !task.checkoutBranch) ? (
      <>
        {checkoutEditable && (
          <View testID="Task setup" style={{ gap: 8, width: '100%' }}>
            {machineSelector}
            {repository?.kind === 'scratch' && !task.autoProject && (
              <Action
                secondary
                label={
                  task.linkedCheckouts?.length
                    ? uiText('Link projects ({value0})', { value0: task.linkedCheckouts.length })
                    : uiText('Link projects')
                }
                disabled={busy || !connected || !draft.ready || attaching || dictation.active}
                onPress={() => {
                  dismissComposerKeyboard()
                  setLinkingProjects(true)
                }}
              />
            )}
            {!dictation.active && (
              <ThreadSandboxChoice
                task={task}
                disabled={busy || !connected}
                onChange={(containerSandbox) =>
                  act(() =>
                    patch({
                      containerSandbox: {
                        before: task.containerSandbox ?? null,
                        after: containerSandbox,
                      },
                    }),
                  )
                }
              />
            )}
            {(task.autoProject || hasGit) && !dictation.active && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Advanced')}
                accessibilityState={{ expanded: advanced }}
                onPress={() => setAdvanced(!advanced)}
                style={[styles.row, { minHeight: 44, paddingHorizontal: 12 }]}
              >
                <Text style={[styles.muted, { flex: 1 }]}>{uiText('Advanced')}</Text>
                <Icon name={advanced ? 'down' : 'next'} size={14} color={colors.muted} />
              </Pressable>
            )}
            {advanced && (
              <View style={{ gap: 8 }}>
                {task.autoProject && snapshot?.autoProjectSelectionEnabled === true && (
                  <View
                    accessibilityLabel={uiText('Scope checkout')}
                    style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}
                  >
                    {(
                      [
                        { label: uiText('Project defaults'), value: undefined },
                        { label: uiText('New worktrees'), value: 'worktree' },
                        { label: uiText('Local checkouts'), value: 'main' },
                      ] as const
                    ).map(({ label, value }) => (
                      <Pressable
                        key={label}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{
                          selected: task.autoProjectExecution === value,
                          disabled: busy,
                        }}
                        disabled={busy}
                        onPress={() =>
                          void checkoutAction.run(() =>
                            patch({
                              autoProjectExecution: {
                                before: task.autoProjectExecution ?? null,
                                after: value ?? null,
                              },
                            }),
                          )
                        }
                        style={[
                          styles.row,
                          { padding: 10, borderRadius: 10, backgroundColor: colors.surface },
                        ]}
                      >
                        <Icon
                          name={task.autoProjectExecution === value ? 'check' : 'folder'}
                          size={16}
                        />
                        <Text style={styles.text}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {hasGit && !task.autoProject && !dictation.active && (
                  <Pressable
                    testID="Checkout & branch"
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Checkout & branch')}
                    accessibilityValue={{ text: checkoutLabel }}
                    accessibilityState={{
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => {
                      dismissComposerKeyboard()
                      setCheckout(true)
                    }}
                    style={({ pressed }) => ({
                      minWidth: 44,
                      minHeight: 44,
                      borderRadius: 12,
                      backgroundColor: pressed ? colors.selection : colors.surface,
                      flexWrap: 'nowrap',
                      paddingHorizontal: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      opacity: busy ? 0.5 : 1,
                    })}
                  >
                    <Icon
                      name={task.execution === 'worktree' ? 'changes' : 'folder'}
                      size={14}
                      color={colors.muted}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.muted,
                        {
                          flex: 1,
                        },
                      ]}
                    >
                      {checkoutLabel}
                    </Text>
                    <Icon name="down" size={10} color={colors.muted} />
                  </Pressable>
                )}
              </View>
            )}
          </View>
        )}
        {task.execution === 'worktree' && task.pullRequest && !task.checkoutBranch && (
          <Text style={styles.muted}>
            {task.pullRequest.checkoutMode === 'pr-branch'
              ? uiText('PR branch in new worktree:')
              : uiText('New worktree from')}{' '}
            {task.pullRequest.headBranch ||
              uiText('PR #{value0}', { value0: task.pullRequest.number })}
          </Text>
        )}
      </>
    ) : null
  // A moved thread stays readable here, but only its destination accepts new input.
  if (task.machineHandoff)
    return (
      <>
        {renderAbove?.(null)}
        <MachineHandoffNotice handoff={task.machineHandoff} taskId={task.id} />
      </>
    )
  if (
    snapshot?.questions.some(
      (question) =>
        taskInputVisible(snapshot.workspace.tasks, task.id, question) &&
        question.prompt.blocking !== false,
    )
  )
    return (
      <>
        {renderAbove?.(null)}
        <ComposerActivity
          task={task}
          questionId={questionId}
          secureInputActive={secureInputActive}
        />
        <View
          style={[
            styles.content,
            {
              paddingVertical: 8,
            },
          ]}
        >
          <Action label={uiText('Stop')} disabled={!connected || stopping} onPress={stop} />
          {!!error && <Text style={styles.error}>{error}</Text>}
        </View>
      </>
    )
  if (car && !typing)
    return (
      <>
        {renderAbove?.(null)}
        <ComposerActivity
          task={task}
          questionId={questionId}
          secureInputActive={secureInputActive}
        />
        <CarComposer task={task} onType={() => setTyping(true)} />
      </>
    )
  const input = (menuActions: MenuAction[]) => (
    <FileDropTarget
      key={actions.threadScope}
      enabled={
        connected &&
        draft.ready &&
        !busy &&
        !attaching &&
        !dictation.active &&
        !task.archivedAt &&
        (!editing || !!snapshot?.fullTurnSettingsSupported)
      }
      upload={attachmentPicker.upload}
      pointerEvents={floatOverContent ? 'box-none' : undefined}
      testID="Composer"
      style={[
        styles.content,
        contentColumn.conversation,
        {
          paddingHorizontal: 12,
          paddingTop: 6,
          paddingBottom: !dictation.active
            ? focused
              ? 8
              : Math.max(8, insets.bottom)
            : focused
              ? 20
              : Math.max(20, insets.bottom),
          gap: 4,
        },
      ]}
    >
      {snapshot && !snapshot.retryUsesCurrentFiles && backupTurnId && (
        <Text style={styles.muted}>
          {uiText('Update the runtime to review the saved Undo backup.')}
        </Text>
      )}
      {snapshot?.retryUsesCurrentFiles && backupTurnId && (
        <Action
          secondary
          label={uiText('Review saved Undo backup')}
          disabled={!connected || commandAction.busy}
          onPress={() =>
            Alert.alert(
              uiText('Review saved Undo backup'),
              uiText(
                'Keep the current files and add backup recovery instructions to this conversation.',
              ),
              [
                { text: uiText('Cancel'), style: 'cancel' },
                {
                  text: uiText('Keep current files'),
                  onPress: () =>
                    commandAction.act(() =>
                      commandCall(
                        '/api/tasks/turn/review-backup',
                        { id: task.id, turnId: backupTurnId },
                        responses.ok,
                      ),
                    ),
                },
              ],
            )
          }
        />
      )}
      {!task.bot && meter && meter.level !== 'ok' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            commandAction.busy ? uiText('Compacting context') : uiText('Compact context')
          }
          accessibilityHint={meter.label}
          accessibilityState={{ disabled: compactDisabled }}
          disabled={compactDisabled}
          style={{
            alignSelf: 'flex-end',
            minHeight: 44,
            justifyContent: 'center',
            opacity: compactDisabled ? 0.4 : 1,
          }}
          onPress={() => runCommand('compact')}
        >
          {({ pressed }) => (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : 'transparent',
              }}
            >
              {commandAction.busy ? (
                <ActivityIndicator size="small" color={colors.muted} />
              ) : (
                <Icon name="collapse" size={12} color={colors.muted} />
              )}
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {commandAction.busy ? uiText('Compacting…') : uiText('Compact context')}
              </Text>
            </View>
          )}
        </Pressable>
      )}
      {!renderAbove && setup}
      {editing && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 8 }}>
          <Text style={[styles.muted, { flex: 1 }]}>
            {task.queue?.some((message) => message.id === editing.messageId)
              ? uiText('Edit queued message')
              : uiText(
                  'This message already started or was removed. Your edit is kept in the composer.',
                )}
          </Text>
          <Action
            secondary
            label={uiText('Cancel edit')}
            disabled={busy || attaching || dictation.active}
            onPress={cancelEdit}
          />
        </View>
      )}
      {dockedStartDetails}
      <Animated.View
        layout={transition}
        pointerEvents={floatOverContent ? 'box-none' : undefined}
        testID="Composer surface"
      >
        <ComposerActivity
          task={task}
          attached
          questionId={questionId}
          secureInputActive={secureInputActive}
        />
        <Surface
          glass
          interactive
          borderRadius={designTokens.radius.composer}
          testID="Composer input surface"
          style={{
            borderRadius: designTokens.radius.composer,
            padding: COMPOSER_PADDING,
            gap: 0,
            ...(focused ? { borderColor: colors.muted } : {}),
          }}
        >
          <View style={{ position: 'relative' }}>
            <MessageAttachments
              taskId={task.id}
              files={actions.draftAttachments}
              remove={editing ? actions.removeEditAttachment : undefined}
              removable
              edit={attachmentPicker.edit}
              attachText={attachmentPicker.attachText}
              disabled={
                (!!editing && !snapshot?.fullTurnSettingsSupported) ||
                busy ||
                attaching ||
                (!!draft.pendingFork && !draft.pendingFork.accepted)
              }
              onBusy={setAttaching}
            />
            {stagedAttachments.length > 0 && (
              <View style={{ paddingHorizontal: 10 }}>
                <MobileStagedUploadsStrip
                  attachments={stagedAttachments}
                  onRetry={retryStageAttachment}
                />
              </View>
            )}
            {serverUploads.uploads.length > 0 && (
              <View style={{ gap: 6, paddingHorizontal: 10, paddingBottom: 6 }}>
                {serverUploads.uploads.map((item) => {
                  const percent =
                    item.total > 0 ? Math.min(100, Math.round((item.loaded / item.total) * 100)) : 0
                  return (
                    <View
                      key={item.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 20 }}>
                          {item.name}
                        </Text>
                        <Text
                          style={[
                            styles.muted,
                            { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          {`${fileSizeLabel(item.loaded)} / ${fileSizeLabel(item.total)} · ${percent}%`}
                        </Text>
                        <View
                          style={{
                            height: 3,
                            borderRadius: 2,
                            overflow: 'hidden',
                            backgroundColor: colors.border,
                          }}
                        >
                          <View
                            style={{
                              height: 3,
                              width: `${percent}%`,
                              backgroundColor: colors.accent,
                            }}
                          />
                        </View>
                      </View>
                      <IconButton
                        label={uiText('Cancel upload')}
                        icon="close"
                        color={colors.muted}
                        onPress={() => serverUploads.cancel(item.id)}
                      />
                    </View>
                  )
                })}
              </View>
            )}
            {!task.bot && nextPrompt.text && (
              <View style={{ flexDirection: 'row', gap: 8, padding: 10 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Use suggested next prompt')}
                  style={{ flex: 1 }}
                  onPress={() => {
                    draft.update(nextPrompt.text)
                    nextPrompt.dismiss()
                  }}
                >
                  <Text style={{ color: colors.muted, fontSize: 13 }}>{nextPrompt.text}</Text>
                </Pressable>
                <IconButton
                  label={uiText('Dismiss suggested next prompt')}
                  icon="close"
                  color={colors.muted}
                  onPress={nextPrompt.dismiss}
                />
              </View>
            )}
            {!task.bot && nextPrompt.error && (
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                <InterfaceText values={{ value0: nextPrompt.error }}>
                  {'Prompt suggestion unavailable. {value0}'}
                </InterfaceText>
              </Text>
            )}
            {focused && !composerHistory.active && (
              <FileMentions
                taskId={task.id}
                repositoryId={agentRepository?.id}
                provider={composerAgent?.provider}
                antigravity={isAntigravityHarness(composerAgent)}
                text={draft.text}
                caret={caret}
                resources={composerResources}
                agents={chipResources.agents}
                onChange={draft.update}
                stickyReasoning={modelMentionStickyReasoning}
                onStickyReasoning={(sticky) =>
                  updateMobilePreferences({ modelMentionStickyReasoning: sticky })
                }
                onEffortMenu={setEffortMenu}
                onSideChat={canAskAside ? (text) => void askAside(text) : undefined}
                onCommand={
                  !editing && (task.messages.length || task.queue?.length || task.turns?.length)
                    ? runCommand
                    : undefined
                }
                prompts={projectPrompts(
                  !task.bot
                    ? snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId)
                    : undefined,
                  snapshot?.defaults,
                )}
              />
            )}
            {/* Keep the input mounted in the same position while its toolbar expands. */}
            <ComposerHistoryGesture
              enabled={canBrowseHistory}
              browsing={composerHistory.active}
              begin={composerHistory.begin}
              older={composerHistory.older}
              newer={composerHistory.newer}
            >
              {(composerHistory.loading || composerHistory.error) && (
                <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
                  <Text accessibilityRole="text" style={styles.muted}>
                    {composerHistory.loading
                      ? uiText('Loading message history…')
                      : composerHistory.error}
                  </Text>
                  {!composerHistory.active && (
                    <Action secondary label={uiText('Cancel')} onPress={composerHistory.cancel} />
                  )}
                </View>
              )}
              {composerHistory.active && (
                <View
                  testID="Composer history browser"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingLeft: 12,
                    paddingRight: 8,
                    gap: 8,
                  }}
                >
                  <View
                    accessible
                    accessibilityRole="adjustable"
                    accessibilityLabel={uiText('Message history')}
                    accessibilityHint={uiText(
                      'Swipe right for older messages and left for newer messages. Typing or sending uses this text. Cancel restores your draft.',
                    )}
                    accessibilityValue={{
                      text:
                        composerHistory.index === -1
                          ? uiText('Current draft')
                          : uiText('Message history'),
                    }}
                    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                    onAccessibilityAction={({ nativeEvent }) => {
                      if (nativeEvent.actionName === 'increment') composerHistory.older()
                      if (nativeEvent.actionName === 'decrement') composerHistory.newer()
                    }}
                    style={{ flex: 1, minWidth: 0, gap: 2 }}
                  >
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {composerHistory.index === -1
                        ? uiText('Current draft')
                        : uiText('Message history')}
                    </Text>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      <InterfaceText>{'← Newer · Older →'}</InterfaceText>
                    </Text>
                  </View>
                  <Action secondary label={uiText('Cancel')} onPress={composerHistory.cancel} />
                </View>
              )}
              <Animated.View
                layout={transition}
                testID="Composer input row"
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  minHeight: 44,
                  paddingBottom: !showOptions && restingAgentLine ? COMPOSER_AGENT_LINE : 0,
                }}
              >
                <View
                  style={{
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <ComposerField
                    inputRef={actions.composerInput}
                    resources={chipResources}
                    focusKey={editing?.session ?? draftFocus}
                    key={editing?.session ?? draft.key}
                    onFocus={focus}
                    onBlur={blur}
                    onSelectionChange={select}
                    onPasteCopiedImages={attachmentPicker.pasteCopiedImages}
                    onRichContentImage={(image) => {
                      void attachmentPicker.upload([image]).catch((cause: unknown) => {
                        Alert.alert(
                          uiText('Could not attach dropped files'),
                          cause instanceof Error ? cause.message : String(cause),
                        )
                      })
                    }}
                    placeholder={
                      editing
                        ? uiText('Edit queued message…')
                        : dictation.isRecording
                          ? uiText('Listening…')
                          : task.archivedAt
                            ? uiText('Restore this archived thread to continue')
                            : firstMessage
                              ? uiText('Send a message…')
                              : actions.effectiveRunning
                                ? uiText('Add a follow-up…')
                                : uiText('Ask a follow-up…')
                    }
                    value={draft.text}
                    revision={draft.revision}
                    onChangeText={type}
                    onSubmitMessage={canSend && !fork.busy ? () => send() : undefined}
                    editable={fieldEditable}
                    showOptions={showOptions}
                    trailingControlCount={2}
                  />
                </View>
                {showOptions && (
                  // Keep a draft's line width unchanged when the keyboard is dismissed.
                  <Animated.View
                    entering={reveal}
                    exiting={conceal}
                    layout={transition}
                    style={{ width: 44, minHeight: 44, flexShrink: 0 }}
                  >
                    {focused && (
                      <Animated.View entering={reveal} exiting={conceal}>
                        <IconButton
                          label={uiText('Dismiss keyboard')}
                          variant="plain"
                          icon="keyboard"
                          color={colors.muted}
                          onPress={() => dismissComposerKeyboard()}
                        />
                      </Animated.View>
                    )}
                  </Animated.View>
                )}
                {/* Stay at the row's trailing edge when the keyboard button disappears on blur. */}
              </Animated.View>
              {dictation.active && (
                <View
                  testID="Dictation toolbar"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    minHeight: 44,
                    paddingLeft: 12,
                    gap: 8,
                  }}
                >
                  {dictation.isRecording && !dictation.isStopping ? (
                    <DictationWaveform
                      active
                      color={colors.accent}
                      getLevel={dictation.getLevel}
                      subscribeLevel={dictation.subscribeLevel}
                    />
                  ) : (
                    <ActivityIndicator size="small" color={colors.muted} />
                  )}
                  <Text accessibilityLiveRegion="polite" style={[styles.muted, { flex: 1 }]}>
                    {dictationStatus}
                  </Text>
                  <Action
                    label={uiText('Finish dictation')}
                    disabled={dictation.isStopping}
                    onPress={dictation.stop}
                  />
                </View>
              )}
              <Animated.View
                layout={transition}
                testID="Composer toolbar"
                pointerEvents="box-none"
                style={[
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    minHeight: 44,
                  },
                  dictation.active && { display: 'none' },
                  !showOptions && {
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 0,
                    bottom: 0,
                  },
                ]}
              >
                {Platform.OS === 'ios' ? (
                  <IconButton
                    icon="add"
                    label={uiText('Add to draft')}
                    color={!showPlanButton && plan ? colors.accent : undefined}
                    disabled={
                      busy ||
                      dictation.active ||
                      !!task.archivedAt ||
                      !!task.archived ||
                      !!task.example
                    }
                    onPress={() => {}}
                    menuActions={menuActions}
                  />
                ) : (
                  <View ref={toolsTrigger} collapsable={false} style={{ width: 44, height: 44 }}>
                    {/* Keep the menu trigger in the TextInput responder tree so it retains the keyboard. */}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Add to draft')}
                      accessibilityState={{
                        expanded: !!toolsAnchor,
                        disabled:
                          busy ||
                          dictation.active ||
                          !!task.archivedAt ||
                          !!task.archived ||
                          !!task.example,
                      }}
                      disabled={
                        busy ||
                        dictation.active ||
                        !!task.archivedAt ||
                        !!task.archived ||
                        !!task.example
                      }
                      onPress={() => {
                        setMessageActions(null)
                        toolsTrigger.current?.measureInWindow((x, y, width, height) =>
                          setToolsAnchor({ x, y, width, height }),
                        )
                      }}
                      style={({ pressed }) => ({
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: pressed ? colors.selection : 'transparent',
                        opacity:
                          busy ||
                          dictation.active ||
                          task.archivedAt ||
                          task.archived ||
                          task.example
                            ? 0.4
                            : 1,
                      })}
                    >
                      <Icon
                        name="add"
                        size={20}
                        color={!showPlanButton && plan ? colors.accent : colors.text}
                      />
                    </Pressable>
                  </View>
                )}
                <View
                  pointerEvents="box-none"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    alignSelf: showOptions ? 'center' : 'flex-end',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  {!active && restingAgentLine && (
                    <ComposerAgentLine
                      summary={nextAgentSummary}
                      nextTurn={nextTurnOverride}
                      issue={agentIssue}
                      disabled={!fieldEditable}
                      onPress={() => setDraftFocus(randomUUID())}
                    />
                  )}
                  {!task.bot && turnModelOpen && agent && (
                    <Sheet
                      ref={turnModelSheet}
                      title={uiText('Agent & model')}
                      onClose={() => setTurnModelOpen(false)}
                    >
                      {snapshot?.fullTurnSettingsSupported ? (
                        <HarnessSettings
                          inline
                          task={task}
                          onClose={() => turnModelSheet.current?.dismiss()}
                          turn={{
                            value: turnSettings,
                            onChange: setTurnSettings,
                            beforeMessageId: editing?.messageId,
                          }}
                        />
                      ) : (
                        <TurnModelControls
                          task={task}
                          agent={agent}
                          value={turnSettings}
                          onChange={setTurnSettings}
                          disabled={busy || !!task.archivedAt}
                        />
                      )}
                    </Sheet>
                  )}
                  {!task.bot &&
                    showOptions &&
                    !dictation.active &&
                    planSupported &&
                    showPlanButton && (
                      <Animated.View entering={reveal} exiting={conceal}>
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityLabel={uiText('Plan')}
                          accessibilityHint={uiText(
                            'Runs the next message read-only and replies with a plan',
                          )}
                          accessibilityState={{
                            checked: plan,
                            disabled:
                              busy || !!task.archivedAt || (!plan && !!planModeIssue(agent)),
                          }}
                          disabled={busy || !!task.archivedAt || (!plan && !!planModeIssue(agent))}
                          onPress={() => setPlan(!plan)}
                          style={({ pressed }) => ({
                            minWidth: 44,
                            minHeight: 44,
                            paddingHorizontal: 6,
                            borderRadius: 10,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 3,
                            backgroundColor: pressed ? colors.selection : 'transparent',
                            opacity: busy || (!plan && !!planModeIssue(agent)) ? 0.5 : 1,
                          })}
                        >
                          <Icon
                            name="checklist"
                            size={15}
                            color={plan ? colors.accent : colors.muted}
                          />
                          <Text
                            style={[
                              styles.muted,
                              { fontSize: 12 },
                              plan && { color: colors.accent, fontWeight: '600' },
                            ]}
                          >
                            <InterfaceText>{'Plan'}</InterfaceText>
                          </Text>
                        </Pressable>
                      </Animated.View>
                    )}
                  {!task.bot &&
                    showOptions &&
                    !dictation.active &&
                    !(task.status === 'running' && hasInput) &&
                    showContextUsage &&
                    !!meter && (
                      <Animated.View entering={reveal} exiting={conceal}>
                        <Text
                          accessibilityLabel={meter.label}
                          style={{
                            fontSize: 12,
                            fontVariant: ['tabular-nums'],
                            color:
                              meter.level === 'full'
                                ? colors.error
                                : meter.level === 'warn'
                                  ? colors.warning
                                  : colors.muted,
                          }}
                        >
                          {meter.short}
                        </Text>
                      </Animated.View>
                    )}
                </View>
                <IconButton
                  variant="plain"
                  icon="microphone"
                  label={uiText('Dictate message')}
                  color={colors.muted}
                  disabled={!canDictate}
                  onPress={() => void dictation.start(selection.current)}
                  onLongPress={() => router.push('/settings/speech')}
                  menuActions={dictationMenuActions}
                />
                <View ref={messageTrigger} collapsable={false} style={{ width: 44, height: 44 }}>
                  <IconButton
                    variant="filled"
                    destructive={!editing && task.status === 'running' && !hasInput}
                    icon={
                      editing
                        ? 'send'
                        : actions.backgroundSubmitting
                          ? 'sendBackground'
                          : defaultSendMode === 'stage' && hasInput
                            ? 'queue'
                            : task.status === 'running'
                              ? hasInput
                                ? 'queue'
                                : 'stop'
                              : 'send'
                    }
                    label={
                      editing
                        ? uiText('Save changes')
                        : !connected && hasInput
                          ? uiText('Send when online')
                          : defaultSendMode === 'stage' && hasInput
                            ? uiText('Add to queue')
                            : task.status === 'running'
                              ? hasInput
                                ? uiText('Queue follow-up')
                                : uiText('Stop')
                              : snapshot?.stoppedChildResumeSupported &&
                                  stoppedChildVersion(task) !== undefined
                                ? uiText('Resume child with message')
                                : uiText('Send')
                    }
                    disabled={
                      machineMoving ||
                      (!editing && task.status === 'running' && !hasInput
                        ? !connected || stopping
                        : !canSend || fork.busy)
                    }
                    onPress={
                      !editing && task.status === 'running' && !hasInput ? stop : () => send()
                    }
                    menuActions={showMessageMenu ? messageMenuActions : undefined}
                    onLongPress={
                      showMessageMenu
                        ? () => {
                            setToolsAnchor(null)
                            messageTrigger.current?.measureInWindow((x, y, width, height) =>
                              setMessageActions({ x, y, width, height }),
                            )
                          }
                        : undefined
                    }
                  />
                </View>
              </Animated.View>
            </ComposerHistoryGesture>
          </View>
          <ActionMenu
            label={uiText('Message actions')}
            anchor={showMessageMenu ? messageActions : null}
            onClose={() => setMessageActions(null)}
            actions={messageMenuActions}
          />
          <ActionMenu
            label={uiText('Add to draft')}
            anchor={toolsAnchor}
            onClose={() => setToolsAnchor(null)}
            align="start"
            actions={menuActions}
          />
          <ActionMenu
            label={effortMenu?.label ?? ''}
            anchor={effortMenu?.anchor ?? null}
            onClose={() => setEffortMenu(null)}
            align="start"
            actions={effortMenu?.actions ?? []}
          />
          <DraftStash
            open={draftTools === 'stash'}
            onOpenChange={(open) => setDraftTools(open ? 'stash' : undefined)}
            key={JSON.stringify(['stash', stashRuntimeId, task.id])}
            scope={stashRuntimeId ? draftStashScope(stashRuntimeId, task.id) : undefined}
            getText={() => latestDraft.current.text}
            onChange={(value) => draft.update(value)}
            focus={() => setDraftFocus(randomUUID())}
            hasAttachments={!!actions.draftAttachments?.length || attaching}
            disabled={
              !!editing ||
              busy ||
              !draft.ready ||
              dictation.active ||
              !!task.archivedAt ||
              !!task.archived ||
              !!task.example
            }
          />
          <ThreadContextPicker
            open={draftTools === 'context'}
            onOpenChange={(open) => setDraftTools(open ? 'context' : undefined)}
            key={JSON.stringify(['context', stashRuntimeId, task.id])}
            taskId={task.id}
            attachmentBusy={attaching}
            disabled={
              !!editing ||
              busy ||
              !draft.ready ||
              !!task.archivedAt ||
              !!task.archived ||
              !!task.example
            }
            upload={attachmentPicker.uploadContext}
          />
          {!dictation.active && !!dictationStatus && (
            <View
              style={[
                styles.row,
                {
                  paddingLeft: 12,
                  paddingRight: 4,
                  gap: 8,
                  minHeight: 44,
                },
              ]}
            >
              {dictation.state?.status === 'cleaning' ? (
                <ActivityIndicator size="small" color={colors.muted} />
              ) : null}
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  styles.muted,
                  {
                    flexGrow: 1,
                    flexShrink: 1,
                    flexBasis: 120,
                  },
                ]}
              >
                {dictationStatus}
              </Text>
              {dictation.state?.status === 'cleaning' && (
                <Action
                  secondary
                  label={uiText('Keep original')}
                  onPress={dictation.keepOriginal}
                />
              )}
              {dictation.state?.status === 'done' && (
                <Action secondary label={uiText('Undo cleanup')} onPress={dictation.keepOriginal} />
              )}
              {dictation.state?.status === 'failed' && connected && (
                <Action secondary label={uiText('Retry cleanup')} onPress={dictation.retry} />
              )}
              {dictation.state?.status !== 'cleaning' && (
                <IconButton
                  variant="plain"
                  icon="close"
                  label={uiText('Dismiss dictation status')}
                  onPress={dictation.reset}
                />
              )}
            </View>
          )}
        </Surface>
      </Animated.View>
      {(active || startingThread) && !dictation.active && (
        <ComposerAgentTray
          summary={nextAgentSummary}
          nextTurn={nextTurnControls || !!pendingHarness}
          replacesLine={restingAgentLine}
          modelDisabled={modelSettingsDisabled}
          onOpenModel={() => {
            if (dictation.active) dictation.stop()
            dismissComposerKeyboard()
            if (nextTurnControls) setTurnModelOpen(true)
            else setSettings(true)
          }}
          accessAgent={canDirectPermissions ? composerAgent : undefined}
          accessDisabled={permissionsDisabled}
          onOpenAccess={() => {
            if (dictation.active) dictation.stop()
            dismissComposerKeyboard()
            setPermissionsError('')
            setPermissionsOpen(true)
          }}
          onFocusChange={setTrayFocused}
        />
      )}
      {!!dictation.state?.error && (
        <Text
          accessibilityRole="alert"
          style={[
            styles.muted,
            {
              paddingHorizontal: 8,
            },
          ]}
        >
          {dictation.state.error}
        </Text>
      )}
      {!!dictation.error && (
        <View
          style={{
            gap: 4,
            paddingHorizontal: 8,
          }}
        >
          <Text accessibilityRole="alert" style={styles.error}>
            {dictation.error}
          </Text>
          {dictation.permissionDenied ? (
            <Action
              secondary
              label={uiText('Open Settings')}
              onPress={() => act(() => Linking.openSettings())}
            />
          ) : (
            <Action
              secondary
              label={uiText('Speech settings')}
              onPress={() => router.push('/settings/speech')}
            />
          )}
        </View>
      )}
      {linkingProjects &&
        checkoutEditable &&
        repository?.kind === 'scratch' &&
        !task.autoProject && (
          <Sheet
            title={uiText('Linked projects')}
            onClose={() => setLinkingProjects(false)}
            busy={linkedProjectsAction.busy}
          >
            <LinkedCheckoutEditor
              value={task.linkedCheckouts ?? []}
              disabled={busy || !connected}
              onChange={(links) =>
                void linkedProjectsAction.run(() =>
                  patch({
                    linkedCheckouts: { before: task.linkedCheckouts ?? null, after: links },
                  }),
                )
              }
            />
            {!!linkedProjectsAction.error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {linkedProjectsAction.error}
              </Text>
            )}
          </Sheet>
        )}
      {checkout && checkoutEditable && hasGit && (
        <Sheet title={uiText('Checkout & branch')} onClose={() => setCheckout(false)}>
          <CheckoutChoice
            value={task.existingWorktreePath ? 'existing' : (task.execution ?? 'main')}
            branch={
              snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId)?.branch
            }
            disabled={busy || !connected}
            onChange={(execution) => {
              if (execution === 'existing') {
                loadWorktrees()
                return
              }
              act(() =>
                patch({
                  execution: { before: task.execution ?? null, after: execution },
                  existingWorktreePath: {
                    before: task.existingWorktreePath ?? null,
                    after: null,
                  },
                }),
              )
            }}
          />
          {choosingWorktree && (
            <View style={{ gap: 8 }}>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Choose a worktree on this computer. Threads using it share the same files, including uncommitted changes.'
                  }
                </InterfaceText>
              </Text>
              {!!worktreeAction.error && <Text style={styles.error}>{worktreeAction.error}</Text>}
              {worktrees?.worktrees.map((item) => (
                <Action
                  key={item.path}
                  secondary
                  label={`${item.branch || item.path.split('/').at(-1)}${item.dirty ? uiText(' · Changed files') : ''}`}
                  disabled={!connected || busy || worktreeAction.busy}
                  onPress={() =>
                    act(() =>
                      patch({
                        execution: { before: task.execution ?? null, after: 'worktree' },
                        existingWorktreePath: {
                          before: task.existingWorktreePath ?? null,
                          after: item.path,
                        },
                        worktreeBaseBranch: {
                          before: task.worktreeBaseBranch ?? null,
                          after: null,
                        },
                      }).then(() => setChoosingWorktree(false)),
                    )
                  }
                />
              ))}
              {worktrees && !worktrees.worktrees.length && (
                <Text style={styles.muted}>
                  <InterfaceText>{'No available worktrees for this project.'}</InterfaceText>
                </Text>
              )}
              {!worktrees && !worktreeAction.error && (
                <Text style={styles.muted}>
                  <InterfaceText>{'Loading worktrees…'}</InterfaceText>
                </Text>
              )}
            </View>
          )}
          {task.execution === 'worktree' && !task.pullRequest && !task.existingWorktreePath && (
            <>
              <Action
                secondary
                label={uiText('{value0}Include uncommitted changes', {
                  value0: task.worktreeIncludeChanges ? '✓ ' : '',
                })}
                disabled={busy || !connected}
                onPress={() =>
                  act(() =>
                    patch({
                      worktreeIncludeChanges: {
                        before: task.worktreeIncludeChanges ?? null,
                        after: !task.worktreeIncludeChanges,
                      },
                      worktreeBaseBranch: { before: task.worktreeBaseBranch ?? null, after: null },
                    }),
                  )
                }
              />
              {task.worktreeIncludeChanges ? (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {'Starts from current files, including changes. Source stays unchanged.'}
                  </InterfaceText>
                </Text>
              ) : (
                <WorktreeBasePicker
                  key={task.repositoryId}
                  repositoryId={task.repositoryId}
                  value={task.worktreeBaseBranch}
                  fromOrigin={task.worktreeFromOrigin}
                  onChange={(value) =>
                    act(() =>
                      patch({
                        worktreeBaseBranch: {
                          before: task.worktreeBaseBranch ?? null,
                          after: value,
                        },
                      }),
                    )
                  }
                />
              )}
            </>
          )}
        </Sheet>
      )}
      {showFork && !!turnSettings && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'Fork uses the thread’s settings. Select Use thread defaults to fork.'}
          </InterfaceText>
        </Text>
      )}
      {!!fork.pending && (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert">
            <InterfaceText>{'A fork request is waiting for this computer.'}</InterfaceText>
          </Text>
          <Text numberOfLines={3}>{fork.pending.text}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              label={uiText('Retry fork')}
              disabled={!connected || busy}
              onPress={fork.retry}
            />
            <Action
              destructive
              label={uiText('Discard fork request')}
              disabled={busy}
              onPress={fork.discard}
              secondary
            />
          </View>
        </View>
      )}
      {!!actions.pendingRestore && (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert">
            <InterfaceText>{'A queued message is waiting to return to this draft.'}</InterfaceText>
          </Text>
          <Text numberOfLines={3}>{actions.pendingRestore.text}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              label={uiText('Retry restore')}
              disabled={!connected || busy}
              onPress={actions.retryRestore}
            />
            <Action
              destructive
              label={uiText('Discard restore')}
              disabled={busy}
              onPress={actions.discardRestore}
              secondary
            />
          </View>
        </View>
      )}
      {attachmentPicker.attachmentSlots
        .filter((slot) => slot.status === 'preparing' || slot.status === 'unavailable')
        .map((slot) => (
          <View key={`slot-${slot.id}`} style={{ gap: 6 }}>
            <Text accessibilityRole={slot.status === 'unavailable' ? 'alert' : 'text'}>
              {slot.status === 'preparing'
                ? uiText('Preparing {value0}…', { value0: slot.name })
                : uiText('{value0} is unavailable.', { value0: slot.name })}
            </Text>
            {slot.status === 'unavailable' && (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Action
                  label={uiText('Retry {value0}', { value0: slot.name })}
                  disabled={busy || attaching}
                  onPress={() => attachmentPicker.retryUpload(slot.id)}
                />
                <Action
                  destructive
                  secondary
                  label={uiText('Remove {value0}', { value0: slot.name })}
                  disabled={busy || attaching}
                  onPress={() => attachmentPicker.discardFailedUpload(slot.id)}
                />
              </View>
            )}
          </View>
        ))}
      {editing &&
        attachmentPicker.lateEditAttachments.map((file) => (
          <View key={`late-${file.id}`} style={{ gap: 6 }}>
            <Text style={styles.muted}>
              {uiText('{value0} finished uploading for this queued edit.', { value0: file.name })}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Action
                label={uiText('Attach {value0}', { value0: file.name })}
                disabled={busy || attaching}
                onPress={() => attachmentPicker.recoverLateEditAttachment(file.id)}
              />
              <Action
                secondary
                destructive
                label={uiText('Discard')}
                disabled={busy || attaching}
                onPress={() => attachmentPicker.discardLateEditAttachment(file.id)}
              />
            </View>
          </View>
        ))}
      {attachmentPicker.failedUploads.map((file) => (
        <View key={file.id} style={{ gap: 8 }}>
          <Text accessibilityRole="alert">
            <InterfaceText values={{ value0: file.name }}>
              {'{value0} did not upload.'}
            </InterfaceText>
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Action
              label={uiText('Retry {value0}', { value0: file.name })}
              disabled={busy || attaching}
              onPress={() => attachmentPicker.retryUpload(file.id)}
            />
            <Action
              destructive
              secondary
              label={uiText('Remove {value0}', { value0: file.name })}
              disabled={busy || attaching}
              onPress={() => attachmentPicker.discardFailedUpload(file.id)}
            />
          </View>
        </View>
      ))}
      {actions.draftSync?.enabled && <DraftSyncNotice sync={actions.draftSync} />}
      {!!(
        error ||
        fork.error ||
        checkoutAction.error ||
        draft.error ||
        attachmentPicker.error ||
        serverUploads.error
      ) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error ||
            fork.error ||
            checkoutAction.error ||
            draft.error ||
            attachmentPicker.error ||
            serverUploads.error}
        </Text>
      )}
      {attachmentPicker.editor}
      {settings && <HarnessSettings task={task} onClose={() => setSettings(false)} />}
      {permissionsOpen && composerAgent && (
        <PermissionsSheet
          task={task}
          agent={composerAgent}
          agents={scopedAgents}
          sandboxed={containerSandboxEnabled(
            taskContainerSandbox(task, snapshot?.defaults, repository),
          )}
          permissionPolicySupported={snapshot?.permissionPolicySupported === true}
          disabled={permissionsDisabled}
          error={permissionsError}
          onChange={applyPermissions}
          onClose={() => {
            setPermissionsOpen(false)
            setPermissionsError('')
          }}
        />
      )}
      {sandboxOpen && startSandboxSupported && (
        <ThreadSandboxSheet
          task={task}
          disabled={startModeDisabled || !connected}
          onChange={(containerSandbox) =>
            act(() =>
              patch({
                containerSandbox: {
                  before: task.containerSandbox ?? null,
                  after: containerSandbox,
                },
              }),
            )
          }
          onClose={() => setSandboxOpen(false)}
        />
      )}
    </FileDropTarget>
  )
  const dock = (
    <QueueTemplates key={actions.threadScope} task={task}>
      {(action) => input(action ? [...visibleDraftMenuActions, action] : visibleDraftMenuActions)}
    </QueueTemplates>
  )
  if (floatOverContent && renderAbove) {
    return (
      <View style={{ flex: 1, position: 'relative' }}>
        {renderAbove(showStartModes ? null : setup, startModes, floatingHeight)}
        <View
          pointerEvents="box-none"
          onLayout={(event) => {
            const next = Math.ceil(event.nativeEvent.layout.height)
            if (next > 0) {
              setFloatingHeight((previous) => (Math.abs(previous - next) >= 1 ? next : previous))
            }
          }}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
          }}
        >
          {dock}
        </View>
      </View>
    )
  }
  return (
    <>
      {renderAbove?.(showStartModes ? null : setup, startModes)}
      {dock}
    </>
  )
}
