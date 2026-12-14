import { useEffect, useSyncExternalStore } from 'react'
import { createQuestionRecovery, runtimeRecoveryScope } from '@dovo/protocol'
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
export function useQuestionRecovery() {
  const scope = useWorkspaceSelector(selectQuestionRecoveryScope, Object.is, useWorkspace)
  useSyncExternalStore(questionRecovery.subscribe, () => questionRecovery.version(scope))
  useEffect(() => {
    void questionRecovery.load(scope)
  }, [scope])
  return { scope, store: questionRecovery }
}
