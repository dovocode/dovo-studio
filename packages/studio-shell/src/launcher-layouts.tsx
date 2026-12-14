import { useEffect, useState } from 'react'
import { Button, Input } from '@dovo/studio-ui'
import type { LauncherStudio, LayoutRequest, LayoutResult } from '@dovo/protocol'

export function LauncherLayouts({ studio, back }: { studio: LauncherStudio; back: () => void }) {
  const [name, edit] = useState('')
  const [data, set] = useState<LayoutResult>()
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  const [confirm, review] = useState('')
  useEffect(() => {
    let active = true
    void studio
      .layouts({ action: 'list' })
      .then((result) => {
        if (active) set(result)
      })
      .catch((e) => {
        if (active) fail(String(e))
      })
    return () => {
      active = false
    }
  }, [studio])
  async function perform(request: LayoutRequest) {
    if (busy || !data) return
    lock(true)
    fail('')
    review('')
    try {
      set(await studio.layouts(request))
      if (request.action === 'save') edit('')
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  return (
    <section
      className="flex h-full flex-col gap-3 p-4 text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') back()
      }}
    >
      <div className="flex items-center gap-3">
        <Button size="sm" variant="outline" onClick={back}>
          Back
        </Button>
        <h2 className="font-semibold">Thread layouts</h2>
      </div>
      <p>
        Save up to 12 open thread windows. Restore reopens and positions them without closing other
        windows.
      </p>
      {data && (
        <p className="text-xs text-muted-foreground">
          {data.temporary
            ? 'Layouts last until you quit Studio.'
            : 'Layouts are encrypted on this desktop.'}
        </p>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void perform({ action: 'save', name })
        }}
      >
        <Input
          autoFocus
          maxLength={100}
          disabled={busy}
          aria-label="Layout name"
          value={name}
          placeholder="Layout name"
          onChange={(e) => edit(e.target.value)}
        />
        <Button type="submit" disabled={!data || busy || !name.trim()}>
          Save layout
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : (
        data?.notice && <p role="status">{data.notice}</p>
      )}
      <div className="min-h-0 flex-1 space-y-2 overflow-auto">
        {data?.layouts.map((item) => (
          <div key={item.id} className="flex items-center gap-2 rounded-lg border p-3">
            <div className="min-w-0 flex-1">
              <strong className="block truncate">{item.name}</strong>
              <p className="break-words text-xs text-muted-foreground">{item.titles.join(' · ')}</p>
            </div>
            <Button
              disabled={busy}
              size="sm"
              onClick={() => void perform({ action: 'restore', id: item.id })}
            >
              Restore
            </Button>
            <Button
              disabled={busy}
              size="sm"
              variant="outline"
              onClick={() =>
                confirm === item.id
                  ? void perform({ action: 'delete', id: item.id })
                  : review(item.id)
              }
            >
              {confirm === item.id ? 'Confirm remove' : 'Remove'}
            </Button>
          </div>
        ))}
      </div>
    </section>
  )
}
