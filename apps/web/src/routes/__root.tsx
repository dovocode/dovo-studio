import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  type ErrorComponentProps,
} from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { Button, ErrorBoundary } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { registerCanvasStylesheetLoader } from '@dovo/studio-ui/canvas-styles'
import { registerBrowserStylesheetLoader } from '@dovo/studio-ui/browser-styles'
import {
  clientDiagnostic,
  diagnosticMessage,
  prePaintHydrationScript,
  recordClientError,
  registerSkinsStylesheetLoader,
  useResolvedDocumentLanguage,
} from '@dovo/studio-shell'
import { ServiceWorkerUpdateBanner } from '../sw-update-banner'

import '../styles.css'

registerSkinsStylesheetLoader(() => import('@dovo/studio-ui/skins.css'))
registerCanvasStylesheetLoader(() => import('@dovo/studio-ui/canvas.css'))
registerBrowserStylesheetLoader(() => import('@dovo/studio-ui/browser.css'))

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: '#f5f5f4', media: '(prefers-color-scheme: light)' },
      { name: 'theme-color', content: '#0b0d10', media: '(prefers-color-scheme: dark)' },
      { title: 'Dovo Studio' },
    ],
    links: [
      { rel: 'icon', type: 'image/png', href: '/icon.png' },
      { rel: 'apple-touch-icon', href: '/icon.png' },
      { rel: 'manifest', href: '/manifest.webmanifest' },
    ],
  }),
  component: RootDocument,
  errorComponent: RootRouteError,
})

function RootRouteError({ error, reset }: ErrorComponentProps) {
  const diagnostic = useMemo(() => clientDiagnostic(error, { surface: 'web route' }), [error])
  const [copyStatus, setCopyStatus] = useState('')
  useEffect(() => {
    recordClientError(error, 'web route')
  }, [error])
  const copyDiagnostic = async () => {
    try {
      await copyTextToClipboard(JSON.stringify(diagnostic, null, 2))
      setCopyStatus('Diagnostics copied')
    } catch (cause) {
      setCopyStatus(diagnosticMessage(cause))
    }
  }
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: prePaintHydrationScript }} />
      </head>
      <body>
        <div role="alert" className="flex min-h-dvh items-center justify-center p-6">
          <div className="max-w-md space-y-3 rounded-lg border border-destructive/30 p-5">
            <h2 className="text-sm font-medium">Dovo hit a problem</h2>
            <p className="text-xs text-muted-foreground">
              Try again, or reload the page. Diagnostics stay on this device until you copy them.
            </p>
            <p className="break-words text-xs text-destructive">{diagnostic.error}</p>
            <div className="space-y-2 text-xs text-muted-foreground">
              <p>Diagnostic {diagnostic.id}</p>
              <Button size="sm" variant="outline" onClick={() => void copyDiagnostic()}>
                Copy diagnostics
              </Button>
              {!!copyStatus && <p role="status">{copyStatus}</p>}
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={reset}>
                Try again
              </Button>
              <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
                Reload page
              </Button>
            </div>
          </div>
        </div>
        <Scripts />
      </body>
    </html>
  )
}

function RootDocument() {
  const { lang, dir } = useResolvedDocumentLanguage()
  return (
    <html lang={lang} dir={dir} suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: prePaintHydrationScript }} />
      </head>
      <body>
        <ErrorBoundary scope="app" diagnosticContext={{ surface: 'web root' }}>
          <Outlet />
        </ErrorBoundary>
        <ServiceWorkerUpdateBanner />
        <Scripts />
      </body>
    </html>
  )
}
