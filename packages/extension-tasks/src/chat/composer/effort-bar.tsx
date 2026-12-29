import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { modelMentionReasoningHint, modelMentionReasoningLabel } from '@dovo/protocol'
import { cn } from '@dovo/studio-ui'
import { selectedEffort, type EffortChoice, type ModelEffort } from './model-effort'

export const effortOptionId = (id: string, choice: EffortChoice) =>
  choice.kind === 'level' ? `${id}-effort-${choice.index}` : `${id}-effort-default`

/** One row of effort levels for one model. Keys are handled by the composer that keeps focus. */
export function EffortBar({
  id,
  name,
  effort,
  choice,
  onChoose,
  onHover,
  className,
}: {
  id: string
  name: string
  effort: ModelEffort
  choice: EffortChoice
  onChoose: (reasoning: string | undefined) => void
  onHover?: (choice: EffortChoice, event: { clientX: number; clientY: number }) => void
  className?: string
}) {
  const uiText = useInterfaceText()
  const selected = selectedEffort(effort, choice)
  const shown = effort.levels[selected ?? effort.start]
  const hint = shown && modelMentionReasoningHint(shown.id, shown.name, shown.description)
  const origin =
    selected === null
      ? uiText('Provider default')
      : effort.origin === 'sticky' && selected === effort.start
        ? uiText('Last used')
        : undefined
  const radio = (checked: boolean) =>
    cn(
      'min-h-6 shrink-0 rounded-sm px-2 py-0.5 text-micro leading-tight transition-colors',
      checked
        ? 'bg-accent font-medium text-accent-foreground'
        : 'text-muted-foreground hover:bg-accent/45 hover:text-foreground',
    )
  return (
    <div className={cn('px-2 py-1.5', className)}>
      <div className="flex min-w-0 items-baseline gap-2 pb-1 text-micro text-muted-foreground">
        <span className="truncate font-medium text-foreground">{name}</span>
        {hint && <span className="shrink-0">{uiText(hint.subtitle)}</span>}
        {origin && <span className="shrink-0">{origin}</span>}
        <span className="ml-auto hidden shrink-0 sm:inline">
          {uiText('← → or Alt+1 to {value0}', { value0: Math.min(5, effort.levels.length) })}
        </span>
      </div>
      <div
        id={`${id}-efforts`}
        role="radiogroup"
        aria-label={uiText('Reasoning effort for {value0}', { value0: name })}
        className="flex flex-wrap items-center gap-0.5"
      >
        <button
          id={effortOptionId(id, { kind: 'provider-default' })}
          type="button"
          role="radio"
          tabIndex={-1}
          aria-checked={selected === null}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={(event) => onHover?.({ kind: 'provider-default' }, event)}
          onClick={() => onChoose(undefined)}
          className={radio(selected === null)}
        >
          {uiText('Default')}
        </button>
        {effort.levels.map((level, index) => {
          const label = modelMentionReasoningLabel(level.id, level.name)
          const { subtitle } = modelMentionReasoningHint(level.id, level.name, level.description)
          return (
            <button
              key={level.id}
              id={effortOptionId(id, { kind: 'level', index })}
              type="button"
              role="radio"
              tabIndex={-1}
              aria-checked={selected === index}
              aria-label={`${label}, ${uiText(subtitle)}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={(event) => onHover?.({ kind: 'level', index }, event)}
              onClick={() => onChoose(level.id)}
              className={radio(selected === index)}
            >
              {label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
