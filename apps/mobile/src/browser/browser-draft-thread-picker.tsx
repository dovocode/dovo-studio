import { useInterfaceText } from '@dovo/studio-core/interface-language'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Action } from '../ui/controls/action'

export function BrowserDraftThreadPicker({
  query,
  busy,
  onPick,
}: {
  query: string
  busy: boolean
  onPick: (runtimeId: string, taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const overviews = useSelectedRuntime(runtimeProvider, (value) => value.overviews)
  const lower = query.toLowerCase()
  const rows = overviews
    .flatMap((entry) =>
      (entry.snapshot?.workspace.tasks ?? [])
        .filter(
          (task) =>
            !task.archived &&
            !task.archivedAt &&
            !task.example &&
            `${task.title} ${entry.profile.name}`.toLowerCase().includes(lower),
        )
        .map((task) => ({
          key: entry.profile.id + task.id,
          runtimeId: entry.profile.id,
          runtimeName: entry.profile.name,
          connected: entry.connected,
          taskId: task.id,
          title: task.title || uiText('Untitled thread'),
          updatedAt:
            typeof task.updatedAt === 'number'
              ? String(task.updatedAt).padStart(20, '0')
              : (task.updatedAt ?? ''),
        })),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return (
    <>
      {rows.map((row) => (
        <Action
          key={row.key}
          secondary
          label={`${row.title} · ${row.runtimeName}`}
          disabled={busy || !row.connected}
          onPress={() => onPick(row.runtimeId, row.taskId)}
        />
      ))}
    </>
  )
}
