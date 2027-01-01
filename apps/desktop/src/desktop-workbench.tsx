import { configureNativeTooltips } from '@dovo/studio-ui/native-tooltip'
import { registerCanvasStylesheetLoader } from '@dovo/studio-ui/canvas-styles'
import { registerBrowserStylesheetLoader } from '@dovo/studio-ui/browser-styles'
import { ErrorBoundary } from '@dovo/studio-ui'
import {
  decode,
  recordClientError,
  settingsWindowTargetSchema,
  threadWindowTargetSchema,
} from '@dovo/protocol'
import type { Schema } from 'effect'
import { lazy, Suspense } from 'react'
import { useAccount, useAppPreferences } from '@dovo/studio-core'
import { Workbench, registerSkinsStylesheetLoader } from '@dovo/studio-shell'

registerSkinsStylesheetLoader(() => import('@dovo/studio-ui/skins.css'))
registerCanvasStylesheetLoader(() => import('@dovo/studio-ui/canvas.css'))
registerBrowserStylesheetLoader(() => import('@dovo/studio-ui/browser.css'))
import { tasksExtension } from '@dovo/extension-tasks'
import { BrowserStartup } from '@dovo/extension-tasks/browser-startup'
import { scmExtension } from '@dovo/extension-scm'
import { agentsExtension } from '@dovo/extension-agents'
import { jobsExtension } from '@dovo/extension-jobs'
import { runtimeExtension, WindowsRuntimeGate } from '@dovo/extension-runtime'

const ThreadShare = lazy(() =>
  import('@dovo/extension-tasks/thread-share').then((mod) => ({ default: mod.ThreadShare })),
)

if (typeof window.dovo?.browser === 'function') {
  document.documentElement.dataset.nativeBrowserOverlay = 'true'
  configureNativeTooltips(window.dovo.nativeTooltip, window.dovo.onNativeTooltipDismiss)
}

const extensions = [tasksExtension, scmExtension, agentsExtension, jobsExtension, runtimeExtension]

function SharingDeviceSync() {
  useAccount(window.dovo.accountStorage, window.dovo.openExternalLink, useAppPreferences())
  return null
}

/** Decode an encoded window target from the URL hash without crashing module boot on malformed
 * or truncated parameters. */
export function parseHashTarget<T, E>(
  hash: string,
  prefix: string,
  schema: Schema.Codec<T, E>,
): T | undefined {
  if (!hash.startsWith(prefix)) return undefined
  try {
    return decode(schema, JSON.parse(decodeURIComponent(hash.slice(prefix.length))))
  } catch (cause) {
    recordClientError(cause, 'desktop hash')
    return undefined
  }
}

const locationHash = typeof window !== 'undefined' ? window.location.hash : ''
const captureThread = locationHash.startsWith('#thread-share=')
const threadHash = captureThread ? '#thread-share=' : '#thread='
const threadWindow = parseHashTarget(locationHash, threadHash, threadWindowTargetSchema)
const browserWindowId = /^#browser-window=([a-f0-9-]{36})$/.exec(locationHash)?.[1]
const settingsWindow = parseHashTarget(locationHash, '#settings=', settingsWindowTargetSchema)

export function DesktopWorkbench() {
  return (
    <ErrorBoundary scope="app" diagnosticContext={{ surface: 'desktop workbench' }}>
      <WindowsRuntimeGate>
        {window.dovo?.accountStorage && <SharingDeviceSync />}
        {!threadWindow && !browserWindowId && !settingsWindow && (
          <BrowserStartup browser={window.dovo?.browser} />
        )}
        <Workbench
          extensions={extensions}
          threadWindow={threadWindow}
          settingsWindow={settingsWindow}
          openSettingsWindow={window.dovo?.settingsWindow?.open}
          onSettingsWindowNavigate={window.dovo?.settingsWindow?.onNavigate}
          captureContent={
            captureThread && threadWindow ? (
              <Suspense fallback={null}>
                <ThreadShare taskId={threadWindow.taskId} runtimeId={threadWindow.runtimeId} />
              </Suspense>
            ) : undefined
          }
          browserWindowId={browserWindowId}
          browserPageOnly={!!browserWindowId && window.dovo?.browserPageOnly}
          openBrowserWindow={window.dovo?.openBrowserWindow}
          onBrowserMediaChange={window.dovo?.onBrowserMediaChange}
          onBrowserWorkspaceFocus={window.dovo?.onBrowserWorkspaceFocus}
          onBrowserPreviewInput={window.dovo?.onBrowserPreviewInput}
          popOutThread={window.dovo?.popOutThread}
          appInfo={window.dovo?.appInfo}
          desktopPlatform={window.dovo?.platform}
          fileDrag={window.dovo?.fileDrag}
          repositoryOpener={window.dovo?.repositoryOpener}
          pickDirectory={window.dovo?.pickDirectory}
          defaultBrowser={window.dovo?.defaultBrowser}
          browser={window.dovo?.browser}
          browserFrames={window.dovo?.browserFrames}
          browserExtensions={window.dovo?.browserExtensions}
          browserStorage={window.dovo?.browserStorage}
          browserFolderSync={window.dovo?.browserFolderSync}
          onBrowserContextAction={window.dovo?.onBrowserContextAction}
          onBrowserWebMcpTools={window.dovo?.onBrowserWebMcpTools}
          onOpenLink={window.dovo?.onOpenLink}
          openBrowserLink={window.dovo?.openBrowserLink}
          accountStorage={window.dovo?.accountStorage}
          openExternalLink={window.dovo?.openExternalLink}
          inputPreview={
            threadWindow || browserWindowId || settingsWindow
              ? undefined
              : window.dovo?.inputPreview
          }
          taskLauncher={threadWindow || browserWindowId ? undefined : window.dovo?.taskLauncher}
          updates={window.dovo?.updates}
          windowColors={window.dovo?.setWindowColors}
        />
      </WindowsRuntimeGate>
    </ErrorBoundary>
  )
}
