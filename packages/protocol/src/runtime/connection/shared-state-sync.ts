import { sharedSettingsIssue } from './shared-settings-policy.js'
import {
  sharedSettingsVersions,
  sharedSettingsFromVersions,
  sharedSettingsVersionEntry,
} from './shared-state-values.js'
import {
  DurableState,
  startPolling,
  startReplication,
  type StateStorage,
} from '@dovo/durable-connections'
import { Effect, Result, Schema } from 'effect'
import { decode } from '../../shared/schema.js'
import { isRuntimeStateSource } from './replication-identity.js'
import {
  sharedSettingsSchema,
  scopedSettingsValueSchema,
  type ScopedSettingsValue,
  type SharedSettingsEntry,
} from '../../workspace.js'
import type { RuntimeOverview } from './runtime-fleet.js'
import type { RuntimeProfile } from './runtime-fleet.js'
import {
  emptySharedOrganizations,
  mergeSharedOrganizations,
  pendingSharedOrganizations,
  sharedOrganizationsSchema,
  type SharedOrganizations,
} from './shared-organizations.js'
import {
  emptySharedPinnedTabs,
  mergeSharedPinnedTabs,
  pendingSharedPinnedTabs,
  sharedPinnedTabsSchema,
  type SharedPinnedTabs,
} from './shared-pinned-tabs.js'
import {
  emptySharedBrowserProfiles,
  mergeSharedBrowserProfiles,
  pendingSharedBrowserProfiles,
  sharedBrowserProfilesSchema,
  type SharedBrowserProfiles,
} from './shared-browser-profiles.js'
import {
  emptySharedOverviewSections,
  mergeSharedOverviewSections,
  pendingSharedOverviewSections,
  sharedOverviewSectionsSchema,
  type SharedOverviewSections,
} from './shared-overview-sections.js'
import {
  mergeSharedSettings,
  pendingSharedSettings,
  sharedSettingsSyncSchema,
  projectOrganizationCategories,
} from './scoped-settings.js'

