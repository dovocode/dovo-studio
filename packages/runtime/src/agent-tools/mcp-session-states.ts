import { CodeResults } from './code-results.js'

const MAX_SESSIONS = 128

type SessionState = { terminals: Set<string>; codeResults: CodeResults }

/** Terminals and retained results that outlive one MCP request. */
export class McpSessionStates {
  private sessions = new Map<string, { state: SessionState; requests: number }>()

  /** Runs one request with the state of its run. A run is never evicted during a request, which may
   * be opening a terminal, or while it owns an open terminal, because it could not reach that
   * terminal again. Concurrent requests and the runtime's terminal limit bound these extra runs. */
  async use<T>(
    scopeKey: string,
    openTerminals: () => ReadonlySet<string>,
    request: (state: SessionState) => Promise<T>,
  ): Promise<T> {
    const session = this.touch(scopeKey, openTerminals)
    session.requests++
    try {
      return await request(session.state)
    } finally {
      session.requests--
    }
  }

  private touch(scopeKey: string, openTerminals: () => ReadonlySet<string>) {
    const current = this.sessions.get(scopeKey)
    if (!current) {
      for (const { state } of this.sessions.values()) state.codeResults.prune()
      if (this.sessions.size >= MAX_SESSIONS) this.evict(openTerminals())
    }
    const session = current ?? {
      state: { terminals: new Set<string>(), codeResults: new CodeResults() },
      requests: 0,
    }
    // A Map keeps insertion order, so reinserting moves this run to the most recent position.
    this.sessions.delete(scopeKey)
    this.sessions.set(scopeKey, session)
    return session
  }

  private evict(open: ReadonlySet<string>) {
    for (const [scopeKey, { state, requests }] of this.sessions) {
      if (this.sessions.size < MAX_SESSIONS) return
      if (!requests && ![...state.terminals].some((id) => open.has(id)))
        this.sessions.delete(scopeKey)
    }
  }
}
