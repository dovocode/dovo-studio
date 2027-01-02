import { useEffect, useState } from 'react'
import {
  briefListResponseSchema,
  DIRECTOR_MAX_DESCRIPTION_CHARS,
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  directorConfig,
  directorIsQuiet,
  isDirector,
  resolveTaskAgent,
  type BriefSummary,
} from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { directorEnforcement, directorEnforcementText } from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@dovo/studio-ui'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import {
  canToggleCaptain,
  directorV2Supported,
  initDirectorBrief,
  setDirectorQuiet,
} from '../captains/captain-actions'
import { useToggleCaptainMode } from '../captains/use-toggle-captain-mode'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { CrewDefaultsFields } from './crew-defaults-fields'
import { DirectorAccess } from './director-access'
import { DirectorGoalSettings } from './director-goal'
import { DirectorNotes } from './director-notes'
import { SettingsConflict, SettingsSection, SettingText, SettingToggle } from './settings-parts'
import { saveDirectorSettings, useDirectorAction, type DirectorAction } from './use-director-action'
import { useDirectorCrew } from './use-director-crew'
import { useSettingDraft } from './use-setting-draft'

const NONE = '__none__'

/** Everything the user can change about a Director. */
export function DirectorSettings({ task }: { task: Task }) {
  const crew = useDirectorCrew(task)
  if (!isDirector(task) || task.replica || task.archivedAt) return null
  return <ActiveSettings key={task.id} task={task} crew={crew} />
}

type Crew = ReturnType<typeof useDirectorCrew>

function useDirectorToggle(task: Task, { active, snapshot, connected }: Crew) {
  const store = useTaskActionStore()
  const [error, setError] = useState('')
  const client = active
    ? taskActionClient(store, active)
    : { request: store.request, refresh: () => store.refreshRuntimes() }
  const { busy, toggle } = useToggleCaptainMode(task, client, setError)
  return { error, busy, toggle, disabled: busy || !connected || !canToggleCaptain(task, snapshot) }
}

function ActiveSettings({ task, crew }: { task: Task; crew: Crew }) {
  const uiText = useInterfaceText()
  const action = useDirectorAction(crew)
  const { connected, snapshot, active } = crew
  const v2 = directorV2Supported(snapshot)
  const disabled = !connected
  return (
    <div
      data-director-settings=""
      data-captain-panel="active"
      className="space-y-4 px-4 py-3 text-xs"
    >
      {action.error && (
        <p role="alert" className="break-words text-destructive">
          {action.error}
        </p>
      )}
      {!v2 && (
        <p role="note" className="text-muted-foreground">
          {uiText('Update this computer to use Director status, goals, and private notes.')}
        </p>
      )}
      {v2 && (
        <SettingsSection title={uiText('General')}>
          <GeneralSettings task={task} disabled={disabled} crew={crew} action={action} />
        </SettingsSection>
      )}
      <SettingsSection title={uiText('Instructions')}>
        <InstructionSettings task={task} disabled={disabled} v2={v2} action={action} />
      </SettingsSection>
      {(v2 || snapshot?.briefsSupported) && (
        <SettingsSection title={uiText('Notes and Playbook')}>
          {snapshot?.briefsSupported && (
            <PlaybookSettings task={task} disabled={disabled} v2={v2} action={action} crew={crew} />
          )}
          {v2 && <DirectorNotes task={task} disabled={disabled} active={active} action={action} />}
        </SettingsSection>
      )}
      {v2 && (
        <SettingsSection title={uiText('Goal')}>
          <DirectorGoalSettings task={task} disabled={disabled} action={action} />
        </SettingsSection>
      )}
      <SettingsSection title={uiText('Access and wake')}>
        <DirectorAccess task={task} disabled={disabled} crew={crew} action={action} />
      </SettingsSection>
      <SettingsSection title={uiText('Director mode')}>
        <Demote task={task} crew={crew} />
      </SettingsSection>
    </div>
  )
}

