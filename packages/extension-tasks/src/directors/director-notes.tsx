import { useEffect, useState } from 'react'
import type { DirectorNotesResult } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { manageDirectorNotes } from '../captains/captain-actions'
import { taskActionClient } from '../list/task-row-actions'
import { SavedText, SettingConflict, SettingText } from './settings-parts'
import type { DirectorAction } from './use-director-action'
import type { useDirectorCrew } from './use-director-crew'
import { useSettingDraft } from './use-setting-draft'

const NOTES_LIMIT = 16_000

type Saved = Pick<DirectorNotesResult, 'revision' | 'markdown'>

/**
 * Notes only the Director reads. Both the user and the Director can write them, so each save names
 * the revision it started from. A newer revision is shown and never overwritten without a choice.
 */
export function DirectorNotes({
  task,
  disabled,
  active,
  action: { busy, run, setError, store },
}: {
  task: Task
  disabled: boolean
  active: ReturnType<typeof useDirectorCrew>['active']
  action: DirectorAction
}) {
  const uiText = useInterfaceText()
  const [saved, setSaved] = useState<Saved>()
  const [loadError, setLoadError] = useState('')
  const draft = useSettingDraft(
    `${task.id}:notes`,
    { markdown: saved?.markdown ?? '' },
    saved?.revision,
  )
  const { markdown } = draft.value
  const online = active?.online === true

  const read = async () => {
    if (!active) return
    const notes = await manageDirectorNotes(taskActionClient(store, active), {
      taskId: task.id,
      action: 'read',
    })
    setSaved(notes)
    setLoadError('')
  }
  useEffect(() => {
    if (!online) return
    let current = true
    void read().catch((cause: unknown) => {
      if (current) setLoadError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => {
      current = false
    }
    // The Director writes notes during its turn, so read them again when a turn ends.
  }, [online, task.id, task.status])

  const save = async () => {
    if (!saved) return
    const stored = await run('notes', async (client) => {
      const next = await manageDirectorNotes(client, {
        taskId: task.id,
        action: 'replace',
        expectedRevision: draft.expectedRevision,
        markdown,
      })
      setSaved(next)
    })
    if (stored) return draft.reset()
    draft.reject()
    await read().catch(() => undefined)
  }

  return (
    <div className="space-y-2" data-director-notes={saved?.revision ?? 'loading'}>
      <SettingText
        label={uiText('Director notes')}
        hint={uiText(
          'Private working notes of this Director. Crew and watched threads never see them.',
        )}
        placeholder={uiText('Decisions, open questions, or handoff notes in Markdown.')}
        value={markdown}
        limit={Math.max(NOTES_LIMIT, markdown.length)}
        rows={6}
        disabled={!saved}
        onChange={(next) => draft.change({ markdown: next })}
      />
      {draft.conflict && saved && (
        <SettingConflict
          title={uiText('These notes changed somewhere else. Your text is still here.')}
          discardLabel={uiText('Use the saved notes')}
          onDiscard={() => {
            draft.reset()
            setError('')
          }}
        >
          <details>
            <summary className="mb-1.5 cursor-pointer text-muted-foreground">
              {uiText('Show the saved notes')}
            </summary>
            <SavedText>{saved.markdown}</SavedText>
          </details>
        </SettingConflict>
      )}
      {loadError && (
        <p role="alert" className="break-words text-destructive">
          {loadError}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        disabled={disabled || !saved || !draft.dirty || Boolean(busy)}
        onClick={() => void save()}
      >
        {busy === 'notes'
          ? uiText('Saving notes…')
          : draft.conflict
            ? uiText('Replace the saved notes')
            : uiText('Save Director notes')}
      </Button>
    </div>
  )
}
