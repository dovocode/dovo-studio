export type ProjectSearchMode = 'files' | 'content'

export type CheckoutSearchRoot = {
  readonly connectionKey: string
  readonly taskId: string
  readonly checkoutId: string
  /** Distinguishes a checkout replaced in place at the same path (branch, worktree, revision, inode/root ID). */
  readonly rootFingerprint: string
}

export type SearchRequestTicket = {
  readonly rootKey: string
  readonly generation: number
  readonly mode: ProjectSearchMode
  readonly query: string
  readonly fresh: boolean
}

export type ProjectSearchResultSnapshot<T> = {
  readonly rootKey: string
  readonly generation: number
  readonly mode: ProjectSearchMode
  readonly query: string
  readonly data: T
}

export function buildCheckoutRootKey(root: CheckoutSearchRoot): string {
  return JSON.stringify([root.connectionKey, root.taskId, root.checkoutId, root.rootFingerprint])
}

/**
 * Coordinates mobile project file/content search across in-place checkout replacements (#65).
 * Invalidates cached results when the checkout root changes identity, keeps the active
 * query intact, and rejects late replies from the former checkout.
 */
export class ProjectSearchCoordinator<T> {
  private rootKey: string
  private generation = 1
  private mode: ProjectSearchMode = 'files'
  private query = ''
  private index = new Map<string, ProjectSearchResultSnapshot<T>>()
  private needsFreshForRoot = false

  constructor(initialRoot: CheckoutSearchRoot) {
    this.rootKey = buildCheckoutRootKey(initialRoot)
  }

  getQuery(): string {
    return this.query
  }

  getMode(): ProjectSearchMode {
    return this.mode
  }

  getRootKey(): string {
    return this.rootKey
  }

  setQuery(query: string): void {
    this.query = query
  }

  setMode(mode: ProjectSearchMode): void {
    this.mode = mode
  }

  /**
   * Called when the checkout root identity changes (including in-place replacement at the same path).
   * Invalidates the search index immediately, bumps the generation to discard in-flight replies
   * from the former checkout, and preserves the current search query and mode (#65).
   */
  updateRoot(nextRoot: CheckoutSearchRoot): { readonly invalidated: boolean } {
    const nextKey = buildCheckoutRootKey(nextRoot)
    if (nextKey === this.rootKey) return { invalidated: false }
    this.rootKey = nextKey
    this.generation += 1
    this.index.clear()
    this.needsFreshForRoot = true
    return { invalidated: true }
  }

  beginSearch(): SearchRequestTicket {
    const ticket: SearchRequestTicket = {
      rootKey: this.rootKey,
      generation: this.generation,
      mode: this.mode,
      query: this.query,
      fresh: this.needsFreshForRoot,
    }
    return ticket
  }

  /**
   * Accepts a search reply ONLY if it matches the active checkout root, generation, mode, and query.
   * Late replies from a former checkout are ignored cleanly (#65).
   */
  acceptReply(ticket: SearchRequestTicket, data: T): boolean {
    if (
      ticket.rootKey !== this.rootKey ||
      ticket.generation !== this.generation ||
      ticket.mode !== this.mode ||
      ticket.query !== this.query
    ) {
      return false
    }
    this.needsFreshForRoot = false
    this.index.set(this.cacheKey(ticket.mode, ticket.query), {
      rootKey: ticket.rootKey,
      generation: ticket.generation,
      mode: ticket.mode,
      query: ticket.query,
      data,
    })
    return true
  }

  currentResult(): ProjectSearchResultSnapshot<T> | undefined {
    const cached = this.index.get(this.cacheKey(this.mode, this.query))
    if (!cached || cached.rootKey !== this.rootKey || cached.generation !== this.generation) {
      return undefined
    }
    return cached
  }

  private cacheKey(mode: ProjectSearchMode, query: string): string {
    return `${mode}:${query}`
  }
}
