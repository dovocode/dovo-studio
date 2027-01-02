import { useEffect, useSyncExternalStore } from 'react'
import {
  createQuestionRecovery,
  runtimeRecoveryScope,
  type RuntimeConnection,
} from '@dovo/protocol'
import { useWorkspace, type WorkspaceContextValue } from './context'
import { useWorkspaceSelector } from './selector'
export const questionRecovery = createQuestionRecovery({
  getAllKeys: () => Object.keys(localStorage),
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
})
function selectQuestionRecoveryScope(store: WorkspaceContextValue) {
  return runtimeRecoveryScope(store.connection)
}
/** Saved answers belong to the computer that asked. Without `owner` that is the active computer. */
export function useQuestionRecovery(owner?: RuntimeConnection) {
  const activeScope = useWorkspaceSelector(selectQuestionRecoveryScope, Object.is, useWorkspace)
  const scope = owner ? runtimeRecoveryScope(owner) : activeScope
  useSyncExternalStore(questionRecovery.subscribe, () => questionRecovery.version(scope))
  useEffect(() => {
    void questionRecovery.load(scope)
  }, [scope])
  return { scope, store: questionRecovery }
}
