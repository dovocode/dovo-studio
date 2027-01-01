import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  automaticDifficultyChoices,
  acpModelSetting,
  acpModeControl,
  changeModelSettings,
  modelCatalogChoices,
  modelDisplayName,
  modelReasoningLevels,
  reasoningEffortRanks,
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
import { Check, CircleHelp, Rocket, Zap } from 'lucide-react'
import { moveFocusInGroup } from './lib/move-focus'
import { cn } from './lib/utils'
import { Schema } from 'effect'
import { ChoicePicker } from './choice-picker'
import { Input } from './components/ui/input'
import { useId, useState, type ReactNode } from 'react'

function reasoningIcons(
  efforts: ReadonlyArray<{ id: string }>,
): Readonly<Record<string, ReactNode>> {
  return {
    ultra: <Rocket className="size-3.5 shrink-0" aria-hidden="true" />,
    ...Object.fromEntries(
      Array.from(reasoningEffortRanks(efforts), ([id, { filled, total }]) => [
        id,
        <span
          aria-hidden="true"
          data-effort-bars={filled}
          className="inline-flex h-3 shrink-0 items-end gap-px"
        >
          {Array.from({ length: total }, (_, bar) => (
            <span
              key={bar}
              className={cn('w-0.5 rounded-full bg-current', bar >= filled && 'opacity-25')}
              style={{ height: `${35 + (65 * bar) / Math.max(1, total - 1)}%` }}
            />
          ))}
        </span>,
      ]),
    ),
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
  const uiText = useInterfaceText()

  const selected = selectedCatalogModel(catalog, value.model)
  const efforts = modelReasoningLevels(catalog, value.model)
  const modelName =
    modelCatalogChoices(catalog?.models ?? []).find((model) => model.id === selected?.id)?.name ??
    modelDisplayName(value.model)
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
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5 text-xs font-medium text-ink-secondary @lg:grid @lg:gap-0.5 @lg:px-4">
        <span className="shrink-0">{automatic ? 'Task difficulty' : 'Reasoning effort'}</span>
        {!automatic && modelName && (
          <span className="min-w-0 truncate font-normal text-ink-tertiary">{modelName}</span>
        )}
      </div>
      <div className="px-3 pb-2.5 pt-1.5 @lg:px-1.5 @lg:pb-1.5">
        <div
          role="radiogroup"
          aria-label={automatic ? uiText('Difficulty') : uiText('Reasoning level')}
          className="flex w-full flex-wrap items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-0.5 @lg:grid @lg:border-0 @lg:bg-transparent @lg:p-0"
          onKeyDown={moveFocusInGroup}
        >
          {choices.map((effort) => {
            const checked = effort.id === current
            const isDefault = !automatic && effort.id === selected?.defaultReasoning
            const followsProvider = !automatic && effort.id === ''
            const description =
              'description' in effort && typeof effort.description === 'string'
                ? effort.description
                : undefined
            const tooltip = isDefault
              ? description
                ? `${description} (Default)`
                : 'Default'
              : followsProvider
                ? 'Provider default'
                : description
            return (
              <button
                key={effort.id}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={disabled || (automatic && !onSelectDifficulty)}
                tabIndex={effort.id === tabStop ? 0 : -1}
                title={tooltip}
                className={cn(
                  'flex h-7 min-w-fit flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs outline-none transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:-outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40 @lg:h-8 @lg:justify-start @lg:gap-2 @lg:px-2.5 @lg:text-[length:var(--type-label-control-size)]',
                  checked
                    ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default @lg:bg-surface-selection @lg:shadow-none @lg:ring-0'
                    : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary @lg:hover:bg-control-active/50',
                )}
                onClick={() =>
                  void (automatic
                    ? onSelectDifficulty?.(effort.id)
                    : onChange(changeModelSettings(value, { reasoning: effort.id }, catalog)))
                }
              >
                {!!icons && (
                  <span className="contents @lg:inline-flex @lg:w-4 @lg:shrink-0 @lg:justify-center">
                    {icons[effort.id]}
                  </span>
                )}
                <span>
                  {followsProvider ? (
                    <>
                      <span className="@lg:hidden">{uiText('Default')}</span>
                      <span className="hidden @lg:inline">{uiText('Provider default')}</span>
                    </>
                  ) : (
                    effort.name
                  )}
                </span>
                {isDefault && (
                  <span
                    aria-hidden="true"
                    className="hidden text-xs font-normal text-ink-tertiary @lg:inline"
                  >
                    {uiText('Default')}
                  </span>
                )}
                {checked && (
                  <Check
                    className="ml-auto hidden size-3.5 shrink-0 text-ink-accent @lg:block"
                    aria-hidden="true"
                  />
                )}
              </button>
            )
          })}
        </div>
        {hasAcpControls && catalog?.acp && (
          <div className="mt-2.5 grid gap-2 border-t border-border-hairline pt-2.5 text-xs text-ink-secondary @lg:px-1.5">
            {!!catalog.acp.modes.length && (
              <div className="flex min-h-8 items-center justify-between gap-3 @lg:grid @lg:gap-1">
                <span className="min-w-0 truncate">Agent mode</span>
                <ChoicePicker
                  aria-label={uiText('ACP mode')}
                  className="h-8 w-52 max-w-[65%] @lg:w-full @lg:max-w-none"
                  value={acpMode.value}
                  disabled={disabled}
                  onValueChange={(mode) => void onChange(acpMode.change(mode))}
                >
                  <option value="">{uiText('Provider default')}</option>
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
                <div
                  key={option.id}
                  className="flex min-h-8 items-center justify-between gap-3 @lg:grid @lg:gap-1"
                >
                  <span className="min-w-0 truncate">{option.name}</span>
                  {option.options.length ? (
                    <ChoicePicker
                      aria-label={`ACP ${option.name}`}
                      className="h-8 w-52 max-w-[65%] @lg:w-full @lg:max-w-none"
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
                      className="h-8 w-52 max-w-[65%] @lg:w-full @lg:max-w-none"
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
        {!automatic && catalog && efforts.length === 0 && !loading && !error && (
          <p className="px-1 pt-2 text-xs text-ink-secondary @lg:px-2.5">
            No effort levels advertised.
          </p>
        )}
        {loading && (
          <p role="status" className="px-1 pt-2 text-xs text-ink-secondary @lg:px-2.5">
            Loading options…
          </p>
        )}
        {error && (
          <p role="alert" className="px-1 pt-2 text-xs text-status-danger @lg:px-2.5">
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
  const uiText = useInterfaceText()

  const [helpOpen, setHelpOpen] = useState(false)
  const helpId = useId()
  if (
    value.provider !== 'codex' ||
    !(catalog?.codex?.daybreakPrograms.length || value.cyberAccessProgram)
  )
    return null
  return (
    <div className="order-last w-full space-y-2 text-xs text-ink-secondary">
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
          aria-label={uiText('Daybreak mode')}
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
                !!catalog?.codex &&
                !catalog.codex.daybreakPrograms.some((program) => program === choice.id)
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
  const uiText = useInterfaceText()

  if (value.provider !== 'codex') return null
  const tiers = modelServiceTiers(catalog, value.model, value.serviceTier)
  if (tiers.length < 2) return null
  return (
    <div role="radiogroup" aria-label="Service tier" className="flex min-w-0 items-center gap-2.5">
      <span className="shrink-0 text-xs text-ink-secondary">{uiText('Speed')}</span>
      <div className="flex min-w-0 items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-0.5">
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
                'flex h-7 min-w-0 flex-auto items-center justify-center gap-1 rounded-[var(--radius-inner)] px-2.5 text-xs outline-none transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40',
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
