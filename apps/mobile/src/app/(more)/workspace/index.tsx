import { Redirect } from 'expo-router'
import { useMobilePreferences } from '../../../runtime/preferences/app-preferences'
import WorkspaceScreen from '../../../screens/workspace'
import { WorkbenchDetailRoute } from '../../../shell/workbench'

/** While Unified is off, a /workspace link opens Threads. */
export default function WorkspaceRoute() {
  const { ready, unifiedWorkspaceEnabled } = useMobilePreferences()
  if (!ready) return null
  if (!unifiedWorkspaceEnabled) return <Redirect href="/" />
  return (
    <WorkbenchDetailRoute tab="workspace" bottomInset="scroll">
      <WorkspaceScreen />
    </WorkbenchDetailRoute>
  )
}
