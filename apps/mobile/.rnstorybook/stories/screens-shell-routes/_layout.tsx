import { CatalogNavigationTheme } from '../../../src/catalog/screens-navigation-theme'
import { Workbench } from '../../../src/shell/workbench'
import { BrowserWorkspaceProvider } from '../../../src/browser/browser-workspace'
import { NativeBrowserProvider } from '../../../src/browser/native-browser'
import { WorkspaceViewProvider } from '../../../src/workspace/workspace-view'
import { MobileScreenProviders } from '../../../src/catalog/screens-runtime'
/** Actual production native tab/stack shell, synthetic offline state, no App effects. */
export default function CatalogWorkbenchLayout() {
  return (
    <MobileScreenProviders state="offline">
      <CatalogNavigationTheme>
        <NativeBrowserProvider enabled={false}>
          <BrowserWorkspaceProvider>
            <WorkspaceViewProvider>
              <Workbench />
            </WorkspaceViewProvider>
          </BrowserWorkspaceProvider>
        </NativeBrowserProvider>
      </CatalogNavigationTheme>
    </MobileScreenProviders>
  )
}
