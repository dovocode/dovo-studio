import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox } from '@dovo/studio-ui'
import {
  createRuntimeClient,
  resolveRuntimeTarget,
  type RuntimeProfile,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { Schema } from 'effect'

export function LauncherCapture({
  bridge,
  profile,
  attach,
  close,
  source,
}: {
  bridge: TaskLauncherBridge
  profile: RuntimeProfile
  attach: (text: string) => void
  close: () => void
  source: 'clipboard' | 'screen'
}) {
  const uiText = useInterfaceText()

  const [save, keep] = useState(false)
  const [image, setImage] = useState('')
  const [issue, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [region, setRegion] = useState<{ x: number; y: number; w: number; h: number }>()
  const start = useRef<{ x: number; y: number } | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    let current = true
    void bridge.studio?.capture(source).then(
      (v) => {
        if (current) setImage(v)
      },
      (error) => {
        if (current) fail(String(error))
      },
    )
    return () => {
      current = false
      request.current?.abort()
    }
  }, [source, bridge])
  const extract = async () => {
    if (!img.current || busy) return
    const controller = new AbortController()
    request.current = controller
    const signal = controller.signal
    setBusy(true)
    fail('')
    try {
      const { naturalWidth: w, naturalHeight: h } = img.current
      const box = region && region.w > 0.01 && region.h > 0.01 ? region : { x: 0, y: 0, w: 1, h: 1 }
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(box.w * w)
      canvas.height = Math.round(box.h * h)
      canvas
        .getContext('2d')!
        .drawImage(
          img.current,
          box.x * w,
          box.y * h,
          box.w * w,
          box.h * h,
          0,
          0,
          canvas.width,
          canvas.height,
        )
      const data = canvas.toDataURL('image/png').split(',')[1]
      if (!data || data.length > 8000000) throw new Error('Choose a smaller region.')
      if (!resolveRuntimeTarget((await bridge.current()).profiles, profile))
        throw new Error('Computer changed. Reopen Quick AI.')
      signal.throwIfAborted()
      const { text } = await createRuntimeClient(profile.connection).request(
        '/api/desktop/ocr',
        { data },
        Schema.Struct({ text: Schema.String }),
        { signal, timeoutMs: 125000 },
      )
      if (!text.trim()) throw new Error('No text found. Try a different region.')
      if (save && !signal.aborted) {
        if (data.length > 2800000)
          throw new Error('Select a smaller region to save it, or turn off saving.')
        await bridge.studio?.clips({
          action: 'save',
          content: {
            name: source === 'screen' ? 'Screenshot' : 'Clipboard image',
            text,
            png: data,
          },
        })
      }
      if (!signal.aborted) attach(text)
    } catch (err) {
      if (!signal.aborted) fail(String(err))
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <div
      className="flex h-full flex-col gap-3 p-5 text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <h2 className="font-semibold">Extract text from an image</h2>
      <p>
        Drag to select a region. {profile.name} will read{' '}
        {region ? 'the selected region' : 'the full image'} locally. Review the text before asking
        AI.
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        {image && (
          <div
            className="relative mx-auto w-fit cursor-crosshair touch-none select-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              const b = e.currentTarget.getBoundingClientRect()
              start.current = {
                x: (e.clientX - b.left) / b.width,
                y: (e.clientY - b.top) / b.height,
              }
              setRegion(undefined)
            }}
            onPointerMove={(e) => {
              const a = start.current
              if (!a) return
              const b = e.currentTarget.getBoundingClientRect()
              const clamp = (n: number) => Math.max(0, Math.min(1, n))
              const x = clamp((e.clientX - b.left) / b.width),
                y = clamp((e.clientY - b.top) / b.height)
              const w = Math.abs(x - a.x),
                h = Math.abs(y - a.y)
              setRegion(
                w > 0.01 && h > 0.01
                  ? { x: Math.min(x, a.x), y: Math.min(y, a.y), w, h }
                  : undefined,
              )
            }}
            onLostPointerCapture={() => {
              start.current = null
            }}
          >
            <img
              alt={uiText('Image preview')}
              ref={img}
              draggable={false}
              src={'data:image/png;base64,' + image}
              className="block max-h-[60dvh] max-w-full"
            />
            {region && (
              <span
                className="absolute border-2 border-primary bg-primary/10"
                style={{
                  left: region.x * 100 + '%',
                  top: region.y * 100 + '%',
                  width: region.w * 100 + '%',
                  height: region.h * 100 + '%',
                }}
              />
            )}
          </div>
        )}
      </div>
      <label className="flex items-center gap-2 text-xs">
        <Checkbox disabled={busy} checked={save} onCheckedChange={(v) => keep(v === true)} />
        Save this region and extracted text in local Saved clips
      </label>
      {issue && (
        <p role="alert" className="text-destructive">
          {issue}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button autoFocus variant="outline" onClick={close}>
          {uiText('Cancel')}
        </Button>
        <Button disabled={busy || !image} onClick={() => void extract()}>
          {busy ? uiText('Reading…') : 'Extract text'}
        </Button>
      </div>
    </div>
  )
}
