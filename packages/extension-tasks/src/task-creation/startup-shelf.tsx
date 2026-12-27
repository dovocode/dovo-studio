import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { KeyboardEvent } from 'react'
import { ArrowUp, ArrowUpRight, Compass, GitCompareArrows, Swords, Zap } from 'lucide-react'

const STARTER_PROMPTS = [
  {
    title: 'Map codebase',
    subtitle: 'Architecture and key entry points',
    text: 'Map this codebase and its key entry points',
    icon: Compass,
  },
  {
    title: 'Review changes',
    subtitle: 'Check uncommitted diff for bugs',
    text: 'Review uncommitted changes for bugs or regressions',
    icon: GitCompareArrows,
  },
  {
    title: 'Performance wins',
    subtitle: 'Highest-impact speed wins',
    text: 'Find the highest-impact performance wins here',
    icon: Zap,
  },
] as const

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step =
    event.key === 'ArrowDown' || event.key === 'ArrowRight'
      ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        ? -1
        : 0
  if (!step) return
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const current = buttons.findIndex((button) => button === event.target)
  if (current < 0) return
  event.preventDefault()
  buttons[(current + step + buttons.length) % buttons.length]?.focus()
}

/** Quick prompts go up into the composer. Race models opens its own dialog. */
export function StartupShelf({
  hidden,
  onPrompt,
  onRace,
}: {
  /** Keeps the shelf's space so typing never moves the composer. */
  hidden: boolean
  onPrompt: (text: string) => void
  onRace?: () => void
}) {
  const uiText = useInterfaceText()
  return (
    <div
      role="group"
      aria-label={uiText('Starter prompts')}
      className="startup-shelf"
      data-hidden={hidden || undefined}
      inert={hidden}
      onKeyDown={moveFocus}
    >
      <div className="startup-shelf-grid">
        {STARTER_PROMPTS.map(({ title, subtitle, text, icon: PromptIcon }) => (
          <button
            key={text}
            type="button"
            className="startup-shelf-card"
            onClick={() => onPrompt(text)}
          >
            <span className="startup-shelf-card-head">
              <PromptIcon className="startup-shelf-icon" aria-hidden="true" />
              <span className="startup-shelf-title">{uiText(title)}</span>
              <ArrowUp className="startup-shelf-action" aria-hidden="true" />
            </span>
            <span className="startup-shelf-detail">{uiText(subtitle)}</span>
          </button>
        ))}
      </div>
      {onRace && (
        <div className="startup-shelf-race-row">
          <button type="button" data-race="" className="startup-shelf-race" onClick={onRace}>
            <Swords className="startup-shelf-icon" aria-hidden="true" />
            <span className="startup-shelf-title">{uiText('Race models…')}</span>
            <span className="startup-shelf-sep" aria-hidden="true">
              ·
            </span>
            <span className="startup-shelf-detail">{uiText('Compare answers side by side')}</span>
            <ArrowUpRight className="startup-shelf-action" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
