import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button, Input } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import type { LauncherStudio, LauncherClips, LauncherFile } from '@dovo/protocol'
import { LAUNCHER_HEADER_BAR, LAUNCHER_MODULE_CARD } from './launcher-thread-style'

export function LauncherLibrary({
  studio,
  back,
  mode,
  ask,
}: {
  studio: LauncherStudio
  back: () => void
  mode: 'files' | 'clips'
  ask: (text: string) => void
}) {
  const uiText = useInterfaceText()

  const [query, edit] = useState('')
  const [clips, set] = useState<LauncherClips>()
  const [files, show] = useState<LauncherFile[]>()
  const [preview, read] = useState<{ name: string; text: string; png?: string }>()
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  const [confirm, review] = useState('')
  const [notice, notify] = useState('')
  const saved = mode === 'clips'
  useEffect(() => {
    if (saved)
      void studio
        .clips({ action: 'list' })
        .then(set)
        .catch((e) => fail(String(e)))
  }, [saved, studio])
  async function perform(action: () => Promise<void>) {
    if (busy) return
    lock(true)
    fail('')
    notify('')
    review('')
    try {
      await action()
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  function close() {
    if (preview) read(undefined)
    else back()
  }
  const items = clips?.items.filter((item) =>
    (item.text + ' ' + item.name).toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <section
      className="flex h-full flex-col text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={close}>
          <ArrowLeft size={15} />
        </Button>
        <h2 className="text-control font-semibold tracking-[-0.01em] text-ink-primary">
          {saved ? 'Saved clips' : 'Find files on this desktop'}
        </h2>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 bg-surface-l0/35 p-4">
        {error && (
          <p role="alert" className="break-words text-destructive">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {preview ? (
          <>
            <div className="min-h-0 flex-1 space-y-3 overflow-auto break-words">
              <strong>{preview.name}</strong>
              {preview.png && (
                <img
                  alt={preview.name}
                  src={'data:image/png;base64,' + preview.png}
                  className="w-full"
                />
              )}
              <pre className="whitespace-pre-wrap">{preview.text}</pre>
            </div>
            <div className="flex gap-2">
              <Button
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await copyTextToClipboard(preview.text)
                    notify('Copied text')
                  })
                }
              >
                Copy text
              </Button>
              <Button
                variant="outline"
                disabled={preview.text.length > 16000}
                onClick={() => ask(preview.text)}
              >
                Review in Quick AI
              </Button>
            </div>
          </>
        ) : (
          <>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (!saved) void perform(async () => show(await studio.files(query)))
              }}
            >
              <Input
                autoFocus
                maxLength={200}
                disabled={busy}
                aria-label={saved ? 'Filter saved clips' : 'File name'}
                value={query}
                placeholder={saved ? 'Search names and extracted text' : 'Enter a file name'}
                onChange={(e) => {
                  edit(e.target.value)
                  show(undefined)
                  review('')
                }}
              />
              {!saved && (
                <Button disabled={busy || !query.trim()} type="submit">
                  {busy ? uiText('Searching…') : 'Find files'}
                </Button>
              )}
            </form>
            {saved && (
              <>
                <p className="text-xs text-ink-secondary">
                  Save a region during text extraction in Quick AI, or add a UTF-8 text file.{' '}
                  {clips?.temporary ? 'Session only.' : 'Encrypted on this desktop.'} Clipboard
                  retention applies. Clear history also removes saved clips.
                </p>
                <input
                  aria-label="Add text file"
                  disabled={busy}
                  type="file"
                  accept=".txt,.md,.csv,.log,.json"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    void perform(async () => {
                      if (file.size > 64000 || !/\.(txt|md|log|csv|json)$/i.test(file.name))
                        throw new Error('Choose a small text, Markdown, JSON, CSV or log file.')
                      const text = new TextDecoder('utf-8', { fatal: true }).decode(
                        await file.arrayBuffer(),
                      )
                      if (text.length > 16000 || text.includes('\0'))
                        throw new Error('Choose up to 16,000 characters of text.')
                      set(
                        await studio.clips({
                          action: 'save',
                          content: { name: file.name.slice(0, 120), text },
                        }),
                      )
                      edit('')
                    })
                  }}
                />
              </>
            )}
            <div className="min-h-0 flex-1 space-y-2 overflow-auto">
              {items?.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-center gap-2 p-2.5 ${LAUNCHER_MODULE_CARD}`}
                >
                  <button
                    className="min-w-0 flex-1 text-left"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () =>
                        read((await studio.clips({ action: 'get', id: item.id })).content),
                      )
                    }
                  >
                    <strong className="block truncate text-xs font-semibold text-ink-primary">
                      {item.name}
                    </strong>
                    <span className="block truncate text-xs text-ink-secondary">{item.text}</span>
                    <span className="text-micro text-ink-tertiary">
                      {uiText('Expires')} {new Date(item.expires).toLocaleString()}
                    </span>
                  </button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (confirm !== item.id) return review(item.id)
                      void perform(async () =>
                        set(await studio.clips({ action: 'delete', id: item.id })),
                      )
                    }}
                  >
                    {confirm === item.id ? 'Confirm remove' : uiText('Remove')}
                  </Button>
                </div>
              ))}
              {files?.map((file) => (
                <div key={file.id} className={`space-y-2 p-3 ${LAUNCHER_MODULE_CARD}`}>
                  <strong className="text-xs font-semibold text-ink-primary">{file.name}</strong>
                  <p className="break-words text-xs text-ink-tertiary">{file.path}</p>
                  <div className="flex gap-2">
                    {(['preview', 'reveal', 'open'] as const).map((action) => (
                      <Button
                        key={action}
                        disabled={busy}
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void perform(async () => {
                            const result = await studio.file(file.id, action)
                            if (action === 'preview') read({ name: file.name, text: result })
                            else notify(result)
                          })
                        }
                      >
                        {action === 'preview'
                          ? uiText('Preview')
                          : action === 'reveal'
                            ? 'Reveal'
                            : uiText('Open')}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
              {(items?.length === 0 || files?.length === 0) && (
                <p className="py-6 text-center text-xs text-ink-tertiary">No matches</p>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
