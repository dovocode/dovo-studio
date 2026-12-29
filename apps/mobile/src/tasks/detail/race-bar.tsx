import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { formatTurnDuration, mutableStruct, responses, type Task } from '@dovo/protocol'
import { randomUUID } from 'expo-crypto'
import { router } from 'expo-router'
import { Schema } from 'effect'
import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Pressable, View } from 'react-native'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Icon } from '../../ui/controls/icon'
import { Switch } from '../../ui/controls/switch'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { pickedRaces, raceCompetitors, racePick, winnerPrompts } from './race-winner'
import { ThreadNotice } from './thread-notice'

const pickResult = mutableStruct({ ok: Schema.Boolean })
const verdicts = {
  passed: 'Checks passed',
  failed: 'Checks failed',
  stale: 'Stale proof',
  missing: 'Unverified',
} as const

/** The competitors of a running race, then the next steps in the thread that won. */
export function RaceBar({ task, raceId }: { task: Task; raceId: string }) {
  const uiText = useInterfaceText()
  const { tasks, connected } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    tasks: runtime.snapshot?.workspace.tasks,
    connected: runtime.connected,
  }))
  const competitors = useMemo(() => raceCompetitors(tasks ?? [], raceId), [tasks, raceId])
  const winner = useSyncExternalStore(pickedRaces.subscribe, () => pickedRaces.winner(raceId))
  const [choosing, setChoosing] = useState(false)
  if (competitors.length < 2)
    return winner === task.id ? (
      <WinnerActions task={task} raceId={raceId} connected={connected} />
    ) : null
  return (
    <>
      <ThreadNotice
        icon="changes"
        message={uiText('Model race · {value0} competitors', { value0: competitors.length })}
        actions={[{ label: uiText('Compare'), onPress: () => setChoosing(true) }]}
      />
      {choosing && (
        <RaceSheet
          currentId={task.id}
          raceId={raceId}
          competitors={competitors}
          connected={connected}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  )
}

function RaceSheet({
  currentId,
  raceId,
  competitors,
  connected,
  onClose,
}: {
  currentId: string
  raceId: string
  competitors: ReturnType<typeof raceCompetitors>
  connected: boolean
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { activeId, call, cleanupSupported } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    activeId: runtime.activeId,
    call: runtime.call,
    cleanupSupported: runtime.snapshot?.modelRaceWorktreeCleanupSupported === true,
  }))
  const sheet = useRef<SheetHandle>(null)
  const [winnerId, setWinnerId] = useState(currentId)
  const [removeWorktrees, setRemoveWorktrees] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const winner = competitors.find((row) => row.id === winnerId) ?? competitors[0]!
  const open = (id: string) => {
    if (activeId && id !== currentId) router.replace(taskHref(activeId, id))
  }
  const pick = async () => {
    setBusy(true)
    setError('')
    try {
      await call(
        '/api/tasks/race/pick',
        racePick(competitors, winner.id, { supported: cleanupSupported, removeWorktrees }),
        pickResult,
      )
      pickedRaces.pick(raceId, winner.id)
      // The archived competitors can close this sheet before the response arrives.
      if (sheet.current) sheet.current.dismiss(() => open(winner.id))
      else open(winner.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet ref={sheet} title={uiText('Model race')} busy={busy} onClose={onClose}>
      {competitors.map((row) => {
        const selected = row.id === winner.id
        return (
          <View key={row.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, disabled: busy }}
              disabled={busy}
              onPress={() => setWinnerId(row.id)}
              style={{
                flex: 1,
                minHeight: 52,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <Icon
                name={selected ? 'check' : 'circle'}
                size={18}
                color={selected ? colors.accent : colors.muted}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.text, { fontWeight: '500' }]}>
                  {row.label}
                </Text>
                <Text numberOfLines={2} style={[styles.muted, { fontSize: 12 }]}>
                  {[
                    uiText(verdicts[row.verification]),
                    row.lineCountsKnown
                      ? `+${row.insertions} −${row.deletions}`
                      : uiText('{value0} files', { value0: row.filesChanged }),
                    row.durationMs !== undefined && formatTurnDuration(row.durationMs),
                    row.estimatedCostUsd !== undefined && `~$${row.estimatedCostUsd.toFixed(3)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
            </Pressable>
            {row.id !== currentId && (
              <Action
                secondary
                compact
                label={uiText('Open')}
                disabled={busy}
                onPress={() => sheet.current?.dismiss(() => open(row.id))}
              />
            )}
          </View>
        )
      })}
      {cleanupSupported && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <Text style={[styles.text, { flex: 1 }]}>
            {uiText('Delete losing worktrees and uncommitted edits')}
          </Text>
          <Switch
            accessibilityLabel={uiText('Delete losing worktrees and uncommitted edits')}
            value={removeWorktrees}
            disabled={busy}
            onValueChange={setRemoveWorktrees}
          />
        </View>
      )}
      <Text style={styles.muted}>
        {uiText(
          'Other runs will stop and their threads will be archived. This does not merge the winning branch.',
        )}
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Action
        wide
        destructive={removeWorktrees}
        label={
          busy
            ? uiText('Picking…')
            : uiText('Keep {value0} and archive others', { value0: winner.label })
        }
        disabled={!connected || busy}
        onPress={() => void pick()}
      />
    </Sheet>
  )
}

function WinnerActions({
  task,
  raceId,
  connected,
}: {
  task: Task
  raceId: string
  connected: boolean
}) {
  const uiText = useInterfaceText()
  const call = useSelectedRuntime(runtimeProvider, (runtime) => runtime.call)
  const [state, setState] = useState<{ busy?: boolean; notice?: string; error?: string }>({})
  const ask = async (step: keyof typeof winnerPrompts) => {
    setState({ busy: true })
    try {
      await call(
        '/api/tasks/message',
        { id: task.id, messageId: randomUUID(), text: winnerPrompts[step], attachmentIds: [] },
        responses.ok,
      )
      setState({
        notice:
          step === 'pull'
            ? uiText('Asked the winning thread to open a pull request.')
            : uiText('Asked the winning thread to merge into the base branch.'),
      })
    } catch (cause) {
      setState({ error: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  const disabled = !connected || state.busy
  return (
    <ThreadNotice
      icon="check"
      message={[uiText('Winner kept.'), state.notice].filter(Boolean).join(' ')}
      error={state.error}
      actions={[
        { label: uiText('Open PR'), disabled, onPress: () => void ask('pull') },
        { label: uiText('Merge into base'), disabled, onPress: () => void ask('merge') },
        { label: uiText('Dismiss'), onPress: () => pickedRaces.dismiss(raceId) },
      ]}
    />
  )
}
