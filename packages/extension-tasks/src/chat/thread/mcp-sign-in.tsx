import { useEffect, useEffectEvent, useState } from 'react'
import { threadMcpOAuthWarningsSchema, type ThreadMcpOAuthWarning } from '@dovo/protocol'
import { clientScopeKey, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { McpOAuthPanel } from '@dovo/studio-ui/mcp-oauth'

const selectThreadMcpSignInWorkspace = (store: WorkspaceContextValue) => ({
  threadMcpOAuthSupported: store.snapshot?.threadMcpOAuthSupported === true,
  mcpOAuthBackgroundRefreshSupported: store.snapshot?.mcpOAuthBackgroundRefreshSupported === true,
  connected: store.connected,
  connection: store.connection,
  activeRuntimeId: store.activeRuntimeId,
})
const selectRequest = (store: WorkspaceContextValue) => store.request

export function ThreadMcpSignIn({ taskId, status }: { taskId: string; status: string }) {
  const {
    threadMcpOAuthSupported,
    mcpOAuthBackgroundRefreshSupported,
    connected,
    connection,
    activeRuntimeId,
  } = useSelectedWorkspace(selectThreadMcpSignInWorkspace)
  if (!threadMcpOAuthSupported || !connection) return null
  return (
    <WarningList
      key={JSON.stringify([activeRuntimeId, clientScopeKey(connection), taskId])}
      taskId={taskId}
      status={status}
      connected={connected}
      backgroundRefreshSupported={mcpOAuthBackgroundRefreshSupported}
    />
  )
}

function WarningList({
  taskId,
  status,
  connected,
  backgroundRefreshSupported,
}: {
  taskId: string
  status: string
  connected: boolean
  backgroundRefreshSupported: boolean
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
    <div key={warning.revision} className="space-y-1">
      <McpOAuthPanel
        thread={{ taskId, warning }}
        disabled={!connected}
        onConnected={() => setRevision((value) => value + 1)}
      />
      {!backgroundRefreshSupported && (
        <p className="px-1 text-[11px] text-muted-foreground">
          Update this computer to refresh MCP OAuth tokens automatically in the background.
        </p>
      )}
    </div>
  ))
}
