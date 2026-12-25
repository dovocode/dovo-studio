import { CodeResults } from './code-results.js'

const MAX_SESSIONS = 128

/** Retained tool results that outlive one MCP request. Terminals belong to the run credential, so
 * eviction never affects them. */
export class McpSessionStates {
  private sessions = new Map<string, { codeResults: CodeResults; requests: number }>()

  /** Runs one request with the results of its run. A run is never evicted during a request, which
   * may still be retaining a result. */
  async use<T>(scopeKey: string, request: (codeResults: CodeResults) => Promise<T>): Promise<T> {
    const session = this.touch(scopeKey)
    session.requests++
    try {
      return await request(session.codeResults)
    } finally {
      session.requests--
    }
  }

  private touch(scopeKey: string) {
    const current = this.sessions.get(scopeKey)
    if (!current) {
      for (const { codeResults } of this.sessions.values()) codeResults.prune()
      this.evict()
    }
    const session = current ?? { codeResults: new CodeResults(), requests: 0 }
    // A Map keeps insertion order, so reinserting moves this run to the most recent position.
    this.sessions.delete(scopeKey)
    this.sessions.set(scopeKey, session)
    return session
  }

  private evict() {
    for (const [scopeKey, { requests }] of this.sessions) {
      if (this.sessions.size < MAX_SESSIONS) return
      if (!requests) this.sessions.delete(scopeKey)
    }
  }
}
