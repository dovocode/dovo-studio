import { DIRECTOR_MAX_GOAL_TEXT_CHARS, type DirectorGoal } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { goalProgress } from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { Target } from 'lucide-react'
import { SettingsConflict, SettingText } from './settings-parts'
import { saveDirectorSettings, type DirectorAction } from './use-director-action'
import { useSettingDraft } from './use-setting-draft'

/** Numbers stay as typed until they are saved, so "-" and "1." can be entered. */
type GoalForm = {
  readonly kind: DirectorGoal['kind']
  readonly title: string
  readonly baseline: string
  readonly current: string
  readonly target: string
  readonly targetOperator: 'gte' | 'lte'
  readonly unit: string
  readonly guardrail: string
  readonly acceptanceCriteria: string
}

const emptyForm: GoalForm = {
  kind: 'metric',
  title: '',
  baseline: '',
  current: '',
  target: '',
  targetOperator: 'gte',
  unit: '',
  guardrail: '',
  acceptanceCriteria: '',
}

const formFor = (goal: DirectorGoal | undefined): GoalForm =>
  goal
    ? {
        kind: goal.kind,
        title: goal.title,
        baseline: goal.baseline?.toString() ?? '',
        current: goal.current?.toString() ?? '',
        target: goal.target?.toString() ?? '',
        targetOperator: goal.targetOperator ?? 'gte',
        unit: goal.unit ?? '',
        guardrail: goal.guardrail ?? '',
        acceptanceCriteria: goal.acceptanceCriteria ?? '',
      }
    : emptyForm

const number = (text: string) => (text.trim() ? Number(text) : undefined)
const validNumber = (text: string) => Number.isFinite(number(text) ?? 0)

function goalFromForm(form: GoalForm, status: DirectorGoal['status']) {
  const shared = {
    kind: form.kind,
    title: form.title.trim(),
    status,
    guardrail: form.guardrail.trim() || undefined,
  }
  return form.kind === 'outcome'
    ? { ...shared, acceptanceCriteria: form.acceptanceCriteria.trim() || undefined }
    : {
        ...shared,
        baseline: number(form.baseline),
        current: number(form.current),
        target: number(form.target),
        targetOperator: form.targetOperator,
        unit: form.unit.trim() || undefined,
      }
}

const goalValues = ({ current, target, targetOperator, unit }: DirectorGoal) =>
  `${current ?? '?'} / ${targetOperator === 'lte' ? '≤' : '≥'} ${target ?? '?'} ${unit ?? ''}`

