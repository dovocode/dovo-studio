import {
  DurableState,
  startReplication,
  StateProtocolError,
  compareVersions,
  nextRevision,
} from '@dovo/durable-connections'
import {
  createRuntimeClient,
  decode,
  isRuntimeStateSource,
  scopedSettingsValueSchema,
  sharedSettingsSchema,
  sharedSettingsVersions,
  sharedSettingsFromVersions,
  sharedSettingsVersionEntry,
  mergeSharedSettings,
  updateSharedSettingsEntry,
  emptySharedOrganizations,
  sharedOrganizationsSchema,
  emptySharedPinnedTabs,
  sharedPinnedTabsSchema,
  emptySharedBrowserProfiles,
  sharedBrowserProfilesSchema,
  emptySharedOverviewSections,
  sharedOverviewSectionsSchema,
  diffBrowserProfilesToShared,
  projectSharedBrowserProfiles,
  type SharedBrowserProfiles,
  type ScopedSettingsValue,
  type SharedSettingsEntry,
  type RuntimeConnection,
} from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { Schema } from 'effect'
import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { RuntimeDefaults } from './runtime-defaults.js'
import type { RuntimePreferences } from './runtime-preferences.js'
import type { RetrievalPeers } from '../retrieval/peers.js'
import { validateSharedEntry } from './shared-settings-validation.js'
import { mergedSettingItems } from './shared-setting-items.js'
import { HttpError } from '../errors.js'
import { replicationIdentity } from './replication-identity.js'
import { sharedStateJournal } from './shared-state-journal.js'

const channel = 'shared-settings:v1'
/** At most one settings list per import; `sharedSettingsSchema` accepts 300 entries. */
const HISTORY_PAGE = 100
const organizationExchangeSchema = Schema.Struct({
  targetRuntimeId: Schema.optional(Schema.String),
  organizations: sharedOrganizationsSchema,
})
const pinnedTabsExchangeSchema = Schema.Struct({
  targetRuntimeId: Schema.optional(Schema.String),
  pinnedTabs: sharedPinnedTabsSchema,
})
const browserProfilesExchangeSchema = Schema.Struct({
  targetRuntimeId: Schema.optional(Schema.String),
  browserProfiles: sharedBrowserProfilesSchema,
})
const overviewSectionsExchangeSchema = Schema.Struct({
  targetRuntimeId: Schema.optional(Schema.String),
  overviewSections: sharedOverviewSectionsSchema,
})
type Session = {
  name: string
  runtimeId: string
  error: string | null
  organizationError?: string
  pinnedTabsError?: string
  browserProfilesError?: string
  overviewSectionsError?: string
  connected: boolean
  lastSuccess: string | null
  connection: ReturnType<typeof startReplication<ScopedSettingsValue>>
}
type Peer = { id: string; name: string; connection: RuntimeConnection }

/** Dovo adapter: credentials and domain records stay outside the generic replication engine. */
export class SharedStateReplication {
  private readonly ready: Promise<DurableState<ScopedSettingsValue>>
  private sessions = new Map<string, Session>()
  private timer?: ReturnType<typeof setInterval>
  private refreshing?: Promise<void>
  private stopped = false
  private stopPromise?: Promise<void>
  private revision = 0
  private imported = 0
  private mergedRevision = -1
  private failure: string | null = null

  constructor(
    db: Database.Database,
    private defaults: RuntimeDefaults,
    private runtimeId: string,
    private peers: RetrievalPeers,
    private preferences?: RuntimePreferences,
  ) {
    this.ready = Promise.resolve().then(() =>
      DurableState.open({
        channel,
        replicaId: replicationIdentity(db, runtimeId).source,
        decode: (value) => decode(scopedSettingsValueSchema, value),
        validateVersion: (version) => {
          if (version.deleted)
            throw new StateProtocolError('Shared settings use explicit reset values')
          validateSharedEntry(sharedSettingsVersionEntry(version))
        },
        validateState: (latest) => {
          decode(sharedSettingsSchema, sharedSettingsFromVersions(latest))
        },
        storage: sharedStateJournal(db, runtimeId, replicationIdentity(db, runtimeId).source),
      }),
    )
    // start() observes and reports the initialization error through runtime startup.
    void this.ready.catch(() => {
      this.failure =
        'Shared state replication is unavailable. Stored records were preserved for recovery.'
    })
  }

