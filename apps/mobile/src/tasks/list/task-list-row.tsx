import { threadInputLabel, useInterfaceText } from '@dovo/studio-core/interface-language'
import { subscribeClock } from '@dovo/studio-core/clock'
import { BotAvatar } from '../../bots/bot-avatar'
import { router } from 'expo-router'
import { WorkspaceTypeBadge } from '../../workspace/type-badge'
import type { NestedThread } from '@dovo/protocol'
import { HarnessIcon } from '../../agents/harness-icon'
import { useCachedModelCatalog } from '../../agents/use-model-catalog'
import { harnessNames } from '../creation/harness-choices'
import {
  directorWorkerClaim,
  hasUnreadTaskActivity,
  forgePullTarget,
  isDirector,
  pullRepositoryIdentity,
  pullStackLabel,
  taskPullLinks,
  taskPullStatusFor,
  threadChildCount,
  taskRunningSubagentCount,
  threadInputSummary,
  threadInputText,
} from '@dovo/protocol'
import {
  Archive,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Compass,
  AlarmClock,
  CloudOff,
  FilePenLine,
  Hourglass,
  MessageCircleDashed,
  MessageCircleQuestion,
  Network,
  Pin,
  Pause,
  SquareTerminal,
  Save,
  type LucideIcon,
} from 'lucide-react-native'
import { Icon } from '../../ui/controls/icon'
import { Surface } from '../../ui/layout/surface'
import { Image, Linking, View, useWindowDimensions } from 'react-native'
// Keep row presses in the pan recognizer's native gesture system so swipes cancel taps.
import { Pressable } from 'react-native-gesture-handler'
import { Text } from '../../ui/content/text'
import {
  projectIcon,
  projectIconColor,
  projectIconInitials,
  acpHarnessName,
  resolveTaskAgent,
  type RuntimeTask,
} from '@dovo/protocol'
import { PullRequestIcon, usePullRequestColor } from '../../ui/content/pull-request-icon'
import { ActiveNestedSubagents } from './active-nested-subagents'
import { DeviceLabel } from './device-label'
import { TaskRowMenu } from './task-row-menu'
import { useOptionalTaskListUndo } from './task-list-undo'
import { listActiveDirectors } from '../directors/director-api'
import { MoveToDirectorSheet } from '../directors/move-to-director-sheet'
import { useRuntime } from '../../runtime/connection/provider'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { pullHref } from '../../shell/source-route'
import { TaskSwipeActions } from './task-swipe-actions'
import { isSnoozed, taskIsWorking } from '@dovo/protocol'
import { chooseSnoozeDuration, useTaskLifecycle } from '../detail/use-task-lifecycle'
import { useTheme } from '../../ui/theme'
import { taskRowPresentation, workingThreadAge } from './task-row-status'
import { memo, useCallback, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react'
import { useScreenActive } from '../../runtime/state/app-active'
import { usePowerConstrained } from '../../runtime/state/power'
import type { TaskListOwner } from './task-list-projection'
import * as mobilePreferences from '../../runtime/preferences/app-preferences'
import type {
  MobilePreferences,
  ThreadSwipeAction,
} from '../../runtime/preferences/app-preferences'
import {
  formatTime,
  useCarMode,
  useWorkspaceRowLayout,
} from '../../runtime/preferences/app-preferences'
const defaultPrimarySwipe = (): ThreadSwipeAction => 'settle'
const defaultSecondarySwipe = (): ThreadSwipeAction => 'snooze'
import {
  quietMetadataOpacity,
  WorkspaceRowContent,
  type WorkspaceRowValues,
} from '../../workspace/row-content'
import { useTaskListUndo } from './task-list-undo'
import { taskListActionHandlers } from './task-list-action'

const statusIcons: Record<string, LucideIcon> = {
  Paused: Pause,
  Draft: FilePenLine,
  Working: CircleDashed,
  'Was working': CloudOff,
  Done: CircleCheck,
  Failed: CircleX,
  Stopped: CircleStop,
  Snoozed: AlarmClock,
  Waiting: Hourglass,
  Settled: CircleCheck,
  Archived: Archive,
  'Needs input': MessageCircleQuestion,
  'Saving changes': Save,
}
const subscribeSecond = (listener: () => void) => subscribeClock(1000, listener)
const subscribeFifteenSeconds = (listener: () => void) => subscribeClock(15_000, listener)
const subscribeMinute = (listener: () => void) => subscribeClock(60_000, listener)
const subscribeNothing = () => () => {}

export type TaskListRowActions = {
  open: (key: string) => void
  details: (key: string) => void
  select?: (key: string) => void
}
function TaskListRowView({
  row,
  needsInput = row.needsInput,
  thread,
  inputText,
  owner,
  now,
  testID,
  disabled,
  commands,
  selectionActive = false,
  selected = false,
  current = false,
  showDevice = true,
  density,
  cardPosition,
  borderless = false,
  showTypeIndicator = false,
  showPinBadge = false,
  hideProject = false,
  showActiveSubagents = true,
}: {
  /** Which computer ran a task is noise when only one computer is saved. */
  showDevice?: boolean
  showTypeIndicator?: boolean
  showPinBadge?: boolean
  hideProject?: boolean
  showActiveSubagents?: boolean
  density: MobilePreferences['threadDensity']
  cardPosition?: 'single' | 'first' | 'middle' | 'last'
  borderless?: boolean
  row: RuntimeTask
  /** Includes attention from spawned work without replacing the stable row projection. */
  needsInput?: boolean
  thread?: NestedThread
  /** What the thread waits for, on lists that do not build a thread tree. */
  inputText?: string
  owner: TaskListOwner
  now: number
  testID: string
  disabled: boolean
  commands: TaskListRowActions
  selectionActive?: boolean
  selected?: boolean
  current?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, mode, styles, highContrast } = useTheme()
  const { fontScale } = useWindowDimensions()
  const rowElement = useRef<ComponentRef<typeof View>>(null)
  const pullAnchorElement = useRef<ComponentRef<typeof View>>(null)
  const rowHeight = useRef(0)
  const [pullPosition, setPullPosition] = useState<{
    left: number
    top: number
    width: number
    offsetY: number
  } | null>(null)
  // Keep the independent 44-point control aligned with the inline metadata slot.
  const positionPullShortcut = useCallback(() => {
    const row = rowElement.current
    if (!row) return
    pullAnchorElement.current?.measureLayout(row, (left, y, width, height) => {
      const middle = y + height / 2
      const top = Math.max(0, Math.min(middle - 22, rowHeight.current - 44))
      const offsetY = middle - top - 22
      setPullPosition((previous) =>
        previous?.left === left &&
        previous.top === top &&
        previous.width === width &&
        previous.offsetY === offsetY
          ? previous
          : { left, top, width, offsetY },
      )
    })
  }, [])
  const onOpen = useCallback(() => commands.open(row.key), [commands, row.key])
  const onDetails = useCallback(() => commands.details(row.key), [commands, row.key])
  const onSelect = useCallback(() => commands.select?.(row.key), [commands, row.key])

  const task = row.task,
    repository = owner.repository,
    agent = resolveTaskAgent(task, owner.agents)
  const pulls = taskPullLinks(task).sort(
    (a, b) => Number(b.url === task.pullStatus?.url) - Number(a.url === task.pullStatus?.url),
  )
  const pullStatus = pulls[0] ? taskPullStatusFor(task, pulls[0].url) : undefined
  const [pullsOpen, setPullsOpen] = useState(false)
  const [moveToDirectorOpen, setMoveToDirectorOpen] = useState(false)
  const [pullError, setPullError] = useState('')
  const pullSheet = useRef<SheetHandle>(null)
  const openPull = (url: string) => {
    setPullError('')
    const identity = repository && pullRepositoryIdentity(repository)
    const target = forgePullTarget(url, identity ? [{ identity }] : [])
    if (target) {
      router.push(
        pullHref(
          owner.profile.id,
          repository && identity === target.identity ? repository.id : target.url,
          target.number,
          target,
        ),
      )
    } else {
      void Linking.openURL(url).catch((error: unknown) =>
        setPullError(error instanceof Error ? error.message : String(error)),
      )
    }
  }
  const viewPulls = () => {
    if (pulls.length === 1) openPull(pulls[0]!.url)
    else if (pulls.length > 1) setPullsOpen(true)
  }
  const pullColor = usePullRequestColor(pullStatus?.state, pullStatus?.draft)
  const failedChecks = pullStatus?.state === 'open' && pullStatus.checks === 'failed'
  const effectivePullColor = failedChecks ? colors.error : pullColor
  const executionDevice = row.runtimeName
  const { modelName, catalog } = useCachedModelCatalog(agent, owner.profile)
  const providerName = agent
    ? (acpHarnessName(agent, owner.acpInstallations) ??
      catalog?.harness?.name ??
      harnessNames[agent.provider])
    : ''
  const lifecycle = useTaskLifecycle(task, row.runtimeId)
  const undo = useTaskListUndo()
  const actions = {
    ...lifecycle,
    busy: lifecycle.busy || undo.busy,
    ...taskListActionHandlers(
      task,
      owner.profile,
      owner.taskListUndoSupported,
      lifecycle,
      undo.run,
    ),
  }
  const car = useCarMode()
  const [menuOpen, setMenuOpen] = useState(false)
  const holdActions = car || disabled ? undefined : () => setMenuOpen(true)
  const savedLayout = useWorkspaceRowLayout('thread')
  const layout = car ? undefined : savedLayout
  const minimal = !car && density === 'minimal'
  const dense = !car && density === 'compact'
  const compactGroup = !!cardPosition && dense
  const flat = borderless || compactGroup
  const {
    state,
    age: snapshotAge,
    label: snapshotStatus,
  } = task.bot?.state === 'paused' &&
  !task.archived &&
  !task.archivedAt &&
  row.online &&
  !needsInput &&
  !taskIsWorking(task)
    ? { state: 'Paused', age: '', label: 'Paused' }
    : taskRowPresentation(task, needsInput, row.online, now)
  const screenActive = useScreenActive()
  const powerConstrained = usePowerConstrained()
  const liveAgeSubscribe =
    !screenActive || state !== 'Working' || !snapshotAge
      ? subscribeNothing
      : snapshotAge.endsWith('s')
        ? powerConstrained
          ? subscribeFifteenSeconds
          : subscribeSecond
        : subscribeMinute
  const liveAge = useSyncExternalStore(
    liveAgeSubscribe,
    () => workingThreadAge(task, state, Date.now()),
    () => '',
  )
  const age = liveAge || snapshotAge
  const status = liveAge ? `${state} · ${liveAge}` : snapshotStatus
  const inputLabel =
    row.online && !task.archived && !task.archivedAt
      ? threadInputLabel(thread && threadInputSummary(thread), uiText) ||
        (needsInput ? uiText('Needs input') : '')
      : ''
  const waitingFor = !inputLabel ? undefined : thread ? threadInputText(thread) : inputText
  const done = state === 'Done'
  const failed = !needsInput && !done && status.startsWith('Failed')
  const displayProject = owner.displayProject ?? repository
  const general = !!task.bot || repository?.kind === 'scratch'
  const projectName = task.bot
    ? task.bot.role
    : displayProject?.kind === 'scratch'
      ? 'No Project'
      : row.projectName || 'No Project'
  const working = taskIsWorking(task) && !needsInput
  const stateColor = needsInput
    ? colors.warning
    : failed
      ? colors.error
      : done || state === 'Settled'
        ? colors.success
        : working
          ? colors.accent
          : colors.muted
  const branch =
    task.checkoutBranch ??
    (task.execution === 'worktree' ? 'Worktree' : repository?.branch) ??
    'Project checkout'
  const branchDisplay = branch.replace(/^dovo\//, '')
  const icon = projectIcon(displayProject)
  const StatusIcon = !row.online
    ? CloudOff
    : inputLabel
      ? MessageCircleQuestion
      : state
        ? statusIcons[state]
        : undefined
  const settled = task.archived || !!task.archivedAt
  const draft = task.status === 'draft' && !settled
  const unread = hasUnreadTaskActivity(task)

  const titleLineHeight = minimal ? 20 : dense ? 22 : 23
  const titleHeight = Math.ceil(titleLineHeight * fontScale)
  const metadataLineHeight = dense || minimal ? 18 : 19
  const metadataHeight = Math.max(18, Math.ceil(metadataLineHeight * fontScale))
  const rowGap = compactGroup ? 3 : dense ? 4 : 6
  const contentHeight = metadataHeight + titleHeight + rowGap
  const openRowHeight = minimal
    ? Math.max(46, titleHeight + 20)
    : (compactGroup ? 16 : dense ? 20 : 28) + contentHeight
  const badgeSize = settled ? 16 : minimal ? 20 : dense ? 24 : 26
  const comfortable = !car && !minimal && !dense && !settled
  const contextSize = dense || minimal ? 13 : 14
  const contextText = { fontSize: contextSize, lineHeight: metadataLineHeight }
  const metadataText = { ...contextText, opacity: quietMetadataOpacity(mode, highContrast) }
  const generalDotColor = needsInput
    ? colors.warning
    : failed
      ? colors.error
      : working
        ? colors.accent
        : done
          ? colors.success
          : settled
            ? colors.done
            : colors.muted
  const projectColor = projectIconColor(displayProject)
  const monogramBg = highContrast ? projectColor : `${projectColor}${mode === 'dark' ? '4d' : '24'}`
  const monogramTextColor = highContrast ? colors.onSaturated : colors.text
  const monogramSize = settled ? badgeSize : badgeSize - 2
  const projectImage = (
    <View
      style={{
        width: badgeSize,
        height: badgeSize,
        borderRadius: badgeSize / 2,
        overflow: 'hidden',
        backgroundColor: displayProject?.kind === 'scratch' || icon ? colors.surface : undefined,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {displayProject?.kind === 'scratch' ? (
        <MessageCircleDashed size={settled ? 14 : minimal ? 16 : 18} color={generalDotColor} />
      ) : icon ? (
        <Image
          accessible={false}
          source={{ uri: icon }}
          style={{ width: badgeSize, height: badgeSize }}
        />
      ) : (
        <View
          style={{
            width: monogramSize,
            height: monogramSize,
            borderRadius: monogramSize / 2,
            backgroundColor: monogramBg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{
              color: monogramTextColor,
              fontSize: 11,
              fontWeight: '600',
              letterSpacing: 0.2,
            }}
          >
            {projectIconInitials(displayProject, row.projectName || 'P').slice(0, settled ? 1 : 2)}
          </Text>
        </View>
      )}
    </View>
  )
  const projectBadge = task.bot ? (
    <BotAvatar botId={task.id} avatar={task.bot.avatar} name={task.title} size={badgeSize} round />
  ) : (
    projectImage
  )
  const leadingBadge = (
    <View style={{ width: badgeSize, height: badgeSize, flexShrink: 0, position: 'relative' }}>
      {projectBadge}
      {showTypeIndicator && <WorkspaceTypeBadge kind="thread" />}
    </View>
  )
  const pullIndicators = (
    <>
      {pulls.length > 0 && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <PullRequestIcon
            state={pullStatus?.state}
            draft={pullStatus?.draft}
            size={12}
            color={failedChecks ? colors.error : undefined}
          />
          {!layout?.iconOnly.includes('pulls') && (
            <Text
              numberOfLines={1}
              style={{
                color: effectivePullColor,
                fontWeight: '500',
                fontVariant: ['tabular-nums'],
                fontSize: 12,
                lineHeight: 16,
              }}
            >
              {pulls.length > 1
                ? uiText('{value0} PRs', { value0: pulls.length })
                : `#${pulls[0].number}`}
            </Text>
          )}
        </View>
      )}
      {pulls.length <= 1 && task.pullStatus?.stack && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          <Icon name="stack" size={12} color={effectivePullColor} />
          {!layout?.iconOnly.includes('pulls') && (
            <Text numberOfLines={1} style={{ color: effectivePullColor, ...contextText }}>
              {pullStackLabel(task.pullStatus.stack)}
            </Text>
          )}
        </View>
      )}
    </>
  )
  const pullShortcut = !settled &&
    !car &&
    (!layout || !layout.lines.hidden.includes('pulls')) &&
    pulls.length > 0 &&
    pullPosition && (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          pulls.length === 1
            ? uiText('Open PR #{value0}: {value1}', {
                value0: pulls[0]!.number,
                value1: pulls[0]!.title,
              })
            : uiText('Linked pull requests')
        }
        disabled={disabled || selectionActive}
        onPress={viewPulls}
        onLongPress={holdActions}
        style={{
          position: 'absolute',
          left: pullPosition.left,
          top: pullPosition.top,
          width: pullPosition.width,
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 3,
            transform: [{ translateY: pullPosition.offsetY }],
          }}
        >
          {pullIndicators}
        </View>
      </Pressable>
    )
  const terminalIndicator = owner.activeTerminals > 0 && (
    <SquareTerminal
      size={12}
      color={colors.muted}
      accessibilityLabel={uiText('{value0} active terminal{value1}', {
        value0: owner.activeTerminals,
        value1: owner.activeTerminals === 1 ? '' : 's',
      })}
    />
  )
  const subthreadCount = thread ? threadChildCount(thread) : 0
  const subthreadLabel = subthreadCount
    ? `${uiText('Subthreads for {value0}', { value0: task.title })}, ${subthreadCount}`
    : ''
  const subthreadIndicator = subthreadCount > 0 && (
    <View
      testID="Subthread count"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
    >
      <Network size={12} color={colors.muted} />
      <Text style={{ color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}>
        {subthreadCount}
      </Text>
    </View>
  )
  const pinBadge =
    showPinBadge && task.pinned ? (
      <Pin size={11} color={colors.muted} accessibilityLabel={uiText('Pinned')} />
    ) : null
  const captainBadge = isDirector(task) ? (
    <Compass size={12} color={colors.accent} accessibilityLabel={uiText('Director')} />
  ) : null
  const titleText = (
    <Text
      numberOfLines={1}
      style={{
        flex: 1,
        color: selected || current || unread ? colors.text : colors.muted,
        fontSize: minimal ? 15.5 : dense ? 16.5 : 17.5,
        lineHeight: titleLineHeight,
        letterSpacing: -0.15,
        fontWeight: unread ? '600' : settled ? '400' : '500',
      }}
    >
      {task.title}
    </Text>
  )
  const title =
    captainBadge || pinBadge ? (
      <>
        {pinBadge}
        {captainBadge}
        {titleText}
      </>
    ) : (
      titleText
    )

  const statusIndicator = (StatusIcon || !!age) && (
    <View
      testID="Thread status"
      accessibilityLabel={row.online ? inputLabel || status : `${uiText('Offline')} · ${status}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
        maxWidth: '45%',
      }}
    >
      {!!age && (
        <Text
          numberOfLines={1}
          style={{
            color: stateColor,
            flexShrink: 1,
            fontVariant: ['tabular-nums'],
            fontWeight: working || needsInput ? '600' : '400',
            ...contextText,
            opacity: stateColor === colors.muted ? metadataText.opacity : 1,
          }}
        >
          {age}
        </Text>
      )}
      {StatusIcon && <StatusIcon size={14} color={stateColor} />}
    </View>
  )

  const runningSubagents =
    layout && !layout.lines.hidden.includes('subagents') ? taskRunningSubagentCount(task) : 0
  const subagentsLabel = runningSubagents
    ? uiText('Running subagents, {value0}', { value0: runningSubagents })
    : undefined
  const checkpointPrefix = task.statusCheckpoint ? `${task.statusCheckpoint.status} · ` : ''
  const statusLabel = row.online
    ? `${checkpointPrefix}${inputLabel || state || uiText('Ready')}`
    : uiText('Offline')
  const layoutValues: WorkspaceRowValues | undefined = layout && {
    icon: settled ? undefined : { content: leadingBadge },
    title: {
      text: task.title,
      dimmed: !selected && !current && !unread,
      bold: unread,
      icon: isDirector(task) ? (
        <Compass size={12} color={colors.accent} />
      ) : task.pinned ? (
        <Pin size={12} color={colors.muted} />
      ) : undefined,
    },
    status: {
      text: statusLabel,
      time: age,
      label: [statusLabel, age].filter(Boolean).join(' · '),
      icon: StatusIcon ? <StatusIcon size={13} color={stateColor} /> : undefined,
    },
    project:
      !hideProject || task.bot || general ? { text: projectName, dimmed: general } : undefined,
    branch: general
      ? undefined
      : { text: branchDisplay, icon: <Icon name="changes" size={12} color={colors.muted} /> },
    computer: {
      text: executionDevice,
      icon: (
        <DeviceLabel
          runtimeIcon={owner.runtimeIcon}
          task={task}
          runtimeHost={executionDevice}
          size={12}
        />
      ),
    },
    provider: agent
      ? {
          text: providerName,
          icon: <HarnessIcon provider={agent.provider} harness={agent} size={12} />,
        }
      : undefined,
    model: agent?.model ? { text: modelName || agent.model } : undefined,
    terminals:
      owner.activeTerminals > 0
        ? { text: String(owner.activeTerminals), icon: terminalIndicator }
        : undefined,
    subagents: runningSubagents
      ? {
          text: String(runningSubagents),
          label: subagentsLabel,
          icon: <Icon name="bot" size={12} color={colors.muted} />,
        }
      : undefined,
    subthreads: subthreadCount
      ? { text: String(subthreadCount), icon: <Network size={12} color={colors.muted} /> }
      : undefined,
    pulls: pulls.length
      ? {
          content: settled ? (
            pullIndicators
          ) : (
            <View
              ref={pullAnchorElement}
              collapsable={false}
              onLayout={positionPullShortcut}
              importantForAccessibility="no-hide-descendants"
              style={{
                minWidth: 44,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                opacity: pullPosition ? 0 : 1,
              }}
            >
              {pullIndicators}
            </View>
          ),
        }
      : undefined,
    issues:
      task.workItem?.kind === 'issue'
        ? { text: task.workItem.id, icon: <Icon name="issues" size={12} color={colors.muted} /> }
        : undefined,
    time:
      task.updatedAt && Number.isFinite(Date.parse(task.updatedAt))
        ? {
            text: formatTime(new Date(task.updatedAt), { hour: 'numeric', minute: '2-digit' }),
            icon: <Icon name="history" size={12} color={colors.muted} />,
          }
        : undefined,
  }
  const groupedCard = !!cardPosition
  const isCardLast = !cardPosition || cardPosition === 'single' || cardPosition === 'last'
  const flatRow = flat || groupedCard
  const cardTopRadius = flatRow ? 10 : 12
  const cardBottomRadius = flatRow ? 10 : 12
  const highlighted = selected || current
  const rowMargin = dense || minimal ? 1 : 2
  const sectionGap = compactGroup ? 2 : 4
  const hairline = highContrast ? 1 : 0.5
  const showDivider = !(borderless || (groupedCard && isCardLast))
  const dividerInset = settled ? 44 : 10 + badgeSize + (layout ? 12 : comfortable ? 11 : 10)
  const backgroundColor = highlighted ? colors.selection : flatRow ? 'transparent' : colors.surface
  const content = (
    <View
      style={{
        marginTop: groupedCard ? 0 : rowMargin,
        marginBottom: groupedCard ? (isCardLast ? sectionGap : 0) : rowMargin,
        borderTopLeftRadius: cardTopRadius,
        borderTopRightRadius: cardTopRadius,
        borderBottomLeftRadius: cardBottomRadius,
        borderBottomRightRadius: cardBottomRadius,
        borderWidth: 0,
        backgroundColor,
        overflow: 'hidden',
      }}
    >
      {highlighted && !borderless && (
        <Surface
          pointerEvents="none"
          tinted
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            borderTopLeftRadius: cardTopRadius,
            borderTopRightRadius: cardTopRadius,
            borderBottomLeftRadius: cardBottomRadius,
            borderBottomRightRadius: cardBottomRadius,
          }}
        >
          {null}
        </Surface>
      )}
      {highlighted && (!borderless || highContrast) && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            borderTopLeftRadius: cardTopRadius,
            borderTopRightRadius: cardTopRadius,
            borderBottomLeftRadius: cardBottomRadius,
            borderBottomRightRadius: cardBottomRadius,
            borderWidth: highContrast ? 2 : 1,
            borderColor: colors.accent,
          }}
        />
      )}
      {draft && (
        <View
          pointerEvents="none"
          testID="Draft highlight"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            borderTopLeftRadius: cardTopRadius,
            borderTopRightRadius: cardTopRadius,
            borderBottomLeftRadius: cardBottomRadius,
            borderBottomRightRadius: cardBottomRadius,
            backgroundColor: colors.warning,
            opacity: 0.06,
          }}
        />
      )}
      <View
        ref={rowElement}
        collapsable={false}
        onLayout={(event) => {
          rowHeight.current = event.nativeEvent.layout.height
          positionPullShortcut()
        }}
        style={{ flexDirection: 'row', alignItems: settled ? 'center' : 'flex-start' }}
      >
        {settled && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Task details for {value0}', { value0: task.title })}
            disabled={disabled}
            onPress={onDetails}
            onLongPress={holdActions}
            style={{
              width: 44,
              height: Math.max(44, titleHeight + 12),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {leadingBadge}
          </Pressable>
        )}
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={`${task.bot ? uiText('Bot, ') : ''}${task.pinned ? uiText('Pinned, ') : ''}${[
            projectName,
            task.title,
            inputLabel || status,
            waitingFor,
            unread ? uiText('Unread') : '',
            row.online ? '' : uiText('Offline'),
            subthreadLabel,
            subagentsLabel,
          ]
            .filter(Boolean)
            .join(', ')}`}
          accessibilityHint={
            car
              ? uiText('Open conversation.')
              : selectionActive
                ? uiText('Tap to toggle selection.')
                : uiText('Open conversation. Touch and hold for actions.')
          }
          accessibilityState={{ disabled, selected: selectionActive ? selected : current }}
          accessibilityActions={
            car
              ? []
              : [
                  { name: 'thread-actions', label: uiText('Thread actions') },
                  ...(commands.select
                    ? [
                        {
                          name: 'select',
                          label: selected ? uiText('Deselect task') : uiText('Select task'),
                        },
                      ]
                    : []),
                  ...(pulls.length && !settled && !selectionActive
                    ? [{ name: 'linked-pulls', label: uiText('Linked pull requests') }]
                    : []),
                ]
          }
          onAccessibilityAction={({ nativeEvent }) => {
            if (disabled || car) return
            if (nativeEvent.actionName === 'thread-actions') holdActions?.()
            if (nativeEvent.actionName === 'select') onSelect()
            if (nativeEvent.actionName === 'linked-pulls') viewPulls()
          }}
          disabled={disabled}
          onPress={onOpen}
          onLongPress={holdActions}
          style={({ pressed }) => ({
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            minHeight: settled || layout ? 44 : undefined,
            height: layout ? undefined : settled ? Math.max(44, titleHeight + 12) : openRowHeight,
            alignItems: !layout && comfortable ? 'flex-start' : 'center',
            paddingVertical: comfortable ? 11 : 8.5,
            paddingLeft: settled ? 0 : 10,
            paddingRight: 10,
            gap: settled ? 0 : comfortable ? 11 : 10,
            borderRadius: 8,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          {selectionActive && (
            <View style={{ width: 28, alignItems: 'center', paddingTop: settled ? 1 : 7 }}>
              <View
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.muted,
                  backgroundColor: selected ? colors.accent : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {selected && <Icon name="check" size={14} color={colors.background} />}
              </View>
            </View>
          )}
          {layout && layoutValues ? (
            <WorkspaceRowContent layout={layout} values={layoutValues} />
          ) : settled ? (
            <View
              style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              {title}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {terminalIndicator}
                {subthreadIndicator}
                {pullIndicators}
                {general && agent && (
                  <HarnessIcon provider={agent.provider} harness={agent} size={12} />
                )}
                {general && showDevice && (
                  <DeviceLabel
                    runtimeIcon={owner.runtimeIcon}
                    task={task}
                    runtimeHost={row.runtimeName}
                    size={12}
                  />
                )}
              </View>
              {statusIndicator}
            </View>
          ) : minimal ? (
            <>
              <View testID={task.bot ? 'Bot identity icon' : 'Thread project icon'}>
                {leadingBadge}
              </View>
              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {title}
                {!showPinBadge && task.pinned && <Pin size={11} color={colors.muted} />}
                {!car && pulls.length > 0 ? (
                  <View
                    ref={pullAnchorElement}
                    collapsable={false}
                    onLayout={positionPullShortcut}
                    style={{
                      minWidth: 44,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 3,
                      opacity: pullPosition ? 0 : 1,
                    }}
                    importantForAccessibility="no-hide-descendants"
                  >
                    {pullIndicators}
                  </View>
                ) : (
                  pullIndicators
                )}
                {statusIndicator}
              </View>
            </>
          ) : (
            <>
              <View
                testID={task.bot ? 'Bot identity icon' : 'Thread project icon'}
                style={comfortable ? { marginTop: 2 } : undefined}
              >
                {leadingBadge}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: rowGap }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    height: titleHeight,
                    gap: 6,
                  }}
                >
                  {title}
                  {statusIndicator}
                </View>
                <View
                  testID="Thread metadata"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    height: metadataHeight,
                    gap: 5,
                  }}
                >
                  <View
                    testID={task.bot ? 'Bot identity' : 'Thread project'}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      flex: 1,
                      minWidth: 0,
                      gap: 4,
                    }}
                  >
                    {!!waitingFor && (
                      <Text
                        testID="Thread waiting for"
                        numberOfLines={1}
                        style={[contextText, { flex: 1, minWidth: 0, color: colors.text }]}
                      >
                        {waitingFor}
                      </Text>
                    )}
                    {!waitingFor && (!hideProject || task.bot || general) && (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.muted,
                          {
                            flexShrink: 0,
                            maxWidth: general ? '100%' : '58%',
                            fontWeight: general ? '400' : '500',
                            ...(general ? metadataText : contextText),
                          },
                        ]}
                      >
                        {projectName}
                      </Text>
                    )}
                    {!waitingFor && !general && (
                      <>
                        {!hideProject && <Text style={[styles.muted, metadataText]}>·</Text>}
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          style={[styles.muted, { flex: 1, minWidth: 0, ...metadataText }]}
                        >
                          {branchDisplay}
                        </Text>
                      </>
                    )}
                  </View>
                  {task.pinned && <Pin size={12} color={colors.muted} />}
                  {!car && pulls.length > 0 ? (
                    <View
                      ref={pullAnchorElement}
                      collapsable={false}
                      onLayout={positionPullShortcut}
                      style={{
                        minWidth: 44,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 3,
                        opacity: pullPosition ? 0 : 1,
                      }}
                      importantForAccessibility="no-hide-descendants"
                    >
                      {pullIndicators}
                    </View>
                  ) : (
                    pullIndicators
                  )}
                  {subthreadIndicator}
                  {terminalIndicator}
                  {(agent || (showDevice && !car)) && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 5,
                        opacity: metadataText.opacity,
                      }}
                    >
                      {!!agent && (
                        <HarnessIcon provider={agent.provider} harness={agent} size={12} />
                      )}
                      {showDevice && !car && (
                        <DeviceLabel
                          runtimeIcon={owner.runtimeIcon}
                          task={task}
                          runtimeHost={row.runtimeName}
                          size={12}
                        />
                      )}
                    </View>
                  )}
                </View>
              </View>
            </>
          )}
        </Pressable>
        {pullShortcut}
      </View>
      {showActiveSubagents && !car && !task.bot && thread && (
        <ActiveNestedSubagents thread={thread} disabled={disabled || selectionActive} />
      )}
      {(actions.error || pullError) && (
        <Text accessibilityRole="alert" style={[styles.error, { paddingBottom: 8 }]}>
          {actions.error || pullError}
        </Text>
      )}
      {showDivider && !highlighted && (
        <View
          pointerEvents="none"
          style={{
            height: hairline,
            marginLeft: dividerInset,
            marginRight: 10,
            backgroundColor: colors.border,
            opacity: highContrast ? 1 : 0.22,
          }}
        />
      )}
      {menuOpen && !car && (
        <TaskRowMenuWithDirector
          task={task}
          profileId={owner.profile.id}
          runtimeIdentity={owner.runtimeIdentity}
          actions={actions}
          selected={selected}
          onSelect={commands.select ? onSelect : undefined}
          onOpen={selectionActive ? undefined : onOpen}
          onDetails={onDetails}
          onMoveToDirector={() => setMoveToDirectorOpen(true)}
          onClose={() => setMenuOpen(false)}
        />
      )}
      {moveToDirectorOpen && !car && (
        <TaskRowMoveToDirectorSheet
          task={task}
          profileId={owner.profile.id}
          runtimeIdentity={owner.runtimeIdentity}
          onClose={() => setMoveToDirectorOpen(false)}
        />
      )}
      {pullsOpen && (
        <Sheet
          ref={pullSheet}
          title={uiText('Linked pull requests')}
          onClose={() => setPullsOpen(false)}
        >
          {pulls.map((pull) => (
            <Pressable
              key={pull.url}
              accessibilityRole="button"
              accessibilityLabel={uiText('Open PR #{value0}: {value1}', {
                value0: pull.number,
                value1: pull.title,
              })}
              onPress={() => pullSheet.current?.dismiss(() => openPull(pull.url))}
              style={({ pressed }) => ({
                minHeight: 44,
                justifyContent: 'center',
                borderRadius: 8,
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <Text>
                #{pull.number} · {pull.title}
              </Text>
            </Pressable>
          ))}
        </Sheet>
      )}
    </View>
  )
  const usePrimarySwipe = mobilePreferences.useThreadSwipePrimary ?? defaultPrimarySwipe
  const useSecondarySwipe = mobilePreferences.useThreadSwipeSecondary ?? defaultSecondarySwipe
  const swipePrimary = usePrimarySwipe()
  const swipeSecondary = useSecondarySwipe()
  if (car || task.archivedAt || task.bot) return content
  const buildSwipe = (kind: ThreadSwipeAction) => {
    if (kind === 'none') return undefined
    if (kind === 'settle')
      return {
        label: task.archived ? uiText('Unsettle') : uiText('Settle'),
        icon: (task.archived ? 'reopen' : 'check') as 'reopen' | 'check',
        disabled: task.status === 'running',
        run: actions.toggleSettled,
      }
    if (kind === 'snooze')
      return task.archived
        ? undefined
        : {
            label: isSnoozed(task, now) ? uiText('Unsnooze') : uiText('Snooze'),
            icon: 'snooze' as const,
            run: () =>
              isSnoozed(task, Date.now())
                ? actions.snooze(null)
                : chooseSnoozeDuration('Snooze thread', (until) => actions.snooze(until)),
          }
    if (kind === 'pin')
      return {
        label: task.pinned ? uiText('Unpin') : uiText('Pin'),
        icon: 'pin' as const,
        run: actions.togglePinned,
      }
    if (kind === 'read')
      return {
        label: actions.unread ? uiText('Read') : uiText('Unread'),
        icon: (actions.unread ? 'read' : 'unread') as 'read' | 'unread',
        disabled: !actions.readStateEnabled,
        run: actions.toggleRead,
      }
    return {
      label: uiText('Archive'),
      icon: 'archive' as const,
      disabled: task.status === 'running',
      run: actions.toggleArchived,
    }
  }
  const primaryAction = buildSwipe(swipePrimary)
  const secondaryAction = swipeSecondary !== swipePrimary ? buildSwipe(swipeSecondary) : undefined
  if (!primaryAction && !secondaryAction) return content
  const effectivePrimary = primaryAction ?? secondaryAction!
  const effectiveSecondary = primaryAction ? secondaryAction : undefined
  return (
    <TaskSwipeActions
      enabled={!disabled && !selectionActive && actions.enabled && !actions.busy}
      primary={effectivePrimary}
      secondary={effectiveSecondary}
    >
      {content}
    </TaskSwipeActions>
  )
}

function TaskRowMenuWithDirector({
  task,
  profileId,
  runtimeIdentity,
  actions,
  selected,
  onSelect,
  onOpen,
  onDetails,
  onMoveToDirector,
  onClose,
}: {
  task: RuntimeTask['task']
  profileId: string
  runtimeIdentity?: string
  actions: ReturnType<typeof useTaskLifecycle>
  selected: boolean
  onSelect?: () => void
  onOpen?: () => void
  onDetails: () => void
  onMoveToDirector: () => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const runtime = useRuntime()
  const effectiveRuntimeId = runtimeIdentity ?? profileId
  const directors =
    !task.bot && !task.archivedAt && !task.replica && !isDirector(task)
      ? listActiveDirectors(
          runtime.overviews,
          new Set([`${effectiveRuntimeId}:${task.id}`, `${profileId}:${task.id}`]),
          [{ runtimeId: effectiveRuntimeId, profileId }],
        )
      : []
  return (
    <TaskRowMenu
      task={task}
      runtimeIdentity={runtimeIdentity}
      actions={actions}
      selected={selected}
      onSelect={onSelect}
      onOpen={onOpen}
      onDetails={onDetails}
      onMoveToDirector={directors.length > 0 ? onMoveToDirector : undefined}
      moveToDirectorLabel={
        directors.some((d) => d.takeoverSupported)
          ? uiText('Move to Director')
          : uiText('Watch in Director')
      }
      onClose={onClose}
    />
  )
}

function TaskRowMoveToDirectorSheet({
  task,
  profileId,
  runtimeIdentity,
  onClose,
}: {
  task: RuntimeTask['task']
  profileId: string
  runtimeIdentity?: string
  onClose: () => void
}) {
  const taskListUndo = useOptionalTaskListUndo()
  return (
    <MoveToDirectorSheet
      targets={[
        {
          runtimeId: runtimeIdentity ?? profileId,
          profileId,
          threadId: task.id,
          title: task.title,
          alreadyClaimed: Boolean(directorWorkerClaim(task)),
        },
      ]}
      onCompleted={(undo) => {
        taskListUndo?.showCustomUndo(undo)
      }}
      onClose={onClose}
    />
  )
}

/** Streaming another task leaves this row and its owner subscriptions unchanged. */
export const TaskListRow = memo(TaskListRowView)
