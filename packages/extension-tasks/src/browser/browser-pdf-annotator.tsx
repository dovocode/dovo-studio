import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, IconButton, Input } from '@dovo/studio-ui'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Highlighter,
  Pen,
  Redo2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { base64ToUint8Array, buildPdfFromJpegPages, uint8ArrayToBase64 } from './pdf-export'

type AnnotationTool = 'highlight' | 'ink' | 'note'
type StrokeAnnotation = {
  kind: 'highlight' | 'ink'
  color: string
  width: number
  points: { x: number; y: number }[]
}
type NoteAnnotation = {
  kind: 'note'
  color: string
  x: number
  y: number
  text: string
}
type PageAnnotation = StrokeAnnotation | NoteAnnotation

const HIGHLIGHT_COLORS = [
  { label: 'Yellow', value: 'rgba(250, 204, 21, 0.42)' },
  { label: 'Green', value: 'rgba(74, 222, 128, 0.38)' },
  { label: 'Pink', value: 'rgba(244, 114, 182, 0.38)' },
] as const

const INK_COLORS = [
  { label: 'Red', value: '#ef4444' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Black', value: '#111827' },
] as const

function drawAnnotations(ctx: CanvasRenderingContext2D, annotations: readonly PageAnnotation[]) {
  for (const item of annotations) {
    if (item.kind === 'note') {
      ctx.save()
      ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      const lines = item.text.split('\n')
      const padding = 6
      const lineHeight = 17
      const width = Math.max(60, ...lines.map((line) => ctx.measureText(line).width + padding * 2))
      const height = lines.length * lineHeight + padding * 2
      ctx.fillStyle = 'rgba(254, 249, 195, 0.96)'
      ctx.strokeStyle = item.color
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.roundRect(item.x, item.y, width, height, 6)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#111827'
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i] ?? '', item.x + padding, item.y + padding + 13 + i * lineHeight)
      }
      ctx.restore()
      continue
    }
    if (item.points.length < 2) continue
    ctx.save()
    ctx.strokeStyle = item.color
    ctx.lineWidth = item.width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(item.points[0]!.x, item.points[0]!.y)
    for (let i = 1; i < item.points.length; i++) {
      ctx.lineTo(item.points[i]!.x, item.points[i]!.y)
    }
    ctx.stroke()
    ctx.restore()
  }
}

type PdfJsDoc = {
  numPages: number
  getPage: (pageNumber: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number }
    render: (opts: {
      canvasContext: CanvasRenderingContext2D
      viewport: { width: number; height: number }
    }) => { promise: Promise<void> }
  }>
}

