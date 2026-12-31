import type { Services } from '../services.js'

export interface SettleServerCleanupResult {
  stoppedServerPids: number[]
  closedTerminalIds: string[]
  errors: string[]
}

/** Stop thread-owned dev servers and interactive terminals when settling a thread
 * (called when `preferences.autoStopServersOnSettle` is enabled or explicitly requested). */
export async function stopSettledThreadServers(
  s: Services,
  taskId: string,
  options?: { force?: boolean },
): Promise<SettleServerCleanupResult> {
  const result: SettleServerCleanupResult = {
    stoppedServerPids: [],
    closedTerminalIds: [],
    errors: [],
  }
  if (!options?.force && !s.preferences.get().autoStopServersOnSettle) {
    return result
  }

  try {
    const listing = await s.threadServers.list(taskId)
    for (const server of listing.servers) {
      try {
        await s.threadServers.stop(
          {
            taskId,
            pid: server.pid,
            port: server.port,
            started: server.started,
          },
          () => {},
        )
        result.stoppedServerPids.push(server.pid)
      } catch (error) {
        result.errors.push(
          error instanceof Error ? error.message : `Failed stopping server PID ${server.pid}`,
        )
      }
    }
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : 'Failed scanning thread servers')
  }

  try {
    const terminals = s.terminals.list().filter((term) => term.taskId === taskId && !term.exited)
    for (const term of terminals) {
      try {
        await s.terminals.close(term.id)
        result.closedTerminalIds.push(term.id)
      } catch (error) {
        result.errors.push(
          error instanceof Error ? error.message : `Failed closing terminal ${term.id}`,
        )
      }
    }
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : 'Failed listing thread terminals')
  }

  try {
    if (s.remoteDesktop.status()?.taskId === taskId) {
      await s.remoteDesktop.stop()
    }
    await s.sessionDesktops.cleanupTask(taskId, 'thread-settled')
  } catch (error) {
    result.errors.push(
      error instanceof Error ? error.message : `Failed cleaning up session desktop for ${taskId}`,
    )
  }

  if (result.stoppedServerPids.length > 0 || result.closedTerminalIds.length > 0) {
    s.activity.add('task', taskId, 'Stopped thread dev servers on settle', {
      stoppedServerPids: result.stoppedServerPids,
      closedTerminalIds: result.closedTerminalIds,
    })
  }
  return result
}
