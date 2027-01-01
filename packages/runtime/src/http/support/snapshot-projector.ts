export interface SnapshotSectionSpec<T = unknown> {
  /** Snapshot property key to project or clear. */
  key: string
  /** Dependency token producer; section recomputes only when this token changes. */
  revision: () => string | number
  /** Pure projection reader producing the immutable section value. */
  read: () => T
  /** When true (default), empty arrays or undefined values explicitly delete the field from the snapshot. */
  omitWhenEmpty?: boolean
}

export interface SnapshotCapabilitySpec {
  flag: string
  enabled: () => boolean
}

/**
 * Dependency-aware declarative snapshot projector.
 *
 * - Combines core SQLite `RuntimeCommit` revisions with live in-memory overlay revisions.
 * - Recomputes only sections whose dependency revision changed.
 * - Explicitly deletes optional fields whose value became empty/undefined so cleared overlays
 *   never leak stale entries across incremental reprojections.
 */
export class SnapshotProjector {
  private readonly sections = new Map<
    string,
    {
      spec: SnapshotSectionSpec<unknown>
      lastRevision?: string | number
      cachedValue?: unknown
    }
  >()
  private readonly capabilities = new Map<string, () => boolean>()

  defineSection<T>(spec: SnapshotSectionSpec<T>): void {
    this.sections.set(spec.key, { spec: spec as SnapshotSectionSpec<unknown> })
  }

  defineCapability(flag: string, enabled: () => boolean): void {
    this.capabilities.set(flag, enabled)
  }

  /** Stable composite signature across all registered sections and capabilities. */
  signature(): string {
    const parts: Array<[string, string | number | boolean]> = []
    for (const [key, entry] of this.sections) {
      parts.push([key, entry.spec.revision()])
    }
    for (const [flag, enabled] of this.capabilities) {
      parts.push([`cap:${flag}`, Boolean(enabled())])
    }
    return JSON.stringify(parts)
  }

  /** Project all sections into a shallow patch object and list explicitly cleared keys. */
  project(): {
    values: Record<string, unknown>
    clearedKeys: string[]
    capabilities: Record<string, true>
  } {
    const values: Record<string, unknown> = {}
    const clearedKeys: string[] = []
    for (const [key, entry] of this.sections) {
      const rev = entry.spec.revision()
      if (entry.lastRevision !== rev) {
        entry.cachedValue = entry.spec.read()
        entry.lastRevision = rev
      }
      const val = entry.cachedValue
      const omitWhenEmpty = entry.spec.omitWhenEmpty ?? true
      const isEmpty = val === undefined || (omitWhenEmpty && Array.isArray(val) && val.length === 0)
      if (isEmpty) {
        clearedKeys.push(key)
      } else {
        values[key] = val
      }
    }
    const capabilities: Record<string, true> = {}
    for (const [flag, enabled] of this.capabilities) {
      if (enabled()) capabilities[flag] = true
    }
    return { values, clearedKeys, capabilities }
  }

  /** Apply projected sections and explicit deletions onto an existing base snapshot object. */
  applyTo<T extends Record<string, unknown>>(base: T, wrapValue?: (value: unknown) => unknown): T {
    const { values, clearedKeys, capabilities } = this.project()
    const next: Record<string, unknown> = { ...base }
    for (const key of clearedKeys) {
      delete next[key]
    }
    for (const [key, val] of Object.entries(values)) {
      next[key] = wrapValue ? wrapValue(val) : val
    }
    for (const [flag, enabled] of this.capabilities) {
      if (enabled()) next[flag] = true
      else delete next[flag]
    }
    // Preserve computed true capability map if any additional entries exist
    Object.assign(next, capabilities)
    return next as T
  }

  /** Diagnostic list of registered sections and their current revisions. */
  describe(): Array<{ key: string; revision: string | number }> {
    return [...this.sections.entries()].map(([key, entry]) => ({
      key,
      revision: entry.spec.revision(),
    }))
  }
}
