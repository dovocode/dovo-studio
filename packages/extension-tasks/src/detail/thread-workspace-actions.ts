import { Check, GitCompareArrows, History, Images, type LucideIcon } from 'lucide-react'
import type { ThreadCompletionWatch } from '@dovo/protocol'
import type { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { EvidenceAction } from '../chat/thread/task-evidence'
import type { CheckpointReviewAction } from './checkpoint-review'

/** What an open conversation reports. An absent handler means that it cannot do that now. */
export type ConversationActions = {
  mediaOpen: boolean
  onOpenMediaFilmstrip?: () => void
  evidenceAction: EvidenceAction | null
  onOpenWorktreeCompare?: () => void
  onSpawnSharedWorktree?: () => void
  onGroupUnderThread?: () => void
  activeWatches: readonly ThreadCompletionWatch[]
  onCancelWatch: (watchId: string) => void
}

/** The conversation's actions with those of the thread view, shared by every header surface. */
export type ThreadWorkspaceActions = Partial<ConversationActions> & {
  checkpointReview?: CheckpointReviewAction | null
  splitGridMode?: boolean
  onToggleSplitGrid?: () => void
}

export type ThreadToolAction = {
  id: 'checkpoints' | 'checks' | 'compare' | 'media'
  group: 'workspace' | 'review'
  label: string
  shortLabel: string
  Icon: LucideIcon
  pressed?: boolean
  run: () => void
}

export function threadToolActions(
  {
    checkpointReview,
    evidenceAction,
    onOpenWorktreeCompare,
    onOpenMediaFilmstrip,
    mediaOpen,
  }: ThreadWorkspaceActions,
  uiText: ReturnType<typeof useInterfaceText>,
): ThreadToolAction[] {
  const actions: (ThreadToolAction | null | undefined | false)[] = [
    checkpointReview && {
      id: 'checkpoints',
      group: 'review',
      label: checkpointReview.label,
      shortLabel: uiText('Checkpoints'),
      Icon: History,
      run: checkpointReview.open,
    },
    evidenceAction && {
      id: 'checks',
      group: 'review',
      label: evidenceAction.label,
      shortLabel: uiText('Checks'),
      Icon: Check,
      run: evidenceAction.open,
    },
    !!onOpenWorktreeCompare && {
      id: 'compare',
      group: 'review',
      label: uiText('Compare worktrees'),
      shortLabel: uiText('Compare'),
      Icon: GitCompareArrows,
      run: onOpenWorktreeCompare,
    },
    !!onOpenMediaFilmstrip && {
      id: 'media',
      group: 'workspace',
      label: uiText('Media'),
      shortLabel: uiText('Media'),
      Icon: Images,
      pressed: !!mediaOpen,
      run: onOpenMediaFilmstrip,
    },
  ]
  return actions.filter((action) => !!action)
}

export function hasActiveThreadState(actions: ThreadWorkspaceActions): boolean {
  return !!actions.activeWatches?.length || !!actions.mediaOpen || !!actions.splitGridMode
}
