import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import {
  insertArguments,
  moveArgument,
  removeArgument,
  replaceArgument,
  setArgument,
  suggestedArguments,
  type ArgumentRow,
} from './mcp-arguments'

export function McpArgumentEditor({
  rows,
  onChange,
  error,
}: {
  rows: readonly ArgumentRow[]
  onChange: (rows: ArgumentRow[]) => void
  error?: string
}) {
  const uiText = useInterfaceText()
  const labelId = useId()
  const list = useRef<HTMLOListElement>(null)
  const focusIndex = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (focusIndex.current === undefined) return
    list.current?.querySelectorAll('input')[focusIndex.current]?.focus()
    focusIndex.current = undefined
  }, [rows])
  const update = (next: ArgumentRow[], focus?: number) => {
    focusIndex.current = focus
    onChange(next)
  }
  return (
    <div role="group" aria-labelledby={labelId} className="grid gap-2">
      <span id={labelId} className="text-xs font-medium">
        {uiText('Arguments')}
      </span>
      {rows.length > 0 && (
        <ol ref={list} className="grid gap-1.5">
          {rows.map((row, index) => {
            const suggestion = suggestedArguments(row.value)
            const number = String(index + 1)
            return (
              <li key={row.id} className="grid gap-1">
                <div className="flex items-center gap-1">
                  <Input
                    className="h-8 min-w-0 flex-1 font-mono text-xs"
                    aria-label={uiText('Argument {value0}', { value0: number })}
                    value={row.value}
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => update(setArgument(rows, row.id, event.target.value))}
                    onPaste={(event) => {
                      const lines = event.clipboardData
                        .getData('text/plain')
                        .split(/\r?\n/)
                        .filter((line) => line.trim())
                      if (lines.length < 2 || row.value) return
                      event.preventDefault()
                      update(replaceArgument(rows, row.id, lines), index + lines.length - 1)
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return
                      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                        event.preventDefault()
                        update(insertArguments(rows, index + 1, ['']), index + 1)
                      } else if (event.key === 'Backspace' && !row.value) {
                        event.preventDefault()
                        update(removeArgument(rows, row.id), Math.max(0, index - 1))
                      } else if (
                        event.altKey &&
                        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                      ) {
                        event.preventDefault()
                        const offset = event.key === 'ArrowUp' ? -1 : 1
                        const target = Math.min(rows.length - 1, Math.max(0, index + offset))
                        update(moveArgument(rows, row.id, offset), target)
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={uiText('Move argument {value0} up', { value0: number })}
                    disabled={index === 0}
                    onClick={() => update(moveArgument(rows, row.id, -1))}
                  >
                    <ArrowUp size={14} />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={uiText('Move argument {value0} down', { value0: number })}
                    disabled={index === rows.length - 1}
                    onClick={() => update(moveArgument(rows, row.id, 1))}
                  >
                    <ArrowDown size={14} />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={uiText('Remove argument {value0}', { value0: number })}
                    onClick={() => update(removeArgument(rows, row.id))}
                  >
                    <X size={14} />
                  </Button>
                </div>
                {suggestion && (
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    {uiText('The server receives this row as one argument.')}
                    <button
                      type="button"
                      className="underline underline-offset-4 hover:text-foreground"
                      onClick={() => update(replaceArgument(rows, row.id, suggestion), index)}
                    >
                      {suggestion.length > 1
                        ? uiText('Split into {value0} rows', { value0: String(suggestion.length) })
                        : uiText('Remove the quotes')}
                    </button>
                  </p>
                )}
              </li>
            )
          })}
        </ol>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="justify-self-start"
        onClick={() => update(insertArguments(rows, rows.length, ['']), rows.length)}
      >
        <Plus className="size-3.5" />
        {uiText('Add argument')}
      </Button>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {uiText('Each row is one argument. Spaces and quotes stay as you type them.')}
      </p>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
