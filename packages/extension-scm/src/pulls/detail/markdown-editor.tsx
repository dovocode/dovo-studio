import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useId, useRef, useState } from 'react'
import { Button, IconButton, MessageResponse, Textarea } from '@dovo/studio-ui'
import { Heading, Bold, Italic, Quote, Code, Link, List, ListTodo } from 'lucide-react'

export function PullMarkdownEditor({
  label,
  value,
  onChange,
  disabled,
  baseURL,
  placeholder = 'Leave feedback on this pull request…',
}: {
  /** Visible label. Do not wrap this editor in a label: a click would press its first button. */
  label?: string
  value: string
  onChange: (value: string) => void
  disabled: boolean
  baseURL: string
  placeholder?: string
}) {
  const uiText = useInterfaceText()

  const inputId = useId()
  const [preview, setPreview] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const insert = (before: string, after: string, placeholder: string) => {
    const element = input.current
    if (!element) return
    const start = element.selectionStart
    const end = element.selectionEnd
    const text = value.slice(start, end) || placeholder
    onChange(value.slice(0, start) + before + text + after + value.slice(end))
    requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(start + before.length, start + before.length + text.length)
    })
  }
  const editor = (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 focus-within:border-border-focus">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3 py-2">
        <div
          className="inline-flex shrink-0 items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 p-0.5"
          aria-label="Editor mode"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={`h-6 px-2.5 text-xs ${!preview ? 'bg-surface-l3 text-ink-primary shadow-xs hover:bg-surface-l3' : 'text-ink-secondary hover:text-ink-primary'}`}
            aria-pressed={!preview}
            disabled={disabled}
            onClick={() => setPreview(false)}
          >
            Write
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={`h-6 px-2.5 text-xs ${preview ? 'bg-surface-l3 text-ink-primary shadow-xs hover:bg-surface-l3' : 'text-ink-secondary hover:text-ink-primary'}`}
            aria-pressed={preview}
            onClick={() => setPreview(true)}
          >
            {uiText('Preview')}
          </Button>
        </div>
        {!preview && (
          <div
            role="toolbar"
            aria-label="Markdown formatting"
            className="flex min-w-0 gap-0.5 overflow-x-auto"
          >
            {(
              [
                ['Heading', '### ', '', 'Heading', Heading],
                ['Bold', '**', '**', 'text', Bold],
                ['Italic', '_', '_', 'text', Italic],
                ['Quote', '> ', '', 'quote', Quote],
                ['Code', '`', '`', 'code', Code],
                ['Link', '[', '](https://example.com)', 'label', Link],
                ['List', '- ', '', 'item', List],
                ['Task list', '- [ ] ', '', 'task', ListTodo],
              ] as const
            ).map(([label, before, after, placeholder, Icon]) => (
              <IconButton
                key={label}
                label={label}
                type="button"
                className="size-7 shrink-0"
                disabled={disabled}
                onClick={() => insert(before, after, placeholder)}
              >
                <Icon size={14} />
              </IconButton>
            ))}
          </div>
        )}
      </div>
      {preview ? (
        <div className="min-h-36 p-4 text-sm">
          <MessageResponse baseURL={baseURL}>{value || 'Nothing to preview.'}</MessageResponse>
        </div>
      ) : (
        <Textarea
          ref={input}
          id={inputId}
          aria-label="PR action body"
          className="min-h-36 rounded-none border-0 bg-transparent px-4 py-3 text-sm shadow-none focus-visible:ring-0"
          value={value}
          disabled={disabled}
          maxLength={60000}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  )
  if (!label) return editor
  return (
    <div className="grid gap-2">
      <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {editor}
    </div>
  )
}
