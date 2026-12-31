import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  mcpPresetCategories,
  mcpPresets,
  mcpPresetServer,
  type McpPreset,
  type McpPresetCategory,
  type McpServer,
} from '@dovo/protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '../clipboard'

const authLabels: Record<McpPreset['authMode'], string> = {
  oauth: 'Built-in OAuth',
  'local-oauth': 'Local OAuth',
  token: 'Token / Env',
  cli: 'Official CLI',
}

export function McpPresetPicker({
  scope,
  existingNames = [],
  onSelect,
  onClose,
}: {
  scope: string
  existingNames?: string[]
  onSelect: (server: McpServer, notes: string[]) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const [category, setCategory] = useState<'all' | McpPresetCategory>('all')
  const [query, setQuery] = useState('')
  const [expandedCliId, setExpandedCliId] = useState<string | null>(null)
  const [copiedCommand, setCopiedCommand] = useState('')
  const needle = query.trim().toLowerCase()
  const visible = mcpPresets.filter(
    (preset) =>
      (category === 'all' || preset.category === category) &&
      (!needle ||
        preset.name.toLowerCase().includes(needle) ||
        preset.description.toLowerCase().includes(needle) ||
        preset.id.toLowerCase().includes(needle)),
  )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>{uiText('MCP presets')}</DialogTitle>
          <DialogDescription>
            Connect Gmail, Outlook, calendars, and productivity tools to {scope}. Selecting a preset
            opens the editor with setup instructions so you can sign in and test before saving.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          <Input
            aria-label="Filter MCP presets"
            placeholder="Search Gmail, Outlook, Calendar, Notion…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="shrink-0"
          />
          <div
            className="flex shrink-0 flex-wrap gap-1.5"
            role="group"
            aria-label="Preset categories"
          >
            <Button
              size="sm"
              variant={category === 'all' ? 'secondary' : 'ghost'}
              className="rounded-full"
              onClick={() => setCategory('all')}
            >
              {uiText('All')}
            </Button>
            {mcpPresetCategories.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={category === item.id ? 'secondary' : 'ghost'}
                className="rounded-full"
                onClick={() => setCategory(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <div className="grid min-h-0 flex-1 gap-2 overflow-y-auto pr-1">
            {visible.map((preset) => {
              const expanded = preset.authMode === 'cli' && expandedCliId === preset.id
              return (
                <div
                  key={preset.id}
                  className="flex flex-col gap-2 rounded-xl bg-muted/40 p-3 text-left"
                >
                  <button
                    type="button"
                    aria-expanded={preset.authMode === 'cli' ? expanded : undefined}
                    onClick={() => {
                      if (preset.authMode === 'cli') {
                        setExpandedCliId((current) => (current === preset.id ? null : preset.id))
                        return
                      }
                      onSelect(mcpPresetServer(preset, existingNames), preset.setupNotes)
                    }}
                    className="flex flex-col gap-1.5 text-left transition-colors hover:opacity-85 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{preset.name}</span>
                      <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro font-medium text-secondary-foreground">
                        {authLabels[preset.authMode]}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {preset.description}
                    </p>
                  </button>
                  {expanded && preset.authMode === 'cli' && (
                    <div className="grid gap-2 border-t border-border/60 pt-2 text-xs">
                      {preset.setupNotes.map((note) => (
                        <p key={note} className="leading-relaxed text-muted-foreground">
                          {note}
                        </p>
                      ))}
                      {preset.commands.map((step) => (
                        <div
                          key={step.label}
                          className="flex items-center justify-between gap-2 rounded-lg bg-background/80 px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-foreground">{step.label}</div>
                            <code className="block truncate text-micro text-muted-foreground">
                              {step.command}
                            </code>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              void copyTextToClipboard(step.command).then(() => {
                                setCopiedCommand(step.command)
                              })
                            }}
                          >
                            {copiedCommand === step.command ? uiText('Copied') : uiText('Copy')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {!visible.length && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {uiText('No matching presets.')}
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
