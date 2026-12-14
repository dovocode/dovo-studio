import { useEffect, useSyncExternalStore } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createQuestionRecovery, runtimeRecoveryScope } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
export const questionRecovery = createQuestionRecovery(AsyncStorage)
const selectQuestionRecoveryProfile = (runtime: Runtime) => runtime.profile
export function useQuestionRecovery() {
  const profile = useSelectedRuntime(runtimeProvider, selectQuestionRecoveryProfile)
  const scope = runtimeRecoveryScope(profile?.connection)
  useSyncExternalStore(questionRecovery.subscribe, () => questionRecovery.version(scope))
  useEffect(() => {
    void questionRecovery.load(scope)
  }, [scope])
  return { scope, store: questionRecovery }
}