function GeneralSettings({
  task,
  disabled,
  crew: { active },
  action,
}: {
  task: Task
  disabled: boolean
  crew: Crew
  action: DirectorAction
}) {
  const uiText = useInterfaceText()
  const config = directorConfig(task)
  const draft = useSettingDraft(
    `${task.id}:general`,
    { description: config?.description ?? '', crewDefaults: config?.crewDefaults ?? {} },
    config?.revision,
  )
  const { description, crewDefaults } = draft.value
  const agents = active?.workspace.agents ?? []
  const provider = resolveTaskAgent(task, agents)?.provider
  const coordinates = config?.executionMode === 'coordinator'
  const blocked = disabled || Boolean(action.busy)
  const quiet = directorIsQuiet(task)
  const Shield = directorEnforcement(provider) === 'enforced' ? ShieldCheck : ShieldAlert
  const save = async () => {
    const saved = await saveDirectorSettings(
      action,
      'general',
      task,
      {
        description: description.trim() || null,
        crewDefaults: Object.values(crewDefaults).some(Boolean) ? crewDefaults : null,
      },
      draft.expectedRevision,
    )
    if (saved) draft.reset()
    else draft.reject()
  }
  return (
    <>
      <SettingText
        label={uiText('Description')}
        placeholder={uiText('What this Director owns and coordinates')}
        value={description}
        limit={DIRECTOR_MAX_DESCRIPTION_CHARS}
        rows={2}
        onChange={(next) => draft.change({ description: next })}
      />
      <CrewDefaultsFields
        value={crewDefaults}
        agents={agents}
        onChange={(next) => draft.change({ crewDefaults: next })}
      />
      {draft.conflict && (
        <SettingsConflict
          saved={[
            config?.description,
            agents.find((agent) => agent.id === config?.crewDefaults?.agentId)?.name ??
              config?.crewDefaults?.agentId,
            config?.crewDefaults?.model,
          ]}
          onDiscard={() => {
            draft.reset()
            action.setError('')
          }}
        />
      )}
      <Button
        type="button"
        size="sm"
        disabled={blocked || !draft.dirty}
        onClick={() => void save()}
      >
        {action.busy === 'general'
          ? uiText('Saving…')
          : draft.conflict
            ? uiText('Save my draft over this version')
            : uiText('Save general settings')}
      </Button>
      <SettingToggle
        label={uiText('Coordinates only')}
        description={
          coordinates
            ? uiText('Director delegates code edits to crew instead of editing directly.')
            : uiText('Hybrid mode allows the Director to make direct edits as well as delegate.')
        }
        checked={coordinates}
        disabled={blocked}
        onChange={(checked) =>
          void saveDirectorSettings(action, 'mode', task, {
            executionMode: checked ? 'coordinator' : 'hybrid',
          })
        }
      />
      {coordinates && (
        <p
          data-director-enforcement={directorEnforcement(provider)}
          className="flex items-start gap-1.5 text-micro text-muted-foreground"
        >
          <Shield
            aria-hidden="true"
            className={cn(
              'mt-px size-3 shrink-0',
              directorEnforcement(provider) === 'enforced'
                ? 'text-status-success'
                : 'text-status-warning',
            )}
          />
          {directorEnforcementText(provider, uiText)}
        </p>
      )}
      <SettingToggle
        label={uiText('Quiet')}
        description={uiText('Stay quiet until this Director has something new to tell you.')}
        checked={quiet}
        disabled={blocked}
        onChange={(checked) =>
          void action.run('quiet', (client) =>
            setDirectorQuiet(client, { taskId: task.id, action: checked ? 'quiet' : 'reopen' }),
          )
        }
      />
    </>
  )
}

