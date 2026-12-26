import { ScrollView, View } from 'react-native'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  THREAD_DESIRED_STATE_LABELS,
  canQuickApprovePull,
  shouldAcceptSuggestedPromptOnSpace,
  type ThreadWaitBarrier,
} from '@dovo/protocol'

/** 2-tap head-SHA-guarded Pull Request approval button on shared 44pt Action controls (#33). */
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
  const [armedSha, setArmedSha] = useState<string | null>(null)
  const gate = canQuickApprovePull({ state, draft, headSha })
  if (!supported || !gate.allowed || !headSha) return null
  const armed = armedSha !== null && armedSha === headSha

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {armed ? (
        <>
          <Action
            label={uiText('Confirm')}
            disabled={busy}
            onPress={() => {
              const expected = armedSha
              setArmedSha(null)
              if (expected && expected === headSha) onApprove(expected)
            }}
          />
          <Action
            secondary
            label={uiText('Cancel')}
            disabled={busy}
            onPress={() => setArmedSha(null)}
          />
        </>
      ) : (
        <Action label={uiText('Approve')} disabled={busy} onPress={() => setArmedSha(headSha)} />
      )}
    </View>
  )
}

/** Per-hunk Stage / Unstage controls + Staged-only toggle on shared 44pt Action controls (#33). */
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
  const uiText = useInterfaceText()
  if (!supported || hunkCount <= 0) return null
  return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <Text
          style={{ fontSize: 13, fontWeight: '600' }}
        >{`${uiText('Changes')} (${hunkCount})`}</Text>
        <Action
          secondary={!stagedOnly}
          label={stagedOnly ? uiText('Selected') : uiText('All')}
          onPress={() => onToggleStagedOnly(!stagedOnly)}
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {Array.from({ length: hunkCount }, (_, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600' }}>{`#${idx + 1}`}</Text>
              <Action secondary label={uiText('Add')} onPress={() => onStageHunk(idx)} />
              <Action secondary label={uiText('Remove')} onPress={() => onUnstageHunk(idx)} />
            </View>
          ))}
        </View>
      </ScrollView>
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

const runNowLabel: string = 'Run now'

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
  const { styles } = useTheme()
  const waiting = barriers.filter((b) => b.status === 'waiting')
  if (waiting.length === 0) return null
  return (
    <View style={{ gap: 4 }}>
      {waiting.map((barrier) => {
        const doneCount = barrier.targets.filter((target) => target.satisfied).length
        const progress = `${doneCount}/${barrier.targets.length} · ${barrier.targets
          .map(
            (target) =>
              `${target.title || target.taskId.slice(0, 8)} → ${target.desiredStates.map((state) => THREAD_DESIRED_STATE_LABELS[state]).join('/')}`,
          )
          .join(', ')}`
        return (
          <View key={barrier.id} style={{ paddingVertical: 8, gap: 2 }}>
            <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '600' }} numberOfLines={2}>
              {barrier.action.prompt}
            </Text>
            <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]} numberOfLines={2}>
              {progress}
            </Text>
            <View style={{ flexDirection: 'row', gap: 20 }}>
              <Action
                secondary
                label={uiText(runNowLabel)}
                onPress={() => onTriggerNow(barrier.id)}
              />
              <Action secondary label={uiText('Cancel')} onPress={() => onCancel(barrier.id)} />
            </View>
          </View>
        )
      })}
    </View>
  )
}
