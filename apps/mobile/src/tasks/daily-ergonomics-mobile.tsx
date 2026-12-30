import { View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { canQuickApprovePull } from '@dovo/protocol'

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
      <ScrollView horizontal>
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
