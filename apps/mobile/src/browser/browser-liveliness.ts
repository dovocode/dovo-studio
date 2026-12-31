import {
  BROWSER_AGENT_ACTIVE_WINDOW_MS,
  formatReadableBrowserUrl,
  isBrowserAgentActive,
  type RemoteBrowserInput,
  type RemoteBrowserMessage,
} from '@dovo/protocol'
import { useEffect, useState } from 'react'
import type { WebViewProps } from 'react-native-webview'

export type BrowserActivity = Pick<
  Extract<RemoteBrowserMessage, { type: 'state' }>,
  'loading' | 'loadProgress' | 'audible' | 'agentActiveAt'
>

export function browserHostLabel(address: string) {
  const { scheme, host } = formatReadableBrowserUrl(address)
  return scheme === 'http' ? `http://${host}` : host
}

export function browserInputForRuntime(
  input: RemoteBrowserInput,
  browserLivelinessSupported: boolean | undefined,
): RemoteBrowserInput {
  return input.type === 'stop' && browserLivelinessSupported !== true ? { type: 'reload' } : input
}

export function useBrowserAgentActive(agentActiveAt?: number) {
  const [expired, setExpired] = useState<number>()
  const active = expired !== agentActiveAt && isBrowserAgentActive(agentActiveAt)
  useEffect(() => {
    if (!active || agentActiveAt === undefined) return
    const remaining = agentActiveAt + BROWSER_AGENT_ACTIVE_WINDOW_MS - Date.now()
    const timer = setTimeout(() => setExpired(agentActiveAt), remaining)
    return () => clearTimeout(timer)
  }, [agentActiveAt, active])
  return active
}

export function useWebViewLoad(key: string | undefined) {
  const [load, setLoad] = useState<{ key: string; progress: number }>()
  const loadProgress = load?.key === key ? load?.progress : undefined
  useEffect(() => {
    setLoad((current) => (current?.key === key ? current : undefined))
  }, [key])
  const finish = () => setLoad((current) => (current?.key === key ? undefined : current))
  return {
    loading: loadProgress !== undefined,
    loadProgress,
    finish,
    events: {
      onLoadStart: () => {
        if (key) setLoad({ key, progress: 0 })
      },
      onLoadProgress: ({ nativeEvent: { progress } }) => {
        setLoad((current) =>
          current && current.key === key && current.progress !== progress
            ? { ...current, progress }
            : current,
        )
      },
      onLoadEnd: finish,
    } satisfies WebViewProps,
  }
}
