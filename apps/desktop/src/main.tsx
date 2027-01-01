import { installWindowErrorRecorder } from '@dovo/protocol'
import { ErrorBoundary } from '@dovo/studio-ui'
import { installLinuxSpeech } from './linux-speech'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

installWindowErrorRecorder()

if (window.dovo?.platform === 'linux' && window.speechSynthesis)
  installLinuxSpeech(window.speechSynthesis)

const InputPreviewSurface = lazy(async () => {
  const [{ ApplicationStateProvider }, { AppInterfaceLanguage }, { InputPreviewWindow }] =
    await Promise.all([
      import('@dovo/studio-core/state'),
      import('@dovo/studio-shell/interface-language'),
      import('./input-preview'),
    ])
  return {
    default: () => (
      <ApplicationStateProvider>
        <AppInterfaceLanguage>
          <InputPreviewWindow bridge={window.dovo.inputPreview} />
        </AppInterfaceLanguage>
      </ApplicationStateProvider>
    ),
  }
})

const TaskLauncherSurface = lazy(() =>
  import('@dovo/studio-shell/task-launcher').then((mod) => ({
    default: () => <mod.TaskLauncherWindow bridge={window.dovo.taskLauncher} />,
  })),
)

const DesktopWorkbench = lazy(() =>
  import('./desktop-workbench').then((mod) => ({ default: mod.DesktopWorkbench })),
)

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary scope="app" diagnosticContext={{ surface: 'desktop root' }}>
      <Suspense fallback={null}>
        {window.location.hash === '#input-preview' ? (
          <InputPreviewSurface />
        ) : window.location.hash === '#task-launcher' ? (
          <TaskLauncherSurface />
        ) : (
          <DesktopWorkbench />
        )}
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
)
