import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { FolderInput, ShieldAlert, Sparkles } from 'lucide-react'
import {
  CURATED_BOT_TEMPLATES,
  type BotImportPlan,
  type BotTemplateCategory,
  type BotTemplateV2,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'

export function BotTemplateGalleryAndImport({
  targetHostKey,
  targetConnected,
  targetBotImportSupported,
  scanImport,
  onSelectTemplate,
  onSelectImportPlan,
}: {
  targetHostKey?: string
  targetConnected?: boolean
  targetBotImportSupported?: boolean
  scanImport?: (directoryPath: string) => Promise<BotImportPlan>
  onSelectTemplate: (template: BotTemplateV2) => void
  onSelectImportPlan: (plan: BotImportPlan) => void
}) {
  const uiText = useInterfaceText()
  const { snapshot, connected: workspaceConnected, request } = useWorkspace()
  const connected = targetConnected ?? workspaceConnected
  const botImportSupported = targetBotImportSupported ?? snapshot?.botImportSupported === true
  const [mode, setMode] = useState<'templates' | 'import'>('templates')
  const [category, setCategory] = useState<'all' | BotTemplateCategory>('all')
  const [search, setSearch] = useState('')
  const [importPath, setImportPath] = useState('')
  const [importPlan, setImportPlan] = useState<BotImportPlan>()
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState('')

  useEffect(() => {
    setImportPlan(undefined)
    setScanError('')
    if (!botImportSupported && mode === 'import') setMode('templates')
  }, [targetHostKey, botImportSupported, mode])

  const filtered = useMemo(
    () =>
      CURATED_BOT_TEMPLATES.filter(
        (t) =>
          (category === 'all' || t.category === category) &&
          `${t.name} ${t.role} ${t.responsibilities}`.toLowerCase().includes(search.toLowerCase()),
      ),
    [category, search],
  )

  const runScan = async () => {
    const trimmed = importPath.trim()
    if (!trimmed || !connected) return
    setScanning(true)
    setScanError('')
    try {
      const plan = scanImport
        ? await scanImport(trimmed)
        : (
            (await request(
              '/api/bots/import/scan',
              { directoryPath: trimmed },
              Schema.Unknown,
            )) as { plan: BotImportPlan }
          ).plan
      setImportPlan(plan)
    } catch (cause) {
      setScanError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setScanning(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={mode === 'templates' ? 'default' : 'outline'}
            onClick={() => setMode('templates')}
          >
            <Sparkles className="mr-1 size-3.5" />
            {uiText('Starter Templates')} ({CURATED_BOT_TEMPLATES.length})
          </Button>
          {botImportSupported && (
            <Button
              type="button"
              size="sm"
              variant={mode === 'import' ? 'default' : 'outline'}
              onClick={() => setMode('import')}
            >
              <FolderInput className="mr-1 size-3.5" />
              {uiText('Import a Bot')}
            </Button>
          )}
        </div>
        <span className="text-micro text-muted-foreground">
          {uiText('Report first · Schedules start paused')}
        </span>
      </div>

      {mode === 'templates' ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={uiText('Search Bot templates')}
              placeholder={uiText('Search 27 starter Bot templates…')}
              className="h-8 flex-1 text-xs"
            />
            {(['all', 'engineering', 'planning', 'communication', 'dovo-native'] as const).map(
              (cat) => (
                <Button
                  key={cat}
                  type="button"
                  size="sm"
                  variant={category === cat ? 'default' : 'ghost'}
                  onClick={() => setCategory(cat)}
                >
                  {cat === 'all' ? uiText('All') : cat === 'dovo-native' ? uiText('Dovo') : cat}
                </Button>
              ),
            )}
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {filtered.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => onSelectTemplate(template)}
                className="flex flex-col items-start gap-0.5 rounded-md border border-border bg-card p-2.5 text-left text-xs transition-colors hover:border-primary/50 hover:bg-muted/40"
              >
                <div className="font-medium text-foreground">{template.name}</div>
                <div className="line-clamp-2 text-micro text-muted-foreground">{template.role}</div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <Input
              value={importPath}
              onChange={(e) => setImportPath(e.target.value)}
              aria-label={uiText('Local folder path')}
              placeholder={uiText('Local folder path (Orca, OpenBot, Claude, Codex, or Markdown)…')}
              className="h-8 flex-1 text-xs"
              disabled={!connected || scanning}
            />
            <Button
              type="button"
              size="sm"
              disabled={!connected || scanning || !importPath.trim()}
              onClick={() => void runScan()}
            >
              {uiText(scanning ? 'Scanning…' : 'Review import')}
            </Button>
          </div>
          {!!scanError && (
            <div role="alert" className="text-destructive">
              {scanError}
            </div>
          )}
          {importPlan && (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-card p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold">
                  {importPlan.suggestedName} ({importPlan.sourceKind})
                </span>
                <Button type="button" size="sm" onClick={() => onSelectImportPlan(importPlan)}>
                  {uiText('Use imported plan')}
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <div className="font-medium text-status-success">
                    {uiText('Comes over')} ({importPlan.comesOver.length})
                  </div>
                  <ul className="mt-1 space-y-0.5 text-micro text-muted-foreground">
                    {importPlan.comesOver.slice(0, 6).map((item, idx) => (
                      <li key={idx}>• {item.label}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-medium text-status-warning">
                    {uiText('Changes')} ({importPlan.changes.length})
                  </div>
                  <ul className="mt-1 space-y-0.5 text-micro text-muted-foreground">
                    {importPlan.changes.slice(0, 6).map((item, idx) => (
                      <li key={idx}>• {item.label}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="flex items-center gap-1 font-medium text-muted-foreground">
                    <ShieldAlert className="size-3" />
                    {uiText('Stays behind')} ({importPlan.staysBehind.length})
                  </div>
                  <ul className="mt-1 space-y-0.5 text-micro text-muted-foreground">
                    {importPlan.staysBehind.slice(0, 6).map((item, idx) => (
                      <li key={idx}>
                        • {item.sourcePath}: {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