type Target = Pick<RuntimeOverview, 'profile' | 'connected' | 'snapshot'>
type Worker = { stop(): Promise<void>; retry(): void }
type Session = {
  target: Target
  known: SharedSettingsEntry[]
  error: string
  organizationError?: string
  pinnedTabsError?: string
  browserProfilesError?: string
  overviewSectionsError?: string
  fingerprint: string
  organizationExchange?: string
  pinnedTabsExchange?: string
  browserProfilesExchange?: string
  overviewSectionsExchange?: string
  /** Remote settings revision applied from the legacy endpoint. */
  received?: string
  worker?: Worker
}
export interface SharedStateSyncOptions {
  storage: StateStorage
  createReplicaId(): string
  readShared(): readonly SharedSettingsEntry[]
  publish(shared: SharedSettingsEntry[]): void
  readOrganizations?(): SharedOrganizations
  publishOrganizations?(organizations: SharedOrganizations): void
  readPinnedTabs?(): SharedPinnedTabs
  publishPinnedTabs?(pinnedTabs: SharedPinnedTabs): void
  readBrowserProfiles?(): SharedBrowserProfiles
  publishBrowserProfiles?(profiles: SharedBrowserProfiles): void
  readOverviewSections?(): SharedOverviewSections
  publishOverviewSections?(sections: SharedOverviewSections): void
  request(
    profile: RuntimeProfile,
    path: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<unknown>
  refreshed?(profile: RuntimeProfile): Promise<void>
  error(message: string): void
  intervalMs?: number | null
}
const key = (target: Target) =>
  JSON.stringify([
    target.profile.id,
    target.profile.connection,
    target.snapshot?.runtimeId,
    target.snapshot?.stateReplicationVersion ?? 0,
  ])
// Older runtimes have no durable exchange. Their snapshot settings are the only revision signal.
const remoteRevision = (target: Target) =>
  JSON.stringify(target.snapshot?.defaults?.scopedSettings?.shared ?? [])
const sharedValue = (state: DurableState<ScopedSettingsValue>) =>
  sharedSettingsFromVersions(state.latest())
const organizationSnapshot = (target: Target) =>
  target.snapshot?.defaults?.sharedOrganizations ?? emptySharedOrganizations()
const organizationExchangeKey = (target: Target, local: SharedOrganizations) =>
  JSON.stringify([
    target.profile.connection.runtimeId ?? target.snapshot?.runtimeId,
    organizationSnapshot(target),
    local,
  ])
const pinnedTabsSnapshot = (target: Target) =>
  target.snapshot?.defaults?.sharedPinnedTabs ?? emptySharedPinnedTabs()
const pinnedTabsExchangeKey = (target: Target, local: SharedPinnedTabs) =>
  JSON.stringify([
    target.profile.connection.runtimeId ?? target.snapshot?.runtimeId,
    pinnedTabsSnapshot(target),
    local,
  ])
const browserProfilesSnapshot = (target: Target) =>
  target.snapshot?.defaults?.sharedBrowserProfiles ?? emptySharedBrowserProfiles()
const browserProfilesExchangeKey = (target: Target, local: SharedBrowserProfiles) =>
  JSON.stringify([
    target.profile.connection.runtimeId ?? target.snapshot?.runtimeId,
    browserProfilesSnapshot(target),
    local,
  ])
const overviewSectionsSnapshot = (target: Target) =>
  target.snapshot?.defaults?.sharedOverviewSections ?? emptySharedOverviewSections()
const overviewSectionsExchangeKey = (target: Target, local: SharedOverviewSections) =>
  JSON.stringify([
    target.profile.connection.runtimeId ?? target.snapshot?.runtimeId,
    overviewSectionsSnapshot(target),
    local,
  ])

/** One durable app replica shared by all paired-runtime sessions. React and native I/O stay
 * in adapters. Snapshot imports migrate existing preferences without inventing new revisions. */
export class SharedStateSynchronization {
  private opening?: Promise<DurableState<ScopedSettingsValue>>
  private targets = new Map<string, Target>()
  private sessions = new Map<string, Session>()
  private maintenance?: ReturnType<typeof startPolling<Error>>
  private active = false
  private disposed = false
  private fatal = ''
  private stopPromise?: Promise<void>
  private draining = Promise.resolve()
  private generation = 0
  private fingerprint = ''

