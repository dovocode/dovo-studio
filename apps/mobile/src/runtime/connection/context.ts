import {
  createContext,
  createElement,
  use,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Effect, Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { RegistryContext, useAtomValue } from '@effect/atom-react'
import { sameShallowFields } from '@dovo/client-runtime'
import type {
  PairingProof,
  PeerConfig,
  PeerRelayProvider,
  PendingMessage,
  RuntimeConnection,
  RuntimeOverview,
  RuntimeProfile,
  RuntimeReadCache,
  RuntimeSnapshot,
  RuntimeMutationStatus,
  Task,
  WorkspacePatchResult,
  MutationOutbox,
  Attachment,
} from '@dovo/protocol'
import type { TaskPreview } from '../state/optimistic-tasks'

type Call = <T extends Schema.Codec<unknown, unknown>>(
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean; signal?: AbortSignal },
) => Promise<T['Type']>
type RuntimeRead = <T extends Schema.Codec<unknown, unknown>>(
  profile: RuntimeProfile,
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean },
) => Promise<T['Type']>
type CallEffect = <T extends Schema.Codec<unknown, unknown>>(
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean },
) => Effect.Effect<T['Type'], Error>
type RuntimeReadEffect = <T extends Schema.Codec<unknown, unknown>>(
  profile: RuntimeProfile,
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean },
) => Effect.Effect<T['Type'], Error>

