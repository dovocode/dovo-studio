import {
  automaticDifficultyChoices,
  acpModelSetting,
  acpModeControl,
  changeModelSettings,
  modelReasoningLevels,
  modelServiceTiers,
  selectedCatalogModel,
  serviceTierValue,
  isFastServiceTier,
  daybreakChoices,
  decode,
  taskHarnessSchema,
  type ModelCatalog,
  type TaskHarness,
} from '@dovo/protocol'
import { CircleHelp, Rocket, Zap } from 'lucide-react'
import { cn } from './lib/utils'
import { Schema } from 'effect'
import { ChoicePicker } from './choice-picker'
import { Input } from './components/ui/input'
import { useId, useState, type ReactNode } from 'react'

const effortOff = new Set(['off', 'none', 'disabled'])
const unrankedEffort = new Set(['', 'auto', 'adaptive', 'default', 'ultra'])

function reasoningIcons(
  efforts: ReadonlyArray<{ id: string }>,
): Readonly<Record<string, ReactNode>> {
  const order = efforts.filter(({ id }) => !unrankedEffort.has(id))
  if (effortOff.has(order.at(-1)?.id ?? '')) order.reverse()
  const hasOff = effortOff.has(order[0]?.id ?? '')
  const bars = order.length - Number(hasOff)
  return {
    ultra: <Rocket className="size-3.5 shrink-0" aria-hidden="true" />,
    ...(order.length < 2 || bars > 7
      ? {}
      : Object.fromEntries(
          order.map(({ id }, index) => {
            const filled = index + Number(!hasOff)
            return [
              id,
              <span
                aria-hidden="true"
                data-effort-bars={filled}
                className="inline-flex h-3 shrink-0 items-end gap-px"
              >
                {Array.from({ length: bars }, (_, bar) => (
                  <span
                    key={bar}
                    className={cn('w-0.5 rounded-full bg-current', bar >= filled && 'opacity-25')}
                    style={{ height: `${35 + (65 * bar) / Math.max(1, bars - 1)}%` }}
                  />
                ))}
              </span>,
            ]
          }),
        )),
  }
}

