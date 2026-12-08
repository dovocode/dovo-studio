let canvasStylesLoader: (() => Promise<unknown>) | null = null
let canvasStylesPromise: Promise<unknown> | null = null

/** Register a Vite-bundled lazy CSS loader for `@xyflow/react` styles without breaking esbuild harnesses. */
export function registerCanvasStylesheetLoader(loader: () => Promise<unknown>): void {
  canvasStylesLoader = loader
}

export function ensureCanvasStylesheet(): void {
  if (canvasStylesPromise || !canvasStylesLoader || typeof document === 'undefined') return
  canvasStylesPromise = canvasStylesLoader().catch(() => {
    canvasStylesPromise = null
  })
}
