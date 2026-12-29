import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, View } from 'react-native'
import { SvgXml } from 'react-native-svg'
import { WebView } from 'react-native-webview'
import { decodeResult, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import { useApplicationState } from '../../runtime/state/application-state'
import { Text } from './text'
import { useTheme } from '../theme'
import { androidSafeMarkers } from './mermaid-blocks'
import html from '../../../assets/mermaid.json'
const response = Schema.Union([
  mutableStruct({
    height: Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
    svg: Schema.optionalKey(Schema.String),
  }),
  mutableStruct({ error: Schema.String }),
])

const RENDER_DEBOUNCE_MS = 300

export const MermaidDiagram = memo(function MermaidDiagram({ chart }: { chart: string }) {
  const { colors, styles, typography } = useTheme()

  const view = useRef<WebView>(null)
  const [ready, setReady] = useApplicationState(false)
  const [height, setHeight] = useApplicationState(160)
  const [error, setError] = useApplicationState('')
  const [debouncedChart, setDebouncedChart] = useState(chart)
  const [rendered, setRendered] = useState<{ key: string; svg: string } | null>(null)
  const [svgFallback, setSvgFallback] = useState(false)
  const mountedRef = useRef(false)

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      setDebouncedChart(chart)
      return
    }
    const timer = setTimeout(() => setDebouncedChart(chart), RENDER_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [chart])

  const renderKey = useMemo(
    () =>
      `${debouncedChart}\0${colors.background}|${colors.text}|${colors.muted}|${colors.surface}|${colors.elevated}|${colors.border}|${colors.selection}`,
    [
      debouncedChart,
      colors.background,
      colors.text,
      colors.muted,
      colors.surface,
      colors.elevated,
      colors.border,
      colors.selection,
    ],
  )
  const renderKeyRef = useRef(renderKey)
  renderKeyRef.current = renderKey

  const staticSvg = !svgFallback && rendered?.key === renderKey ? rendered.svg : null

  useEffect(() => {
    setError('')
    setSvgFallback(false)
  }, [debouncedChart])
  const fail = (message: string) => {
    setReady(false)
    setError(message)
  }
  useEffect(() => {
    if (ready && !staticSvg)
      view.current?.injectJavaScript(
        `window.renderDiagram(${JSON.stringify(debouncedChart)},${JSON.stringify(colors)});true;`,
      )
  }, [debouncedChart, colors, ready, staticSvg])
  return (
    <View
      style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: 'hidden' }}
    >
      {error ? (
        <View style={{ padding: 12, gap: 8 }}>
          <Text style={styles.muted}>{error}</Text>
          <Text
            selectable
            style={[styles.text, { fontFamily: typography?.monospaceFontFamily, fontSize: 13 }]}
          >
            {chart}
          </Text>
        </View>
      ) : staticSvg ? (
        <View style={{ height, backgroundColor: 'transparent', justifyContent: 'center' }}>
          <SvgXml
            xml={staticSvg}
            width="100%"
            height={height}
            onError={() => setSvgFallback(true)}
          />
        </View>
      ) : (
        <WebView
          ref={view}
          source={{ html }}
          style={{ height, backgroundColor: 'transparent' }}
          originWhitelist={['*']}
          allowFileAccess={false}
          mixedContentMode="never"
          scrollEnabled={height >= 600}
          onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
          onLoad={() => setReady(true)}
          onError={() => fail('Could not load diagram. Mermaid source:')}
          onContentProcessDidTerminate={() => {
            setReady(false)
            view.current?.reload()
          }}
          onRenderProcessGone={() => {
            setReady(false)
            view.current?.reload()
          }}
          onMessage={(event) => {
            let value: unknown
            try {
              value = JSON.parse(event.nativeEvent.data)
            } catch {
              return
            }
            const result = decodeResult(response, value)
            if (!result.success) return
            if ('error' in result.data) fail(result.data.error)
            else if (result.data.height > 0) {
              setHeight(Math.max(80, Math.min(600, result.data.height)))
              if (result.data.svg && !svgFallback) {
                const { svg } = result.data
                setRendered({
                  key: renderKeyRef.current,
                  svg: Platform.OS === 'android' ? androidSafeMarkers(svg) : svg,
                })
                setReady(false)
              }
            }
          }}
        />
      )}
    </View>
  )
})
