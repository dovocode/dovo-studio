import { CodeResults } from './code-results.js'

const MAX_SESSIONS = 128

/** Terminals and retained results that outlive one MCP request, for the most recently used runs. */
export class McpSessionStates {
  private states = new Map<string, { terminals: Set<string>; codeResults: CodeResults }>()

  use(scopeKey: string) {
    const current = this.states.get(scopeKey)
    if (!current) {
      for (const { codeResults } of this.states.values()) codeResults.prune()
      if (this.states.size >= MAX_SESSIONS) {
        const [leastRecent] = this.states.keys()
        if (leastRecent) this.states.delete(leastRecent)
      }
    }
    const state = current ?? { terminals: new Set<string>(), codeResults: new CodeResults() }
    // A Map keeps insertion order, so reinserting moves this run to the most recent position.
    this.states.delete(scopeKey)
    this.states.set(scopeKey, state)
    return state
  }
}
