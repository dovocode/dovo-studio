import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { buildWorkHomeStarters, type WorkHomeStarter } from '@dovo/studio-core/work-home'
import type { KeyboardEvent } from 'react'
import { Compass, FilePenLine, GitCompareArrows, ListTodo, Search, Swords, Zap } from 'lucide-react'

const DEFAULT_STARTERS = buildWorkHomeStarters({ hasGitRepositories: true })

const STARTER_ICONS: Record<WorkHomeStarter['icon'], typeof Compass> = {
  compass: Compass,
  diff: GitCompareArrows,
  zap: Zap,
  search: Search,
  pen: FilePenLine,
  list: ListTodo,
}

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
  starters = DEFAULT_STARTERS,
  onPrompt,
  onRace,
}: {
  /** Keeps the shelf's space so typing never moves the composer. */
  hidden: boolean
  starters?: readonly WorkHomeStarter[]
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
      {starters.map(({ id, title, subtitle, text, icon }) => {
        const PromptIcon = STARTER_ICONS[icon]
        return (
          <button key={id} type="button" title={uiText(subtitle)} onClick={() => onPrompt(text)}>
            <PromptIcon aria-hidden="true" />
            {uiText(title)}
          </button>
        )
      })}
      {onRace && (
        <button
          type="button"
          data-race=""
          title={uiText('Compare answers side by side')}
          onClick={onRace}
        >
          <Swords aria-hidden="true" />
          {uiText('Race models…')}
        </button>
      )}
    </div>
  )
}
