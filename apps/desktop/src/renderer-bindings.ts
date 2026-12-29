// The shared views have no desktop slots. Keep native callbacks in the Electron build
// and fail at build time if a view stops providing the data its callback needs.
export function desktopBindings(code: string, id: string) {
  const insert = (anchor: string, replacement: string) => {
    if (code.split(anchor).length !== 2)
      throw new Error('Check desktop binding in ' + id + ' for ' + anchor)
    code = code.replace(anchor, replacement)
  }
  if (id.endsWith('/studio-shell/src/workbench.tsx')) {
    insert(
      '<ReportProblem />',
      `<ReportProblem />
      {!threadWindow && !browserWindowId && !settingsWindow && (
        <DesktopActions report={openReportProblem} closePalette={() => setPalette(false)} />
      )}`,
    )
    return (
      "import { DesktopActions } from '/src/desktop-actions'\nimport { openReportProblem } from './report-problem/open-state'\n" +
      code
    )
  }
  if (id.endsWith('/studio-shell/src/app-settings/notifications.tsx')) {
    insert('<NotificationSettingsRows />', '<NotificationSettingsRows /><DesktopSettings />')
    return "import { DesktopSettings } from '/src/desktop-settings'\n" + code
  }
  if (id.endsWith('/studio-shell/src/task-notifications.ts')) {
    insert(
      '}, [enabled, runtimes])',
      '}, [enabled, runtimes])\n  useDesktopTray(runtimes, waitingAttentionCount, enabled, preferences.closeToTray)',
    )
    insert(
      'for (const event of events) {',
      `for (const event of events) {
      if (!window.dovo.shouldNotify(event.kind, appPreferences.notifySkipFinishedTurns)) continue`,
    )
    return "import { useDesktopTray } from '/src/desktop-events'\n" + code
  }
  if (id.endsWith('/studio-shell/src/launcher-library.tsx')) {
    insert("['preview', 'reveal', 'open']", "['preview', 'reveal', 'open', 'copy']")
    insert(": uiText('Open')", ": action === 'copy' ? 'Copy file' : uiText('Open')")
    return code
  }
  if (id.endsWith('/extension-tasks/src/detail/project-directory-tree.tsx')) {
    insert(
      'const { requestEffect, connected } = props',
      `const { requestEffect, connected } = props
      const localAddress = useSelectedWorkspace(localFileAddress, Object.is)`,
    )
    insert(
      'aria-label={entry.path}',
      `aria-label={entry.path}
      onContextMenu={event => result.root && desktopFileMenu(event, localAddress, projectFilePath(result.root, entry.path))}`,
    )
    return "import { desktopFileMenu, localFileAddress } from '/src/desktop-events'\n" + code
  }
}