function InstructionSettings({
  task,
  disabled,
  v2,
  action,
}: {
  task: Task
  disabled: boolean
  v2: boolean
  action: DirectorAction
}) {
  const uiText = useInterfaceText()
  const config = directorConfig(task)
  const draft = useSettingDraft(
    `${task.id}:instructions`,
    { instructions: config?.instructions ?? '', rules: config?.rules ?? '' },
    config?.revision,
  )
  const { instructions, rules } = draft.value
  const save = async () => {
    const saved = await saveDirectorSettings(
      action,
      'instructions',
      task,
      {
        rules: rules.trim() || null,
        ...(v2 ? { instructions: instructions.trim() || null } : {}),
      },
      draft.expectedRevision,
    )
    if (saved) draft.reset()
    else draft.reject()
  }
  return (
    <>
      {v2 && (
        <SettingText
          label={uiText('Director instructions')}
          hint={uiText('Only the Director sees these instructions.')}
          placeholder={uiText('How the Director should plan, delegate, and report back.')}
          value={instructions}
          limit={DIRECTOR_MAX_INSTRUCTIONS_CHARS}
          rows={4}
          onChange={(next) => draft.change({ instructions: next })}
        />
      )}
      <SettingText
        label={uiText('Crew rules')}
        hint={uiText('Inherited by spawned crew only. Never sent to watched threads.')}
        placeholder={uiText('Keep diffs small, run tests before reporting back.')}
        value={rules}
        limit={DIRECTOR_MAX_RULES_CHARS}
        onChange={(next) => draft.change({ rules: next })}
      />
      {draft.conflict && (
        <SettingsConflict
          saved={[config?.instructions, config?.rules]}
          onDiscard={() => {
            draft.reset()
            action.setError('')
          }}
        />
      )}
      <Button
        type="button"
        size="sm"
        disabled={disabled || Boolean(action.busy) || !draft.dirty}
        onClick={() => void save()}
      >
        {action.busy === 'instructions'
          ? uiText('Saving…')
          : draft.conflict
            ? uiText('Save my draft over this version')
            : v2
              ? uiText('Save instructions and rules')
              : uiText('Save rules')}
      </Button>
    </>
  )
}

function PlaybookSettings({
  task,
  disabled,
  v2,
  action,
  crew: { active },
}: {
  task: Task
  disabled: boolean
  v2: boolean
  action: DirectorAction
  crew: Crew
}) {
  const uiText = useInterfaceText()
  const [briefs, setBriefs] = useState<readonly BriefSummary[]>([])
  const briefId = directorConfig(task)?.briefId
  const online = active?.online === true
  useEffect(() => {
    if (!online || !active) return
    let current = true
    void taskActionClient(action.store, active)
      .request(
        '/api/briefs/list',
        task.repositoryId ? { repositoryId: task.repositoryId } : {},
        briefListResponseSchema,
      )
      .then((result) => current && setBriefs(result.briefs))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [online, active?.runtimeId, task.repositoryId, briefId])
  const blocked = disabled || Boolean(action.busy)
  return (
    <div className="space-y-2">
      <p className="text-micro text-muted-foreground">
        {uiText(
          'A Playbook Brief keeps the plan and shared notes where you and the crew can read them.',
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {briefId ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('dovo:open-thread-surface', {
                  detail: { taskId: task.id, surface: 'brief' },
                }),
              )
            }
          >
            {uiText('Open Playbook')}
          </Button>
        ) : (
          v2 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() =>
                void action.run('brief', (client) => initDirectorBrief(client, { taskId: task.id }))
              }
            >
              {action.busy === 'brief'
                ? uiText('Creating Brief…')
                : uiText('Create Playbook Brief')}
            </Button>
          )
        )}
        {(briefs.length > 0 || briefId) && (
          <Select
            value={briefId ?? NONE}
            disabled={blocked}
            onValueChange={(value) =>
              void saveDirectorSettings(action, 'brief-link', task, {
                briefId: value === NONE ? null : value,
              })
            }
          >
            <SelectTrigger
              aria-label={uiText('Shared plan (Brief)')}
              className="h-8 min-w-40 flex-1 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{uiText('No Brief attached')}</SelectItem>
              {briefs.map(({ brief }) => (
                <SelectItem key={brief.id} value={brief.id}>
                  {brief.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  )
}

function Demote({ task, crew }: { task: Task; crew: Crew }) {
  const uiText = useInterfaceText()
  const { error, busy, toggle, disabled } = useDirectorToggle(task, crew)
  return (
    <div className="space-y-2">
      <p className="text-micro text-muted-foreground">
        {uiText(
          'Managed threads go back to you. Instructions, rules, notes, and watched threads stay saved if you turn Director mode back on.',
        )}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => void toggle()}
      >
        {busy ? uiText('Saving…') : uiText('Stop being a Director')}
      </Button>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
