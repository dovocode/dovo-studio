import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SharedBrowserActions, type BrowserSelection } from './shared-browser-actions'
import { useEffect, useRef, useState } from 'react'
import { ScanLine } from 'lucide-react'
import {
  browserElementDraft,
  type BrowserAnnotationItem,
  type BrowserElement,
  type BrowserElementCapture,
  type BrowserElementPoint,
} from '@dovo/protocol'
import { BrowserDesignAnnotationTray } from './browser-design-tray'
import { DesignTokenPopover } from './design-token-popover'
import { updateTask, useWorkspace } from '@dovo/studio-core'
import {
  Button,
  Checkbox,
  IconButton,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Textarea,
} from '@dovo/studio-ui'
import { useScreenshotAttachment } from './screenshot-attachment'

async function cropElement(capture: BrowserElementCapture, element: BrowserElement) {
  const image = new Image()
  image.src = capture.image
  await image.decode()
  const { snapshot } = capture
  const scaleX = image.naturalWidth / snapshot.width
  const scaleY = image.naturalHeight / snapshot.height
  const left = Math.max(0, element.rect.x - 12)
  const top = Math.max(0, element.rect.y - 12)
  const right = Math.min(snapshot.width, element.rect.x + element.rect.width + 12)
  const bottom = Math.min(snapshot.height, element.rect.y + element.rect.height + 12)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil((right - left) * scaleX)
  canvas.height = Math.ceil((bottom - top) * scaleY)
  if (canvas.width <= 0 || canvas.height <= 0 || canvas.width * canvas.height > 16000000)
    throw new Error('The selected image area is unavailable or too large.')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image cropping is unavailable.')
  context.drawImage(
    image,
    left * scaleX,
    top * scaleY,
    canvas.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  return canvas.toDataURL('image/png')
}

/** Captures once, inspects a point without clicking the live page, then edits the draft. */
export function BrowserElementFeedback({
  taskId,
  enabled,
  capture,
  inspect,
}: {
  taskId: string
  enabled: boolean
  capture: () => Promise<BrowserElementCapture>
  inspect: (point: BrowserElementPoint) => Promise<BrowserElement>
}) {
  const uiText = useInterfaceText()

  const store = useWorkspace()
  const attachments = useScreenshotAttachment(taskId)
  const [destination, setDestination] = useState<BrowserSelection | null>(null)
  const [open, setOpen] = useState(false)
  const [image, setImage] = useState<BrowserElementCapture | null>(null)
  const [element, setElement] = useState<BrowserElement | null>(null)
  const [point, setPoint] = useState({ x: 0.5, y: 0.5 })
  const [comment, setComment] = useState('Please update this element:')
  const [includeImage, setIncludeImage] = useState(false)
  const [trayMode, setTrayMode] = useState<'off' | 'grab' | 'draw'>('off')
  const [trayItems, setTrayItems] = useState<BrowserAnnotationItem[]>([])
  const [drawStrokes, setDrawStrokes] = useState<
    { tool: 'pen'; color: string; points: { x: number; y: number }[] }[]
  >([])
  const drawingActive = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const generation = useRef(0)
  const pending = useRef(false)
  const upload = useRef<AbortController | null>(null)
  const draftAdded = useRef(false)
  const close = () => {
    generation.current++
    upload.current?.abort()
    if (draftAdded.current) setNotice('Element feedback added to the draft. Image not attached.')
    pending.current = false
    setOpen(false)
    setImage(null)
    setElement(null)
    setBusy(false)
  }
  useEffect(
    () => () => {
      generation.current++
      upload.current?.abort()
    },
    [],
  )
  const begin = async () => {
    if (pending.current) return
    pending.current = true
    const attempt = ++generation.current
    setOpen(true)
    draftAdded.current = false
    setImage(null)
    setElement(null)
    setError('')
    setNotice('')
    if (!open) {
      setComment('Please update this element:')
      setIncludeImage(false)
    }
    setBusy(true)
    try {
      const result = await capture()
      if (generation.current === attempt) setImage(result)
    } catch (cause) {
      if (generation.current === attempt) setError(String(cause))
    } finally {
      if (generation.current === attempt) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  const select = async (next: { x: number; y: number }) => {
    if (!image || pending.current) return
    pending.current = true
    const attempt = generation.current
    setPoint(next)
    setElement(null)
    setBusy(true)
    setError('')
    try {
      const result = await inspect({ snapshot: image.snapshot, ...next })
      if (generation.current === attempt) setElement(result)
    } catch (cause) {
      if (generation.current === attempt) setError(String(cause))
    } finally {
      if (generation.current === attempt) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  const add = async () => {
    if (!image || !element || pending.current || !enabled) return
    pending.current = true
    setBusy(true)
    setError('')
    const attempt = generation.current
    const controller = new AbortController()
    upload.current = controller
    // Insert the text first so a failed optional crop/upload cannot lose the request.
    try {
      store.setWorkspace((workspace) => {
        const task = workspace.tasks.find((task) => task.id === taskId)
        if (!task || task.archived) throw new Error('This thread is no longer available.')
        return updateTask(workspace, taskId, (current) => ({
          ...current,
          draft: [current.draft, browserElementDraft(image.snapshot, element, comment)]
            .filter(Boolean)
            .join('\n\n'),
        }))
      })
      draftAdded.current = true
      let message = 'Element feedback added to the thread draft.'
      if (includeImage) {
        try {
          const cropped = await cropElement(image, element)
          controller.signal.throwIfAborted()
          await attachments.attach(cropped, controller.signal)
        } catch (cause) {
          if (controller.signal.aborted) return
          message = `Element feedback added to the draft. The image could not be attached: ${String(cause)}`
        }
      }
      if (generation.current !== attempt) return
      close()
      setNotice(message)
    } catch (cause) {
      if (generation.current === attempt) setError(String(cause))
    } finally {
      if (generation.current === attempt) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  return (
    <>
      <SharedBrowserActions
        enabled={enabled}
        tabKey={`element:${taskId}`}
        url={destination?.url ?? ''}
        title={destination?.title ?? ''}
        capture={async () => {
          if (!destination) throw new Error('Select an element first')
          return destination
        }}
        prepared={destination}
        onPreparedClose={() => setDestination(null)}
      >
        {() => null}
      </SharedBrowserActions>
      <IconButton
        type="button"
        label="Point at an element"
        disabled={!enabled || busy || attachments.busy}
        onClick={() => void begin()}
      >
        <ScanLine size={16} />
      </IconButton>
      {notice && (
        <p role="status" className="max-w-64 p-2 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) close()
        }}
      >
        <DialogContent className="flex max-h-[90dvh] max-w-3xl flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Give feedback on an element</DialogTitle>
          <DialogDescription className="shrink-0">
            Select an element in the captured page, describe the change, then add it to your thread
            draft.
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            {busy && (
              <p role="status" className="text-sm text-muted-foreground">
                {image ? 'Reading element…' : 'Capturing page…'}
              </p>
            )}
            {error && (
              <p role="alert" className="break-words text-sm text-destructive">
                {error}
              </p>
            )}
            {image ? (
              <>
                <button
                  type="button"
                  aria-label="Page snapshot: click an element, or move the marker with arrow keys and press Enter"
                  className="relative block w-full cursor-crosshair overflow-hidden rounded border"
                  disabled={busy}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key))
                      return
                    event.preventDefault()
                    const delta = event.shiftKey ? 0.1 : 0.02
                    setPoint((current) => ({
                      x: Math.min(
                        1,
                        Math.max(
                          0,
                          current.x +
                            (event.key === 'ArrowLeft'
                              ? -delta
                              : event.key === 'ArrowRight'
                                ? delta
                                : 0),
                        ),
                      ),
                      y: Math.min(
                        1,
                        Math.max(
                          0,
                          current.y +
                            (event.key === 'ArrowUp'
                              ? -delta
                              : event.key === 'ArrowDown'
                                ? delta
                                : 0),
                        ),
                      ),
                    }))
                  }}
                  onClick={(event) => {
                    if (trayMode === 'draw') return
                    const bounds = event.currentTarget.getBoundingClientRect()
                    void select(
                      event.detail === 0
                        ? point
                        : {
                            x: Math.min(
                              1,
                              Math.max(0, (event.clientX - bounds.left) / bounds.width),
                            ),
                            y: Math.min(
                              1,
                              Math.max(0, (event.clientY - bounds.top) / bounds.height),
                            ),
                          },
                    )
                  }}
                  onPointerDown={(event) => {
                    if (trayMode !== 'draw') return
                    const bounds = event.currentTarget.getBoundingClientRect()
                    const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
                    const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))
                    drawingActive.current = true
                    setDrawStrokes((prev) => [
                      ...prev,
                      { tool: 'pen', color: 'var(--status-danger-ink)', points: [{ x, y }] },
                    ])
                  }}
                  onPointerMove={(event) => {
                    if (trayMode !== 'draw' || !drawingActive.current) return
                    const bounds = event.currentTarget.getBoundingClientRect()
                    const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
                    const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))
                    setDrawStrokes((prev) => {
                      const last = prev.at(-1)
                      if (!last) return prev
                      return [...prev.slice(0, -1), { ...last, points: [...last.points, { x, y }] }]
                    })
                  }}
                  onPointerUp={() => {
                    drawingActive.current = false
                  }}
                >
                  <img
                    src={image.image}
                    alt="Captured browser page"
                    className="block h-auto w-full"
                  />
                  {drawStrokes.length > 0 && (
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute inset-0 size-full"
                    >
                      {drawStrokes.map((stroke, idx) => (
                        <polyline
                          key={idx}
                          fill="none"
                          stroke={stroke.color}
                          strokeWidth="0.7"
                          points={stroke.points.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                        />
                      ))}
                    </svg>
                  )}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-primary/30"
                    style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
                  />
                </button>
                {element && (
                  <>
                    <p className="break-words font-mono text-xs">{element.selector}</p>
                    <p className="break-words text-sm text-muted-foreground">
                      {element.label || element.text || element.tag}
                    </p>
                    <label className="grid gap-1 text-sm">
                      Requested change
                      <Textarea
                        className="min-h-20"
                        value={comment}
                        maxLength={8000}
                        onChange={(event) => setComment(event.target.value)}
                        disabled={busy}
                      />
                    </label>
                    <div>
                      <DesignTokenPopover
                        key={element.selector}
                        element={element}
                        comment={comment}
                        disabled={busy}
                        onCommentChange={setComment}
                      />
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={includeImage}
                        onCheckedChange={(checked) => setIncludeImage(checked === true)}
                        disabled={busy}
                      />
                      Attach a cropped screenshot
                    </label>
                    {store.snapshot?.browserDesignModeSupported && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                              setTrayItems((prev) => [
                                ...prev,
                                {
                                  id: `item-${Date.now()}-${prev.length + 1}`,
                                  kind: 'element',
                                  element: {
                                    selector: element.selector,
                                    tag: element.tag,
                                    rect: element.rect,
                                    text: element.text,
                                    label: element.label,
                                    outerHtmlExcerpt: element.outerHtmlExcerpt ?? '',
                                    domNeighborhood: element.domNeighborhood ?? '',
                                    computedCss: element.computedCss ?? {},
                                    ...(element.sourceLocation
                                      ? { sourceLocation: element.sourceLocation }
                                      : {}),
                                  },
                                  note: comment,
                                  createdAt: new Date().toISOString(),
                                },
                              ])
                            }}
                          >
                            Queue in Design Tray ({trayItems.length})
                          </Button>
                          {drawStrokes.length > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setTrayItems((prev) => [
                                  ...prev,
                                  {
                                    id: `draw-${Date.now()}-${prev.length + 1}`,
                                    kind: 'drawing',
                                    strokes: drawStrokes,
                                    note: comment,
                                    createdAt: new Date().toISOString(),
                                  },
                                ])
                                setDrawStrokes([])
                              }}
                            >
                              Save drawing to Tray ({drawStrokes.length})
                            </Button>
                          )}
                        </div>
                        {trayItems.length > 0 && (
                          <BrowserDesignAnnotationTray
                            snapshot={image.snapshot}
                            items={trayItems}
                            mode={trayMode}
                            onModeChange={setTrayMode}
                            onUpdateNote={(id, note) =>
                              setTrayItems((prev) =>
                                prev.map((item) => (item.id === id ? { ...item, note } : item)),
                              )
                            }
                            onRemoveItem={(id) =>
                              setTrayItems((prev) => prev.filter((item) => item.id !== id))
                            }
                            onClear={() => setTrayItems([])}
                            onSendBatch={(draftText) => {
                              store.setWorkspace((workspace) =>
                                updateTask(workspace, taskId, (task) => ({
                                  ...task,
                                  draft: task.draft ? `${task.draft}\n\n${draftText}` : draftText,
                                })),
                              )
                              setTrayItems([])
                              close()
                              setNotice('Design tray annotations added to the draft.')
                            }}
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              !busy && <Button onClick={() => void begin()}>Capture again</Button>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            {image && (
              <Button variant="ghost" disabled={busy} onClick={() => void begin()}>
                Capture again
              </Button>
            )}
            <Button variant="ghost" onClick={close}>
              {draftAdded.current ? 'Skip image' : uiText('Cancel')}
            </Button>
            <Button
              variant="outline"
              disabled={!element || !image || busy || !enabled}
              onClick={() => {
                if (!image || !element) return
                void (async () => {
                  setBusy(true)
                  setError('')
                  const attempt = generation.current
                  try {
                    const crop = includeImage ? await cropElement(image, element) : undefined
                    if (attempt !== generation.current) return
                    setDestination({
                      text: element.text || element.label || element.tag,
                      url: image.snapshot.url,
                      title: image.snapshot.title,
                      draft: browserElementDraft(image.snapshot, element, comment),
                      image: crop,
                    })
                    close()
                  } catch (cause) {
                    if (attempt === generation.current) {
                      setError(String(cause))
                      setBusy(false)
                    }
                  }
                })()
              }}
            >
              Add to another thread…
            </Button>
            <Button disabled={!element || busy || !enabled} onClick={() => void add()}>
              Add to draft
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {attachments.editor}
    </>
  )
}
