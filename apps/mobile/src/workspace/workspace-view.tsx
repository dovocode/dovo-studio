import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react'
import type { WorkHomeFocusFilter } from '@dovo/studio-core/work-home'

export type WorkspaceKind = 'all' | 'thread' | 'browser' | 'terminal'
export type WorkspaceView = {
  search: string
  kind: WorkspaceKind
  computer: string
  /** Project group key. Empty means every project. */
  project: string
  focus: WorkHomeFocusFilter
}
export const defaultWorkspaceView: WorkspaceView = {
  search: '',
  kind: 'all',
  computer: 'all',
  project: '',
  focus: 'all',
}
/** The two pill rows share one selection: choosing a type clears the live focus. */
export const selectWorkspaceKind = (view: WorkspaceView, kind: WorkspaceKind): WorkspaceView => ({
  ...view,
  kind,
  focus: 'all',
})
/** A live focus lists threads only, so it leaves the type on All. */
export const selectWorkspaceFocus = (
  view: WorkspaceView,
  focus: WorkHomeFocusFilter,
): WorkspaceView => ({ ...view, kind: focus === 'all' ? view.kind : 'all', focus })

type SavedView = {
  view: WorkspaceView
  setView: Dispatch<SetStateAction<WorkspaceView>>
  scroll: RefObject<number>
}
const Context = createContext<{ unified: SavedView; terminal: SavedView } | null>(null)
function useSavedView(): SavedView {
  const [view, setView] = useState(defaultWorkspaceView)
  const scroll = useRef(0)
  return useMemo(() => ({ view, setView, scroll }), [view])
}
export function WorkspaceViewProvider({ children }: { children: ReactNode }) {
  const unified = useSavedView()
  const terminal = useSavedView()
  const value = useMemo(() => ({ unified, terminal }), [unified, terminal])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
export function useWorkspaceView(unified: boolean) {
  const context = useContext(Context)
  if (!context) throw new Error('WorkspaceViewProvider required')
  return unified ? context.unified : context.terminal
}
