import { Pressable, ScrollView, View } from 'react-native'
import { Text } from '../ui/content/text'
import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  THREAD_DESIRED_STATE_LABELS,
  appendWaveformSample,
  canQuickApprovePull,
  shouldAcceptSuggestedPromptOnSpace,
  type ReasoningBudgetWarning,
  type TerminalCommandBlock,
  type ThreadMediaItem,
  type ThreadWaitBarrier,
  type WorktreeCompareFile,
} from '@dovo/protocol'

/** 2-tap head-SHA-guarded Pull Request approval button for Mobile PR headers (T3 Code #53235). */
export function MobileQuickApprovePullButton({
  supported,
  headSha,
  state,
  draft,
  busy,
  onApprove,
}: {
  supported: boolean
  headSha?: string
  state?: string
  draft?: boolean
  busy?: boolean
  onApprove: (expectedHeadSha: string) => void
}) {
  const uiText = useInterfaceText()
  const [armed, setArmed] = useState(false)
  const gate = canQuickApprovePull({ state, draft, headSha })
  if (!supported || !gate.allowed || !headSha) return null

  const confirmLabel = busy ? 'Approving…' : 'Confirm approve?'
  const approveLabel = 'Approve'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {armed ? (
        <>
          <Pressable
            disabled={busy}
            onPress={() => {
              setArmed(false)
              onApprove(headSha)
            }}
            style={{
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 6,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '700' }}>{confirmLabel}</Text>
          </Pressable>
          <Pressable
            disabled={busy}
            onPress={() => setArmed(false)}
            style={{ paddingHorizontal: 8, paddingVertical: 6 }}
          >
            <Text style={{ fontSize: 12 }}>{uiText('Cancel')}</Text>
          </Pressable>
        </>
      ) : (
        <Pressable
          disabled={busy}
          onPress={() => setArmed(true)}
          style={{
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: '600' }}>{approveLabel}</Text>
        </Pressable>
      )}
    </View>
  )
}

/** Per-hunk Stage / Unstage controls + Staged-only toggle for Mobile code review. */
export function MobileHunkStageBar({
  supported,
  hunkCount,
  stagedOnly,
  onToggleStagedOnly,
  onStageHunk,
  onUnstageHunk,
}: {
  supported: boolean
  hunkCount: number
  stagedOnly: boolean
  onToggleStagedOnly: (next: boolean) => void
  onStageHunk: (index: number) => void
  onUnstageHunk: (index: number) => void
}) {
  if (!supported || hunkCount <= 0) return null
  const heading = `Hunk staging (${hunkCount})`
  const commitModeLabel = stagedOnly ? 'Commit: Staged only' : 'Commit: All'
  const stageLabel = '+'
  const unstageLabel = '-'
  return (
    <View style={{ gap: 6, paddingVertical: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 12, fontWeight: '600' }}>{heading}</Text>
        <Pressable
          onPress={() => onToggleStagedOnly(!stagedOnly)}
          style={{ borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}
        >
          <Text style={{ fontSize: 11 }}>{commitModeLabel}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {Array.from({ length: hunkCount }, (_, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 6,
                paddingVertical: 4,
              }}
            >
              <Text style={{ fontSize: 11 }}>{`#${idx + 1}`}</Text>
              <Pressable onPress={() => onStageHunk(idx)} style={{ paddingHorizontal: 4 }}>
                <Text style={{ fontSize: 11, fontWeight: '600' }}>{stageLabel}</Text>
              </Pressable>
              <Pressable onPress={() => onUnstageHunk(idx)} style={{ paddingHorizontal: 4 }}>
                <Text style={{ fontSize: 11 }}>{unstageLabel}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  )
}

/** 1-tap OSC 133 "Last command" pill for Mobile Ghostty terminal. */
export function MobileLastCommandPill({
  block,
  onSendOutput,
}: {
  block?: TerminalCommandBlock
  onSendOutput: (block: TerminalCommandBlock) => void
}) {
  const uiText = useInterfaceText()
  if (!block) return null
  const summary =
    block.exitCode !== undefined ? `${block.command} (exit ${block.exitCode})` : block.command
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 6,
        marginBottom: 6,
      }}
    >
      <Text style={{ fontSize: 12, flex: 1 }} numberOfLines={1}>
        {summary}
      </Text>
      <Pressable onPress={() => onSendOutput(block)} style={{ paddingLeft: 10 }}>
        <Text style={{ fontSize: 12, fontWeight: '600' }}>{uiText('Send')}</Text>
      </Pressable>
    </View>
  )
}

/** Inline-waveform voice bar + Space-to-accept helper for Mobile composer (T3 Code #52979 & #52781). */
export function MobileVoiceWaveformBar({
  phase,
  levels,
  elapsedMs,
  onStop,
}: {
  phase: 'idle' | 'recording' | 'transcribing'
  levels: readonly number[]
  elapsedMs: number
  onStop: () => void
}) {
  const uiText = useInterfaceText()
  if (phase === 'idle') return null
  const bars = levels.length > 0 ? levels : appendWaveformSample([], 0.2, 16)
  const secs = Math.floor(elapsedMs / 1000)
  const statusLabel = phase === 'transcribing' ? 'Transcribing…' : `${secs}s`
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 6,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 18 }}>
        {bars.slice(-18).map((lvl, idx) => (
          <View
            key={idx}
            style={{
              width: 3,
              height: Math.max(4, Math.round(lvl * 18)),
              borderRadius: 2,
              backgroundColor: '#3b82f6',
            }}
          />
        ))}
      </View>
      <Text style={{ fontSize: 12 }}>{statusLabel}</Text>
      {phase === 'recording' && (
        <Pressable onPress={onStop} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: '700' }}>{uiText('Stop')}</Text>
        </Pressable>
      )}
    </View>
  )
}

