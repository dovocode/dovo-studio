import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import {
  importCodeTheme,
  readAppPreferences,
  maxCodeThemeBytes,
  resolveStudioSkin,
  studioThemeIds,
  studioThemes,
  updateAppPreferences,
  useAppPreferences,
} from '@dovo/studio-core'
import { addImportedCodeTheme, type ImportedCodeTheme } from '@dovo/studio-core/code-themes'
import { appThemeState, type AppThemeState } from '../code-theme-report'
import { CodeThemeBrowser } from './code-theme-browser'
import { CodeThemeContrast } from './code-theme-contrast'
import { Button } from '@dovo/studio-ui'
import { SettingRow, SettingsGroup, Toggle } from './layout'
import { SettingsSelect } from './settings-select'

const appThemeNotes = {
  off: 'Uses the colors of an imported VS Code theme for the sidebar, panels and terminals too.',
  applied: 'The app uses the colors of the selected VS Code theme.',
  'needs-import': 'Select an imported VS Code theme to change the app colors.',
  'high-contrast': 'Higher contrast is on, so the app keeps its own colors.',
  'custom-skin': 'Your custom skin sets the app colors. Select another skin to use this theme.',
} satisfies Record<AppThemeState, string>

export function CodeThemeSettings() {
  const uiText = useInterfaceText()

  const { codeTheme, importedCodeThemes, applyCodeThemeToApp, highContrast, skin, customSkins } =
    useAppPreferences()
  const imported = importedCodeThemes.find((theme) => theme.name === codeTheme)
  const appTheme = appThemeState({
    applyCodeThemeToApp,
    imported: !!imported,
    highContrast,
    customSkin: resolveStudioSkin(skin, customSkins).kind === 'custom',
  })
  const picker = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [browse, setBrowse] = useState(false)
  const saveTheme = (theme: ImportedCodeTheme) => {
    updateAppPreferences({
      importedCodeThemes: addImportedCodeTheme(readAppPreferences().importedCodeThemes, theme),
      codeTheme: theme.name,
    })
    setError('')
  }
  const options: [string, string][] = [
    ['app', 'Follow app'],
    ...studioThemeIds.map((id): [string, string] => [id, studioThemes[id].name]),
    ...importedCodeThemes.map((theme): [string, string] => [
      theme.name,
      `${theme.label} (${theme.type})`,
    ]),
  ]
  const importFile = async (file: File) => {
    setError('')
    setBusy(true)
    try {
      if (file.size > maxCodeThemeBytes) throw new Error('Choose a theme file smaller than 1 MB.')
      const theme = importCodeTheme(await file.text(), file.name)
      saveTheme(theme)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsGroup
      title={uiText('Editors & diffs')}
      description="Code colors are independent of the app palette. Palette choices follow the app’s light or dark mode; imported themes use their own mode."
    >
      <SettingRow label={uiText('Code theme')}>
        <SettingsSelect
          label={uiText('Code theme')}
          value={options.some(([id]) => id === codeTheme) ? codeTheme : 'app'}
          options={options}
          onChange={(codeTheme) => updateAppPreferences({ codeTheme })}
        />
      </SettingRow>
      {imported && <CodeThemeContrast theme={imported} />}
      <SettingRow
        label={uiText('Apply code theme to the app')}
        description={uiText(appThemeNotes[appTheme])}
      >
        <Toggle
          label={uiText('Apply code theme to the app')}
          checked={applyCodeThemeToApp}
          onChange={(applyCodeThemeToApp) => updateAppPreferences({ applyCodeThemeToApp })}
        />
      </SettingRow>
      <SettingRow
        label={uiText('VS Code themes')}
        description="Browse Open VSX or import a standalone JSON/JSONC file. Colors and bold/italic styles are mapped to Pierre highlighting. Detailed TextMate scopes and semantic-only rules may differ."
      >
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setBrowse(true)}>
            {uiText('Browse VS Code themes')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            {uiText('Import VS Code theme')}
          </Button>
          {(codeTheme !== 'app' || applyCodeThemeToApp) && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              title={uiText('Imported themes stay in the list.')}
              onClick={() => updateAppPreferences({ codeTheme: 'app', applyCodeThemeToApp: false })}
            >
              {uiText('Revert to default')}
            </Button>
          )}
          {imported && (
            <Button
              variant="ghost"
              disabled={busy}
              size="sm"
              onClick={() =>
                updateAppPreferences({
                  codeTheme: 'app',
                  importedCodeThemes: importedCodeThemes.filter(
                    (theme) => theme.name !== codeTheme,
                  ),
                })
              }
            >
              {uiText('Remove theme')}
            </Button>
          )}
        </div>
        <input
          ref={picker}
          type="file"
          accept=".json,.jsonc,application/json"
          aria-label="VS Code theme file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void importFile(file)
          }}
        />
      </SettingRow>
      {browse && <CodeThemeBrowser onClose={() => setBrowse(false)} onImport={saveTheme} />}
      {imported?.source && (
        <p className="px-4 pb-3 text-xs text-muted-foreground">
          Imported from Open VSX. Theme colors apply to this device.
        </p>
      )}
      {error && (
        <p role="alert" className="px-4 pb-4 text-sm text-destructive">
          {error}
        </p>
      )}
    </SettingsGroup>
  )
}
