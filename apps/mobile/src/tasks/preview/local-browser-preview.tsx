import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { AppState, useWindowDimensions } from 'react-native'
import { WebView } from 'react-native-webview'
import { Action } from '../../ui/controls/action'
import { Text } from '../../ui/content/text'
import { useWebViewRecovery } from '../../ui/content/use-webview-recovery'
import { Sheet } from '../../ui/layout/sheet'

type PreviewTicket = () => Promise<string>
type Props = {
  page: string
  onClose: () => void
} & (
  | { ticket: PreviewTicket; prepare?: never }
  | { prepare: (signal: AbortSignal) => Promise<PreviewTicket>; ticket?: never }
)

export function LocalBrowserPreview(props: Props) {
  const { page, onClose } = props
  const uiText = useInterfaceText()
  const { height } = useWindowDimensions()
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(props)
  latest.current = props
  useEffect(() => {
    const abort = new AbortController()
    const report = (cause: unknown) => {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause))
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        abort.abort()
        setUrl('')
        setError('The app went to the background. Reopen the preview to continue.')
      }
    })
    setUrl('')
    setError('')
    void import('./local-browser-tunnel')
      .then(async ({ openLocalBrowserTunnel }) => {
        const prepare = latest.current.prepare
        const ticket = prepare ? await prepare(abort.signal) : () => latest.current.ticket!()
        return openLocalBrowserTunnel(page, ticket, abort.signal, report)
      })
      .then((result) => {
        if (!abort.signal.aborted) setUrl(result.url)
      }, report)
    return () => {
      abort.abort()
      subscription.remove()
    }
  }, [page, attempt])
  const recovery = useWebViewRecovery(url, {
    onGiveUp: () => setError(uiText('This page stopped unexpectedly. Reload to try again.')),
  })
  const origin = (() => {
    if (!url) return undefined
    try {
      return new URL(url).origin
    } catch {
      return undefined
    }
  })()
  return (
    <Sheet title={uiText('Local preview')} onClose={onClose} scrollable={false}>
      <Text selectable>{page}</Text>
      {error ? (
        <>
          <Text accessibilityRole="alert">{error}</Text>
          <Action
            label={uiText('Retry')}
            onPress={() => {
              recovery.reset()
              setAttempt((value) => value + 1)
            }}
          />
        </>
      ) : url ? (
        <WebView
          key={recovery.generation}
          source={{ uri: url }}
          style={{ height: Math.max(180, height * 0.56) }}
          incognito
          allowFileAccess={false}
          setSupportMultipleWindows={false}
          originWhitelist={['http://*', 'https://*', 'about:blank']}
          onShouldStartLoadWithRequest={(request) => {
            try {
              return request.url === 'about:blank' || new URL(request.url).origin === origin
            } catch {
              return false
            }
          }}
          onError={({ nativeEvent }) => setError(nativeEvent.description)}
          {...recovery.webViewProps}
        />
      ) : (
        <Text>{uiText('Opening preview…')}</Text>
      )}
    </Sheet>
  )
}
