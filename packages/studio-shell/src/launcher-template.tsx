import { useState } from 'react'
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
      className="flex h-full flex-col gap-3 p-5 text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel()
      }}
    >
      <h2 className="font-semibold">{command.name}</h2>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto">
        {names.map((name, i) => (
          <div key={name}>
            <label className="block capitalize">
              {name}
              <textarea
                aria-label={'Value for ' + name}
                autoFocus={i === 0}
                disabled={loading === name}
                className="mt-1 block w-full rounded-md border bg-background p-2"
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
                Read {name}
              </Button>
            )}
          </div>
        ))}
        <h3 className="font-medium">Preview</h3>
        <p className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3">{preview}</p>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={cancel}>
          Cancel
        </Button>
        <Button
          disabled={!!loading || names.some((name) => !resolved[name]?.trim())}
          onClick={() => submit(preview)}
        >
          {command.kind === 'snippet'
            ? 'Copy snippet'
            : command.kind === 'ai'
              ? 'Review in Quick AI'
              : 'Review draft'}
        </Button>
      </div>
    </div>
  )
}
