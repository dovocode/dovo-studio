let browserStylesLoader: (() => Promise<unknown>) | null = null
let browserStylesPromise: Promise<unknown> | null = null

/** Register a Vite-bundled lazy CSS loader for embedded browser workspace styles. */
export function registerBrowserStylesheetLoader(loader: () => Promise<unknown>): void {
  browserStylesLoader = loader
}

export function ensureBrowserStylesheet(): void {
  if (browserStylesPromise || !browserStylesLoader || typeof document === 'undefined') return
  browserStylesPromise = browserStylesLoader().catch(() => {
    browserStylesPromise = null
  })
}
