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

const conversationResetKeys: readonly (keyof AppPreferences)[] = [
  'sendWith',
  'followUp',
  'minimalComposer',
  'showPlanButton',
  'showSendOptions',
  'showSkillsInSlashMenu',
  'richTextComposer',
  'showMarkdownSourceToggle',
  'markdownComposerPreview',
  'showContextUsage',
  'collapseComposerOnScroll',
  'responseStreaming',
  'toolActivity',
  'showToolDetails',
  'codeBlockWrapDefault',
  'codeBlockLineNumbersDefault',
  'codeBlockAutoCollapseLines',
]

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = mac ? '⌘' : 'Ctrl'

export default function ConversationSettings() {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences()
  const [undoSnapshot, setUndoSnapshot] = useState<Partial<AppPreferences> | null>(null)
  return (
    <SettingsPage
      local
      title={uiText('Conversation')}
      description="How you write messages and read agent responses."
    >
      <SettingsGroup title={uiText('Writing messages')}>
        <SettingRow
          label={uiText('Send messages with')}
          description={
            preferences.sendWith === 'enter'
              ? 'Enter sends. Shift+Enter adds a new line.'
              : `${mod}+Enter sends. Enter adds a new line.`
          }
        >
          <SettingsSelect
            label={uiText('Send messages with')}
            value={preferences.sendWith}
            options={[
              ['enter', 'Enter'],
              ['mod-enter', `${mod}+Enter`],
            ]}
            onChange={(sendWith) => updateAppPreferences({ sendWith })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Follow-ups while a thread runs')}
          description="Queue sends after the current turn finishes. Steer sends immediately to guide the running turn."
        >
          <SettingsSelect
            label={uiText('Follow-ups while a thread runs')}
            value={preferences.followUp}
            options={[
              ['queue', 'Queue'],
              ['steer', 'Steer'],
            ]}
            onChange={(followUp) => updateAppPreferences({ followUp })}
          />
        </SettingRow>
        {(
          [
            [
              'minimalComposer',
              'Minimal composer',
              'Use one line when empty and unfocused. Turn off to always show the full composer.',
            ],
            [
              'showPlanButton',
              'Show Plan button',
              'Show a dedicated Plan button. Otherwise, Plan is available in the + menu.',
            ],
            [
              'showSendOptions',
              'Show send options',
              'Show alternate actions within the send control. Keyboard shortcuts always remain available.',
            ],
            [
              'showSkillsInSlashMenu',
              'Show skills in the / menu',
              'Include skills in the / menu. Skills always appear when you type $.',
            ],
            [
              'richTextComposer',
              'Rich text composer',
              'Format messages as you type. Turn off, or press ⌘/Ctrl+Shift+M, to edit the exact Markdown source.',
            ],
            [
              'showMarkdownSourceToggle',
              'Show Markdown source toggle',
              'Show the Markdown source button in the composer toolbar. It is always available in the + menu and with ⌘/Ctrl+Shift+M.',
            ],
            [
              'markdownComposerPreview',
              'Formatted composer preview',
              'Show rendered Markdown above the message as you type.',
            ],
            [
              'showContextUsage',
              'Show context usage',
              'Show the context ring and percentage in the composer.',
            ],
            [
              'collapseComposerOnScroll',
              'Collapse composer while reading',
              'Collapse when reading older messages. Focus the composer to expand it.',
            ],
          ] as const
        ).map(([key, label, description]) => (
          <SettingRow key={key} label={label} description={description}>
            <Toggle
              label={label}
              checked={preferences[key]}
              disabled={key === 'collapseComposerOnScroll' && !preferences.minimalComposer}
              onChange={(value) => updateAppPreferences({ [key]: value })}
            />
          </SettingRow>
        ))}
      </SettingsGroup>
      <SettingsGroup title={uiText('Reading responses')}>
        <SettingRow
          label={uiText('Response streaming')}
          description="Choose when the latest assistant paragraph becomes visible."
        >
          <SettingsSelect
            label={uiText('Response streaming')}
            value={preferences.responseStreaming}
            options={[
              ['live', 'Live text'],
              ['paragraphs', 'Finished paragraphs'],
            ]}
            onChange={(responseStreaming) => updateAppPreferences({ responseStreaming })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Tool activity')}
          description="Choose how commands, edits and searches appear. Ctrl+O cycles through these views."
        >
          <SettingsSelect
            label={uiText('Tool activity')}
            value={preferences.toolActivity}
            options={[
              ['collapsed', 'Collapsed'],
              ['expanded', 'Expanded'],
              ['hidden', 'Replies only'],
            ]}
            onChange={(toolActivity) => updateAppPreferences({ toolActivity })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Show tool call details')}
          description="Include full inputs, output and raw events. Command summaries stay visible when off."
        >
          <Toggle
            label={uiText('Show tool call details')}
            checked={preferences.showToolDetails}
            onChange={(showToolDetails) => updateAppPreferences({ showToolDetails })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Code blocks')}>
        <SettingRow
          label={uiText('Wrap code lines by default')}
          description="Wrap long lines inside chat code blocks. Individual blocks can still toggle Wrap."
        >
          <Toggle
            label={uiText('Wrap code lines by default')}
            checked={preferences.codeBlockWrapDefault}
            onChange={(codeBlockWrapDefault) => updateAppPreferences({ codeBlockWrapDefault })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Show code line numbers by default')}
          description="Display line numbers on chat code blocks. Individual blocks can still toggle #."
        >
          <Toggle
            label={uiText('Show code line numbers by default')}
            checked={preferences.codeBlockLineNumbersDefault}
            onChange={(codeBlockLineNumbersDefault) =>
              updateAppPreferences({ codeBlockLineNumbersDefault })
            }
          />
        </SettingRow>
        <SettingRow
          label={uiText('Auto-collapse long code blocks')}
          description="Collapse code blocks longer than this many lines until expanded."
        >
          <SettingsSelect
            label={uiText('Auto-collapse long code blocks')}
            value={String(preferences.codeBlockAutoCollapseLines)}
            options={[
              ['0', 'Off'],
              ['25', '25 lines'],
              ['40', '40 lines'],
              ['80', '80 lines'],
              ['120', '120 lines'],
            ]}
            onChange={(value) =>
              updateAppPreferences({ codeBlockAutoCollapseLines: Number.parseInt(value, 10) })
            }
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Reset')}>
        <SettingRow
          label={uiText('Reset Conversation settings')}
          description="Restore composer, response streaming, and code block preferences to defaults on this device."
        >
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setUndoSnapshot(resetPreferenceSection(conversationResetKeys))}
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
    </SettingsPage>
  )
}
