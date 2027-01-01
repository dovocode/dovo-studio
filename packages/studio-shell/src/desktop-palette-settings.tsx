import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Badge, Button, Checkbox, ChoicePicker, Input, Kbd, Textarea } from '@dovo/studio-ui'
import { randomUUID, type DesktopPaletteSettings } from '@dovo/protocol'
import type { RuntimeRegistry } from '@dovo/studio-core'
import { LauncherWorkflow } from './launcher-workflow'
import { LAUNCHER_MODULE_CARD } from './launcher-thread-style'

type Command = DesktopPaletteSettings['commands'][number]

const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const display = (key: string) =>
  key
    .replaceAll('CommandOrControl', mac ? '⌘' : 'Ctrl')
    .replaceAll('Control', mac ? '⌃' : 'Ctrl')
    .replaceAll('Alt', mac ? '⌥' : 'Alt')
    .replaceAll('Shift', mac ? '⇧' : 'Shift')

export function Hotkey({
  label,
  value,
  change,
}: {
  label: string
  value: string
  change: (value: string) => void
}) {
  return (
    <Input
      aria-label={label}
      data-hotkey-input="true"
      className="w-44 text-center text-xs"
      readOnly
      placeholder="Press shortcut"
      value={display(value)}
      onKeyDown={(e) => {
        if (e.key === 'Tab' || e.key === 'Escape') return
        e.preventDefault()
        if (e.key === 'Backspace' || e.key === 'Delete') return change('')
        const key = e.code.replace(/^(Key|Digit)/, '')
        const isFunctionKey = /^F([1-9]|1\d|2[0-4])$/.test(key)
        if (
          (!isFunctionKey && !(e.ctrlKey || e.metaKey || e.altKey)) ||
          (!isFunctionKey && !/^([A-Z0-9]|Space)$/.test(key))
        )
          return
        change(
          [
            mac
              ? e.metaKey
                ? 'CommandOrControl'
                : ''
              : e.metaKey || e.ctrlKey
                ? 'CommandOrControl'
                : '',
            mac && e.ctrlKey ? 'Control' : '',
            e.altKey ? 'Alt' : '',
            e.shiftKey ? 'Shift' : '',
            key,
          ]
            .filter(Boolean)
            .join('+'),
        )
      }}
    />
  )
}

