import { createRuntimeClient, taskFileShareSchema } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'

type PdfViewport = { width: number; height: number }
export type PdfDocument = {
  numPages: number
  getPage: (pageNumber: number) => Promise<{
    getViewport: (options: { scale: number }) => PdfViewport
    render: (options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }) => {
      promise: Promise<void>
    }
  }>
}
export type OpenPdf = (data: Uint8Array) => Promise<PdfDocument>
type PdfJs = {
  getDocument: (source: object) => { promise: Promise<PdfDocument> }
  GlobalWorkerOptions: { workerSrc: string }
}

/**
 * The runtime serves PDF.js and its fonts through a thread file grant, so only a PDF that a thread
 * shares can be drawn. Every other case rejects with the reason to show.
 */
export async function openThreadPdf(
  {
    documentUrl,
    taskId,
    connection,
    request,
  }: {
    documentUrl: string
    taskId: string | undefined
    connection: WorkspaceContextValue['connection'] | undefined
    request: WorkspaceContextValue['request']
  },
  data: Uint8Array,
  load: (url: string) => Promise<PdfJs> = (url) => import(/* @vite-ignore */ url),
): Promise<PdfDocument> {
  if (!/^file:/i.test(documentUrl))
    throw new Error('Save this PDF in the thread’s checkout, then open that file to annotate it.')
  if (!taskId || !connection)
    throw new Error('Open this PDF from a connected thread to annotate it.')
  const path = documentUrl.split(/[?#]/)[0]!
  const { url } = await request('/api/tasks/files/share', { taskId, path }, taskFileShareSchema)
  const assets = createRuntimeClient(connection).url(url)
  const pdfjs = await load(`${assets}?pdfjs=main`)
  pdfjs.GlobalWorkerOptions.workerSrc = `${assets}?pdfjs=worker`
  return pdfjs.getDocument({
    data,
    cMapUrl: `${assets}?pdfasset=cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}?pdfasset=standard_fonts/`,
    wasmUrl: `${assets}?pdfasset=wasm/`,
  }).promise
}

/** Draws one source page on a new canvas, so a caller never holds a page that failed to draw. */
export async function drawPdfPage(document: PdfDocument, pageNumber: number) {
  const page = await document.getPage(pageNumber)
  const natural = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: Math.min(1.5, 1100 / Math.max(1, natural.width)) })
  const canvas = window.document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This window cannot draw PDF pages.')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: context, viewport }).promise
  return { canvas, context }
}
