import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { Effect } from 'effect'
import { startPolling, runClientEffect } from '@dovo/client-runtime'
import { mutableStruct, responses, threadServersSchema, type ThreadServer } from '@dovo/protocol'
import { Schema } from 'effect'
import { LocalBrowserPreview } from '../preview/local-browser-preview'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useScreenActive } from '../../runtime/state/app-active'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'

const localPreviewTicketSchema = mutableStruct({ ticket: Schema.String })

const selectMobileThreadServers = (runtime: Runtime) => ({
  connected: runtime.connected,
  profile: runtime.profile,
  readEffect: runtime.readEffect,
  callEffect: runtime.callEffect,
  threadServersSupported: runtime.snapshot?.threadServersSupported,
  localBrowserPreviewSupported: runtime.snapshot?.localBrowserPreviewSupported === true,
})

export function ThreadServers({
  taskId,
  onOpen,
}: {
  taskId: string
  onOpen: (url: string) => void
}) {
  const uiText = useInterfaceText()

  const {
    connected,
    profile,
    readEffect,
    callEffect,
    threadServersSupported,
    localBrowserPreviewSupported,
  } = useSelectedRuntime(runtimeProvider, selectMobileThreadServers)
  const [phonePreviewUrl, setPhonePreviewUrl] = useState('')
  const screenActive = useScreenActive()
  const { styles } = useTheme()
  const scope = JSON.stringify([
    taskId,
    profile?.id,
    profile?.connection.address,
    profile?.connection.token,
  ])
  const [listing, setListing] = useState<{ scope: string; servers: ThreadServer[] }>({
    scope,
    servers: [],
  })
  const servers = listing.scope === scope ? listing.servers : []
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const generation = useRef(0)
  const reads = useRef<ReturnType<typeof startPolling> | null>(null)
  useEffect(() => {
    const current = ++generation.current
    // Leaving and returning keeps the known servers on screen until the next read replaces them.
    setListing((previous) =>
      connected && previous.scope === scope ? previous : { scope, servers: [] },
    )
    setError('')
    setBusy(false)
    if (!connected || !screenActive || !threadServersSupported) return
    const polling = startPolling(
      readEffect('/api/terminals/servers', { taskId }, threadServersSchema).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            if (generation.current !== current) return
            setListing({ scope, servers: result.servers })
            setError('')
          }),
        ),
        Effect.asVoid,
      ),
      {
        interval: 5000,
        onError: (cause) => {
          if (generation.current === current) setError(String(cause))
        },
      },
    )
    reads.current = polling
    return () => {
      generation.current++
      reads.current = null
      void polling.stop()
    }
  }, [
    taskId,
    profile?.id,
    profile?.connection.address,
    profile?.connection.token,
    connected,
    screenActive,
    threadServersSupported,
    readEffect,
    retry,
    scope,
  ])
  if (!servers.length && !error) return null
  const stop = (server: ThreadServer) => {
    if (busy || !connected) return
    const current = generation.current
    setBusy(true)
    setError('')
    void runClientEffect(
      callEffect(
        '/api/terminals/servers/stop',
        { taskId, pid: server.pid, port: server.port, started: server.started },
        responses.ok,
      ),
    )
      .then(() => {
        if (current === generation.current) reads.current?.refresh()
      })
      .catch((cause: unknown) => {
        if (current === generation.current)
          setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (current === generation.current) setBusy(false)
      })
  }
  return (
    <View accessibilityLabel={uiText('Running servers')} style={{ gap: 8 }}>
      <Text style={styles.muted}>
        <InterfaceText>{'Running servers'}</InterfaceText>
      </Text>
      {servers.map((server) => (
        <View key={`${server.pid}:${server.port}:${server.started}`} style={{ gap: 4 }}>
          <Text style={styles.muted}>
            {server.source === 'agent' ? uiText('Agent') : uiText('Terminal')} · {server.name}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              label={uiText('Open localhost:{value0}', { value0: server.port })}
              disabled={!connected || !server.url}
              onPress={() => server.url && onOpen(server.url)}
            />
            {localBrowserPreviewSupported && server.url && (
              <Action
                secondary
                label={uiText('Open preview on this phone')}
                disabled={!connected}
                onPress={() => setPhonePreviewUrl(server.url!)}
              />
            )}
            <Action
              label={uiText('Stop localhost:{value0}', { value0: server.port })}
              disabled={!connected || busy}
              onPress={() => stop(server)}
            />
          </View>
        </View>
      ))}
      {!!phonePreviewUrl && (
        <LocalBrowserPreview
          page={phonePreviewUrl}
          ticket={() =>
            runClientEffect(
              readEffect(
                '/api/previews/browser/local-preview/ticket',
                { taskId, url: phonePreviewUrl },
                localPreviewTicketSchema,
              ),
            ).then((res) => res.ticket)
          }
          onClose={() => setPhonePreviewUrl('')}
        />
      )}
      {error && (
        <>
          <Text style={styles.error}>
            <InterfaceText values={{ value0: error }}>
              {'Could not refresh servers: {value0}'}
            </InterfaceText>
          </Text>
          <Action label={uiText('Retry servers')} onPress={() => setRetry((value) => value + 1)} />
        </>
      )}
    </View>
  )
}