export function DirectorGoalSettings({
  task,
  disabled,
  action,
}: {
  task: Task
  disabled: boolean
  action: DirectorAction
}) {
  const uiText = useInterfaceText()
  const goal = task.captain?.goal
  const draft = useSettingDraft(`${task.id}:goal`, formFor(goal), task.captain?.revision)
  const save = (next: ReturnType<typeof goalFromForm> | null, expectedRevision?: string) =>
    saveDirectorSettings(action, 'goal', task, { goal: next }, expectedRevision)
  const setStatus = (status: DirectorGoal['status']) =>
    goal && void save(goalFromForm(formFor(goal), status))
  const blocked = disabled || Boolean(action.busy)

  if (draft.edited || !goal) {
    const form = draft.value
    // A goal is one decision, so an edit keeps the whole form and not only the changed fields.
    const set = (fields: Partial<GoalForm>) => draft.change({ ...form, ...fields })
    const submit = async () => {
      const saved = await save(goalFromForm(form, goal?.status ?? 'active'), draft.expectedRevision)
      if (saved) draft.reset()
      else draft.reject()
    }
    const valid =
      Boolean(form.title.trim()) &&
      (form.kind === 'outcome' ||
        [form.baseline, form.current, form.target].every((text) => validNumber(text)))
    return (
      <form
        className="space-y-2.5"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="flex gap-1" role="group" aria-label={uiText('Goal type')}>
          {(
            [
              ['metric', 'Metric target'],
              ['outcome', 'Outcome criteria'],
            ] as const
          ).map(([kind, label]) => (
            <Button
              key={kind}
              type="button"
              size="sm"
              variant={form.kind === kind ? 'secondary' : 'ghost'}
              aria-pressed={form.kind === kind}
              className="h-7 px-2 text-xs"
              onClick={() => set({ kind })}
            >
              {uiText(label)}
            </Button>
          ))}
        </div>
        <Input
          aria-label={uiText('Goal title')}
          placeholder={uiText('Goal title')}
          value={form.title}
          maxLength={240}
          onChange={(event) => set({ title: event.target.value })}
          className="h-8 text-xs"
        />
        {form.kind === 'metric' ? (
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['baseline', 'Baseline'],
                ['current', 'Current'],
                ['target', 'Target'],
              ] as const
            ).map(([field, label]) => (
              <Input
                key={field}
                aria-label={uiText(label)}
                aria-invalid={!validNumber(form[field])}
                placeholder={uiText(label)}
                inputMode="decimal"
                value={form[field]}
                onChange={(event) => set({ [field]: event.target.value })}
                className="h-8 text-xs"
              />
            ))}
            <Input
              aria-label={uiText('Unit (optional)')}
              placeholder={uiText('Unit (optional)')}
              value={form.unit}
              maxLength={32}
              onChange={(event) => set({ unit: event.target.value })}
              className="h-8 text-xs"
            />
            <Select
              value={form.targetOperator}
              onValueChange={(value) => set({ targetOperator: value === 'lte' ? 'lte' : 'gte' })}
            >
              <SelectTrigger aria-label={uiText('Direction')} className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="gte">{uiText('At least (>=)')}</SelectItem>
                <SelectItem value="lte">{uiText('At most (<=)')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : (
          <SettingText
            label={uiText('Acceptance criteria')}
            hint={uiText('What must be verified before this goal is achieved.')}
            value={form.acceptanceCriteria}
            limit={DIRECTOR_MAX_GOAL_TEXT_CHARS}
            onChange={(acceptanceCriteria) => set({ acceptanceCriteria })}
          />
        )}
        <Input
          aria-label={uiText('Guardrail (optional)')}
          placeholder={uiText('Guardrail (optional)')}
          value={form.guardrail}
          maxLength={400}
          onChange={(event) => set({ guardrail: event.target.value })}
          className="h-8 text-xs"
        />
        {draft.conflict && (
          <SettingsConflict
            saved={
              goal
                ? [
                    goal.title,
                    goal.kind === 'metric' ? goalValues(goal) : goal.acceptanceCriteria,
                    goal.guardrail && uiText('Guardrail: {value0}', { value0: goal.guardrail }),
                  ]
                : []
            }
            onDiscard={() => {
              draft.reset()
              action.setError('')
            }}
          />
        )}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={blocked || !valid}>
            {action.busy === 'goal'
              ? uiText('Saving goal…')
              : draft.conflict
                ? uiText('Save my draft over this version')
                : uiText('Save goal')}
          </Button>
          {draft.edited && (
            <Button type="button" size="sm" variant="ghost" onClick={draft.reset}>
              {uiText('Cancel')}
            </Button>
          )}
        </div>
      </form>
    )
  }

  const progress = goalProgress(goal)
  return (
    <div data-director-goal={goal.status} className="space-y-2">
      <div className="flex items-start gap-2">
        <Target className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <p className="min-w-0 flex-1 break-words font-medium text-foreground">{goal.title}</p>
        <span role="status" className="shrink-0 text-micro text-muted-foreground">
          {goal.status === 'active'
            ? uiText('Active')
            : goal.status === 'paused'
              ? uiText('Paused')
              : uiText('Achieved')}
        </span>
      </div>
      {goal.kind === 'metric' && (
        <p className="tabular-nums text-muted-foreground">{goalValues(goal)}</p>
      )}
      {progress !== undefined && (
        <div
          role="progressbar"
          aria-label={goal.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
        </div>
      )}
      {goal.acceptanceCriteria && (
        <p className="whitespace-pre-wrap break-words text-muted-foreground">
          {goal.acceptanceCriteria}
        </p>
      )}
      {goal.guardrail && (
        <p className="break-words text-muted-foreground">
          {uiText('Guardrail: {value0}', { value0: goal.guardrail })}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {goal.status === 'active' ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => setStatus('paused')}
            >
              {uiText('Pause goal')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => setStatus('achieved')}
            >
              {uiText('Mark achieved')}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={blocked}
            onClick={() => setStatus('active')}
          >
            {goal.status === 'paused' ? uiText('Resume goal') : uiText('Reopen goal')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={blocked}
          onClick={() => draft.change(formFor(goal))}
        >
          {uiText('Edit goal')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={blocked}
          // The form keeps the old goal, so saving it again undoes the clear.
          onClick={() => {
            const previous = formFor(goal)
            void save(null).then((cleared) => cleared && draft.change(previous, cleared))
          }}
        >
          {uiText('Clear goal')}
        </Button>
      </div>
    </div>
  )
}