export function applyMobileSpacePromptSuggestion(input: {
  nextText: string
  previousText: string
  suggestion?: string
  enabled: boolean
}): string {
  if (
    input.nextText === ' ' &&
    shouldAcceptSuggestedPromptOnSpace({
      draft: input.previousText,
      suggestion: input.suggestion,
      enabled: input.enabled,
    })
  ) {
    return input.suggestion!.trim()
  }
  return input.nextText
}

/** Compact Mobile session media filmstrip & worktree compare helpers. */
export function MobileMediaFilmstripBar({
  items,
  onSelect,
}: {
  items: readonly ThreadMediaItem[]
  onSelect: (item: ThreadMediaItem) => void
}) {
  if (items.length === 0) return null
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {items.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => onSelect(item)}
            style={{
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 6,
              maxWidth: 160,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600' }} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={{ fontSize: 10 }}>{item.kind}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  )
}

export function MobileWorktreeCompareList({
  files,
  onTakeRight,
}: {
  files: readonly WorktreeCompareFile[]
  onTakeRight: (path: string) => void
}) {
  if (files.length === 0) return null
  const applyLabel = 'Apply'
  return (
    <View style={{ gap: 6, paddingVertical: 6 }}>
      {files.map((file) => (
        <View
          key={file.path}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderWidth: 1,
            borderRadius: 8,
            padding: 8,
          }}
        >
          <Text style={{ fontSize: 12, flex: 1 }} numberOfLines={1}>
            {`${file.path} (${file.status})`}
          </Text>
          {file.status !== 'only-left' && (
            <Pressable onPress={() => onTakeRight(file.path)} style={{ paddingLeft: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: '600' }}>{applyLabel}</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  )
}

export function MobileReasoningBudgetBanner({
  warning,
  onRetry,
}: {
  warning: ReasoningBudgetWarning | null
  onRetry: (effort: 'medium' | 'low') => void
}) {
  const uiText = useInterfaceText()
  if (!warning) return null
  return (
    <View style={{ borderWidth: 1, borderRadius: 10, padding: 10, gap: 6 }}>
      <Text style={{ fontSize: 12 }}>{warning.message}</Text>
      <Pressable onPress={() => onRetry(warning.suggestedEffort)}>
        <Text style={{ fontSize: 12, fontWeight: '700' }}>{uiText('Retry')}</Text>
      </Pressable>
    </View>
  )
}

/** Mobile waiting-barriers list with 1-tap Run now and Cancel actions. */
export function MobileThreadBarriersPanel({
  barriers,
  onTriggerNow,
  onCancel,
}: {
  barriers: readonly ThreadWaitBarrier[]
  onTriggerNow: (barrierId: string) => void
  onCancel: (barrierId: string) => void
}) {
  const uiText = useInterfaceText()
  const waiting = barriers.filter((b) => b.status === 'waiting')
  if (waiting.length === 0) return null
  const runNowLabel = 'Run now'
  return (
    <View style={{ gap: 6, paddingVertical: 6 }}>
      {waiting.map((barrier) => {
        const doneCount = barrier.targets.filter((t) => t.satisfied).length
        const progress = `${doneCount}/${barrier.targets.length} · ${barrier.targets
          .map(
            (t) =>
              `${t.title || t.taskId.slice(0, 8)} → ${t.desiredStates.map((s) => THREAD_DESIRED_STATE_LABELS[s]).join('/')}`,
          )
          .join(', ')}`
        return (
          <View key={barrier.id} style={{ borderWidth: 1, borderRadius: 10, padding: 10, gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '600' }} numberOfLines={2}>
              {barrier.action.prompt}
            </Text>
            <Text style={{ fontSize: 11 }} numberOfLines={2}>
              {progress}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable onPress={() => onTriggerNow(barrier.id)}>
                <Text style={{ fontSize: 12, fontWeight: '700' }}>{runNowLabel}</Text>
              </Pressable>
              <Pressable onPress={() => onCancel(barrier.id)}>
                <Text style={{ fontSize: 12 }}>{uiText('Cancel')}</Text>
              </Pressable>
            </View>
          </View>
        )
      })}
    </View>
  )
}

/** Mobile pill showing a subthread parent link with 1-tap promotion to a normal thread. */
export function MobileSubthreadLinkBanner({
  parentTitle,
  label,
  actionLabel = 'Promote to thread',
  onUnlink,
  disabled,
  borderColor = '#444',
  textColor,
  accentColor,
}: {
  parentTitle?: string
  label?: string
  actionLabel?: string
  onUnlink: () => void
  disabled?: boolean
  borderColor?: string
  textColor?: string
  accentColor?: string
}) {
  if (!parentTitle) return null
  const text = label ? `Subthread of ${parentTitle} · ${label}` : `Subthread of ${parentTitle}`
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderWidth: 1,
        borderColor,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 6,
      }}
    >
      <Text
        style={{ fontSize: 12, flex: 1, ...(textColor ? { color: textColor } : {}) }}
        numberOfLines={1}
      >
        {text}
      </Text>
      <Pressable disabled={disabled} onPress={onUnlink} style={{ paddingLeft: 10 }}>
        <Text
          style={{
            fontSize: 12,
            fontWeight: '600',
            ...(accentColor ? { color: accentColor } : {}),
          }}
        >
          {actionLabel}
        </Text>
      </Pressable>
    </View>
  )
}