export function DesktopPaletteSettingsPane({
  registry,
  initial,
  save,
}: {
  registry: RuntimeRegistry
  initial: DesktopPaletteSettings
  save: (settings: DesktopPaletteSettings) => void
}) {
  const uiText = useInterfaceText()

  const [settings, set] = useState(initial)
  const [excluded, setExcluded] = useState(initial.excluded.join(', '))
  const [editor, setEditor] = useState<Command>()
  const update = (patch: Partial<DesktopPaletteSettings>) => set({ ...settings, ...patch })
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-4 overflow-auto bg-surface-l0/35 px-4 py-4 text-xs">
        <div className={`space-y-3 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <div>
            <h3 className="text-xs font-medium text-ink-tertiary">{uiText('Global shortcuts')}</h3>
            <p className="mt-1 text-xs text-ink-tertiary">
              Press a function key, or {mac ? '⌘, ⌃ or ⌥' : 'Ctrl or Alt'} with a letter, number,
              Space or function key. Backspace clears a shortcut.
            </p>
          </div>
          {(
            [
              'shortcut',
              'historyShortcut',
              'aiShortcut',
              'selectionShortcut',
              'dictationShortcut',
            ] as const
          ).map((field, index) => {
            const label = [
              'Command palette',
              'Clipboard history',
              'Quick AI',
              'Quick AI with selection',
              'System-wide dictation',
            ][index]!
            return (
              <label
                key={field}
                className="flex items-center justify-between gap-3 text-xs text-ink-primary"
              >
                {label}
                <Hotkey
                  label={label}
                  value={settings[field] ?? ''}
                  change={(value) => update({ [field]: value })}
                />
              </label>
            )
          })}
          <label className="flex items-center gap-2 pt-1 text-ink-primary">
            <Checkbox
              checked={settings.dictationAutoPaste !== false}
              onCheckedChange={(v) => update({ dictationAutoPaste: v === true })}
            />
            {uiText('Paste dictated text automatically into the active app')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Press your system-wide dictation shortcut from any app to start speaking, and press it
            again (or Enter) to paste at the cursor. Turn off to review or run AI cleanup first.
          </p>
        </div>
        <div className={`space-y-2.5 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <h3 className="text-xs font-medium text-ink-tertiary">
            {uiText('Ranking & suggestions')}
          </h3>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.aiTab ?? false}
              onCheckedChange={(v) => update({ aiTab: v === true })}
            />
            {uiText('Send search text immediately with Tab')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            By default Tab opens Quick AI for review. Enable this to send to the active computer’s
            first available model.
          </p>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.suggestions !== false}
              onCheckedChange={(v) => update({ suggestions: v === true })}
            />
            {uiText('Suggest threads, terminals and automations that need attention')}
          </label>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.learn === true}
              onCheckedChange={(v) => update({ learn: v === true })}
            />
            {uiText('Learn my frequent commands on this desktop')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Uses the last 128 choices for up to 30 days. Turn off and save to forget them.
          </p>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.appContext === true}
              onCheckedChange={(v) => update({ appContext: v === true })}
            />
            {uiText('Use context from the previous window')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Read the app and available title, file or URL when the launcher opens. Review before
            sharing. With learning on, the app helps rank commands.
          </p>
          {!!settings.dismissed?.length && (
            <Button variant="outline" size="sm" onClick={() => update({ dismissed: [] })}>
              Restore dismissed suggestions
            </Button>
          )}
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.skipSensitive !== false}
              onCheckedChange={(v) => update({ skipSensitive: v === true })}
            />
            {uiText('Skip likely tokens, keys and passwords in new copies')}
          </label>
        </div>
        <div className={`space-y-2.5 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <h3 className="text-xs font-medium text-ink-tertiary">
            {uiText('Links, prompts, AI commands and snippets')}
          </h3>
          {settings.commands.map((item) => (
            <div key={item.id} className="flex items-center gap-2">
              <Button
                className="min-w-0 flex-1 justify-start truncate"
                variant="ghost"
                size="sm"
                onClick={() => setEditor(item)}
              >
                {item.name}
              </Button>
              {item.alias && (
                <Badge variant="secondary" className="shrink-0 px-1.5 py-0 font-mono text-micro">
                  {item.alias}
                </Badge>
              )}
              {item.shortcut && <Kbd className="shrink-0">{display(item.shortcut)}</Kbd>}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={'Remove ' + item.name}
                onClick={() =>
                  update({
                    commands: settings.commands.filter((c) => c.id !== item.id),
                    pinned: settings.pinned?.filter((id) => id !== item.id),
                  })
                }
              >
                <X size={14} />
              </Button>
            </div>
          ))}
          {editor ? (
            <div className="space-y-2 rounded-[var(--radius-inner)] border border-border-default bg-surface-l1 p-3">
              <Input
                aria-label="Command name"
                placeholder={uiText('Name')}
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              />
              <Textarea
                className="text-xs"
                aria-label="Command value"
                placeholder={
                  editor.kind === 'link'
                    ? 'https://…'
                    : editor.kind === 'ai'
                      ? 'Instructions for Quick AI'
                      : editor.kind === 'snippet'
                        ? 'Text to copy'
                        : 'Prompt to review before sending'
                }
                value={editor.value}
                onChange={(e) => setEditor({ ...editor, value: e.target.value })}
              />
              {editor.kind === 'link' && (
                <p className="text-xs text-ink-tertiary">
                  To ask for a search term, use a link like https://example.com/search?q=
                  {'{query}'}
                </p>
              )}
              {editor.kind !== 'link' && (
                <p className="text-xs text-ink-tertiary">
                  Use placeholders like{' '}
                  {
                    '{input}, {app}, {title}, {selection}, {clipboard}, {project}, {file}, {branch}, {url}, {thread}, {screenshot}'
                  }
                  . Fill them in and review before use.
                </p>
              )}
              {editor.kind === 'ai' && (
                <LauncherWorkflow
                  key={editor.id}
                  registry={registry}
                  value={editor.workflow ?? {}}
                  change={(workflow) => setEditor({ ...editor, workflow })}
                />
              )}
              {editor.kind === 'snippet' && (
                <p className="text-xs text-ink-tertiary">
                  Copies this text when you run the command. Keep secrets out of snippets.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Command alias"
                  className="w-28 font-mono text-xs"
                  maxLength={32}
                  placeholder="Alias (e.g. gh)"
                  value={editor.alias ?? ''}
                  onChange={(e) => setEditor({ ...editor, alias: e.target.value })}
                />
                <Hotkey
                  label="Command shortcut"
                  value={editor.shortcut}
                  change={(shortcut) => setEditor({ ...editor, shortcut })}
                />
                <Button size="sm" variant="ghost" onClick={() => setEditor(undefined)}>
                  {uiText('Cancel')}
                </Button>
                <Button
                  size="sm"
                  disabled={!editor.name.trim() || !editor.value.trim()}
                  onClick={() => {
                    const cleanAlias = editor.alias?.trim()
                    const nextItem = cleanAlias
                      ? { ...editor, alias: cleanAlias }
                      : { ...editor, alias: undefined }
                    update({
                      commands: [...settings.commands.filter((c) => c.id !== editor.id), nextItem],
                    })
                    setEditor(undefined)
                  }}
                >
                  {uiText('Done')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {(['link', 'prompt', 'ai', 'snippet'] as const).map((kind) => (
                  <Button
                    size="sm"
                    variant="outline"
                    key={kind}
                    onClick={() =>
                      setEditor({ kind, name: '', value: '', shortcut: '', id: randomUUID() })
                    }
                  >
                    Add {kind === 'ai' ? 'AI command' : kind}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-micro text-ink-tertiary">Starter quicklinks:</span>
                {(
                  [
                    ['gh', 'GitHub Search', 'https://github.com/search?q={query}'],
                    ['npm', 'npm Package', 'https://www.npmjs.com/search?q={query}'],
                    ['mdn', 'MDN Docs', 'https://developer.mozilla.org/en-US/search?q={query}'],
                    ['g', 'Google', 'https://www.google.com/search?q={query}'],
                    ['so', 'Stack Overflow', 'https://stackoverflow.com/search?q={query}'],
                  ] as const
                )
                  .filter(
                    ([alias]) =>
                      !settings.commands.some((c) => c.alias?.trim().toLowerCase() === alias),
                  )
                  .map(([alias, name, value]) => (
                    <Button
                      key={alias}
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 border border-border-hairline px-2 text-micro"
                      onClick={() =>
                        update({
                          commands: [
                            ...settings.commands,
                            { id: randomUUID(), kind: 'link', name, value, shortcut: '', alias },
                          ],
                        })
                      }
                    >
                      <Plus size={11} />
                      <span className="font-mono text-ink-accent">{alias}</span> {name}
                    </Button>
                  ))}
              </div>
            </div>
          )}
        </div>
        <div className={`space-y-2.5 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <h3 className="text-xs font-medium text-ink-tertiary">{uiText('Clipboard history')}</h3>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.capture}
              onCheckedChange={(v) => update({ capture: v === true })}
            />
            {uiText('Remember copied text')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Up to 100 items per history, 8,000 characters each. Text may include secrets. Unknown
            apps are skipped when exclusions are set.
          </p>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.selectiveSync === true}
              onCheckedChange={(v) => update({ selectiveSync: v === true })}
            />
            {uiText('Share only selected copies')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Keep new copies local until you select them in Clipboard history. Previously shared
            copies and pending transfers stay shared.
          </p>
          <label className="flex items-center justify-between gap-3 text-ink-primary">
            {uiText('Keep for')}
            <ChoicePicker
              aria-label={uiText('Keep for')}
              value={String(settings.days)}
              onValueChange={(v) => update({ days: v === '1' ? 1 : v === '7' ? 7 : 30 })}
            >
              <option value="1">24 hours</option>
              <option value="7">{uiText('7 days')}</option>
              <option value="30">{uiText('30 days')}</option>
            </ChoicePicker>
          </label>
          <label className="block space-y-1.5 text-ink-primary">
            {uiText('Skip copies from these apps')}
            <Input
              aria-label="Clipboard exclusions"
              value={excluded}
              onChange={(e) => setExcluded(e.target.value)}
            />
          </label>
          <p className="text-xs text-ink-tertiary">
            Separate app names or process names with commas. On Mac and X11, matching uses the
            foreground app when a copy is detected. Some Wayland sessions cannot identify it.
          </p>
        </div>
      </div>
      <div className="flex justify-end border-t border-border-hairline bg-surface-l1/90 px-4 py-2.5">
        <Button
          size="sm"
          disabled={!!editor}
          onClick={() =>
            save({
              ...settings,
              excluded: excluded
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
        >
          Save settings
        </Button>
      </div>
    </div>
  )
}
