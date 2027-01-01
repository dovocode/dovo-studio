import { runtimeRecoveryScope, type BotItem } from '@dovo/protocol'
import { useWorkDraftText } from '@dovo/extension-scm/work-drafts'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'

/** Bot Home closes with its dialog, so unsent text is saved per computer until it is sent. */
export function useBotHomeDraft(...field: string[]) {
  const connection = useSelectedWorkspace((store: WorkspaceContextValue) => store.connection)
  const key = JSON.stringify(['bot-home', runtimeRecoveryScope(connection), ...field])
  const [text, setText] = useWorkDraftText(key, 'body', '', true)
  return [text, setText] as const
}

export function BotItemDecision({
  item,
  disabled,
  onSend,
}: {
  item: BotItem
  disabled: boolean
  onSend: (selectedValues: string[], comment: string) => Promise<boolean>
}) {
  const uiText = useInterfaceText()
  const [comment, setComment] = useBotHomeDraft(item.botId, item.id, 'comment')
  const [choices, setChoices] = useBotHomeDraft(item.botId, item.id, 'choices')
  if (!item.needsYou) return null
  const { prompt } = item.needsYou
  // One value per line. A later question can offer other options, so keep only current ones.
  const saved = new Set(choices.split('\n'))
  const selected = (prompt?.options ?? [])
    .map((option) => option.value)
    .filter((value) => saved.has(value))
  const toggle = (value: string) =>
    setChoices(
      (!prompt?.multi
        ? [value]
        : selected.includes(value)
          ? selected.filter((entry) => entry !== value)
          : [...selected, value]
      ).join('\n'),
    )
  const send = async () => {
    if (!(await onSend(selected, comment))) return
    setComment('')
    setChoices('')
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border border-primary/30 bg-primary/5 p-2.5">
      {!!item.needsYou.comment && <p className="text-foreground">{item.needsYou.comment}</p>}
      {prompt && (
        <div className="flex flex-col gap-1.5">
          <div className="font-medium text-foreground">{prompt.ask}</div>
          <div className="flex flex-wrap gap-1.5">
            {prompt.options.map((option) => (
              <Button
                key={option.value}
                size="sm"
                variant={selected.includes(option.value) ? 'default' : 'outline'}
                aria-pressed={selected.includes(option.value)}
                disabled={disabled}
                onClick={() => toggle(option.value)}
              >
                {option.label}
                {option.recommended ? ` · ${uiText('Recommended')}` : ''}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <Input
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          aria-label={uiText('Add a note or decision…')}
          placeholder={uiText('Add a note or decision…')}
          className="h-7 text-xs"
          disabled={disabled}
        />
        <Button size="sm" disabled={disabled} onClick={() => void send()}>
          {uiText('Send decision')}
        </Button>
      </div>
    </div>
  )
}
