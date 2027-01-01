import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mount } from '@dovo/extension-runtime/testing'
import { BrowserPdfAnnotator } from './browser-pdf-annotator'
import { openThreadPdf, type OpenPdf, type PdfDocument } from './pdf-source'

vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))
vi.mock('@dovo/studio-ui', () => ({ Button: 'button', IconButton: 'icon-button', Input: 'input' }))

/** Records what was drawn, so the exported "JPEG" names its own content. */
function fakeCanvas() {
  const drawn: string[] = []
  const context = new Proxy({} as Record<string, unknown>, {
    get: (target, key: string) =>
      key === 'drawn'
        ? drawn
        : (target[key] ??
          ((...args: unknown[]) => key === 'stroke' && drawn.push(`ink:${args.length}`))),
  })
  return {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    toDataURL: () => `data:image/jpeg;base64,${btoa(drawn.join(','))}`,
  }
}
const pdf = (failedPage?: number): PdfDocument => ({
  numPages: 2,
  getPage: async (page) => ({
    getViewport: () => ({ width: 100, height: 100 }),
    render: ({ canvasContext }) => ({
      promise:
        page === failedPage
          ? Promise.reject(new Error('damaged font'))
          : Promise.resolve().then(() => {
              ;(canvasContext as unknown as { drawn: string[] }).drawn.push(`source page ${page}`)
            }),
    }),
  }),
})

const original = btoa('%PDF-1.7 contract')
const onSave = vi.fn(async (_dataBase64: string, _name: string) => {})
const open = (openPdf: OpenPdf) =>
  mount(
    createElement(BrowserPdfAnnotator, {
      filename: 'contract.pdf',
      dataBase64: original,
      openPdf,
      onSave,
      onClose: () => {},
    }),
    { createNode: fakeCanvas },
  )
function drawLine(screen: ReturnType<typeof open>) {
  const overlay = screen.nodes().find((node) => node.props.onPointerDown)!.props
  const event = (clientX: number) => ({
    clientX,
    clientY: 5,
    pointerId: 1,
    currentTarget: { setPointerCapture() {} },
  })
  ;(overlay.onPointerDown as (event: object) => void)(event(1))
  ;(overlay.onPointerMove as (event: object) => void)(event(50))
  ;(overlay.onPointerUp as () => void)()
}
const save = (screen: ReturnType<typeof open>) => screen.get('Save Annotated PDF')
const alert = (screen: ReturnType<typeof open>) =>
  screen.nodes().find((node) => node.props.role === 'alert')?.text

beforeEach(() => {
  onSave.mockClear()
  vi.stubGlobal('window', { document: { createElement: fakeCanvas } })
})
afterEach(() => vi.unstubAllGlobals())

it('exports every source page with its annotations once the pages are drawn', async () => {
  const screen = open(async () => pdf())
  await vi.waitFor(() => expect(save(screen).props.disabled).toBe(false))
  drawLine(screen)
  screen.click('Save Annotated PDF')
  await vi.waitFor(() => expect(onSave).toHaveBeenCalledOnce())
  const [dataBase64, name] = onSave.mock.calls[0]!
  expect(name).toBe('contract-annotated.pdf')
  expect(atob(dataBase64)).toContain('source page 1,ink:0')
  expect(atob(dataBase64)).toContain('source page 2')
})

it('blocks drawing and export, and says why, when the source cannot be opened', async () => {
  const screen = open(() => Promise.reject(new Error('Open this PDF from a connected thread.')))
  expect(save(screen).props.disabled).toBe(true)
  await vi.waitFor(() => expect(alert(screen)).toContain('Open this PDF from a connected thread.'))
  expect(alert(screen)).toContain('you cannot add or save annotations')
  expect(save(screen).props.disabled).toBe(true)
  expect(screen.nodes().some((node) => node.type === 'canvas')).toBe(false)
  ;(save(screen).props.onClick as () => void)()
  expect(onSave).not.toHaveBeenCalled()
})

it('saves nothing when a page other than the visible one cannot be drawn', async () => {
  const screen = open(async () => pdf(2))
  await vi.waitFor(() => expect(save(screen).props.disabled).toBe(false))
  drawLine(screen)
  screen.click('Save Annotated PDF')
  await vi.waitFor(() => expect(alert(screen)).toBe('Nothing was saved: damaged font'))
  expect(onSave).not.toHaveBeenCalled()
  screen.click('Next PDF page')
  await vi.waitFor(() => expect(alert(screen)).toContain('Page 2 could not be drawn'))
  expect(save(screen).props.disabled).toBe(true)
})

const connection = { address: 'http://192.168.1.20:8787', token: 'paired-device-token-1234' }
it('loads PDF.js and its fonts from the runtime that owns the thread file', async () => {
  const request = vi.fn(async () => ({ url: '/api/tasks/files/shared/ticket' }))
  const getDocument = vi.fn((_source: object) => ({ promise: Promise.resolve(pdf()) }))
  const loaded: string[] = []
  const pdfjs = { getDocument, GlobalWorkerOptions: { workerSrc: '' } }
  await openThreadPdf(
    {
      documentUrl: 'file:///repo/docs/contract.pdf#page=2',
      taskId: 'thread',
      connection: connection as never,
      request: request as never,
    },
    new Uint8Array(),
    async (url) => {
      loaded.push(url)
      return pdfjs
    },
  )
  const assets = 'http://192.168.1.20:8787/api/tasks/files/shared/ticket'
  expect(request.mock.calls[0]).toEqual([
    '/api/tasks/files/share',
    { taskId: 'thread', path: 'file:///repo/docs/contract.pdf' },
    expect.anything(),
  ])
  expect(loaded).toEqual([`${assets}?pdfjs=main`])
  expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe(`${assets}?pdfjs=worker`)
  expect(getDocument.mock.calls[0]![0]).toMatchObject({
    standardFontDataUrl: `${assets}?pdfasset=standard_fonts/`,
  })
})

it('refuses a web PDF because no thread file grant can serve PDF.js for it', async () => {
  const request = vi.fn()
  await expect(
    openThreadPdf(
      {
        documentUrl: 'https://example.test/contract.pdf',
        taskId: 'thread',
        connection: connection as never,
        request: request as never,
      },
      new Uint8Array(),
    ),
  ).rejects.toThrow('Save this PDF in the thread’s checkout')
  expect(request).not.toHaveBeenCalled()
})
