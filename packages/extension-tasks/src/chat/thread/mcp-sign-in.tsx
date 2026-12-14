import { useEffect, useEffectEvent, useState } from 'react'
import { threadMcpOAuthWarningsSchema, type ThreadMcpOAuthWarning } from '@dovo/protocol'
import { clientScopeKey, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { McpOAuthPanel } from '@dovo/studio-ui/mcp-oauth'

const selectThreadMcpSignInWorkspace = (store: WorkspaceContextValue) => ({
  threadMcpOAuthSupported: store.snapshot?.threadMcpOAuthSupported === true,
  connected: store.connected,
  connection: store.connection,
  activeRuntimeId: store.activeRuntimeId,
})
const selectRequest = (store: WorkspaceContextValue) => store.request

export function ThreadMcpSignIn({ taskId, status }: { taskId: string; status: string }) {
  const { threadMcpOAuthSupported, connected, connection, activeRuntimeId } = useSelectedWorkspace(
    selectThreadMcpSignInWorkspace,
  )
  if (!threadMcpOAuthSupported || !connection) return null
  return (
    <WarningList
      key={JSON.stringify([activeRuntimeId, clientScopeKey(connection), taskId])}
      taskId={taskId}
      status={status}
      connected={connected}
    />
  )
}

function WarningList({
  taskId,
  status,
  connected,
}: {
  taskId: string
  status: string
  connected: boolean
}) {
  const request = useSelectedWorkspace(selectRequest)
  const [warnings, setWarnings] = useState<ThreadMcpOAuthWarning[]>([])
  const [revision, setRevision] = useState(0)
  const read = useEffectEvent(() =>
    request(
      '/api/agents/mcp/oauth',
      { action: 'thread-warnings', taskId },
      threadMcpOAuthWarningsSchema,
    ),
  )
  useEffect(() => {
    if (!connected) return
    let current = true
    void read().then(
      ({ warnings }) => {
        if (current) setWarnings(warnings)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [connected, revision, status])
  return warnings.map((warning) => (
    <McpOAuthPanel
      key={warning.revision}
      thread={{ taskId, warning }}
      disabled={!connected}
      onConnected={() => setRevision((value) => value + 1)}
    />
  ))
}