export function ComposerEffortColumn({
  value,
  catalog,
  automatic,
  difficulty,
  onSelectDifficulty,
  onChange,
  disabled,
  loading,
  error,
  modes = true,
}: {
  value: TaskHarness
  catalog: ModelCatalog | null
  automatic: boolean
  difficulty?: string
  onSelectDifficulty?: (value: string) => Promise<boolean>
  onChange: (value: TaskHarness) => Promise<boolean>
  disabled: boolean
  loading: boolean
  error: string
  modes?: boolean
}) {
  const selected = selectedCatalogModel(catalog, value.model)
  const efforts = modelReasoningLevels(catalog, value.model)
  const icons = automatic ? undefined : reasoningIcons(efforts)
  const acpMode = acpModeControl(value, catalog)
  const current = automatic
    ? difficulty || 'auto'
    : value.reasoning ||
      (selected?.defaultReasoning && efforts.some((e) => e.id === selected.defaultReasoning)
        ? selected.defaultReasoning
        : '')
  const choices = automatic
    ? automaticDifficultyChoices
    : [
        { id: '', name: 'Provider default' },
        ...efforts,
        ...(value.reasoning && !efforts.some((e) => e.id === value.reasoning)
          ? [{ id: value.reasoning, name: value.reasoning }]
          : []),
      ]
  const tabStop = choices.some((effort) => effort.id === current) ? current : choices[0]?.id
  const extraAcpOptions =
    catalog?.acp?.configOptions.filter(
      (option) => option.id !== acpMode.configId && !acpModelSetting(option),
    ) ?? []
  const hasAcpControls =
    modes &&
    !automatic &&
    value.provider === 'acp' &&
    !!catalog?.acp &&
    (catalog.acp.modes.length > 0 || extraAcpOptions.length > 0)
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5 text-[length:var(--type-caption-meta-size)] font-medium text-ink-secondary">
        <span>{automatic ? 'Task difficulty' : 'Reasoning effort'}</span>
      </div>
      <div className="px-3 pb-2.5 pt-1.5">
        {choices.length > 6 ? (
          <ChoicePicker
            aria-label={automatic ? 'Difficulty' : 'Reasoning level'}
            icons={icons}
            value={current}
            disabled={disabled || (automatic && !onSelectDifficulty)}
            onValueChange={(reasoning) =>
              void (automatic
                ? onSelectDifficulty?.(reasoning)
                : onChange(changeModelSettings(value, { reasoning }, catalog)))
            }
          >
            {choices.map((effort) => (
              <option key={effort.id} value={effort.id}>
                {effort.name}
              </option>
            ))}
          </ChoicePicker>
        ) : (
          <div
            role="radiogroup"
            aria-label={automatic ? 'Difficulty' : 'Reasoning level'}
            className="flex w-full flex-wrap items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-0.5"
            onKeyDown={(event) => {
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
              const rows = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
              )
              const index = rows.findIndex((row) => row === document.activeElement)
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? rows.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length
              event.preventDefault()
              event.stopPropagation()
              rows[next]?.focus()
            }}
          >
            {choices.map((effort) => {
              const isDefault = !automatic && effort.id === selected?.defaultReasoning
              const description =
                'description' in effort && typeof effort.description === 'string'
                  ? effort.description
                  : undefined
              const shortLabel = !automatic && effort.id === '' ? 'Default' : effort.name
              const tooltip = isDefault
                ? description
                  ? `${description} (Default)`
                  : 'Default'
                : !automatic && effort.id === ''
                  ? 'Provider default'
                  : description
              return (
                <button
                  key={effort.id}
                  type="button"
                  role="radio"
                  aria-checked={effort.id === current}
                  disabled={disabled || (automatic && !onSelectDifficulty)}
                  tabIndex={effort.id === tabStop ? 0 : -1}
                  title={tooltip}
                  className={cn(
                    'flex h-7 min-w-fit flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs outline-none transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40',
                    effort.id === current
                      ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                      : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary',
                  )}
                  onClick={() =>
                    void (automatic
                      ? onSelectDifficulty?.(effort.id)
                      : onChange(changeModelSettings(value, { reasoning: effort.id }, catalog)))
                  }
                >
                  {icons?.[effort.id]}
                  <span>{shortLabel}</span>
                </button>
              )
            })}
          </div>
        )}
        {hasAcpControls && catalog?.acp && (
          <div className="mt-2.5 grid gap-2 border-t border-border-hairline pt-2.5 text-xs text-ink-secondary">
            {!!catalog.acp.modes.length && (
              <div className="flex min-h-8 items-center justify-between gap-3">
                <span className="min-w-0 truncate">Agent mode</span>
                <ChoicePicker
                  aria-label="ACP mode"
                  className="h-8 w-52 max-w-[65%]"
                  value={acpMode.value}
                  disabled={disabled}
                  onValueChange={(mode) => void onChange(acpMode.change(mode))}
                >
                  <option value="">Provider default</option>
                  {acpMode.value &&
                    !catalog.acp.modes.some((mode) => mode.id === acpMode.value) && (
                      <option value={acpMode.value}>{acpMode.value}</option>
                    )}
                  {catalog.acp.modes.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.name}
                    </option>
                  ))}
                </ChoicePicker>
              </div>
            )}
            {extraAcpOptions.map((option) => {
              const current = value.acpConfig?.[option.id] ?? option.currentValue
              const update = (next: string) =>
                void onChange({ ...value, acpConfig: { ...value.acpConfig, [option.id]: next } })
              return (
                <div key={option.id} className="flex min-h-8 items-center justify-between gap-3">
                  <span className="min-w-0 truncate">{option.name}</span>
                  {option.options.length ? (
                    <ChoicePicker
                      aria-label={`ACP ${option.name}`}
                      className="h-8 w-52 max-w-[65%]"
                      value={current}
                      disabled={disabled}
                      onValueChange={update}
                    >
                      {current && !option.options.some((item) => item.id === current) && (
                        <option value={current}>{current}</option>
                      )}
                      {option.options.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </ChoicePicker>
                  ) : (
                    <Input
                      aria-label={`ACP ${option.name}`}
                      className="h-8 w-52 max-w-[65%]"
                      value={current}
                      disabled={disabled}
                      onChange={(event) => update(event.target.value)}
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}
        {!automatic && efforts.length === 0 && !loading && (
          <p className="px-1 pt-2 text-xs text-ink-secondary">No effort levels advertised.</p>
        )}
        {loading && (
          <p role="status" className="px-1 pt-2 text-xs text-ink-secondary">
            Loading options…
          </p>
        )}
        {error && (
          <p role="alert" className="px-1 pt-2 text-xs text-status-danger">
            {error}
          </p>
        )}
      </div>
    </>
  )
}

export function ComposerPickerDaybreak({
  value,
  catalog,
  onChange,
  disabled,
}: {
  value: TaskHarness
  catalog: ModelCatalog | null
  onChange: (value: TaskHarness) => Promise<boolean>
  disabled: boolean
}) {
  const [helpOpen, setHelpOpen] = useState(false)
  const helpId = useId()
  if (value.provider !== 'codex') return null
  return (
    <div className="space-y-2 text-xs text-ink-secondary">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <span className="flex items-center gap-1">
          <span>Daybreak</span>
          <button
            type="button"
            aria-label="About Daybreak"
            aria-expanded={helpOpen}
            aria-controls={helpId}
            onClick={() => setHelpOpen((open) => !open)}
            className="rounded-[var(--radius-sm)] p-0.5 text-ink-secondary transition-colors hover:text-ink-primary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-border-focus"
          >
            <CircleHelp className="size-3" aria-hidden="true" />
          </button>
        </span>
        <ChoicePicker
          aria-label="Daybreak mode"
          aria-description="Optional Codex Daybreak access program. Automatic uses the provider default."
          className="h-8 w-52 max-w-[65%]"
          value={value.cyberAccessProgram ?? ''}
          disabled={disabled}
          onValueChange={(program) =>
            void onChange({
              ...value,
              cyberAccessProgram: program
                ? decode(
                    Schema.required(taskHarnessSchema.fields.cyberAccessProgram.schema),
                    program,
                  )
                : undefined,
            })
          }
        >
          {daybreakChoices(catalog, value.cyberAccessProgram).map((choice) => (
            <option
              key={choice.id}
              value={choice.id}
              disabled={
                choice.id !== '' &&
                choice.id !== 'standard' &&
                !catalog?.codex?.daybreakPrograms.some((program) => program === choice.id)
              }
            >
              {choice.name}
            </option>
          ))}
        </ChoicePicker>
      </div>
      <p
        id={helpId}
        role="region"
        aria-label="About Daybreak"
        hidden={!helpOpen}
        className="leading-relaxed"
      >
        Optional Codex access program. Automatic uses the provider default; Off disables it.
        Available programs depend on your account.
      </p>
    </div>
  )
}

export function ComposerPickerSpeed({
  value,
  catalog,
  onChange,
  disabled,
}: {
  value: TaskHarness
  catalog: ModelCatalog | null
  onChange: (value: TaskHarness) => Promise<boolean>
  disabled: boolean
}) {
  if (value.provider !== 'codex') return null
  const tiers = modelServiceTiers(catalog, value.model, value.serviceTier)
  if (tiers.length < 2) return null
  return (
    <div
      role="radiogroup"
      aria-label="Service tier"
      className="flex min-h-8 flex-wrap items-center justify-between gap-2"
    >
      <span className="text-xs text-ink-secondary">Speed</span>
      <div className="flex w-52 max-w-[65%] items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-0.5">
        {tiers.map((tier) => {
          const checked = serviceTierValue(value.serviceTier) === tier.id
          return (
            <button
              type="button"
              key={tier.id}
              role="radio"
              aria-checked={checked}
              title={tier.description}
              data-value={tier.id}
              disabled={disabled || tier.disabled}
              className={cn(
                'flex h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-[var(--radius-inner)] px-2 text-xs outline-none transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40',
                checked
                  ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                  : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary',
              )}
              onClick={() => void onChange({ ...value, serviceTier: tier.id })}
            >
              {isFastServiceTier(tier.id) && <Zap className="size-3 shrink-0" />}
              <span className="truncate">{tier.name}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
