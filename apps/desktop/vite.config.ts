import { desktopBindings } from './src/renderer-bindings'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'
import { defineConfig } from 'vite-plus'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { prePaintHydrationScript } from '../../packages/design/dist/pre-paint.js'
import { writeDesktopBuildStamp } from '../../scripts/packaging/desktop-build-stamp.mjs'
import { rendererBuildIdentity } from '../../scripts/packaging/renderer-build-identity.mjs'

export default defineConfig({
  define: {
    __DOVO_RENDERER_BUILD__: JSON.stringify(
      rendererBuildIdentity(new URL('../../', import.meta.url)),
    ),
  },
  test: {
    // Vitest v4 compatibility: preserve mock call history.
    // Remove after tests no longer rely on calls from setup or earlier tests.
    // https://viteplus.dev/guide/vitest-v5#remove-unneeded-compatibility-settings
    // https://vitest.dev/guide/migration/#clearmocks-is-enabled-by-default
    clearMocks: false,
  },
  base: './',
  plugins: [
    { name: 'dovo-desktop-bindings', enforce: 'pre', transform: desktopBindings },
    tailwindcss(),
    react(),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            rolldownOptions: {
              external: [/^@trycua\/cua-driver(\/|$)/],
            },
          },
        },
      },
      preload: { input: 'electron/preload.ts' },
    }),
    {
      name: 'dovo-pre-paint-hydration',
      transformIndexHtml(html) {
        return html.replace('</head>', `    <script>${prePaintHydrationScript}</script>\n  </head>`)
      },
    },
    {
      name: 'dovo-desktop-build-stamp',
      generateBundle() {
        for (const file of [
          'manifest.json',
          'popup.html',
          'popup.css',
          'popup.js',
          'exporter.js',
        ]) {
          this.emitFile({
            type: 'asset',
            fileName: 'chrome-tab-export/' + file,
            source: readFileSync(new URL('../../tools/chrome-tab-export/' + file, import.meta.url)),
          })
        }
      },
      apply: 'build',
      closeBundle: {
        order: 'post',
        sequential: true,
        handler: () => writeDesktopBuildStamp(fileURLToPath(new URL('../../', import.meta.url))),
      },
    },
  ],
  server: {
    port: 5173,
    strictPort: true,
  },
})
