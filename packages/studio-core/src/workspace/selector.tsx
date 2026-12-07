import { RegistryContext, useAtomValue } from '@effect/atom-react'
import { Atom } from 'effect/reactivity'
import {
  createContext,
  use,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { sameShallowFields } from '@dovo/client-runtime'
import { WorkspaceContext, type WorkspaceContextValue } from './context'

const WorkspaceStateContext = createContext<Atom.Writable<WorkspaceContextValue> | null>(null)
const emptyWorkspaceAtom = Atom.make<unknown>(undefined)

/** Broad readers keep the context value; selectors subscribe only to the slice they render. */
export function WorkspaceValueProvider({
  value,
  children,
}: {
  value: WorkspaceContextValue
  children: ReactNode
}) {
  // A rebuilt atom node reads the latest committed value, never a retained first snapshot.
  const committed = useRef(value)
  const [atom] = useState(() =>
    Atom.writable(
      () => committed.current,
      (context, next: WorkspaceContextValue) => context.setSelf(next),
    ),
  )
  const registry = useContext(RegistryContext)
  // Publish after commit, as the conversation selectors do, so render stays free of updates.
  useLayoutEffect(() => {
    committed.current = value
    registry.set(atom, value)
  }, [registry, atom, value])
  return (
    <WorkspaceStateContext.Provider value={atom}>
      <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
    </WorkspaceStateContext.Provider>
  )
}

/**
 * Re-render only when the selected value changes. Keep `select` and `equals` stable, for
 * example at module scope or with useCallback, so the derived subscription is reused.
 */
export function useWorkspaceSelector<A>(
  select: (value: WorkspaceContextValue) => A,
  equals: (previous: A, next: A) => boolean = Object.is,
): A {
  const atom = useContext(WorkspaceStateContext)
  const selected = useMemo(
    () => (atom ? Atom.withEquality(Atom.map(atom, select), equals) : emptyWorkspaceAtom),
    [atom, select, equals],
  )
  const atomValue = useAtomValue(selected)
  if (atom) return atomValue as A
  // Support direct WorkspaceContext.Provider trees (such as isolated tests) without subscribing
  // WorkspaceValueProvider trees to broad WorkspaceContext updates.
  const fallback = use(WorkspaceContext)
  if (!fallback) throw new Error('WorkspaceProvider is required')
  return select(fallback)
}

/** Compare selected records field by field, for action and identity slices. */
export const sameWorkspaceFields = sameShallowFields
