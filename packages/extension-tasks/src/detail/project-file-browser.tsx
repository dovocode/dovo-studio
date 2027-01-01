import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Effect } from 'effect'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import type { ProjectContentSearch, ChangedFile } from '@dovo/protocol'
import { Button, Input, SearchField, FileTypeIcon, FileChangeCounts } from '@dovo/studio-ui'
import { ProjectDirectoryTree } from './project-directory-tree'
import { ArrowUp, ChevronDown, ChevronRight } from 'lucide-react'
import { fileStats } from '../files/presentation'

function globPatternToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/^\.\/+/, '')
  let regex = '^'
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?'
          i += 2
        } else {
          regex += '.*'
          i += 1
        }
      } else {
        regex += '[^/]*'
      }
    } else if (ch === '?') {
      regex += '[^/]'
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`
    } else {
      regex += ch
    }
  }
  regex += '$'
  return new RegExp(regex, 'i')
}

export function matchesPathGlobFilter(filePath: string, globSpec: string): boolean {
  const tokens = globSpec
    .split(/[,\s]+/)
    .map((token) => token.trim())
    .filter(Boolean)
  if (!tokens.length) return true
  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\.\/+/, '')
  const basename = normalizedPath.split('/').at(-1) ?? normalizedPath
  const positives: RegExp[] = []
  const negatives: RegExp[] = []
  for (const token of tokens) {
    const negated = token.startsWith('!')
    const pattern = negated ? token.slice(1).trim() : token
    if (!pattern) continue
    const compiled = globPatternToRegExp(pattern)
    if (negated) negatives.push(compiled)
    else positives.push(compiled)
  }
  const testPattern = (re: RegExp, raw: string) =>
    raw.includes('/') ? re.test(normalizedPath) : re.test(normalizedPath) || re.test(basename)
  const rawPositives = tokens.filter((token) => !token.startsWith('!'))
  const rawNegatives = tokens
    .filter((token) => token.startsWith('!'))
    .map((token) => token.slice(1).trim())
    .filter(Boolean)
  if (positives.length > 0 && !positives.some((re, idx) => testPattern(re, rawPositives[idx]!))) {
    return false
  }
  if (negatives.some((re, idx) => testPattern(re, rawNegatives[idx]!))) {
    return false
  }
  return true
}

export function groupContentMatchesByFile<T extends { path: string }>(
  matches: readonly T[],
): Array<{ path: string; matches: T[] }> {
  const groups = new Map<string, T[]>()
  for (const match of matches) {
    const existing = groups.get(match.path)
    if (existing) existing.push(match)
    else groups.set(match.path, [match])
  }
  return Array.from(groups, ([path, grouped]) => ({ path, matches: grouped }))
}

function selectProjectFileBrowserWorkspace(store: WorkspaceContextValue) {
  return {
    requestEffect: store.requestEffect,
    connected: store.connected,
    connection: store.connection,
    activeRuntimeId: store.activeRuntimeId,
    projectContentSearchOptionsSupported:
      store.snapshot?.projectContentSearchOptionsSupported === true,
  }
}

export function ProjectFileBrowser({
  taskId,
  checkoutId,
  revision,
  disabled,
  onSelect,
  onOpenInNewTab,
  folder = '',
  onPreviewFolder,
  selected,
  changedFiles,
}: {
  taskId: string
  checkoutId?: string
  revision: number
  disabled?: boolean
  selected: string
  changedFiles: readonly ChangedFile[]
  onSelect: (path: string, line?: number) => void
  onOpenInNewTab?: (path: string) => void
  folder?: string
  onPreviewFolder: (path: string) => void
}) {
  const uiText = useInterfaceText()
  const parentFolderButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    parentFolderButton.current?.focus({ preventScroll: true })
  }, [folder])

  const {
    requestEffect,
    connected,
    connection,
    activeRuntimeId,
    projectContentSearchOptionsSupported,
  } = useSelectedWorkspace(selectProjectFileBrowserWorkspace)
  const changed = useMemo(
    () => new Map(changedFiles.map((file) => [file.path, file])),
    [changedFiles],
  )
  const stats = (path: string) => {
    const file = changed.get(path)
    return file ? fileStats(file) : undefined
  }
  const [mode, setMode] = useState<'files' | 'content'>('files')
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(true)
  const [useRegex, setUseRegex] = useState(false)
  const [pathGlob, setPathGlob] = useState('')
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({})
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{
    identity: string
    paths?: string[]
    content?: ProjectContentSearch
    truncated?: boolean
    error?: string
  }>()
  const serverPathGlob = projectContentSearchOptionsSupported ? pathGlob.trim() : ''
  const identity = JSON.stringify([
    activeRuntimeId,
    connection?.address,
    connection?.token,
    taskId,
    checkoutId,
    mode,
    query,
    projectContentSearchOptionsSupported ? caseSensitive : true,
    projectContentSearchOptionsSupported ? useRegex : false,
    serverPathGlob,
  ])
  const current = result?.identity === identity ? result : undefined
  useEffect(() => {
    if (!connected || !query) return
    let active = true
    const controller = new AbortController()
    const timeout = setTimeout(
      () => {
        const run = (): Effect.Effect<
          {
            paths?: string[]
            content?: ProjectContentSearch
            truncated?: boolean
          },
          Error
        > => {
          if (mode === 'content')
            return requestEffect(
              '/api/tasks/files/search-content',
              {
                id: taskId,
                checkoutId,
                query,
                ...(projectContentSearchOptionsSupported
                  ? {
                      caseSensitive,
                      regex: useRegex,
                      ...(serverPathGlob ? { pathGlob: serverPathGlob } : {}),
                    }
                  : {}),
              },
              responses.projectContentSearch,
            ).pipe(Effect.map((content) => ({ content })))
          return requestEffect(
            '/api/tasks/files/search-paths',
            { id: taskId, checkoutId, query },
            responses.projectFileList,
          ).pipe(Effect.map((paths) => ({ paths: paths.files, truncated: paths.truncated })))
        }
        const failed = (error: unknown) => {
          if (active)
            setResult((previous) => ({
              ...(previous?.identity === identity ? previous : {}),
              identity,
              error: error instanceof Error ? error.message : String(error),
            }))
        }
        void Effect.runPromise(
          run().pipe(
            Effect.match({
              onSuccess: (value) => {
                if (active) setResult({ identity, ...value })
              },
              onFailure: failed,
            }),
          ),
          { signal: controller.signal },
        ).catch(failed)
      },
      query ? 200 : 0,
    )
    return () => {
      active = false
      clearTimeout(timeout)
      controller.abort()
    }
  }, [
    requestEffect,
    connected,
    taskId,
    checkoutId,
    mode,
    query,
    caseSensitive,
    useRegex,
    serverPathGlob,
    projectContentSearchOptionsSupported,
    revision,
    retry,
    identity,
  ])
  const filteredContentGroups = useMemo(() => {
    const matches = current?.content?.matches
    if (!matches) return undefined
    const filtered = pathGlob.trim()
      ? matches.filter((match) => matchesPathGlobFilter(match.path, pathGlob))
      : matches
    return groupContentMatchesByFile(filtered)
  }, [current?.content?.matches, pathGlob])
  const folderSegments = useMemo(() => (folder ? folder.split('/').filter(Boolean) : []), [folder])
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'hidden') setRetry((value) => value + 1)
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  return (
    <>
      {folder ? (
        <div className="flex items-center gap-1.5 border-b p-2">
          <Button
            ref={parentFolderButton}
            size="sm"
            variant="ghost"
            className="size-7 shrink-0 p-0"
            aria-label={uiText('Go to parent folder')}
            onClick={() => onPreviewFolder(folderSegments.slice(0, -1).join('/'))}
          >
            <ArrowUp size={14} />
          </Button>
          <nav
            aria-label="Folder breadcrumbs"
            className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 text-xs"
          >
            <button
              type="button"
              className="rounded px-1 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => onPreviewFolder('')}
            >
              Root
            </button>
            {folderSegments.map((segment, index) => {
              const targetPath = folderSegments.slice(0, index + 1).join('/')
              const isLast = index === folderSegments.length - 1
              return (
                <span key={targetPath} className="inline-flex min-w-0 items-center gap-0.5">
                  <span aria-hidden="true" className="text-muted-foreground/60">
                    /
                  </span>
                  {isLast ? (
                    <span
                      className="truncate px-1 py-0.5 font-medium text-foreground"
                      title={folder}
                    >
                      {segment}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="truncate rounded px-1 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => onPreviewFolder(targetPath)}
                    >
                      {segment}
                    </button>
                  )}
                </span>
              )
            })}
          </nav>
        </div>
      ) : (
        <div className="space-y-2 border-b p-2">
          <div className="flex items-center gap-1" aria-label="Project search mode">
            <Button
              size="sm"
              variant="ghost"
              className={`h-7 rounded-md border px-2 text-xs ${mode === 'files' ? 'studio-selected-surface font-medium' : 'border-transparent text-muted-foreground'}`}
              aria-pressed={mode === 'files'}
              onClick={() => setMode('files')}
            >
              {uiText('Files')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={`h-7 rounded-md border px-2 text-xs ${mode === 'content' ? 'studio-selected-surface font-medium' : 'border-transparent text-muted-foreground'}`}
              aria-pressed={mode === 'content'}
              onClick={() => setMode('content')}
            >
              Code
            </Button>
            {mode === 'content' && (
              <div className="ml-auto flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!projectContentSearchOptionsSupported}
                  aria-label="Match case"
                  aria-pressed={projectContentSearchOptionsSupported ? caseSensitive : true}
                  title={
                    projectContentSearchOptionsSupported
                      ? 'Toggle case-sensitive code search'
                      : 'Update the runtime to toggle case sensitivity'
                  }
                  className={`h-6 rounded border px-1.5 font-mono text-micro ${
                    (projectContentSearchOptionsSupported ? caseSensitive : true)
                      ? 'studio-selected-surface font-medium'
                      : 'border-transparent text-muted-foreground'
                  }`}
                  onClick={() => setCaseSensitive((value) => !value)}
                >
                  Aa
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!projectContentSearchOptionsSupported}
                  aria-label="Use regular expression"
                  aria-pressed={projectContentSearchOptionsSupported ? useRegex : false}
                  title={
                    projectContentSearchOptionsSupported
                      ? 'Toggle regex code search'
                      : 'Update the runtime to use regex search'
                  }
                  className={`h-6 rounded border px-1.5 font-mono text-micro ${
                    projectContentSearchOptionsSupported && useRegex
                      ? 'studio-selected-surface font-medium'
                      : 'border-transparent text-muted-foreground'
                  }`}
                  onClick={() => setUseRegex((value) => !value)}
                >
                  .*
                </Button>
              </div>
            )}
          </div>
          <SearchField
            role="searchbox"
            aria-label={mode === 'content' ? 'Search project code' : 'Search project files'}
            placeholder={
              mode === 'content'
                ? projectContentSearchOptionsSupported && useRegex
                  ? 'Regex code search…'
                  : 'Search project code…'
                : 'Search files…'
            }
            value={query}
            onValueChange={(value) => {
              setQuery(value.slice(0, 256))
            }}
            clearLabel="Clear file search"
            className="text-xs"
          />
          {mode === 'content' && (
            <>
              <Input
                aria-label="Path glob filter"
                placeholder="Files filter (e.g. *.ts, !*.test.ts)"
                value={pathGlob}
                onChange={(event) => setPathGlob(event.target.value.slice(0, 180))}
                className="h-7 font-mono text-micro"
              />
              <p className="text-micro text-muted-foreground">
                {projectContentSearchOptionsSupported
                  ? `${caseSensitive ? 'Case-sensitive' : 'Case-insensitive'} ${useRegex ? 'regex' : 'literal'} search · up to 200 matching lines.`
                  : 'Case-sensitive literal search on this runtime · path filter applies to returned matches.'}
              </p>
            </>
          )}
        </div>
      )}
      <div
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-1.5"
        aria-label="Project file entries"
      >
        <div hidden={!!query || mode !== 'files'}>
          <ProjectDirectoryTree
            key={JSON.stringify([
              activeRuntimeId,
              connection?.address,
              connection?.token,
              taskId,
              checkoutId,
            ])}
            taskId={taskId}
            checkoutId={checkoutId}
            directory={folder}
            revision={revision}
            refresh={retry}
            active={!query && mode === 'files'}
            selected={selected}
            disabled={disabled}
            changed={changed}
            onSelect={onSelect}
            onOpenInNewTab={onOpenInNewTab}
            onPreviewFolder={onPreviewFolder}
          />
        </div>
        {!query && mode === 'files' ? null : !connected ? (
          <p className="p-2 text-xs text-muted-foreground">Reconnect to browse files.</p>
        ) : mode === 'content' && !query ? (
          <p className="p-2 text-xs text-muted-foreground">
            Enter text to search this checkout’s code.
          </p>
        ) : !current ? (
          <p role="status" className="p-2 text-xs text-muted-foreground">
            {query ? uiText('Searching…') : 'Loading folder…'}
          </p>
        ) : (
          <>
            {current.error && (
              <div>
                <p role="alert" className="p-2 text-xs text-destructive">
                  {current.error}
                </p>
                <Button
                  size="sm"
                  onClick={() => {
                    setRetry((value) => value + 1)
                  }}
                >
                  Retry file search
                </Button>
              </div>
            )}
            {current.paths?.map((path) => (
              <button
                key={path}
                type="button"
                aria-current={selected === path ? 'true' : undefined}
                data-selected={selected === path}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-xs hover:bg-accent data-[selected=true]:bg-accent"
                disabled={disabled}
                onClick={() => onSelect(path)}
              >
                <FileTypeIcon path={path} />
                <span className="min-w-0 flex-1 break-words">{path}</span>
                <FileChangeCounts {...stats(path)} />
              </button>
            ))}
            {filteredContentGroups?.map((group) => {
              const collapsed = collapsedFiles[group.path] === true
              return (
                <div key={group.path} className="mb-1">
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs font-medium hover:bg-accent"
                    onClick={() =>
                      setCollapsedFiles((prev) => ({
                        ...prev,
                        [group.path]: !prev[group.path],
                      }))
                    }
                  >
                    {collapsed ? (
                      <ChevronRight size={12} className="shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
                    )}
                    <FileTypeIcon path={group.path} />
                    <span className="min-w-0 flex-1 truncate font-mono">{group.path}</span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-micro tabular-nums text-muted-foreground">
                      {group.matches.length}
                    </span>
                  </button>
                  {!collapsed && (
                    <div className="ml-3 border-l border-border-hairline pl-1.5">
                      {group.matches.map((match) => (
                        <button
                          key={`${match.path}:${match.line}:${match.matchStart}`}
                          type="button"
                          className="flex w-full items-baseline gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent"
                          disabled={disabled}
                          onClick={() => onSelect(match.path, match.line)}
                        >
                          <span className="shrink-0 font-mono text-micro tabular-nums text-muted-foreground">
                            <span className="sr-only">{match.path}</span>:{match.line}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                            {match.excerpt.slice(0, match.matchStart)}
                            <mark>{match.excerpt.slice(match.matchStart, match.matchEnd)}</mark>
                            {match.excerpt.slice(match.matchEnd)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {(current.truncated || current.content?.truncated) && (
              <p className="p-2 text-xs text-muted-foreground">
                Some files are omitted. Narrow the search or open a smaller folder.
              </p>
            )}
            {current.paths && current.truncated === undefined && (
              <p className="p-2 text-xs text-muted-foreground">
                Listing completeness is unknown. Search covers returned files.
              </p>
            )}
            {!!current.content?.skippedFiles && (
              <p className="p-2 text-xs text-muted-foreground">
                {current.content.skippedFiles}{' '}
                {current.content.skippedFiles === 1 ? 'item' : 'items'} skipped because they changed
                or exceeded read limits.
              </p>
            )}
            {(current.paths?.length === 0 || filteredContentGroups?.length === 0) && (
              <p className="p-2 text-xs text-muted-foreground">
                {query
                  ? current.paths
                    ? current.truncated === false
                      ? 'No matching files.'
                      : 'No matching files in this listing.'
                    : 'No matches in the searched files.'
                  : 'No matching files.'}
              </p>
            )}
          </>
        )}
      </div>
    </>
  )
}