export type Runtime = {
  /** Local draft identity before its first server action. */
  localAttachmentDraft?: (taskId: string) => Task | undefined
  /** True while a temporary draft has not yet been created on the runtime. */
  isTemporaryTask?: (taskId: string) => boolean
  previewTaskEffect: <A extends WorkspacePatchResult, E>(
    profile: RuntimeProfile,
    taskId: string,
    changes: TaskPreview,
    request: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E>

  snapshot: RuntimeSnapshot | null
  connection: RuntimeConnection | null
  profile: RuntimeProfile | null
  profiles: RuntimeProfile[]
  overviews: RuntimeOverview[]
  forgottenComputers?: readonly import('./forgotten-computers').ForgottenComputerRecord[]
  activeId: string | null
  legacyDraftRuntimeId: string | null
  connected: boolean
  ready: boolean
  registryLoaded: boolean
  /** Saved pairings are being checked after launch; connections wait for the result. */
  recovering: boolean
  error: string
  syncAccountSession: (session: string | null) => Promise<void>
  recoverAccountConnection: (
    previous: RuntimeProfile,
    incoming: RuntimeConnection,
    signal: AbortSignal,
  ) => Promise<void>
  connectEffect: (
    value: RuntimeConnection,
    name?: string,
    proof?: PairingProof,
    replaceId?: string,
    claimAddress?: string,
  ) => Effect.Effect<void, Error>
  selectRuntimeEffect: (id: string) => Effect.Effect<void, Error>
  forgetRuntimeEffect: (id: string) => Effect.Effect<boolean, Error>
  renameRuntimeEffect: (id: string, name: string) => Effect.Effect<void, Error>
  upgradeInternetEffect: (
    id: string,
    previous: RuntimeConnection,
    peer: PeerConfig,
  ) => Effect.Effect<void, Error>
  setLocalNetworkEffect: (id: string, enabled: boolean) => Effect.Effect<void, Error>
  setPeerRelayEffect: (
    id: string,
    relay: PeerRelayProvider | undefined,
  ) => Effect.Effect<void, Error>
  disconnectEffect: () => Effect.Effect<void, Error>
  refreshEffect: () => Effect.Effect<void, Error>
  connect: (
    value: RuntimeConnection,
    name?: string,
    proof?: PairingProof,
    replaceId?: string,
    claimAddress?: string,
  ) => Promise<void>
  selectRuntime: (id: string) => Promise<void>
  forgetRuntime: (id: string) => Promise<boolean>
  renameRuntime: (id: string, name: string) => Promise<void>
  cancelPairing: (address: string, proof: PairingProof) => Promise<void>
  disconnect: () => Promise<void>
  refresh: () => Promise<void>
  refreshAll: () => Promise<void>
  refreshRuntime: (profile: RuntimeProfile) => Promise<void>
  call: Call
  callEffect: CallEffect
  readEffect: CallEffect
  readRuntimeEffect: RuntimeReadEffect
  refreshRuntimeEffect: (profile: RuntimeProfile) => Effect.Effect<void, Error>
  pendingMessages: (task: Task) => PendingMessage[]
  pendingMessagesFor: (profile: RuntimeProfile, task: Task) => PendingMessage[]
  mutationStatus: (profile: RuntimeProfile) => RuntimeMutationStatus
  retryMutations: (
    profile: RuntimeProfile,
    confirmRenewalReplay?: boolean,
    actionId?: string,
  ) => Promise<void>
  discardMutations: (profile: RuntimeProfile, actionId?: string) => Promise<void>
  attachmentUploads: (profile: RuntimeProfile) => MutationOutbox
  attachmentPendingEffect: (profile: RuntimeProfile, id: string) => Effect.Effect<boolean, Error>
  requestAttachmentEffect: (
    profile: RuntimeProfile,
    input: unknown,
    replacement: boolean,
  ) => Effect.Effect<{ attachment: Attachment; revision: number }, Error>
  finishAttachmentEffect: (profile: RuntimeProfile, id: string) => Effect.Effect<void, Error>
  reviewAttachments: (profile: RuntimeProfile) => void
  recoverAttachment: (profile: RuntimeProfile, id: string) => Promise<void>
  discardAttachment: (profile: RuntimeProfile, id: string) => Promise<void>
  read: Call
  readRuntime: RuntimeRead
  cacheForRuntime: (profile: RuntimeProfile) => RuntimeReadCache
  readCache: RuntimeReadCache | null
}

export const RuntimeContext = createContext<Runtime | null>(null)
export const RuntimeStateContext = createContext<Atom.Writable<Runtime> | null>(null)
const emptyRuntimeAtom = Atom.make<unknown>(undefined)

/** Broad readers keep the context value; selectors subscribe only to the slice they render. */
export function RuntimeValueProvider({ value, children }: { value: Runtime; children: ReactNode }) {
  // A rebuilt atom node reads the latest committed value, never a retained first snapshot.
  const committed = useRef(value)
  const [atom] = useState(() =>
    Atom.writable(
      () => committed.current,
      (context, next: Runtime) => context.setSelf(next),
    ),
  )
  const registry = useContext(RegistryContext)
  // Publish after commit, as the conversation selectors do, so render stays free of updates.
  useLayoutEffect(() => {
    committed.current = value
    registry.set(atom, value)
  }, [registry, atom, value])
  return createElement(
    RuntimeStateContext.Provider,
    { value: atom },
    createElement(RuntimeContext.Provider, { value }, children),
  )
}

export function useRuntime() {
  const runtime = useContext(RuntimeContext)
  if (!runtime) throw new Error('RuntimeProvider required')
  return runtime
}

/**
 * Re-render only when the selected value changes. Keep `select` and `equals` stable, for
 * example at module scope or with useCallback, so the derived subscription is reused.
 */
export function useRuntimeSelector<A>(
  select: (runtime: Runtime) => A,
  equals: (previous: A, next: A) => boolean = Object.is,
): A {
  const atom = useContext(RuntimeStateContext)
  const selected = useMemo(
    () => (atom ? Atom.withEquality(Atom.map(atom, select), equals) : emptyRuntimeAtom),
    [atom, select, equals],
  )
  const atomValue = useAtomValue(selected)
  if (atom) return atomValue as A
  // Support direct RuntimeContext.Provider trees (such as isolated tests and catalogs) without
  // subscribing RuntimeValueProvider trees to broad RuntimeContext updates.
  const fallback = use(RuntimeContext)
  if (!fallback) throw new Error('RuntimeProvider required')
  return select(fallback)
}

/** Compare selected records field by field, for action and identity slices. */
export const sameRuntimeFields = sameShallowFields

/** Read the latest Runtime inside handlers or effects without subscribing to snapshot updates. */
export function useRuntimeRef(): { readonly current: Runtime } {
  const atom = useContext(RuntimeStateContext)
  const registry = useContext(RegistryContext)
  const fallback = atom ? null : use(RuntimeContext)
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  return useMemo(
    () => ({
      get current() {
        if (atom) return registry.get(atom)
        if (!fallbackRef.current) throw new Error('RuntimeProvider required')
        return fallbackRef.current
      },
    }),
    [atom, registry],
  )
}
