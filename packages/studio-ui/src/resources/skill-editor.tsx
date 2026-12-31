import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { decode } from '@dovo/protocol'
import { resourceError } from './error'
import { managedSkillSchema, type ManagedSkill } from '@dovo/studio-core'
import { useSelectedWorkspaceExact } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  FormField,
  Input,
  Textarea,
} from '@dovo/studio-ui'
export function SkillEditor({
  initial,
  scope,
  shared = false,
  onSave,
  onClose,
}: {
  initial?: ManagedSkill
  scope: string
  shared?: boolean
  onSave: (skill: ManagedSkill) => Promise<void>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const request = useSelectedWorkspaceExact((store) => store.request)
  const [draft, setDraft] = useApplicationState<ManagedSkill>(
    initial
      ? shared && initial.sourcePath && !(initial.sourceUrl && initial.sourceRevision)
        ? { ...initial, sourcePath: undefined }
        : initial
      : {
          name: '',
          description: '',
          content: '',
          enabled: true,
        },
  )
  const [path, setPath] = useApplicationState('')
  const [busy, setBusy] = useApplicationState<'import' | 'save' | null>(null)
  const [error, setError] = useApplicationState('')
  const perform = async (importing: boolean) => {
    setBusy(importing ? 'import' : 'save')
    setError('')
    try {
      if (importing) {
        const imported = await request(
          '/api/agents/skills/import',
          {
            path,
          },
          managedSkillSchema,
        )
        setDraft(shared ? { ...imported, sourcePath: undefined } : imported)
      } else {
        const next =
          shared && draft.sourcePath && !(draft.sourceUrl && draft.sourceRevision)
            ? { ...draft, sourcePath: undefined }
            : draft
        await onSave(decode(managedSkillSchema, next))
      }
    } catch (error) {
      setError(resourceError(error))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{initial ? 'Edit skill' : uiText('Add skill')}</DialogTitle>
          <DialogDescription>
            Saved at {scope}. Write the instructions here or import an existing SKILL.md.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault()
            void perform(false)
          }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <fieldset disabled={!!busy} className="grid gap-4">
              <FormField label="Import a SKILL.md from this computer (optional)">
                <div className="flex gap-2">
                  <Input
                    aria-label="SKILL.md path"
                    placeholder="~/skills/example/SKILL.md"
                    value={path}
                    onChange={(event) => setPath(event.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!path.trim()}
                    onClick={() => void perform(true)}
                  >
                    {busy === 'import' ? uiText('Importing…') : 'Import'}
                  </Button>
                </div>
              </FormField>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Import copies the instructions into the fields below. Supporting files stay where
                they are on this computer.
              </p>
              <FormField label={uiText('Name')}>
                <Input
                  required
                  value={draft.name}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      name: event.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={uiText('When to use')}>
                <Textarea
                  required
                  placeholder="Describe when the agent should apply this skill…"
                  value={draft.description}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      description: event.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={uiText('Instructions')}>
                <Textarea
                  required
                  className="min-h-48"
                  value={draft.content}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      content: event.target.value,
                    })
                  }
                />
              </FormField>
              {draft.sourceUrl && (
                <a
                  className="text-xs underline"
                  href={draft.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  skills.sh source · {draft.sourceRevision?.slice(0, 12)}
                </a>
              )}
              {draft.sourcePath && (
                <div className="space-y-2">
                  <p className="break-all text-xs text-muted-foreground">
                    Source: {draft.sourcePath}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        sourcePath: undefined,
                        sourceUrl: undefined,
                        sourceRevision: undefined,
                        sourcePackage: undefined,
                      })
                    }
                  >
                    {uiText('Use instructions only')}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    {uiText(
                      'Supporting files stay on this environment. This copy will contain only the instructions.',
                    )}
                  </p>
                </div>
              )}
              {error && (
                <p role="alert" className="text-xs text-destructive whitespace-pre-wrap">
                  {error}
                </p>
              )}
            </fieldset>
          </div>
          <div className="mt-4 flex shrink-0 justify-end gap-2">
            <Button type="button" variant="ghost" disabled={!!busy} onClick={onClose}>
              {uiText('Cancel')}
            </Button>
            <Button type="submit" disabled={!!busy}>
              {busy === 'save' ? uiText('Saving…') : uiText('Save skill')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
