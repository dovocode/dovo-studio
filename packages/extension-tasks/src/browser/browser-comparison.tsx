import { useEffect, useRef, useState } from 'react'
import { Button } from '@dovo/studio-ui'

export type PageSnapshot = { image: string; url: string }

async function decodeImage(source: string) {
  const image = new Image()
  image.src = source
  await image.decode()
  return image
}

export async function compareScreenshots(baseline: PageSnapshot, current: PageSnapshot) {
  const [before, after] = await Promise.all([
    decodeImage(baseline.image),
    decodeImage(current.image),
  ])
  const { naturalWidth: width, naturalHeight: height } = before
  if (width !== after.naturalWidth || height !== after.naturalHeight)
    throw new Error(
      'The screenshots have different sizes. Restore the original window size to compare pixels.',
    )
  if (width * height > 4_000_000)
    throw new Error('Pixel comparison supports up to 4 million pixels. Capture a smaller window.')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Pixel comparison is unavailable on this device.')
  function pixels(image: HTMLImageElement) {
    context!.clearRect(0, 0, width, height)
    context!.drawImage(image, 0, 0)
    return context!.getImageData(0, 0, width, height)
  }
  const original = new Uint32Array(pixels(before).data.buffer)
  const result = pixels(after)
  const updated = new Uint32Array(result.data.buffer)
  let changed = 0
  for (let i = 0; i < original.length; i++) {
    if (original[i] === updated[i]) {
      result.data[i * 4 + 3] = 64
    } else {
      changed++
      result.data.set([235, 45, 95, 255], i * 4)
    }
  }
  context.putImageData(result, 0, 0)
  return {
    changed,
    preview: canvas.toDataURL(),
    summary:
      changed +
      ' of ' +
      original.length +
      ' pixels changed since the capture of ' +
      baseline.url +
      '.',
  }
}

export function BrowserComparison({
  current,
  baseline,
  onBaseline,
  onAdd,
  disabled,
}: {
  current: PageSnapshot
  baseline?: PageSnapshot
  onBaseline: (snapshot?: PageSnapshot) => void
  onAdd: (summary: string) => void
  disabled: boolean
}) {
  const [comparison, setComparison] = useState<Awaited<ReturnType<typeof compareScreenshots>>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const read = useRef<FileReader | null>(null)
  useEffect(
    () => () => {
      read.current?.abort()
    },
    [],
  )
  const choose = (file: File) => {
    setError('')
    if (file.type !== 'image/png' || file.size > 12_000_000) {
      setError('Choose a PNG screenshot up to 12 MB.')
      return
    }
    const reader = new FileReader()
    read.current = reader
    setBusy(true)
    const fail = () => {
      setBusy(false)
      setError('Choose a PNG screenshot up to 4 million pixels.')
    }
    reader.onerror = fail
    reader.onload = () => {
      if (!(reader.result instanceof ArrayBuffer) || reader.result.byteLength < 24) return fail()
      const header = new DataView(reader.result)
      if (
        header.getUint32(0) !== 0x89504e47 ||
        header.getUint32(4) !== 0x0d0a1a0a ||
        header.getUint32(12) !== 0x49484452 ||
        header.getUint32(16) * header.getUint32(20) > 4000000
      )
        return fail()
      reader.onload = () => {
        setBusy(false)
        if (typeof reader.result === 'string')
          onBaseline({ image: reader.result, url: 'an imported screenshot' })
      }
      reader.readAsDataURL(file)
    }
    reader.readAsArrayBuffer(file.slice(0, 24))
  }
  const compare = async () => {
    if (!baseline) return
    setBusy(true)
    try {
      setComparison(await compareScreenshots(baseline, current))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not compare screenshots.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 text-xs">
      {baseline ? (
        <>
          <p className="break-all">Saved locally for comparison · {baseline.url}</p>
          {comparison || error ? (
            <div className="grid grid-cols-2 gap-2">
              <img className="max-h-40" alt="Saved screenshot" src={baseline.image} />
              {comparison && (
                <img
                  className="max-h-40"
                  alt="Changed pixels highlighted in pink"
                  src={comparison.preview}
                />
              )}
            </div>
          ) : null}
          {error && <p role="alert">{error}</p>}
          {comparison && (
            <p role="status">
              {comparison.summary} Changes are pink. Animations and scrolling can affect the count.
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            {!comparison && !error && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy || disabled}
                onClick={() => void compare()}
              >
                Compare pixels
              </Button>
            )}
            {comparison && (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => onAdd(comparison.summary)}
              >
                Add comparison count to draft
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || disabled}
              onClick={() => {
                setComparison(undefined)
                setError('')
                onBaseline()
              }}
            >
              Forget saved screenshot
            </Button>
          </div>
        </>
      ) : (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => onBaseline(current)}
          >
            Save for comparison
          </Button>
          <input
            ref={picker}
            type="file"
            accept="image/png"
            aria-label="Comparison screenshot"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) choose(file)
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => picker.current?.click()}
          >
            Compare with a PNG from another device
          </Button>
          {error && <p role="alert">{error}</p>}
          <p>
            Keep this image in memory until you change profiles or close this browser pane. Open
            Investigate page again to compare.
          </p>
        </>
      )}
    </div>
  )
}