  private async capture(state: DurableState<ScopedSettingsValue>) {
    // History can hold more versions than one settings list accepts. Import it in pages and
    // advance the cursor only after each page commits, so a failure resumes at that page.
    for (;;) {
      const page = this.defaults.sharedVersions(this.imported, HISTORY_PAGE)
      if (!page.length) break
      await state.importVersions(sharedSettingsVersions(page.map(({ entry }) => entry)))
      this.imported = Math.max(this.imported, page.at(-1)!.sequence)
      if (page.length < HISTORY_PAGE) break
    }
    await state.importVersions(
      sharedSettingsVersions(this.defaults.get().scopedSettings?.shared ?? []),
    )
  }
  /** Combine concurrent edits to different items of one category. */
  private async mergeItems(state: DurableState<ScopedSettingsValue>) {
    if (this.mergedRevision === state.dataRevision) return
    for (const version of mergedSettingItems(state.versions())) {
      try {
        validateSharedEntry(sharedSettingsVersionEntry(version))
      } catch (error) {
        // Two valid edits can form an invalid category, for example with equal agent names.
        // The newest edit stays in use, and the other one stays in the settings history.
        if (error instanceof HttpError) continue
        throw error
      }
      await state.importVersions([version])
    }
    this.mergedRevision = state.dataRevision
  }
  private publish(state: DurableState<ScopedSettingsValue>) {
    const shared = sharedSettingsFromVersions(state.latest())
    this.defaults.mergeShared(shared)
    this.revision = state.revision
  }
  available() {
    return this.failure === null
  }
  async start() {
    try {
      await this.initialize()
    } catch (error) {
      this.failure =
        'Shared state replication is unavailable. Stored records were preserved for recovery.'
      throw error
    }
  }
  private async initialize() {
    const state = await this.ready
    await this.capture(state)
    await this.mergeItems(state)
    this.publish(state)
    this.syncLocalBrowserProfiles()
    await this.refresh()
    if (this.stopped || this.timer) return
    this.timer = setInterval(() => {
      void this.refresh().catch((error) =>
        console.error('Shared state replication refresh failed', error),
      )
    }, 5000)
    this.timer.unref()
  }
  refresh() {
    if (this.stopped) return Promise.resolve()
    if (this.refreshing) return this.refreshing
    this.refreshing = this.refreshPeers().finally(() => {
      this.refreshing = undefined
    })
    return this.refreshing
  }
  private async refreshPeers() {
    const state = await this.ready
    // Only a local Studio registration grants always-on peer access. Retrieval-only grants
    // keep their existing scope; a phone can still bridge shared settings using settings/sync.
    const peers = this.peers
      .list(true)
      .filter((peer) => peer.connection.runtimeId !== this.runtimeId)
    const active = new Map(peers.map((peer) => [JSON.stringify([peer.id, peer.connection]), peer]))
    for (const [key, session] of this.sessions) {
      if (active.has(key) && !this.stopped) continue
      this.sessions.delete(key)
      await session.connection.stop()
    }
    if (this.stopped) return
    for (const [key, peer] of active) {
      if (this.sessions.has(key)) continue
      const session: Session = {
        name: peer.name,
        runtimeId: peer.connection.runtimeId ?? peer.id,
        connected: false,
        lastSuccess: null,
        error: null,
        connection: startReplication({
          state,
          peerId: peer.connection.runtimeId,
          beforeExchange: () => this.capture(state),
          afterExchange: async () => {
            await this.mergeItems(state)
            this.publish(state)
            session.connected = true
            session.error = null
            session.lastSuccess = new Date().toISOString()
          },
          exchange: async (request, signal) => {
            // Re-check durable grants before every transfer, including after credential changes.
            if (!this.authorized(peer)) throw new HttpError(403, 'Shared state pairing was removed')
            const client = createRuntimeClient(peer.connection)
            const result = await runClientEffect(
              client.requestEffect(
                '/api/state/exchange',
                {
                  ...request,
                  targetRuntimeId: peer.connection.runtimeId,
                  organizationSync: true,
                  pinnedTabsSync: true,
                  browserProfilesSync: true,
                  overviewSectionsSync: true,
                },
                Schema.Unknown,
                {
                  method: 'POST',
                  timeoutMs: 15000,
                },
              ),
              signal,
            )
            if (!this.authorized(peer)) throw new HttpError(403, 'Shared state pairing was removed')
            const identity = decode(
              Schema.Struct({
                batch: Schema.Struct({ source: Schema.String }),
                organizationRevision: Schema.optional(Schema.String),
                pinnedTabsRevision: Schema.optional(Schema.String),
                browserProfilesRevision: Schema.optional(Schema.String),
                overviewSectionsRevision: Schema.optional(Schema.String),
              }),
              result,
            )
            if (
              peer.connection.runtimeId &&
              !isRuntimeStateSource(identity.batch.source, peer.connection.runtimeId)
            )
              throw new HttpError(
                409,
                'This pairing reached a different runtime. Refresh the saved connection.',
              )
            try {
              const local = this.organizationState()
              if (
                identity.organizationRevision &&
                identity.organizationRevision !== local.revision
              ) {
                const response = await runClientEffect(
                  client.requestEffect(
                    '/api/state/organizations',
                    {
                      targetRuntimeId: peer.connection.runtimeId,
                      organizations: local.organizations,
                    },
                    Schema.Struct({ organizations: sharedOrganizationsSchema }),
                    { method: 'POST', timeoutMs: 15000 },
                  ),
                  signal,
                )
                if (!signal.aborted && this.authorized(peer))
                  this.defaults.mergeOrganizations(response.organizations)
              }
              session.organizationError = undefined
            } catch (cause) {
              session.organizationError = cause instanceof Error ? cause.message : String(cause)
            }
            try {
              const local = this.pinnedTabsState()
              if (identity.pinnedTabsRevision && identity.pinnedTabsRevision !== local.revision) {
                const response = await runClientEffect(
                  client.requestEffect(
                    '/api/state/pinned-tabs',
                    {
                      targetRuntimeId: peer.connection.runtimeId,
                      pinnedTabs: local.pinnedTabs,
                    },
                    Schema.Struct({ pinnedTabs: sharedPinnedTabsSchema }),
                    { method: 'POST', timeoutMs: 15000 },
                  ),
                  signal,
                )
                if (!signal.aborted && this.authorized(peer))
                  this.defaults.mergePinnedTabs(response.pinnedTabs)
              }
              session.pinnedTabsError = undefined
            } catch (cause) {
              session.pinnedTabsError = cause instanceof Error ? cause.message : String(cause)
            }
            try {
              const local = this.browserProfilesState()
              if (
                identity.browserProfilesRevision &&
                identity.browserProfilesRevision !== local.revision
              ) {
                const response = await runClientEffect(
                  client.requestEffect(
                    '/api/state/browser-profiles',
                    {
                      targetRuntimeId: peer.connection.runtimeId,
                      browserProfiles: local.browserProfiles,
                    },
                    Schema.Struct({ browserProfiles: sharedBrowserProfilesSchema }),
                    { method: 'POST', timeoutMs: 15000 },
                  ),
                  signal,
                )
                if (!signal.aborted && this.authorized(peer)) {
                  const merged = this.defaults.mergeBrowserProfiles(response.browserProfiles)
                  this.applyBrowserProfiles(merged)
                }
              }
              session.browserProfilesError = undefined
            } catch (cause) {
              session.browserProfilesError = cause instanceof Error ? cause.message : String(cause)
            }
            try {
              const local = this.overviewSectionsState()
              if (
                identity.overviewSectionsRevision &&
                identity.overviewSectionsRevision !== local.revision
              ) {
                const response = await runClientEffect(
                  client.requestEffect(
                    '/api/state/overview-sections',
                    {
                      targetRuntimeId: peer.connection.runtimeId,
                      overviewSections: local.overviewSections,
                    },
                    Schema.Struct({ overviewSections: sharedOverviewSectionsSchema }),
                    { method: 'POST', timeoutMs: 15000 },
                  ),
                  signal,
                )
                if (!signal.aborted && this.authorized(peer)) {
                  this.defaults.mergeOverviewSections(response.overviewSections)
                }
              }
              session.overviewSectionsError = undefined
            } catch (cause) {
              session.overviewSectionsError = cause instanceof Error ? cause.message : String(cause)
            }
            return result
          },
          onError: (error) => {
            session.connected = false
            session.error = error.message
          },
        }),
      }
      this.sessions.set(key, session)
    }
  }
  private authorized(peer: Peer) {
    return (
      !this.stopped &&
      this.peers
        .list(true)
        .some(
          (current) =>
            current.id === peer.id &&
            JSON.stringify(current.connection) === JSON.stringify(peer.connection),
        )
    )
  }
  async exchange(input: unknown) {
    if (this.failure) throw new HttpError(503, this.failure)
    if (this.stopped) throw new HttpError(503, 'Shared state replication is stopping')
    const target = decode(
      Schema.Struct({
        targetRuntimeId: Schema.optional(Schema.String),
        organizationSync: Schema.optional(Schema.Boolean),
        pinnedTabsSync: Schema.optional(Schema.Boolean),
        browserProfilesSync: Schema.optional(Schema.Boolean),
        overviewSectionsSync: Schema.optional(Schema.Boolean),
      }),
      input,
    )
    if (target.targetRuntimeId && target.targetRuntimeId !== this.runtimeId)
      throw new HttpError(409, 'This state exchange targets a different runtime')
    const state = await this.ready
    await this.capture(state)
    const response = await state.exchange(input)
    await this.mergeItems(state)
    this.publish(state)
    return {
      ...response,
      ...(target.organizationSync
        ? { organizationRevision: this.organizationState().revision }
        : {}),
      ...(target.pinnedTabsSync ? { pinnedTabsRevision: this.pinnedTabsState().revision } : {}),
      ...(target.browserProfilesSync
        ? { browserProfilesRevision: this.browserProfilesState().revision }
        : {}),
      ...(target.overviewSectionsSync
        ? { overviewSectionsRevision: this.overviewSectionsState().revision }
        : {}),
    }
  }
  private organizationState() {
    const organizations = this.defaults.get().sharedOrganizations ?? emptySharedOrganizations()
    const revision = createHash('sha256').update(JSON.stringify(organizations)).digest('hex')
    return { organizations, revision }
  }
  private pinnedTabsState() {
    const pinnedTabs = this.defaults.get().sharedPinnedTabs ?? emptySharedPinnedTabs()
    const revision = createHash('sha256').update(JSON.stringify(pinnedTabs)).digest('hex')
    return { pinnedTabs, revision }
  }
  private browserProfilesState() {
    const browserProfiles =
      this.defaults.get().sharedBrowserProfiles ?? emptySharedBrowserProfiles()
    const revision = createHash('sha256').update(JSON.stringify(browserProfiles)).digest('hex')
    return { browserProfiles, revision }
  }
  private overviewSectionsState() {
    const overviewSections =
      this.defaults.get().sharedOverviewSections ?? emptySharedOverviewSections()
    const revision = createHash('sha256').update(JSON.stringify(overviewSections)).digest('hex')
    return { overviewSections, revision }
  }
  private applyBrowserProfiles(shared: SharedBrowserProfiles) {
    if (!this.preferences || !shared.entries.length) return
    const current = this.preferences.get().browserProfiles
    const projected = projectSharedBrowserProfiles(current, shared)
    if (JSON.stringify(projected) !== JSON.stringify(current)) {
      this.preferences.save({ browserProfiles: projected })
    }
  }
  private syncLocalBrowserProfiles() {
    if (!this.preferences) return
    const current = this.preferences.get().browserProfiles
    const stored = this.defaults.get().sharedBrowserProfiles ?? emptySharedBrowserProfiles()
    const diff = diffBrowserProfilesToShared({
      before: null,
      after: current,
      shared: stored,
      now: Date.now(),
      createChangeId: randomUUID,
    })
    const merged = diff.changed ? this.defaults.mergeBrowserProfiles(diff.shared) : stored
    this.applyBrowserProfiles(merged)
  }
  exchangeOrganizations(raw: unknown) {
    const input = decode(organizationExchangeSchema, raw)
    if (input.targetRuntimeId && input.targetRuntimeId !== this.runtimeId)
      throw new HttpError(409, 'This state exchange targets a different runtime')
    return { organizations: this.defaults.mergeOrganizations(input.organizations) }
  }
  exchangePinnedTabs(raw: unknown) {
    const input = decode(pinnedTabsExchangeSchema, raw)
    if (input.targetRuntimeId && input.targetRuntimeId !== this.runtimeId)
      throw new HttpError(409, 'This state exchange targets a different runtime')
    return { pinnedTabs: this.defaults.mergePinnedTabs(input.pinnedTabs) }
  }
  exchangeBrowserProfiles(raw: unknown) {
    const input = decode(browserProfilesExchangeSchema, raw)
    if (input.targetRuntimeId && input.targetRuntimeId !== this.runtimeId)
      throw new HttpError(409, 'This state exchange targets a different runtime')
    const merged = this.defaults.mergeBrowserProfiles(input.browserProfiles)
    this.applyBrowserProfiles(merged)
    return { browserProfiles: merged }
  }
  exchangeOverviewSections(raw: unknown) {
    const input = decode(overviewSectionsExchangeSchema, raw)
    if (input.targetRuntimeId && input.targetRuntimeId !== this.runtimeId)
      throw new HttpError(409, 'This state exchange targets a different runtime')
    return { overviewSections: this.defaults.mergeOverviewSections(input.overviewSections) }
  }
  async history(key: string) {
    if (this.failure) throw new HttpError(503, this.failure)
    const state = await this.ready
    await this.capture(state)
    return this.settingsHistory(state, key)
  }
  private settingsHistory(state: DurableState<ScopedSettingsValue>, key: string) {
    const groups = new Map<string, SharedSettingsEntry[]>()
    for (const version of state.versions().sort(compareVersions)) {
      const entry = sharedSettingsVersionEntry(version)
      if (entry.key !== key) continue
      const id = JSON.stringify([entry.updatedAt, entry.changeId])
      groups.set(id, [...(groups.get(id) ?? []), entry])
    }
    let current: SharedSettingsEntry[] = []
    return [...groups.values()]
      .map((entries) => {
        current = mergeSharedSettings(current, entries)
        const entry = current[0]!
        return {
          key,
          updatedAt: entry.updatedAt,
          changeId: entry.changeId,
          deleted: false as const,
          value: entry.value,
        }
      })
      .reverse()
  }
  async restore(key: string, updatedAt: number, changeId: string) {
    if (this.failure) throw new HttpError(503, this.failure)
    const state = await this.ready
    await this.capture(state)
    const version = this.settingsHistory(state, key).find(
      (entry) => entry.updatedAt === updatedAt && entry.changeId === changeId,
    )
    if (!version) throw new HttpError(404, 'Shared state version not found')
    const restoredAt = nextRevision(state.latest(), Date.now())
    const revision = { updatedAt: restoredAt, changeId: `${state.replicaId}:${restoredAt}` }
    const entry = updateSharedSettingsEntry(
      key,
      sharedSettingsFromVersions(state.latest()).find((entry) => entry.key === key),
      version.value,
      revision,
    )
    await state.importVersions(sharedSettingsVersions([entry]))
    const restored = { key, ...revision, deleted: false as const, value: version.value }
    this.publish(state)
    return restored
  }
  status() {
    return {
      channel,
      error: this.failure,
      revision: this.revision,
      peers: [...this.sessions.values()].map((session) => ({
        runtimeId: session.runtimeId,
        name: session.name,
        connected: session.connected,
        error:
          session.error ??
          session.organizationError ??
          session.pinnedTabsError ??
          session.browserProfilesError ??
          session.overviewSectionsError ??
          null,
        lastSuccess: session.lastSuccess,
      })),
    }
  }
  stop() {
    if (this.stopPromise) return this.stopPromise
    this.stopped = true
    clearInterval(this.timer)
    this.stopPromise = (async () => {
      await this.refreshing
      await Promise.all([...this.sessions.values()].map((session) => session.connection.stop()))
      this.sessions.clear()
      await this.ready.then(
        (state) => state.close(),
        () => undefined,
      )
    })()
    return this.stopPromise
  }
}
