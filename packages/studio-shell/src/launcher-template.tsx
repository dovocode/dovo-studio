import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@dovo/studio-ui'
import { readTextFromClipboard } from '@dovo/studio-ui/clipboard'
import {
  launcherVariables,
  type TaskLauncherBridge,
  type LauncherContext,
  type DesktopPaletteSettings,
} from '@dovo/protocol'

export function LauncherTemplate({
  command,
  source,
  context,
  bridge,
  cancel,
  submit,
}: {
  command: DesktopPaletteSettings['commands'][number]
  source: string
  context?: LauncherContext
  bridge: TaskLauncherBridge
  cancel: () => void
  submit: (value: string) => void
}) {
  const uiText = useInterfaceText()

  const names = launcherVariables(command.value)
  const [fields, setFields] = useState<Record<string, string>>({ input: source })
  const resolved: Record<string, string | undefined> = { ...context, ...fields }
  const [error, fail] = useState('')
  const [loading, setLoading] = useState('')
  const preview = command.value.replace(/\{(\w+)\}/g, (token, name: string) =>
    names.includes(name) ? resolved[name] || token : token,
  )
  async function fill(name: string) {
    setLoading(name)
    fail('')
    try {
      const text =
        name === 'selection' ? await bridge.studio?.selection() : await readTextFromClipboard()
      if (!text) throw new Error('No text available.')
      setFields((current) => ({ ...current, [name]: text }))
    } catch (e) {
      fail(String(e))
    } finally {
      setLoading('')
    }
  }
  return (
    <div
      className="flex h-full flex-col text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel()
      }}
    >
      <header className="input-preview-drag flex items-center gap-2 border-b border-border-hairline bg-surface-l1/90 px-3.5 py-2.5">
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={cancel}>
          <ArrowLeft size={15} />
        </Button>
        <h2 className="truncate text-xs font-semibold tracking-tight text-ink-primary">
          {command.name}
        </h2>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
        {names.map((name, i) => (
          <div key={name} className="space-y-1.5">
            <label className="block text-xs font-medium capitalize text-ink-secondary">
              {name}
              <textarea
                aria-label={'Value for ' + name}
                autoFocus={i === 0}
                disabled={loading === name}
                className="mt-1.5 block w-full rounded-[var(--radius-inner)] border border-border-default bg-surface-l1 p-2.5 text-sm text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
                value={resolved[name] ?? ''}
                onChange={(event) => setFields({ ...fields, [name]: event.target.value })}
              />
            </label>
            {(name === 'selection' || name === 'clipboard') && (
              <Button
                size="sm"
                disabled={!!loading}
                variant="outline"
                onClick={() => void fill(name)}
              >
                {uiText('Read')} {name}
              </Button>
            )}
          </div>
        ))}
        <div className="space-y-1.5">
          <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
            {uiText('Preview')}
          </h3>
          <p className="whitespace-pre-wrap break-words rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/60 p-3 text-xs text-ink-primary">
            {preview}
          </p>
        </div>
      </div>
      {error && (
        <p role="alert" className="px-4 py-1.5 text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-border-hairline bg-surface-l2/60 px-4 py-2.5">
        <Button variant="outline" onClick={cancel}>
          {uiText('Cancel')}
        </Button>
        <Button
          disabled={!!loading || names.some((name) => !resolved[name]?.trim())}
          onClick={() => submit(preview)}
        >
          {command.kind === 'snippet'
            ? 'Copy snippet'
            : command.kind === 'ai'
              ? 'Review in Quick AI'
              : uiText('Review draft')}
        </Button>
      </div>
    </div>
  )
}
