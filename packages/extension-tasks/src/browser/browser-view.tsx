import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { STUDIO_BROWSER_SCOPE, isBrowserLocalFileUrl, previewUrl } from '@dovo/protocol'
import { useCallback } from 'react'
import { useAppPreferences, useStudioHost, type StudioViewProps } from '@dovo/studio-core'
import { ErrorBoundary } from '@dovo/studio-ui'
import { BrowserPane } from './browser-pane'
export default function BrowserView({ entityId, browserTarget, navigationKey }: StudioViewProps) {
  const uiText = useInterfaceText()

  const { navigate, browserWindowId } = useStudioHost()
  const consumed = useCallback(() => navigate({ viewId: 'browser' }, { replace: true }), [navigate])
  const preferences = useAppPreferences()
  const enabled = preferences.browserWorkspaceEnabled || preferences.unifiedWorkspaceEnabled
  if (!enabled)
    return (
      <div className="p-6 text-sm">
        <h1 className="font-medium">Experimental Browser is off</h1>
        <p className="mt-2 text-muted-foreground">
          Enable Browser workspace in Settings → General → Experimental.
        </p>
        {!browserWindowId && (
          <button
            type="button"
            className="mt-4 underline"
            onClick={() => navigate({ viewId: 'general' })}
          >
            {uiText('Open settings')}
          </button>
        )}
      </div>
    )
  if (browserTarget) {
    return (
      <ErrorBoundary scope="pane" label="Browser" diagnosticContext={{ surface: 'browser view' }}>
        <BrowserPane
          taskId={STUDIO_BROWSER_SCOPE}
          shared
          openLink={{
            id: `${navigationKey}:studio:${browserTarget.runtimeId}:${browserTarget.browserId}`,
            url: '',
            runtimeId: browserTarget.runtimeId,
            browserTargetId: browserTarget.browserId,
            title: browserTarget.title,
          }}
          onLinkOpened={consumed}
        />
      </ErrorBoundary>
    )
  }
  let url: string | undefined
  try {
    if (entityId) url = isBrowserLocalFileUrl(entityId) ? entityId : previewUrl(entityId)
  } catch {
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        This browser link is not a valid HTTP or HTTPS address.
      </p>
    )
  }
  return (
    <ErrorBoundary scope="pane" label="Browser" diagnosticContext={{ surface: 'browser view' }}>
      <BrowserPane
        taskId={STUDIO_BROWSER_SCOPE}
        shared
        openLink={url ? { id: `${navigationKey}:${url}`, url } : null}
        onLinkOpened={consumed}
      />
    </ErrorBoundary>
  )
}
