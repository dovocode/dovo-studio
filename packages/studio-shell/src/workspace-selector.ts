import { useRef } from 'react'
import * as studioCore from '@dovo/studio-core'
import type { WorkspaceContextValue } from '@dovo/studio-core'

function optionalExport<K extends keyof typeof studioCore>(
  key: K,
): (typeof studioCore)[K] | undefined {
  return key in studioCore ? studioCore[key] : undefined
}

const sameFields = optionalExport('sameWorkspaceFields')
const workspaceSelector = optionalExport('useWorkspaceSelector')
const workspaceRef = optionalExport('useWorkspaceRef')

const shallowFieldsEqual: <T>(a: T, b: T) => boolean =
  typeof sameFields === 'function' ? (sameFields as <T>(a: T, b: T) => boolean) : Object.is

/** Uses fine-grained `useWorkspaceSelector` in production and falls back cleanly for legacy test mocks. */
export const useSelectedWorkspace: <T>(
  select: (store: WorkspaceContextValue) => T,
  equals?: (a: T, b: T) => boolean,
) => T =
  typeof workspaceSelector === 'function'
    ? (select, equals = shallowFieldsEqual) =>
        workspaceSelector(select, equals, studioCore.useWorkspace)
    : (select) => select(studioCore.useWorkspace())

export const useSelectedWorkspaceExact: <T>(select: (store: WorkspaceContextValue) => T) => T =
  typeof workspaceSelector === 'function'
    ? (select) => workspaceSelector(select, Object.is, studioCore.useWorkspace)
    : (select) => select(studioCore.useWorkspace())

export const useWorkspaceLiveRef: () => { readonly current: WorkspaceContextValue } =
  typeof workspaceRef === 'function'
    ? () => workspaceRef(studioCore.useWorkspace)
    : () => {
        const value = studioCore.useWorkspace()
        const ref = useRef(value)
        ref.current = value
        return ref
      }
