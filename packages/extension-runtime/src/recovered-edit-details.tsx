import type { WorkspaceRecovery } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useState } from 'react'
import { describeRecoveredEdit } from './recovered-edit'

export function RecoveredEditDetails({ edit }: { edit: WorkspaceRecovery }) {
  const [copyStatus, setCopyStatus] = useState('')
  const { fields } = describeRecoveredEdit(edit)
  const recordMissing = edit.host === null || edit.host === undefined
  return (
    <div className="space-y-3 pt-2 text-xs">
      {edit.reason && <p className="text-muted-foreground">{edit.reason}</p>}
      {recordMissing && (
        <p className="text-muted-foreground">This record is not on the computer.</p>
      )}
      {fields.length === 0 && <p className="text-muted-foreground">No field changes were saved.</p>}
      {fields.map((field) => (
        <section key={field.label} aria-label={field.label} className="space-y-1">
          <p className="font-medium text-foreground">{field.label}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Your edit</dt>
            <dd className="select-text whitespace-pre-wrap break-words text-foreground">
              {field.edited}
            </dd>
            {field.kept !== undefined && (
              <>
                <dt className="text-muted-foreground">On the computer</dt>
                <dd className="select-text whitespace-pre-wrap break-words text-muted-foreground">
                  {field.kept}
                </dd>
              </>
            )}
          </dl>
        </section>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            void copyTextToClipboard(JSON.stringify(edit, null, 2)).then(
              () => setCopyStatus('Copied'),
              () => setCopyStatus('Could not copy. Select the text instead.'),
            )
          }
        >
          Copy as JSON
        </Button>
        <span role="status" className="text-muted-foreground">
          {copyStatus}
        </span>
      </div>
    </div>
  )
}
