import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  resetPreferenceSection,
  updateAppPreferences,
  useAppPreferences,
  type AppPreferences,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { SettingsSelect } from './settings-select'

const diffResetKeys: readonly (keyof AppPreferences)[] = [
  'hideWhitespaceChanges',
  'proactivePanels',
  'collapseChangedFiles',
  'diffLayout',
  'diffOverflow',
  'diffLineNumbers',
  'diffHighlight',
]

function DiffSettingsRows() {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences()
  const [undoSnapshot, setUndoSnapshot] = useState<Partial<AppPreferences> | null>(null)
  return (
    <>
      <SettingsGroup title={uiText('Changes in conversations')}>
        <SettingRow
          label={uiText('Hide whitespace changes')}
          description="Hide files whose only changes are whitespace."
        >
          <Toggle
            label={uiText('Hide whitespace changes')}
            checked={preferences.hideWhitespaceChanges}
            onChange={(hideWhitespaceChanges) => updateAppPreferences({ hideWhitespaceChanges })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Open review panels automatically')}
          description="Open linked pull requests, or Changes when edits reach 3 files or 50 lines."
        >
          <Toggle
            label={uiText('Open review panels automatically')}
            checked={preferences.proactivePanels}
            onChange={(proactivePanels) => updateAppPreferences({ proactivePanels })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Collapse changed files by default')}
          description="Keep turn checkpoints compact. Each card can still be expanded."
        >
          <Toggle
            label={uiText('Collapse changed files by default')}
            checked={preferences.collapseChangedFiles}
            onChange={(collapseChangedFiles) => updateAppPreferences({ collapseChangedFiles })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Layout')}>
        <SettingRow
          label={uiText('Default diff layout')}
          description="Unified shows changes inline. Split shows old and new code side by side."
        >
          <SettingsSelect
            label={uiText('Default diff layout')}
            value={preferences.diffLayout}
            options={[
              ['unified', 'Unified (inline)'],
              ['split', 'Split (side by side)'],
            ]}
            onChange={(diffLayout) => updateAppPreferences({ diffLayout })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Long lines')}
          description="Wrap to the window, or scroll sideways."
        >
          <SettingsSelect
            label={uiText('Long lines')}
            value={preferences.diffOverflow}
            options={[
              ['wrap', 'Wrap'],
              ['scroll', 'Scroll'],
            ]}
            onChange={(diffOverflow) => updateAppPreferences({ diffOverflow })}
          />
        </SettingRow>
        <SettingRow label={uiText('Show line numbers')}>
          <Toggle
            label={uiText('Show line numbers')}
            checked={preferences.diffLineNumbers}
            onChange={(diffLineNumbers) => updateAppPreferences({ diffLineNumbers })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Change highlighting')}>
        <SettingRow
          label={uiText('Changes within a line')}
          description="Mark exactly what changed inside edited lines."
        >
          <SettingsSelect
            label={uiText('Changes within a line')}
            value={preferences.diffHighlight}
            options={[
              ['word', 'Words'],
              ['char', 'Characters'],
              ['none', 'Off'],
            ]}
            onChange={(diffHighlight) => updateAppPreferences({ diffHighlight })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Reset')}>
        <SettingRow
          label={uiText('Reset Diff settings')}
          description="Restore diff layout, line wrapping, line numbers, and change highlighting to defaults."
        >
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setUndoSnapshot(resetPreferenceSection(diffResetKeys))}
            >
              {uiText('Reset section')}
            </Button>
            {undoSnapshot && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  updateAppPreferences(undoSnapshot)
                  setUndoSnapshot(null)
                }}
              >
                {uiText('Undo')}
              </Button>
            )}
          </div>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export default function DiffSettings() {
  const uiText = useInterfaceText()

  return (
    <SettingsPage
      local
      title={uiText('Review & diffs')}
      description="How you review code changes on this device."
    >
      <DiffSettingsRows />
    </SettingsPage>
  )
}
