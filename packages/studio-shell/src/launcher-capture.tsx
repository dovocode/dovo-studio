import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Textarea } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  createRuntimeClient,
  resolveRuntimeTarget,
  type RuntimeProfile,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { computeCropPixelDimensions } from './launcher-refinements'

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
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const [extractedText, setExtractedText] = useState<string | null>(null)
  const [copiedOcr, setCopiedOcr] = useState(false)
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
  const cropPx = computeCropPixelDimensions(region, naturalSize.width, naturalSize.height)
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
      if (!signal.aborted) {
        setExtractedText(text)
        setCopiedOcr(false)
      }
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {extractedText !== null ? 'Review & redact extracted text' : 'Extract text from an image'}
        </h2>
        {extractedText === null && cropPx && (
          <span className="rounded bg-surface-l2 px-2 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
            {cropPx.width} × {cropPx.height} px
          </span>
        )}
      </div>
      {extractedText !== null ? (
        <>
          <p className="text-xs text-ink-secondary">
            Edit or redact sensitive details before attaching to AI, or copy the extracted text
            directly.
          </p>
          <Textarea
            autoFocus
            aria-label="Extracted OCR text"
            className="min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed"
            value={extractedText}
            onChange={(e) => {
              setExtractedText(e.target.value)
              setCopiedOcr(false)
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setExtractedText(null)}>
              Re-select region
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!extractedText.trim()}
                onClick={() => {
                  void copyTextToClipboard(extractedText)
                    .then(() => setCopiedOcr(true))
                    .catch(() => fail('Could not copy OCR text.'))
                }}
              >
                {copiedOcr ? 'Copied OCR text' : 'Copy OCR text'}
              </Button>
              <Button disabled={!extractedText.trim()} onClick={() => attach(extractedText)}>
                Attach to AI
              </Button>
            </div>
          </div>
        </>
      ) : (
        <>
          <p>
            Drag to select a region. {profile.name} will read{' '}
            {region ? 'the selected region' : 'the full image'} locally. Review the text before
            asking AI.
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
                  onLoad={(e) =>
                    setNaturalSize({
                      width: e.currentTarget.naturalWidth,
                      height: e.currentTarget.naturalHeight,
                    })
                  }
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
                  >
                    {cropPx && (
                      <span className="pointer-events-none absolute -top-6 left-0 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 font-mono text-micro tabular-nums text-white">
                        {cropPx.width} × {cropPx.height} px
                      </span>
                    )}
                  </span>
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
        </>
      )}
    </div>
  )
}