export function BrowserPdfAnnotator({
  filename,
  dataBase64,
  pdfJsMainUrl,
  pdfJsWorkerUrl,
  onSave,
  onClose,
}: {
  filename: string
  dataBase64: string
  pdfJsMainUrl?: string
  pdfJsWorkerUrl?: string
  onSave: (annotatedBase64: string, suggestedName: string) => Promise<void>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const [tool, setTool] = useState<AnnotationTool>('highlight')
  const [color, setColor] = useState<string>(HIGHLIGHT_COLORS[0].value)
  const [pageNumber, setPageNumber] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [numPages, setNumPages] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [fitWidth, setFitWidth] = useState(true)
  const [annotationsByPage, setAnnotationsByPage] = useState<Record<number, PageAnnotation[]>>({})
  const [redoByPage, setRedoByPage] = useState<Record<number, PageAnnotation[]>>({})
  const [noteDraft, setNoteDraft] = useState<{ x: number; y: number; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('Loading PDF…')
  const [error, setError] = useState('')
  const [fallbackBlobUrl, setFallbackBlobUrl] = useState('')

  const baseCanvasRef = useRef<HTMLCanvasElement>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)
  const pdfDocRef = useRef<PdfJsDoc | null>(null)
  const drawingRef = useRef<StrokeAnnotation | null>(null)

  const currentAnnotations = annotationsByPage[pageNumber] ?? []
  const currentRedo = redoByPage[pageNumber] ?? []

  useEffect(() => {
    setPageInput(String(pageNumber))
  }, [pageNumber])

  useEffect(() => {
    setColor(tool === 'highlight' ? HIGHLIGHT_COLORS[0].value : INK_COLORS[0].value)
  }, [tool])

  // Load the PDF with runtime-served pdf.js when available, falling back to a single-page canvas sheet.
  useEffect(() => {
    let cancelled = false
    const bytes = base64ToUint8Array(dataBase64)
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
    const blobUrl = URL.createObjectURL(blob)
    setFallbackBlobUrl(blobUrl)

    const load = async () => {
      if (!pdfJsMainUrl || !pdfJsWorkerUrl) {
        if (!cancelled) {
          setNumPages(1)
          setStatus('Annotate overlay ready (previewing PDF below)')
        }
        return
      }
      try {
        const mod = (await import(/* @vite-ignore */ pdfJsMainUrl)) as {
          getDocument: (src: { data: Uint8Array }) => { promise: Promise<PdfJsDoc> }
          GlobalWorkerOptions: { workerSrc: string }
        }
        mod.GlobalWorkerOptions.workerSrc = pdfJsWorkerUrl
        const doc = await mod.getDocument({ data: bytes }).promise
        if (cancelled) return
        pdfDocRef.current = doc
        setNumPages(doc.numPages)
        setPageNumber(1)
        setStatus('')
      } catch (cause) {
        if (!cancelled) {
          setNumPages(1)
          setStatus(
            `PDF.js unavailable (${cause instanceof Error ? cause.message : String(cause)}); using overlay canvas`,
          )
        }
      }
    }
    void load()
    return () => {
      cancelled = true
      URL.revokeObjectURL(blobUrl)
    }
  }, [dataBase64, pdfJsMainUrl, pdfJsWorkerUrl])

  // Render active PDF page onto baseCanvas.
  useEffect(() => {
    let cancelled = false
    const renderPage = async () => {
      const base = baseCanvasRef.current
      const overlay = overlayCanvasRef.current
      if (!base || !overlay) return
      const doc = pdfDocRef.current
      if (!doc) {
        base.width = 900
        base.height = 1160
        overlay.width = 900
        overlay.height = 1160
        const ctx = base.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, base.width, base.height)
        }
        return
      }
      try {
        const page = await doc.getPage(pageNumber)
        if (cancelled) return
        const natural = page.getViewport({ scale: 1 })
        const scale = Math.min(1.5, 1100 / Math.max(1, natural.width))
        const viewport = page.getViewport({ scale })
        base.width = Math.round(viewport.width)
        base.height = Math.round(viewport.height)
        overlay.width = base.width
        overlay.height = base.height
        const ctx = base.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, base.width, base.height)
          await page.render({ canvasContext: ctx, viewport }).promise
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    void renderPage()
    return () => {
      cancelled = true
    }
  }, [pageNumber, numPages])

  // Redraw overlay whenever annotations change.
  useEffect(() => {
    const overlay = overlayCanvasRef.current
    if (!overlay) return
    const ctx = overlay.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    drawAnnotations(ctx, currentAnnotations)
  }, [currentAnnotations, pageNumber])

  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / Math.max(1, rect.width)
    const scaleY = canvas.height / Math.max(1, rect.height)
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = canvasPoint(event)
    if (tool === 'note') {
      setNoteDraft({ x: pt.x, y: pt.y, text: '' })
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    drawingRef.current = {
      kind: tool,
      color,
      width: tool === 'highlight' ? 18 : 3,
      points: [pt],
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = drawingRef.current
    if (!active) return
    const pt = canvasPoint(event)
    active.points.push(pt)
    const overlay = overlayCanvasRef.current
    const ctx = overlay?.getContext('2d')
    if (overlay && ctx) {
      ctx.clearRect(0, 0, overlay.width, overlay.height)
      drawAnnotations(ctx, [...currentAnnotations, active])
    }
  }

  const handlePointerUp = () => {
    const active = drawingRef.current
    if (!active) return
    drawingRef.current = null
    if (active.points.length < 2) return
    setAnnotationsByPage((prev) => ({
      ...prev,
      [pageNumber]: [...(prev[pageNumber] ?? []), active],
    }))
    setRedoByPage((prev) => ({ ...prev, [pageNumber]: [] }))
  }

  const commitNote = () => {
    if (!noteDraft || !noteDraft.text.trim()) {
      setNoteDraft(null)
      return
    }
    const note: NoteAnnotation = {
      kind: 'note',
      color: '#ca8a04',
      x: noteDraft.x,
      y: noteDraft.y,
      text: noteDraft.text.trim(),
    }
    setAnnotationsByPage((prev) => ({
      ...prev,
      [pageNumber]: [...(prev[pageNumber] ?? []), note],
    }))
    setRedoByPage((prev) => ({ ...prev, [pageNumber]: [] }))
    setNoteDraft(null)
  }

  const undo = () => {
    const list = annotationsByPage[pageNumber] ?? []
    if (!list.length) return
    const removed = list[list.length - 1]!
    setAnnotationsByPage((prev) => ({
      ...prev,
      [pageNumber]: (prev[pageNumber] ?? []).slice(0, -1),
    }))
    setRedoByPage((prev) => ({
      ...prev,
      [pageNumber]: [...(prev[pageNumber] ?? []), removed],
    }))
  }

  const redo = () => {
    const stack = redoByPage[pageNumber] ?? []
    if (!stack.length) return
    const restored = stack[stack.length - 1]!
    setRedoByPage((prev) => ({
      ...prev,
      [pageNumber]: (prev[pageNumber] ?? []).slice(0, -1),
    }))
    setAnnotationsByPage((prev) => ({
      ...prev,
      [pageNumber]: [...(prev[pageNumber] ?? []), restored],
    }))
  }

  const clearPage = () => {
    const list = annotationsByPage[pageNumber] ?? []
    if (!list.length) return
    setRedoByPage((prev) => ({ ...prev, [pageNumber]: [...(prev[pageNumber] ?? []), ...list] }))
    setAnnotationsByPage((prev) => ({ ...prev, [pageNumber]: [] }))
  }

  const jumpToPage = (raw: string) => {
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed)) {
      setPageInput(String(pageNumber))
      return
    }
    const clamped = Math.max(1, Math.min(numPages, parsed))
    setPageNumber(clamped)
    setPageInput(String(clamped))
  }

  const totalAnnotations = Object.values(annotationsByPage).reduce(
    (sum, items) => sum + items.length,
    0,
  )

  const exportAnnotatedPdf = async () => {
    setBusy(true)
    setError('')
    try {
      // Preserve the original selectable-text PDF bytes verbatim when no visual annotations were added.
      if (totalAnnotations === 0) {
        const suggested = filename.replace(/\.pdf$/i, '') + '.pdf'
        await onSave(dataBase64, suggested)
        return
      }
      const pages: { jpegBytes: Uint8Array; width: number; height: number }[] = []
      const doc = pdfDocRef.current
      const temp = document.createElement('canvas')
      const tempCtx = temp.getContext('2d')
      if (!tempCtx) throw new Error('Canvas export is unavailable.')

      const total = doc ? doc.numPages : 1
      for (let p = 1; p <= total; p++) {
        if (doc) {
          const page = await doc.getPage(p)
          const natural = page.getViewport({ scale: 1 })
          const scale = Math.min(1.5, 1100 / Math.max(1, natural.width))
          const viewport = page.getViewport({ scale })
          temp.width = Math.round(viewport.width)
          temp.height = Math.round(viewport.height)
          tempCtx.fillStyle = '#ffffff'
          tempCtx.fillRect(0, 0, temp.width, temp.height)
          await page.render({ canvasContext: tempCtx, viewport }).promise
        } else if (baseCanvasRef.current) {
          temp.width = baseCanvasRef.current.width
          temp.height = baseCanvasRef.current.height
          tempCtx.drawImage(baseCanvasRef.current, 0, 0)
        }
        drawAnnotations(tempCtx, annotationsByPage[p] ?? [])
        const dataUrl = temp.toDataURL('image/jpeg', 0.9)
        const jpegBytes = base64ToUint8Array(dataUrl.split(',')[1] ?? '')
        pages.push({ jpegBytes, width: temp.width, height: temp.height })
      }

      const pdfBytes = buildPdfFromJpegPages(pages)
      const suggested = filename.replace(/\.pdf$/i, '') + '-annotated.pdf'
      await onSave(uint8ArrayToBase64(pdfBytes), suggested)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const palette = tool === 'highlight' ? HIGHLIGHT_COLORS : INK_COLORS

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background"
      role="region"
      aria-label="PDF annotation workspace"
    >
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
        <span className="max-w-48 truncate font-medium" title={filename}>
          {filename}
        </span>
        <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5">
          <Button
            type="button"
            size="sm"
            variant={tool === 'highlight' ? 'secondary' : 'ghost'}
            className="h-7 px-2"
            onClick={() => setTool('highlight')}
          >
            <Highlighter size={13} />
            Highlight
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tool === 'ink' ? 'secondary' : 'ghost'}
            className="h-7 px-2"
            onClick={() => setTool('ink')}
          >
            <Pen size={13} />
            Draw
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tool === 'note' ? 'secondary' : 'ghost'}
            className="h-7 px-2"
            onClick={() => setTool('note')}
          >
            <Type size={13} />
            Note
          </Button>
        </div>
        {tool !== 'note' && (
          <div className="flex items-center gap-1">
            {palette.map((swatch) => (
              <button
                key={swatch.label}
                type="button"
                aria-label={`${swatch.label} color`}
                onClick={() => setColor(swatch.value)}
                className={`size-5 rounded-full border ${color === swatch.value ? 'ring-2 ring-primary ring-offset-1' : 'border-border'}`}
                style={{ backgroundColor: swatch.value }}
              />
            ))}
          </div>
        )}
        <IconButton
          type="button"
          label="Undo annotation"
          className="size-7"
          disabled={!currentAnnotations.length}
          onClick={undo}
        >
          <Undo2 size={14} />
        </IconButton>
        <IconButton
          type="button"
          label="Redo annotation"
          className="size-7"
          disabled={!currentRedo.length}
          onClick={redo}
        >
          <Redo2 size={14} />
        </IconButton>
        <IconButton
          type="button"
          label="Clear page annotations"
          className="size-7"
          disabled={!currentAnnotations.length}
          onClick={clearPage}
        >
          <Eraser size={14} />
        </IconButton>
        <div className="flex items-center gap-1 rounded-lg border bg-background px-1 py-0.5">
          <IconButton
            type="button"
            label="Zoom out"
            className="size-6"
            disabled={!fitWidth && zoom <= 0.5}
            onClick={() => {
              setFitWidth(false)
              setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
            }}
          >
            <ZoomOut size={13} />
          </IconButton>
          <button
            type="button"
            aria-pressed={fitWidth}
            onClick={() => {
              setFitWidth((v) => !v)
              setZoom(1)
            }}
            className="min-w-12 rounded px-1.5 py-0.5 text-center font-mono text-micro tabular-nums hover:bg-muted"
          >
            {fitWidth ? 'Fit' : `${Math.round(zoom * 100)}%`}
          </button>
          <IconButton
            type="button"
            label="Zoom in"
            className="size-6"
            disabled={!fitWidth && zoom >= 3}
            onClick={() => {
              setFitWidth(false)
              setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))
            }}
          >
            <ZoomIn size={13} />
          </IconButton>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <IconButton
            type="button"
            label="Previous PDF page"
            className="size-7"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} />
          </IconButton>
          <form
            className="flex items-center gap-1 text-muted-foreground"
            onSubmit={(event) => {
              event.preventDefault()
              jumpToPage(pageInput)
            }}
          >
            <Input
              aria-label="Jump to PDF page"
              type="number"
              min={1}
              max={numPages}
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value)}
              onBlur={() => jumpToPage(pageInput)}
              className="h-7 w-14 px-1.5 text-center text-xs tabular-nums"
            />
            <span className="tabular-nums">/ {numPages}</span>
          </form>
          <IconButton
            type="button"
            label="Next PDF page"
            className="size-7"
            disabled={pageNumber >= numPages}
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
          >
            <ChevronRight size={14} />
          </IconButton>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-7"
            disabled={busy}
            onClick={() => void exportAnnotatedPdf()}
          >
            <Download size={13} />
            {busy ? uiText('Saving…') : 'Save Annotated PDF'}
          </Button>
          <IconButton
            type="button"
            label="Close PDF annotator"
            className="size-7"
            onClick={onClose}
          >
            <X size={14} />
          </IconButton>
        </div>
      </div>
      {(error || status) && (
        <div className="border-b px-3 py-1.5 text-xs text-muted-foreground">
          {error ? <span className="text-destructive">{error}</span> : status}
        </div>
      )}
      {noteDraft && (
        <div className="flex items-center gap-2 border-b bg-status-warning/10 px-3 py-2 text-xs">
          <Input
            type="text"
            autoFocus
            value={noteDraft.text}
            onChange={(event) => setNoteDraft({ ...noteDraft, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitNote()
              if (event.key === 'Escape') setNoteDraft(null)
            }}
            placeholder="Type note text and press Enter…"
            className="h-7 flex-1 text-xs"
          />
          <Button type="button" size="sm" className="h-7" onClick={commitNote}>
            Add note
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7"
            onClick={() => setNoteDraft(null)}
          >
            {uiText('Cancel')}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto bg-muted/20 p-4">
        <div
          className={
            fitWidth
              ? 'relative mx-auto w-full max-w-4xl shadow-md'
              : 'relative mx-auto w-fit shadow-md'
          }
          style={fitWidth ? undefined : { width: `${Math.round(900 * zoom)}px` }}
        >
          {!pdfDocRef.current && fallbackBlobUrl && (
            <iframe
              title={filename}
              src={fallbackBlobUrl}
              className="pointer-events-none absolute inset-0 h-full w-full border-0 opacity-90"
            />
          )}
          <canvas ref={baseCanvasRef} className="block w-full bg-white" />
          <canvas
            ref={overlayCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
          />
        </div>
      </div>
    </div>
  )
}
