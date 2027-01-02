import { useSyncExternalStore } from 'react'
import {
  DIRECTOR_MAX_DESCRIPTION_CHARS,
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  type Agent,
} from '@dovo/protocol'
import {
  directorDrafts,
  directorEnforcementText,
  directorTemplates,
  emptyDirectorStartDraft,
  type DirectorStartDraft,
  type DirectorTemplate,
} from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, cn } from '@dovo/studio-ui'
import { armNextStartupCaptain } from '../captains/captain-draft'
import { CrewDefaultsFields } from './crew-defaults-fields'
import { SettingText, SettingToggle } from './settings-parts'

const DRAFT_ID = 'new-director'

/** True while a field still holds what a template wrote, or nothing. Typed text is never replaced. */
function untouched(
  value: string,
  templates: readonly DirectorTemplate[],
  field: 'instructions' | 'rules',
) {
  return !value.trim() || templates.some((template) => template.settings[field] === value)
}

/**
 * Sets up a Director before its first message. The project, model, and message stay in the normal
 * composer, which opens next. Closing the dialog keeps the draft on this device.
 */
export function NewDirectorDialog({
  open,
  onOpenChange,
  onContinue,
  busy,
  v2,
  agents,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Opens the new thread that takes these settings. */
  onContinue: () => void
  /** A thread is opening. Starting another one now would be ignored. */
  busy: boolean
  /** Older computers accept only Crew rules and the wake setting. */
  v2: boolean
  agents: readonly Pick<Agent, 'id' | 'name'>[]
}) {
  const uiText = useInterfaceText()
  const draft = useSyncExternalStore(directorDrafts.subscribe, () => directorDrafts.get(DRAFT_ID))
  const templates = directorTemplates(uiText)
  const change = (fields: Partial<DirectorStartDraft>) => directorDrafts.set(DRAFT_ID, fields)
  const pick = ({ id, settings }: DirectorTemplate) =>
    change(
      draft.preset === id
        ? { preset: undefined }
        : {
            preset: id,
            wake: settings.wake,
            executionMode: settings.executionMode,
            ...(untouched(draft.instructions, templates, 'instructions')
              ? { instructions: settings.instructions }
              : {}),
            ...(untouched(draft.rules, templates, 'rules') ? { rules: settings.rules } : {}),
          },
    )
  const start = () => {
    armNextStartupCaptain(draft)
    directorDrafts.clear(DRAFT_ID)
    onOpenChange(false)
    onContinue()
  }
  const coordinates = draft.executionMode === 'coordinator'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] max-w-xl flex-col overflow-hidden">
        <DialogTitle className="shrink-0">{uiText('New Director')}</DialogTitle>
        <DialogDescription className="shrink-0">
          {uiText(
            'A Director plans the work, starts crew threads, and brings you what needs a decision.',
          )}
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain py-1 text-xs">
          <div role="group" aria-label={uiText('Templates')} className="grid gap-2 sm:grid-cols-3">
            {templates.map((template) => (
              <button
                key={template.id}
                type="button"
                aria-pressed={draft.preset === template.id}
                className={cn(
                  'rounded-[var(--radius-card)] border px-3 py-2 text-left hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-primary',
                  draft.preset === template.id
                    ? 'border-primary/50 bg-primary/8'
                    : 'border-border-hairline bg-card/70',
                )}
                onClick={() => pick(template)}
              >
                <span className="block font-medium text-foreground">{template.name}</span>
                <span className="block text-micro text-muted-foreground">{template.summary}</span>
              </button>
            ))}
          </div>
          {!v2 && (
            <p role="note" className="text-muted-foreground">
              {uiText('Update this computer to use Director status, goals, and private notes.')}
            </p>
          )}
          {v2 && (
            <>
              <SettingText
                label={uiText('Description')}
                placeholder={uiText('What this Director owns and coordinates')}
                value={draft.description}
                limit={DIRECTOR_MAX_DESCRIPTION_CHARS}
                rows={2}
                onChange={(description) => change({ description })}
              />
              <SettingText
                label={uiText('Director instructions')}
                hint={uiText('Only the Director sees these instructions.')}
                placeholder={uiText('How the Director should plan, delegate, and report back.')}
                value={draft.instructions}
                limit={DIRECTOR_MAX_INSTRUCTIONS_CHARS}
                rows={4}
                onChange={(instructions) => change({ instructions })}
              />
            </>
          )}
          <SettingText
            label={uiText('Crew rules')}
            hint={uiText('Inherited by spawned crew only. Never sent to watched threads.')}
            placeholder={uiText('Keep diffs small, run tests before reporting back.')}
            value={draft.rules}
            limit={DIRECTOR_MAX_RULES_CHARS}
            onChange={(rules) => change({ rules })}
          />
          {v2 && (
            <>
              <CrewDefaultsFields
                value={draft.crewDefaults ?? {}}
                agents={agents}
                onChange={(crewDefaults) => change({ crewDefaults })}
              />
              <SettingToggle
                label={uiText('Coordinates only')}
                description={
                  coordinates
                    ? directorEnforcementText(undefined, uiText)
                    : uiText(
                        'Hybrid mode allows the Director to make direct edits as well as delegate.',
                      )
                }
                checked={coordinates}
                disabled={false}
                onChange={(checked) =>
                  change({ executionMode: checked ? 'coordinator' : 'hybrid' })
                }
              />
            </>
          )}
          <SettingToggle
            label={uiText('Wake on watched finish')}
            description={uiText('Automatically wake this Director when a watched thread finishes.')}
            checked={draft.wake === 'on-finish'}
            disabled={false}
            onChange={(checked) => change({ wake: checked ? 'on-finish' : 'manual' })}
          />
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pt-2">
          {draft !== emptyDirectorStartDraft && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="mr-auto"
              onClick={() => directorDrafts.clear(DRAFT_ID)}
            >
              {uiText('Clear setup')}
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            {uiText('Cancel')}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={start}>
            {uiText('Continue')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
