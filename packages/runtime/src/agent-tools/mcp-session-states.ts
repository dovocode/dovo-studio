import { CodeResults } from './code-results.js'

const MAX_SESSIONS = 128

/** Terminals and retained results that outlive one MCP request. */
export class McpSessionStates {
  private states = new Map<string, { terminals: Set<string>; codeResults: CodeResults }>()

  /** A run that owns an open terminal is never evicted, because it could not reach that terminal
   * again. The runtime limits open terminals, which also limits these extra runs. */
  use(scopeKey: string, openTerminals: () => ReadonlySet<string>) {
    const current = this.states.get(scopeKey)
    if (!current) {
      for (const { codeResults } of this.states.values()) codeResults.prune()
      if (this.states.size >= MAX_SESSIONS) this.evict(openTerminals())
    }
    const state = current ?? { terminals: new Set<string>(), codeResults: new CodeResults() }
    // A Map keeps insertion order, so reinserting moves this run to the most recent position.
    this.states.delete(scopeKey)
    this.states.set(scopeKey, state)
    return state
  }

  private evict(open: ReadonlySet<string>) {
    for (const [scopeKey, { terminals }] of this.states) {
      if (this.states.size < MAX_SESSIONS) return
      if (![...terminals].some((id) => open.has(id))) this.states.delete(scopeKey)
    }
  }
}
