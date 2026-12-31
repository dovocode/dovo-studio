import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { ActivityIndicator, View, useWindowDimensions } from 'react-native'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { responses } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { useTheme } from '../theme'
import { ArtifactWebView } from './artifact-web-view'
import { Text } from './text'
import { Action } from '../controls/action'

const selectVisualizationRuntime = (runtime: Runtime) => ({
  read: runtime.read,
  connected: runtime.connected,
  connection: runtime.connection,
})

export function TaskVisualization({
  taskId,
  path,
  label,
}: {
  taskId?: string
  path: string
  label: string
}) {
  const uiText = useInterfaceText()

  const { read, connected, connection } = useSelectedRuntime(
    runtimeProvider,
    selectVisualizationRuntime,
    sameRuntimeSlice,
  )
  const { styles, colors } = useTheme()
  const { height } = useWindowDimensions()
  const [loaded, setLoaded] = useState<{ key: string; contents: string }>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [source, setSource] = useState(false)
  const key = JSON.stringify([taskId, path, connection?.address, connection?.token, reload])
  const content = loaded?.key === key ? loaded.contents : undefined
  useEffect(() => {
    let active = true
    setError('')
    if (!connected || !taskId || content !== undefined) return
    void read('/api/tasks/visualizations/read', { taskId, path }, responses.projectFile).then(
      (result) => {
        if (active) setLoaded({ key, contents: result.contents })
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      active = false
    }
  }, [read, connected, taskId, path, key, content])
  const preview = () =>
    (!connected || !taskId) && content === undefined ? (
      <Text style={styles.muted}>
        <InterfaceText>{'Reconnect to the computer to load this visualization.'}</InterfaceText>
      </Text>
    ) : error ? (
      <View style={{ padding: 16, gap: 8 }}>
        <Text style={styles.error}>{error}</Text>
        <Action
          label={uiText('Retry visualization')}
          onPress={() => setReload((value) => value + 1)}
        />
      </View>
    ) : content === undefined ? (
      <ActivityIndicator color={colors.accent} />
    ) : source ? (
      <ScrollView
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16 }}
      >
        <Text selectable style={styles.text}>
          {content}
        </Text>
      </ScrollView>
    ) : (
      <ArtifactWebView
        content={content}
        onError={() => setError(uiText('Could not load visualization'))}
      />
    )
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
        overflow: 'hidden',
        marginVertical: 8,
      }}
    >
      <View style={{ padding: 10, gap: 8, backgroundColor: colors.surface }}>
        <Text style={styles.text}>{label}</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Action
            secondary
            label={expanded ? uiText('Collapse visualization') : uiText('Expand visualization')}
            onPress={() => setExpanded((value) => !value)}
          />
          <Action
            secondary
            label={uiText('Refresh visualization')}
            disabled={!connected || !taskId}
            onPress={() => setReload((value) => value + 1)}
          />
          <Action
            secondary
            label={source ? uiText('Show preview') : uiText('View source')}
            onPress={() => setSource((value) => !value)}
          />
        </View>
      </View>
      {!connected && content !== undefined && (
        <Text style={styles.muted}>
          <InterfaceText>{'Computer offline · Showing loaded preview'}</InterfaceText>
        </Text>
      )}
      <View
        style={
          source
            ? { maxHeight: expanded ? Math.max(360, height * 0.8) : 360 }
            : { height: expanded ? Math.max(360, height * 0.8) : 360 }
        }
      >
        {preview()}
      </View>
    </View>
  )
}
