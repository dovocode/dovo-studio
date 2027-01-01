import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { ArrowLeft, ExternalLink, Search } from 'lucide-react'
import { nativeCodeColors, type ImportedCodeTheme } from '@dovo/studio-core/code-themes'
import { themeCatalogUrl, useCodeThemeCatalog } from '@dovo/studio-core/theme-catalog'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'
import {
  filterBundleThemes,
  type CodeThemePolarityFilter,
  type CodeThemePreviewSnippet,
} from './settings-refinements'

export function CodeThemeBrowser({
  onClose,
  onImport,
}: {
  onClose: () => void
  onImport: (theme: ImportedCodeTheme) => void
}) {
  const uiText = useInterfaceText()

  const catalog = useCodeThemeCatalog()
  const [error, setError] = useState('')
  const [polarityFilter, setPolarityFilter] = useState<CodeThemePolarityFilter>('all')
  const [snippetKind, setSnippetKind] = useState<CodeThemePreviewSnippet>('typescript')
  const visibleThemes = catalog.bundle
    ? filterBundleThemes(catalog.bundle.themes, polarityFilter)
    : []
  const importTheme = (theme: ImportedCodeTheme) => {
    try {
      onImport(theme)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogTitle>{uiText('Browse VS Code themes')}</DialogTitle>
        <DialogDescription>
          From{' '}
          <a
            href="https://open-vsx.org"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            Open VSX
          </a>
          , the public registry for VS Code-compatible extensions. Import colors only; extension
          code is never installed.
        </DialogDescription>
        {catalog.selected ? (
          <div className="min-h-0 flex-1 overflow-y-auto space-y-4">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                catalog.select()
                setError('')
              }}
            >
              <ArrowLeft />
              {uiText('Back to themes')}
            </Button>
            <div className="space-y-1">
              <h3 className="text-lg font-semibold break-words">
                {catalog.selected.displayName ?? catalog.selected.name}
              </h3>
              <p className="text-sm text-muted-foreground break-words">
                {catalog.selected.namespace}.{catalog.selected.name} · {catalog.selected.version}
              </p>
              <p className="text-sm text-muted-foreground">{catalog.selected.description}</p>
              <a
                href={themeCatalogUrl(catalog.selected)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm underline"
              >
                {uiText('View on Open VSX')} <ExternalLink className="size-3" />
              </a>
            </div>
            {!catalog.bundle && !catalog.bundleError && (
              <p role="status" className="text-sm text-muted-foreground">
                {uiText('Downloading theme previews…')}
              </p>
            )}
            {catalog.bundleError && (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-destructive">
                  {catalog.bundleError}
                </p>
                <Button variant="outline" size="sm" onClick={catalog.retryBundle}>
                  {uiText('Retry download')}
                </Button>
              </div>
            )}
            {catalog.bundle && catalog.bundle.themes.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-hairline bg-surface-l2 px-3 py-2 text-xs">
                <div
                  className="flex items-center gap-1"
                  role="group"
                  aria-label="Filter theme variants"
                >
                  {(['all', 'dark', 'light'] as const).map((option) => (
                    <Button
                      key={option}
                      type="button"
                      size="sm"
                      variant={polarityFilter === option ? 'secondary' : 'ghost'}
                      className="h-6 px-2 text-micro capitalize"
                      aria-pressed={polarityFilter === option}
                      onClick={() => setPolarityFilter(option)}
                    >
                      {option}
                    </Button>
                  ))}
                </div>
                <div
                  className="flex items-center gap-1"
                  role="group"
                  aria-label="Preview snippet language"
                >
                  {(
                    [
                      ['typescript', 'TypeScript'],
                      ['diff', 'Git Diff'],
                      ['json', 'JSON'],
                      ['shell', 'Shell'],
                    ] as const
                  ).map(([id, label]) => (
                    <Button
                      key={id}
                      type="button"
                      size="sm"
                      variant={snippetKind === id ? 'secondary' : 'ghost'}
                      className="h-6 px-2 text-micro"
                      aria-pressed={snippetKind === id}
                      onClick={() => setSnippetKind(id)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {catalog.bundle && visibleThemes.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No {polarityFilter} variants in this extension bundle.
              </p>
            )}
            {visibleThemes.map((theme) => {
              const colors = nativeCodeColors(theme)
              return (
                <div key={theme.name} className="overflow-hidden rounded-xl border">
                  <div className="flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <p className="font-medium break-words">{theme.label}</p>
                      <p className="text-xs text-muted-foreground">
                        {theme.type === 'dark' ? uiText('Dark') : uiText('Light')}
                        {theme.source?.license ? ` · ${theme.source.license}` : ''}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      aria-label={`Import ${theme.label}`}
                      onClick={() => importTheme(theme)}
                    >
                      Import
                    </Button>
                  </div>
                  <pre
                    aria-label={`${theme.label} preview`}
                    className="overflow-x-auto p-4 text-xs leading-6"
                    style={{ background: colors.background, color: colors.text }}
                  >
                    {snippetKind === 'typescript' && (
                      <>
                        <span style={{ color: colors.comment }}>// TypeScript preview</span>
                        {'\n'}
                        <span style={{ color: colors.keyword }}>const</span>{' '}
                        <span style={{ color: colors.function }}>greet</span>
                        {' = ('}
                        <span style={{ color: colors.type }}>name</span>
                        {': '}
                        <span style={{ color: colors.type }}>string</span>
                        {') => '}
                        <span style={{ color: colors.string }}>"Hello "</span>
                        {' + name;\n'}
                        <span style={{ color: colors.function }}>greet</span>
                        {'('}
                        <span style={{ color: colors.string }}>"Dovo"</span>
                        {');'}
                      </>
                    )}
                    {snippetKind === 'diff' && (
                      <>
                        <span style={{ color: colors.comment }}>@@ -12,3 +12,4 @@</span>
                        {'\n'}
                        <span style={{ color: colors.text }}> const timeoutMs = 5000</span>
                        {'\n'}
                        <span style={{ color: colors.keyword }}>-return retry(request)</span>
                        {'\n'}
                        <span style={{ color: colors.string }}>
                          +return retry(request, {'{'} timeoutMs {'}'})
                        </span>
                      </>
                    )}
                    {snippetKind === 'json' && (
                      <>
                        {'{\n  '}
                        <span style={{ color: colors.type }}>"runtime"</span>
                        {': '}
                        <span style={{ color: colors.string }}>"http://100.64.0.12:4173"</span>
                        {',\n  '}
                        <span style={{ color: colors.type }}>"paired"</span>
                        {': '}
                        <span style={{ color: colors.keyword }}>true</span>
                        {',\n  '}
                        <span style={{ color: colors.type }}>"threads"</span>
                        {': '}
                        <span style={{ color: colors.function }}>14</span>
                        {'\n}'}
                      </>
                    )}
                    {snippetKind === 'shell' && (
                      <>
                        <span style={{ color: colors.comment }}># Run changed checks</span>
                        {'\n'}
                        <span style={{ color: colors.function }}>pnpm</span>{' '}
                        <span style={{ color: colors.keyword }}>check:changed</span>
                        {' && '}
                        <span style={{ color: colors.function }}>echo</span>{' '}
                        <span style={{ color: colors.string }}>"Ready"</span>
                      </>
                    )}
                  </pre>
                </div>
              )
            })}
            {catalog.bundle?.warnings.map((warning, index) => (
              <p key={index} className="text-xs text-muted-foreground">
                {warning}
              </p>
            ))}
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                autoFocus
                aria-label={uiText('Search VS Code themes')}
                placeholder={uiText('Search themes or publishers…')}
                value={catalog.query}
                onChange={(event) => catalog.setQuery(event.target.value)}
                className="pl-9"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto space-y-1">
              {catalog.page?.extensions.map((extension) => (
                <button
                  type="button"
                  key={`${extension.namespace}.${extension.name}`}
                  onClick={() => catalog.select(extension)}
                  className="w-full rounded-lg p-3 text-left hover:bg-muted focus-visible:outline-ring focus-visible:outline-2"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-medium break-words">
                      {extension.displayName ?? extension.name}
                    </span>
                    {extension.downloadCount !== undefined && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {extension.downloadCount.toLocaleString()} downloads
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground break-words">
                    {extension.namespace}.{extension.name}
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {extension.description}
                  </p>
                </button>
              ))}
              {catalog.loading && (
                <p role="status" className="p-3 text-sm text-muted-foreground">
                  {uiText('Loading themes…')}
                </p>
              )}
              {catalog.error && (
                <div className="space-y-2 p-3">
                  <p role="alert" className="text-sm text-destructive">
                    {catalog.error}
                  </p>
                  <Button variant="outline" size="sm" onClick={catalog.retry}>
                    {uiText('Retry search')}
                  </Button>
                </div>
              )}
              {!catalog.loading && !catalog.error && catalog.page?.extensions.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">
                  {uiText('No code themes found. Try another name.')}
                </p>
              )}
              {!catalog.loading &&
                !catalog.error &&
                catalog.page &&
                catalog.page.offset + 20 < catalog.page.totalSize && (
                  <Button variant="outline" size="sm" onClick={catalog.more}>
                    {uiText('Load more themes')}
                  </Button>
                )}
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
