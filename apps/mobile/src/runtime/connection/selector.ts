import { createElement, useRef, type ReactNode } from 'react'
import type { RuntimeOverview } from '@dovo/protocol'
import type { Runtime } from './context'
import type * as ProviderModule from './provider'

type RuntimeProviderLike = Partial<typeof ProviderModule> & {
  useRuntime: typeof ProviderModule.useRuntime
}

function optionalExport<K extends keyof RuntimeProviderLike>(
  mod: RuntimeProviderLike,
  key: K,
): RuntimeProviderLike[K] | undefined {
  return key in mod ? mod[key] : undefined
}

export function sameRuntimeSlice<T extends Record<string, unknown>>(a: T, b: T): boolean {
  if (a === b) return true
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  return (
    aKeys.length === bKeys.length &&
    bKeys.every((key) => Object.prototype.hasOwnProperty.call(a, key) && Object.is(a[key], b[key]))
  )
}

export function sameArrayBy<T>(
  a: readonly T[],
  b: readonly T[],
  same: (left: T, right: T) => boolean,
): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!same(a[i]!, b[i]!)) return false
  return true
}

/** Compare overview fields relevant to Pull Requests without subscribing to task streaming. */
export function samePullsOverview(a: RuntimeOverview, b: RuntimeOverview): boolean {
  if (a === b) return true
  return (
    a.profile === b.profile &&
    a.connected === b.connected &&
    a.error === b.error &&
    a.unauthorized === b.unauthorized &&
    a.pulls === b.pulls &&
    a.snapshot?.runtimeId === b.snapshot?.runtimeId &&
    a.snapshot?.workspace.repositories === b.snapshot?.workspace.repositories &&
    a.snapshot?.pullFileLoadingSupported === b.snapshot?.pullFileLoadingSupported &&
    a.snapshot?.githubPullRevisionComparisonSupported ===
      b.snapshot?.githubPullRevisionComparisonSupported &&
    a.snapshot?.githubPullArtifactsSupported === b.snapshot?.githubPullArtifactsSupported &&
    a.snapshot?.githubPipelineComparisonSupported === b.snapshot?.githubPipelineComparisonSupported
  )
}

/** Compare overview fields relevant to Issues/Pipelines without subscribing to task streaming. */
export function sameWorkOverview(a: RuntimeOverview, b: RuntimeOverview): boolean {
  if (a === b) return true
  return (
    a.profile === b.profile &&
    a.connected === b.connected &&
    a.error === b.error &&
    a.unauthorized === b.unauthorized &&
    a.snapshot?.runtimeId === b.snapshot?.runtimeId &&
    a.snapshot?.workspace.repositories === b.snapshot?.workspace.repositories &&
    a.snapshot?.workspace.jiraSources === b.snapshot?.workspace.jiraSources &&
    a.snapshot?.linearIssuesSupported === b.snapshot?.linearIssuesSupported &&
    a.snapshot?.linearConnections === b.snapshot?.linearConnections &&
    a.snapshot?.linearKeySource === b.snapshot?.linearKeySource
  )
}

/** Compare overview fields relevant to Browser metadata/capabilities without task streaming. */
export function sameBrowserOverview(a: RuntimeOverview, b: RuntimeOverview): boolean {
  if (a === b) return true
  return (
    a.profile === b.profile &&
    a.connected === b.connected &&
    a.error === b.error &&
    a.unauthorized === b.unauthorized &&
    a.snapshot?.runtimeId === b.snapshot?.runtimeId &&
    a.snapshot?.workspace.repositories === b.snapshot?.workspace.repositories &&
    a.snapshot?.browserTransferSupported === b.snapshot?.browserTransferSupported &&
    a.snapshot?.browserBookmarkSyncSupported === b.snapshot?.browserBookmarkSyncSupported &&
    a.snapshot?.browserPinnedTabsSyncSupported === b.snapshot?.browserPinnedTabsSyncSupported &&
    a.snapshot?.sharedPinnedTabsSupported === b.snapshot?.sharedPinnedTabsSupported &&
    a.snapshot?.sharedBrowserProfilesSupported === b.snapshot?.sharedBrowserProfilesSupported &&
    a.snapshot?.deviceSyncKeySupported === b.snapshot?.deviceSyncKeySupported
  )
}

/** Compare overview fields relevant to standalone Terminals without task streaming. */
export function sameTerminalOverview(a: RuntimeOverview, b: RuntimeOverview): boolean {
  if (a === b) return true
  return (
    a.profile === b.profile &&
    a.connected === b.connected &&
    a.error === b.error &&
    a.unauthorized === b.unauthorized &&
    a.snapshot?.runtimeHost === b.snapshot?.runtimeHost &&
    a.snapshot?.terminals === b.snapshot?.terminals &&
    a.snapshot?.workspace.repositories === b.snapshot?.workspace.repositories
  )
}

function sameSelectedValue<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true
  if (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    !Array.isArray(a) &&
    !Array.isArray(b) &&
    Object.getPrototypeOf(a) === Object.prototype &&
    Object.getPrototypeOf(b) === Object.prototype
  ) {
    return sameRuntimeSlice(a as Record<string, unknown>, b as Record<string, unknown>)
  }
  return false
}

/** Uses fine-grained `useRuntimeSelector` in production and falls back cleanly for test stubs. */
export function useSelectedRuntime<T>(
  mod: RuntimeProviderLike,
  select: (runtime: Runtime) => T,
  equals: (a: T, b: T) => boolean = sameSelectedValue,
): T {
  const selector = optionalExport(mod, 'useRuntimeSelector')
  if (typeof selector === 'function') return selector(select, equals)
  return select(mod.useRuntime())
}

/** Read the latest Runtime inside handlers/effects without subscribing to snapshot updates. */
export function useRuntimeLiveRef(mod: RuntimeProviderLike): { readonly current: Runtime } {
  const refHook = optionalExport(mod, 'useRuntimeRef')
  if (typeof refHook === 'function') return refHook()
  const fallback = mod.useRuntime()
  const ref = useRef(fallback)
  ref.current = fallback
  return ref
}

/**
 * Provides both broad RuntimeContext and fine-grained RuntimeStateContext so nested wrappers
 * (like TemporaryTaskRuntime) also override useRuntimeSelector/useRuntimeRef, while still
 * falling back cleanly to RuntimeContext.Provider in minimal test stubs.
 */
export function RuntimeValueScope({
  mod,
  value,
  children,
}: {
  mod: RuntimeProviderLike
  value: Runtime
  children: ReactNode
}) {
  const Provider = optionalExport(mod, 'RuntimeValueProvider')
  if (typeof Provider === 'function') return createElement(Provider, { value, children })
  const Context = optionalExport(mod, 'RuntimeContext')
  if (Context) return createElement(Context.Provider, { value }, children)
  return children
}
