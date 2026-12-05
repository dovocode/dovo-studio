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

const authLabels: Record<McpPreset['authMode'], string> = {
  oauth: 'Built-in OAuth',
  'local-oauth': 'Local OAuth',
  token: 'Token / Env',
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
  const [category, setCategory] = useState<'all' | McpPresetCategory>('all')
  const [query, setQuery] = useState('')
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
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>MCP presets</DialogTitle>
          <DialogDescription>
            Connect Gmail, Outlook, calendars, and productivity tools to {scope}. Selecting a preset
            opens the editor with setup instructions so you can sign in and test before saving.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Input
            aria-label="Filter MCP presets"
            placeholder="Search Gmail, Outlook, Calendar, Notion…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preset categories">
            <Button
              size="sm"
              variant={category === 'all' ? 'secondary' : 'ghost'}
              className="rounded-full"
              onClick={() => setCategory('all')}
            >
              All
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
          <div className="grid gap-2">
            {visible.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelect(mcpPresetServer(preset, existingNames), preset.setupNotes)}
                className="flex flex-col gap-1.5 rounded-xl bg-muted/40 p-3 text-left transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">{preset.name}</span>
                  <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-[0.6875rem] font-medium text-secondary-foreground">
                    {authLabels[preset.authMode]}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {preset.description}
                </p>
              </button>
            ))}
            {!visible.length && (
              <p className="py-6 text-center text-xs text-muted-foreground">No matching presets.</p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