  constructor(private options: SharedStateSyncOptions) {}
  private open() {
    return (this.opening ??= DurableState.openPersisted({
      channel: 'shared-settings:v1',
      storage: this.options.storage,
      createReplicaId: () => this.options.createReplicaId(),
      forkOnDivergence: true,
      decode: (value) => decode(scopedSettingsValueSchema, value),
      validateVersion: (entry) => {
        if (
          entry.deleted ||
          (sharedSettingsVersionEntry(entry).key !== 'global' &&
            !/^project:[^/\s]+\/[^\r\n]+$/.test(sharedSettingsVersionEntry(entry).key))
        )
          throw new Error('Invalid shared settings state')
        const value = sharedSettingsVersionEntry(entry)
        decode(sharedSettingsSchema, [value])
        const issue = sharedSettingsIssue(value.value)
        if (issue) throw new Error(issue)
      },
      validateState: (latest) => {
        decode(sharedSettingsSchema, sharedSettingsFromVersions(latest))
      },
    }).catch((error: unknown) => {
      this.opening = undefined
      throw error
    }))
  }
  update(targets: readonly Target[], active: boolean) {
    if (this.disposed) return
    const fingerprint = JSON.stringify([
      active,
      this.options.readShared(),
      this.options.readOrganizations?.(),
      this.options.readPinnedTabs?.(),
      this.options.readBrowserProfiles?.(),
      this.options.readOverviewSections?.(),
      targets
        .map((target) =>
          JSON.stringify([
            key(target),
            target.connected,
            target.snapshot?.runtimeId,
            target.snapshot?.settingsScopesSupported,
            target.snapshot?.sharedOrganizationsSupported,
            target.snapshot?.defaults?.sharedOrganizations,
            target.snapshot?.sharedPinnedTabsSupported,
            target.snapshot?.defaults?.sharedPinnedTabs,
            target.snapshot?.sharedBrowserProfilesSupported,
            target.snapshot?.defaults?.sharedBrowserProfiles,
            target.snapshot?.sharedOverviewSectionsSupported,
            target.snapshot?.defaults?.sharedOverviewSections,
            target.snapshot?.defaults?.scopedSettings?.shared ?? [],
          ]),
        )
        .sort(),
    ])
    if (fingerprint === this.fingerprint) return
    this.fingerprint = fingerprint
    this.generation++
    this.targets = new Map(targets.map((target) => [key(target), target]))
    this.active = active
    for (const [id, session] of this.sessions) {
      const target = this.targets.get(id)
      if (target) session.target = target
    }
    if (!active) {
      const maintenance = this.maintenance
      this.maintenance = undefined
      const sessions = [...this.sessions.values()]
      this.sessions.clear()
      this.draining = Promise.all([
        this.draining,
        maintenance?.stop(),
        ...sessions.map((session) => session.worker?.stop()),
      ]).then(() => undefined)
      this.report()
      return
    }
    if (!this.maintenance)
      this.maintenance = startPolling(
        Effect.tryPromise({
          try: () => this.reconcile(),
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        }),
        {
          interval: this.options.intervalMs ?? 30000,
          backoff: 120000,
          onError: (error) => {
            this.fatal = error.message
            this.report()
          },
        },
      )
    this.maintenance.refresh()
  }
  private async reconcile() {
    const generation = this.generation
    const current = () => generation === this.generation && this.active && !this.disposed
    await this.draining
    if (!current()) return
    const state = await this.open()
    if (!current()) return
    await state.refresh()
    if (!current()) return
    // Snapshots are decoded presentation values. Older clients can omit fields, so
    // only the raw exchange may supply another replica's immutable versions.
    await state.importVersions(sharedSettingsVersions(this.options.readShared()))
    if (!current()) return
    this.publish(state)
    this.fatal = ''
    for (const [id, session] of this.sessions) {
      const target = this.targets.get(id)
      if (target?.connected && target.snapshot?.settingsScopesSupported) continue
      this.sessions.delete(id)
      await session.worker?.stop()
      if (!current()) return
    }
    for (const [id, target] of this.targets) {
      if (!current()) return
      if (!target.connected || !target.snapshot?.settingsScopesSupported) continue
      const previous = this.sessions.get(id)
      if (previous) {
        const known = mergeSharedSettings(
          previous.known,
          target.snapshot.defaults?.scopedSettings?.shared ?? [],
        )
        const changed = JSON.stringify(known) !== JSON.stringify(previous.known)
        previous.known = known
        if (
          changed ||
          (target.snapshot.sharedOrganizationsSupported &&
            this.options.readOrganizations &&
            previous.organizationExchange !==
              organizationExchangeKey(target, this.options.readOrganizations())) ||
          (target.snapshot.sharedPinnedTabsSupported &&
            this.options.readPinnedTabs &&
            previous.pinnedTabsExchange !==
              pinnedTabsExchangeKey(target, this.options.readPinnedTabs())) ||
          (target.snapshot.sharedBrowserProfilesSupported &&
            this.options.readBrowserProfiles &&
            previous.browserProfilesExchange !==
              browserProfilesExchangeKey(target, this.options.readBrowserProfiles())) ||
          (target.snapshot.sharedOverviewSectionsSupported &&
            this.options.readOverviewSections &&
            previous.overviewSectionsExchange !==
              overviewSectionsExchangeKey(target, this.options.readOverviewSections())) ||
          (previous.received !== undefined && previous.received !== remoteRevision(target))
        )
          previous.worker?.retry()
        continue
      }
      const session: Session = {
        target,
        error: '',
        known: target.snapshot.defaults?.scopedSettings?.shared ?? [],
        // The runtime already shows these settings, so the first exchange needs no refresh.
        fingerprint: target.snapshot.stateReplicationVersion === 1 ? remoteRevision(target) : '',
      }
      this.sessions.set(id, session)
      const valid = () =>
        this.active &&
        !this.disposed &&
        this.sessions.get(id) === session &&
        this.targets.has(id) &&
        this.targets.get(id)?.connected === true
      const publish = async () => {
        if (!valid()) return
        this.publish(state)
        const fingerprint = JSON.stringify(sharedValue(state))
        if (fingerprint !== session.fingerprint) {
          await this.options.refreshed?.(session.target.profile)
          if (!valid()) return
          session.fingerprint = fingerprint
        }
        session.error = ''
        this.report()
      }
      const failure = (error: Error) => {
        if (valid()) {
          session.error = `${session.target.profile.name}: ${error.message}`
          this.report()
        }
      }
      const prepare = async () => {
        if (!valid()) throw new Error('Shared state connection changed')
        await state.importVersions(sharedSettingsVersions(this.options.readShared()))
        if (!valid()) throw new Error('Shared state connection changed')
      }
      const syncOrganizations = async (signal: AbortSignal) => {
        const { readOrganizations, publishOrganizations } = this.options
        const { profile, snapshot } = session.target
        if (!readOrganizations || !publishOrganizations || !snapshot?.sharedOrganizationsSupported)
          return
        const remote = organizationSnapshot(session.target)
        const local = readOrganizations()
        let merged = mergeSharedOrganizations(local, remote)
        const expected = profile.connection.runtimeId ?? snapshot.runtimeId
        if (organizationExchangeKey(session.target, local) === session.organizationExchange) return
        const send = pendingSharedOrganizations(merged, remote)
        if (send) {
          const result = await this.options.request(
            profile,
            '/api/state/organizations',
            {
              targetRuntimeId: expected,
              organizations: send,
            },
            signal,
          )
          if (signal.aborted || !valid()) return
          const received = decode(
            Schema.Struct({ organizations: sharedOrganizationsSchema }),
            result,
          )
          merged = mergeSharedOrganizations(readOrganizations(), received.organizations)
        }
        session.organizationExchange = JSON.stringify([expected, remote, merged])
        if (JSON.stringify(merged) !== JSON.stringify(readOrganizations()))
          publishOrganizations(merged)
        if (send && valid()) await this.options.refreshed?.(profile)
      }
      const exchangeOrganizations = async (signal: AbortSignal) => {
        try {
          await syncOrganizations(signal)
          session.organizationError = ''
        } catch (cause) {
          if (signal.aborted || !valid()) return
          const message = cause instanceof Error ? cause.message : String(cause)
          session.organizationError = `${session.target.profile.name}: ${message}`
        }
      }
      const syncPinnedTabs = async (signal: AbortSignal) => {
        const { profile, snapshot } = session.target
        if (
          !this.options.readPinnedTabs ||
          !this.options.publishPinnedTabs ||
          !snapshot?.sharedPinnedTabsSupported
        )
          return
        const remote = pinnedTabsSnapshot(session.target)
        const local = this.options.readPinnedTabs()
        let merged = mergeSharedPinnedTabs(local, remote)
        const expected = profile.connection.runtimeId ?? snapshot.runtimeId
        if (pinnedTabsExchangeKey(session.target, local) === session.pinnedTabsExchange) return
        const send = pendingSharedPinnedTabs(merged, remote)
        if (send) {
          const result = await this.options.request(
            profile,
            '/api/state/pinned-tabs',
            {
              targetRuntimeId: expected,
              pinnedTabs: send,
            },
            signal,
          )
          if (signal.aborted || !valid()) return
          const received = decode(Schema.Struct({ pinnedTabs: sharedPinnedTabsSchema }), result)
          merged = mergeSharedPinnedTabs(this.options.readPinnedTabs(), received.pinnedTabs)
        }
        session.pinnedTabsExchange = JSON.stringify([expected, remote, merged])
        if (JSON.stringify(merged) !== JSON.stringify(this.options.readPinnedTabs()))
          this.options.publishPinnedTabs(merged)
        if (send && valid()) await this.options.refreshed?.(profile)
      }
      const exchangePinnedTabs = async (signal: AbortSignal) => {
        try {
          await syncPinnedTabs(signal)
          session.pinnedTabsError = ''
        } catch (cause) {
          if (signal.aborted || !valid()) return
          const message = cause instanceof Error ? cause.message : String(cause)
          session.pinnedTabsError = `${session.target.profile.name}: ${message}`
        }
      }
      const syncBrowserProfiles = async (signal: AbortSignal) => {
        const { profile, snapshot } = session.target
        if (
          !this.options.readBrowserProfiles ||
          !this.options.publishBrowserProfiles ||
          !snapshot?.sharedBrowserProfilesSupported
        )
          return
        const remote = browserProfilesSnapshot(session.target)
        const local = this.options.readBrowserProfiles()
        let merged = mergeSharedBrowserProfiles(local, remote)
        const expected = profile.connection.runtimeId ?? snapshot.runtimeId
        if (browserProfilesExchangeKey(session.target, local) === session.browserProfilesExchange)
          return
        const send = pendingSharedBrowserProfiles(merged, remote)
        if (send) {
          const result = await this.options.request(
            profile,
            '/api/state/browser-profiles',
            {
              targetRuntimeId: expected,
              browserProfiles: send,
            },
            signal,
          )
          if (signal.aborted || !valid()) return
          const received = decode(
            Schema.Struct({ browserProfiles: sharedBrowserProfilesSchema }),
            result,
          )
          merged = mergeSharedBrowserProfiles(
            this.options.readBrowserProfiles(),
            received.browserProfiles,
          )
        }
        session.browserProfilesExchange = JSON.stringify([expected, remote, merged])
        if (JSON.stringify(merged) !== JSON.stringify(this.options.readBrowserProfiles()))
          this.options.publishBrowserProfiles(merged)
        if (send && valid()) await this.options.refreshed?.(profile)
      }
      const exchangeBrowserProfiles = async (signal: AbortSignal) => {
        try {
          await syncBrowserProfiles(signal)
          session.browserProfilesError = ''
        } catch (cause) {
          if (signal.aborted || !valid()) return
          const message = cause instanceof Error ? cause.message : String(cause)
          session.browserProfilesError = `${session.target.profile.name}: ${message}`
        }
      }
      const syncOverviewSections = async (signal: AbortSignal) => {
        const { profile, snapshot } = session.target
        if (
          !this.options.readOverviewSections ||
          !this.options.publishOverviewSections ||
          !snapshot?.sharedOverviewSectionsSupported
        )
          return
        const remote = overviewSectionsSnapshot(session.target)
        const local = this.options.readOverviewSections()
        let merged = mergeSharedOverviewSections(local, remote)
        const expected = profile.connection.runtimeId ?? snapshot.runtimeId
        if (overviewSectionsExchangeKey(session.target, local) === session.overviewSectionsExchange)
          return
        const send = pendingSharedOverviewSections(merged, remote)
        if (send) {
          const result = await this.options.request(
            profile,
            '/api/state/overview-sections',
            {
              targetRuntimeId: expected,
              overviewSections: send,
            },
            signal,
          )
          if (signal.aborted || !valid()) return
          const received = decode(
            Schema.Struct({ overviewSections: sharedOverviewSectionsSchema }),
            result,
          )
          merged = mergeSharedOverviewSections(
            this.options.readOverviewSections(),
            received.overviewSections,
          )
        }
        session.overviewSectionsExchange = JSON.stringify([expected, remote, merged])
        if (JSON.stringify(merged) !== JSON.stringify(this.options.readOverviewSections()))
          this.options.publishOverviewSections(merged)
        if (send && valid()) await this.options.refreshed?.(profile)
      }
      const exchangeOverviewSections = async (signal: AbortSignal) => {
        try {
          await syncOverviewSections(signal)
          session.overviewSectionsError = ''
        } catch (cause) {
          if (signal.aborted || !valid()) return
          const message = cause instanceof Error ? cause.message : String(cause)
          session.overviewSectionsError = `${session.target.profile.name}: ${message}`
        }
      }
      if (target.snapshot.stateReplicationVersion === 1) {
        const worker = startReplication({
          state,
          peerId: target.profile.connection.runtimeId ?? target.snapshot?.runtimeId,
          intervalMs: this.options.intervalMs,
          references: target.snapshot.stateReferencesSupported === true,
          beforeExchange: prepare,
          afterExchange: publish,
          onError: failure,
          exchange: async (request, signal) => {
            if (!valid()) throw new Error('Shared state connection changed')
            const expected =
              session.target.profile.connection.runtimeId ?? session.target.snapshot?.runtimeId
            const result = await this.options.request(
              session.target.profile,
              '/api/state/exchange',
              { ...request, targetRuntimeId: expected },
              signal,
            )
            if (!valid()) throw new Error('Shared state connection changed')
            const response = decode(
              Schema.Struct({ batch: Schema.Struct({ source: Schema.String }) }),
              result,
            )
            if (expected && !isRuntimeStateSource(response.batch.source, expected))
              throw new Error('Shared state reached a different runtime')
            await exchangeOrganizations(signal)
            await exchangePinnedTabs(signal)
            await exchangeBrowserProfiles(signal)
            await exchangeOverviewSections(signal)
            return result
          },
        })
        session.worker = { stop: () => worker.stop(), retry: () => worker.restart() }
      } else {
        // Compatibility is an explicit legacy endpoint, never a simulated durable receipt.
        const worker = startPolling(
          Effect.tryPromise({
            try: async (signal) => {
              await state.refresh()
              await prepare()
              await exchangeOrganizations(signal)
              await exchangePinnedTabs(signal)
              await exchangeBrowserProfiles(signal)
              await exchangeOverviewSections(signal)
              const remote = remoteRevision(session.target)
              const pending = pendingSharedSettings(
                sharedValue(state),
                session.known,
                session.target.snapshot?.projectOrganizationSupported
                  ? []
                  : projectOrganizationCategories,
              )
              if (!pending.length && session.received === remote) {
                if (valid()) {
                  session.error = ''
                  this.report()
                }
                return
              }
              const raw = await this.options.request(
                session.target.profile,
                '/api/agents/settings/sync',
                { shared: pending },
                signal,
              )
              if (signal.aborted || !valid()) return
              const result = Schema.decodeUnknownResult(sharedSettingsSyncSchema, {
                onExcessProperty: 'error',
              })(raw)
              if (Result.isFailure(result))
                throw new Error(
                  'Shared settings require a compatible app version; saved data was kept',
                )
              await state.importVersions(sharedSettingsVersions(result.success.shared))
              session.known = mergeSharedSettings(session.known, result.success.shared)
              await publish()
              // A failed or superseded apply leaves the revision unreceived, so the next poll fetches.
              if (valid()) session.received = remote
            },
            catch: (error) => (error instanceof Error ? error : new Error(String(error))),
          }),
          { interval: this.options.intervalMs ?? 30000, backoff: 120000, onError: failure },
        )
        const unsubscribe = state.subscribe(worker.refresh)
        session.worker = {
          stop: async () => {
            unsubscribe()
            await worker.stop()
          },
          retry: worker.refresh,
        }
      }
    }
    this.report()
  }
  private publish(state: DurableState<ScopedSettingsValue>) {
    const shared = sharedValue(state)
    if (JSON.stringify(shared) !== JSON.stringify(this.options.readShared()))
      this.options.publish(shared)
  }
  private report() {
    if (!this.disposed)
      this.options.error(
        this.fatal ||
          [...this.sessions.values()]
            .map(
              (session) =>
                session.error ||
                session.organizationError ||
                session.pinnedTabsError ||
                session.browserProfilesError ||
                session.overviewSectionsError,
            )
            .filter(Boolean)
            .join('\n'),
      )
  }
  retry() {
    this.maintenance?.refresh()
    for (const session of this.sessions.values()) session.worker?.retry()
  }
  stop() {
    if (this.stopPromise) return this.stopPromise
    this.disposed = true
    this.active = false
    this.stopPromise = (async () => {
      await this.maintenance?.stop()
      await this.draining
      await Promise.all(
        [...this.sessions.values()].map(async (session) => {
          await session.worker?.stop()
        }),
      )
      this.sessions.clear()
      await this.opening?.then(
        (state) => state.close(),
        () => undefined,
      )
    })()
    return this.stopPromise
  }
}
