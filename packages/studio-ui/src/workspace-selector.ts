import * as studioCore from '@dovo/studio-core'
import type { WorkspaceContextValue } from '@dovo/studio-core'

const shallowFieldsEqual: <T>(a: T, b: T) => boolean =
  typeof studioCore.sameWorkspaceFields === 'function'
    ? (studioCore.sameWorkspaceFields as <T>(a: T, b: T) => boolean)
    : Object.is

/** Uses fine-grained `useWorkspaceSelector` in production and falls back cleanly for legacy test mocks. */
export const useSelectedWorkspace: <T>(
  select: (store: WorkspaceContextValue) => T,
  equals?: (a: T, b: T) => boolean,
) => T =
  typeof studioCore.useWorkspaceSelector === 'function'
    ? (select, equals = shallowFieldsEqual) =>
        studioCore.useWorkspaceSelector(select, equals, studioCore.useWorkspace)
    : (select) => select(studioCore.useWorkspace())

export const useSelectedWorkspaceExact: <T>(select: (store: WorkspaceContextValue) => T) => T =
  typeof studioCore.useWorkspaceSelector === 'function'
    ? (select) => studioCore.useWorkspaceSelector(select, Object.is, studioCore.useWorkspace)
    : (select) => select(studioCore.useWorkspace())
