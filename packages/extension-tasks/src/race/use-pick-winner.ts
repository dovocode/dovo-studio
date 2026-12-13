import { Schema } from 'effect'
import { useConfirmation, useToast, type WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ModelRaceSummaryRow } from '@dovo/protocol'

const resultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  archivedIds: Schema.optional(Schema.Array(Schema.String)),
  removedWorktrees: Schema.optional(Schema.Number),
})

export function usePickWinner(
  request: WorkspaceContextValue['request'],
  rows: readonly ModelRaceSummaryRow[],
  cleanup: boolean | undefined,
) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(JSON.stringify([rows.map((row) => row.id), cleanup]))
  const toast = useToast()
  return async (winnerId: string) => {
    const winner = rows.find((row) => row.id === winnerId)
    const others = rows.filter((row) => row.id !== winnerId)
    if (!winner || !others.length) return false
    if (
      !(await confirm({
        title: uiText('Keep {winner} and archive {count} others?', {
          winner: winner.label,
          count: others.length,
        }),
        description:
          uiText(
            'Other runs will stop and their threads will be archived. This does not merge the winning branch.',
          ) +
          (cleanup ? ' ' + uiText('Losing worktrees and uncommitted edits will be deleted.') : ''),
        details: others.map((row) => row.label + ' · ' + row.title).join('\n'),
        destructive: true,
        confirmLabel: uiText('Keep winner and archive others'),
      }))
    )
      return false
    const result = await request(
      '/api/tasks/race/pick',
      {
        winnerId,
        loserIds: others.map((row) => row.id),
        ...(cleanup !== undefined ? { removeWorktrees: cleanup } : {}),
      },
      resultSchema,
    )
    toast.notify({
      title: uiText('Kept {winner}. No changes merged.', { winner: winner.label }),
      description: [
        result.archivedIds
          ? uiText('Archived {done} of {total} threads.', {
              done: result.archivedIds.length,
              total: others.length,
            })
          : uiText('Archive count unavailable.'),
        cleanup
          ? result.removedWorktrees === undefined
            ? uiText('Cleanup count unavailable.')
            : uiText('Removed {done} of {total} worktrees.', {
                done: result.removedWorktrees,
                total: others.length,
              })
          : undefined,
      ]
        .filter(Boolean)
        .join(' '),
    })
    return true
  }
}
