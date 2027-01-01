export { Workbench, type WorkbenchLocation } from './workbench'

export { TaskLauncherWindow } from './task-launcher-window'
export { useAppearance, registerSkinsStylesheetLoader } from './appearance'
export { AppearanceSwitcher } from './appearance-switcher'
export { prePaintHydrationScript } from '@dovo/studio-core'
export { StudioSkinOverlay } from './skin-overlay'
export {
  clientDiagnostic,
  diagnosticMessage,
  installWindowErrorRecorder,
  recordClientError,
} from '@dovo/protocol'
export {
  AppInterfaceLanguage,
  resolveDocumentLanguage,
  useResolvedDocumentLanguage,
  type ResolvedDocumentLanguage,
} from './interface-language'
