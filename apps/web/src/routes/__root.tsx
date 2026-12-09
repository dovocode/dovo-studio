import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import { registerCanvasStylesheetLoader } from '@dovo/studio-ui/canvas-styles'
import { prePaintHydrationScript, registerSkinsStylesheetLoader } from '@dovo/studio-shell'

import '../styles.css'

registerSkinsStylesheetLoader(() => import('@dovo/studio-ui/skins.css'))
registerCanvasStylesheetLoader(() => import('@dovo/studio-ui/canvas.css'))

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
})

function RootDocument() {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: prePaintHydrationScript }} />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  )
}
