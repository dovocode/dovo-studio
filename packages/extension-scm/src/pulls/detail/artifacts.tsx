import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  artifactPreviewHtml,
  isValidPullArtifactName,
  pullArtifactCommitStatus,
  pullArtifactFormatLabel,
  pullArtifactUrl,
  type ArtifactPreviewTheme,
  type PullArtifact,
  type PullArtifactCommitScope,
  type PullArtifactDetailResponse,
  type PullArtifactMutationResponse,
  type PullArtifactsListResponse,
  type PullArtifactType,
  type PullArtifactVersion,
  type PullDetail,
} from '@dovo/protocol'
import { formatDateTime, useAppPreferences, useResolvedTheme } from '@dovo/studio-core'
import { studioThemes } from '@dovo/studio-core/themes'
import { Badge, Button, Checkbox, ChoicePicker, Input, MessageResponse } from '@dovo/studio-ui'
import {
  ArrowUpRight,
  Code2,
  Eye,
  FileCode2,
  FileText,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react'

export type PullArtifactsApi = {
  list: (
    commitScope?: PullArtifactCommitScope,
    expectedDestination?: string,
  ) => Promise<PullArtifactsListResponse>
  detail: (
    artifactNumber: number,
    expectedDestination?: string,
  ) => Promise<PullArtifactDetailResponse>
  upsert: (
    input: {
      name: string
      type: PullArtifactType
      body: string
      commitOid?: string
    },
    expectedDestination?: string,
  ) => Promise<PullArtifactMutationResponse>
  update: (
    input: {
      artifactNumber: number
      body?: string
      commitOid?: string
    },
    expectedDestination?: string,
  ) => Promise<PullArtifactMutationResponse>
  remove: (artifactNumber: number, expectedDestination?: string) => Promise<{ ok: boolean }>
}

type ComposerState =
  | {
      mode: 'create'
      name: string
      type: PullArtifactType
      body: string
      attachHeadCommit: boolean
    }
  | {
      mode: 'edit'
      artifactNumber: number
      name: string
      type: PullArtifactType
      body: string
      attachHeadCommit: boolean
    }

function usePullArtifactPreviewTheme(): ArtifactPreviewTheme {
  const { themePalette } = useAppPreferences()
  const mode = useResolvedTheme()
  const colors = studioThemes[themePalette][mode]
  return useMemo(
    () => ({
      mode,
      background: colors.background,
      foreground: colors.foreground,
      surface: colors.card,
      border: colors.border,
      accent: colors.primary,
    }),
    [mode, colors],
  )
}

function CommitBadge({ commitOid, headSha }: { commitOid?: string; headSha?: string }) {
  const status = pullArtifactCommitStatus({ commitOid }, headSha)
  if (status === 'unassociated') {
    return (
      <Badge variant="outline" className="px-1.5 py-0 text-micro font-normal text-ink-tertiary">
        No commit
      </Badge>
    )
  }
  if (status === 'outdated') {
    return (
      <Badge
        variant="secondary"
        className="border border-status-warning/35 bg-status-warning/10 px-1.5 py-0 font-mono text-micro font-normal text-status-warning"
        title={`Associated with older commit ${commitOid}`}
      >
        Outdated · {commitOid?.slice(0, 7)}
      </Badge>
    )
  }
  return (
    <Badge
      variant="secondary"
      className="border border-status-success/30 bg-status-success/10 px-1.5 py-0 font-mono text-micro font-normal text-status-success"
      title={commitOid ? `Matches head commit ${commitOid}` : undefined}
    >
      Current{commitOid ? ` · ${commitOid.slice(0, 7)}` : ''}
    </Badge>
  )
}

export function PullArtifactsPanel({
  detail,
  api,
  active,
  readConnected,
  initialArtifactNumber,
  onCountChange,
}: {
  detail: PullDetail
  api: PullArtifactsApi
  active: boolean
  readConnected: boolean
  initialArtifactNumber?: number
  onCountChange?: (count: number | undefined) => void
}) {
  const uiText = useInterfaceText()

  const previewTheme = usePullArtifactPreviewTheme()
  const [commitScope, setCommitScope] = useState<PullArtifactCommitScope>('current')
  const [items, setItems] = useState<PullArtifact[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedNumber, setSelectedNumber] = useState<number | undefined>(initialArtifactNumber)
  const [versionsByNumber, setVersionsByNumber] = useState<Record<number, PullArtifactVersion[]>>(
    {},
  )
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [selectedVersion, setSelectedVersion] = useState<number | 'latest'>('latest')
  const [showSource, setShowSource] = useState(false)
  const [composer, setComposer] = useState<ComposerState | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const loadSeq = useRef(0)
  const detailSeq = useRef(0)

  const expectedDestination = detail.destination ?? detail.pull.destination
  const fileBaseURL =
    detail.fileBaseUrl ?? `${detail.pull.repositoryUrl}/blob/${detail.pull.headSha}/`

  const loadList = useCallback(
    async (scope: PullArtifactCommitScope) => {
      if (!readConnected) return
      const seq = ++loadSeq.current
      setLoading(true)
      setError('')
      try {
        const result = await api.list(scope, expectedDestination)
        if (seq !== loadSeq.current) return
        setItems(result.items)
        setLoaded(true)
        onCountChange?.(result.items.length)
        setSelectedNumber((current) => {
          if (current !== undefined && result.items.some((item) => item.number === current)) {
            return current
          }
          if (
            initialArtifactNumber !== undefined &&
            result.items.some((item) => item.number === initialArtifactNumber)
          ) {
            return initialArtifactNumber
          }
          return result.items[0]?.number
        })
      } catch (cause) {
        if (seq !== loadSeq.current) return
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (seq === loadSeq.current) setLoading(false)
      }
    },
    [api, expectedDestination, initialArtifactNumber, onCountChange, readConnected],
  )

  useEffect(() => {
    if (!active || !readConnected) return
    void loadList(commitScope)
  }, [active, readConnected, commitScope, detail.pull.headSha, loadList])

  useEffect(() => {
    if (initialArtifactNumber !== undefined) {
      setSelectedNumber(initialArtifactNumber)
      setSelectedVersion('latest')
    }
  }, [initialArtifactNumber])

  const selected = useMemo(
    () => items.find((item) => item.number === selectedNumber) ?? items[0],
    [items, selectedNumber],
  )

  useEffect(() => {
    setSelectedVersion('latest')
    setConfirmDelete(false)
    setSaveError('')
    if (!active || !readConnected || !selected) return
    const artifactNumber = selected.number
    const seq = ++detailSeq.current
    setVersionsLoading(true)
    void api
      .detail(artifactNumber, expectedDestination)
      .then((res) => {
        if (seq !== detailSeq.current) return
        setVersionsByNumber((current) => ({ ...current, [artifactNumber]: res.versions }))
      })
      .catch(() => {
        // Keep the list view functional even if version history could not be fetched.
      })
      .finally(() => {
        if (seq === detailSeq.current) setVersionsLoading(false)
      })
  }, [active, readConnected, selected?.number, selected?.updatedAt, api, expectedDestination])

  const versions = selected ? (versionsByNumber[selected.number] ?? []) : []
  const activeVersion =
    selectedVersion === 'latest' ? undefined : versions.find((v) => v.version === selectedVersion)

  const displayBody = activeVersion ? activeVersion.body : (selected?.body ?? '')
  const displayCommitOid = activeVersion ? activeVersion.commitOid : selected?.commitOid
  const displayUpdatedAt = activeVersion ? activeVersion.createdAt : selected?.updatedAt
  const displayActor = activeVersion
    ? activeVersion.actor?.login
    : (selected?.updatedBy?.login ?? selected?.creator?.login)

  const openCreate = () => {
    setSaveError('')
    setConfirmDelete(false)
    setComposer({
      mode: 'create',
      name: '',
      type: 'generic',
      body: '',
      attachHeadCommit: true,
    })
  }

  const openEdit = (artifact: PullArtifact) => {
    setSaveError('')
    setConfirmDelete(false)
    setComposer({
      mode: 'edit',
      artifactNumber: artifact.number,
      name: artifact.name,
      type: artifact.type,
      body: artifact.body,
      attachHeadCommit: Boolean(artifact.commitOid ?? detail.pull.headSha),
    })
  }

  const handleLoadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !composer) return
    const text = await file.text()
    const isHtml = /\.html?$/i.test(file.name)
    const suggestedName = file.name
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9 ._-]+/g, ' ')
      .trim()
    setComposer((current) => {
      if (!current) return current
      if (current.mode === 'create') {
        return {
          ...current,
          name: current.name || suggestedName,
          type: isHtml ? 'embedded_html' : 'generic',
          body: text,
        }
      }
      return { ...current, body: text }
    })
  }

  const submitComposer = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!composer || !readConnected || saving) return
    const body = composer.body
    if (!body.trim()) {
      setSaveError('Enter Markdown or HTML content before publishing.')
      return
    }
    if (composer.mode === 'create') {
      const name = composer.name.trim()
      if (!isValidPullArtifactName(name)) {
        setSaveError(
          'Artifact name must be 1–231 characters (letters, numbers, spaces, periods, hyphens, or underscores, and not digits only).',
        )
        return
      }
    }
    setSaving(true)
    setSaveError('')
    try {
      const commitOid = composer.attachHeadCommit ? detail.pull.headSha : undefined
      const response =
        composer.mode === 'create'
          ? await api.upsert(
              {
                name: composer.name.trim(),
                type: composer.type,
                body,
                ...(commitOid ? { commitOid } : {}),
              },
              expectedDestination,
            )
          : await api.update(
              {
                artifactNumber: composer.artifactNumber,
                body,
                ...(commitOid ? { commitOid } : {}),
              },
              expectedDestination,
            )
      setComposer(null)
      setSelectedNumber(response.artifact.number)
      setSelectedVersion('latest')
      await loadList(commitScope)
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (artifact: PullArtifact) => {
    if (!readConnected || deleting) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setDeleting(true)
    setError('')
    try {
      await api.remove(artifact.number, expectedDestination)
      setConfirmDelete(false)
      setVersionsByNumber((current) => {
        const next = { ...current }
        delete next[artifact.number]
        return next
      })
      await loadList(commitScope)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Artifact commit filter"
            className="inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 p-0.5"
          >
            {(
              [
                { id: 'current', label: 'Current commit' },
                { id: 'all', label: 'All commits' },
              ] as const
            ).map((option) => (
              <Button
                key={option.id}
                size="sm"
                variant="ghost"
                aria-pressed={commitScope === option.id}
                className={`h-6 px-2.5 text-xs ${
                  commitScope === option.id
                    ? 'bg-surface-l3 text-ink-primary shadow-xs hover:bg-surface-l3'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
                onClick={() => setCommitScope(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-ink-secondary"
            disabled={!readConnected || loading}
            onClick={() => void loadList(commitScope)}
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            {uiText('Refresh')}
          </Button>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l3 text-xs hover:bg-control-hover"
          disabled={!readConnected}
          onClick={openCreate}
        >
          <Plus className="size-3.5" />
          Publish artifact
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
        >
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
          {readConnected && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-xs"
              onClick={() => void loadList(commitScope)}
            >
              {uiText('Retry')}
            </Button>
          )}
        </div>
      )}

      {composer && (
        <form
          aria-label={composer.mode === 'create' ? 'Publish PR artifact' : 'Update PR artifact'}
          onSubmit={(event) => void submitComposer(event)}
          className="space-y-3 rounded-[var(--radius-card)] border border-border-default bg-surface-l3 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink-primary">
              {composer.mode === 'create'
                ? 'Publish pull request artifact'
                : `Update "${composer.name}"`}
            </h3>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.html,.htm,.txt"
                className="hidden"
                onChange={(event) => void handleLoadFile(event)}
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                Load file
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setComposer(null)}
              >
                {uiText('Cancel')}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
            <label className="space-y-1 text-xs text-ink-secondary">
              <span>{uiText('Name')}</span>
              <Input
                aria-label="Artifact name"
                value={composer.name}
                disabled={composer.mode === 'edit' || saving}
                placeholder="e.g. Visual Diff or Assessment"
                onChange={(event) =>
                  setComposer((current) =>
                    current && current.mode === 'create'
                      ? { ...current, name: event.target.value }
                      : current,
                  )
                }
              />
            </label>
            <label className="space-y-1 text-xs text-ink-secondary">
              <span>Format</span>
              <ChoicePicker
                aria-label="Artifact format"
                value={composer.type}
                disabled={composer.mode === 'edit' || saving}
                onValueChange={(value) =>
                  setComposer((current) =>
                    current && current.mode === 'create'
                      ? {
                          ...current,
                          type: value === 'embedded_html' ? 'embedded_html' : 'generic',
                        }
                      : current,
                  )
                }
              >
                <option value="generic">Markdown</option>
                <option value="embedded_html">Interactive HTML</option>
              </ChoicePicker>
            </label>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
            <Checkbox
              checked={composer.attachHeadCommit}
              disabled={saving}
              onCheckedChange={(value) =>
                setComposer((current) =>
                  current ? { ...current, attachHeadCommit: value === true } : current,
                )
              }
            />
            <span>
              Associate with head commit{' '}
              <code className="rounded bg-surface-l2 px-1 py-0.5 font-mono text-micro">
                {detail.pull.headSha.slice(0, 7)}
              </code>
            </span>
          </label>

          <label className="block space-y-1 text-xs text-ink-secondary">
            <span>{composer.type === 'embedded_html' ? 'HTML source' : 'Markdown content'}</span>
            <textarea
              aria-label="Artifact content"
              rows={8}
              disabled={saving}
              value={composer.body}
              onChange={(event) =>
                setComposer((current) =>
                  current ? { ...current, body: event.target.value } : current,
                )
              }
              placeholder={
                composer.type === 'embedded_html'
                  ? '<!doctype html>\n<html><body>...</body></html>'
                  : '## Summary\n\nWhat changed and how it was verified…'
              }
              className="w-full rounded-[var(--radius-control)] border border-border-default bg-surface-l1 p-2.5 font-mono text-xs text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
            />
          </label>

          {saveError && (
            <p role="alert" className="text-xs text-destructive">
              {saveError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-micro text-ink-tertiary">
              {composer.mode === 'create'
                ? 'Publishing with an existing name updates your artifact with a new version.'
                : 'Updating adds a new retained version on GitHub (artifact type stays immutable).'}
            </span>
            <Button type="submit" size="sm" disabled={!readConnected || saving}>
              {saving
                ? 'Publishing…'
                : composer.mode === 'create'
                  ? 'Publish artifact'
                  : 'Save new version'}
            </Button>
          </div>
        </form>
      )}

      {loading && !loaded && (
        <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-4 py-8 text-center text-xs text-ink-secondary">
          Loading pull request artifacts…
        </div>
      )}

      {loaded && !items.length && !error && !composer && (
        <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            {commitScope === 'current'
              ? 'No artifacts for the current commit'
              : 'No pull request artifacts yet'}
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-ink-secondary">
            {commitScope === 'current'
              ? 'Artifacts attached to earlier commits are hidden by default. Switch to All commits to inspect previous versions, or publish a Markdown or HTML report.'
              : 'Attach Markdown summaries, architecture diagrams, or self-contained HTML demos and visual diffs to this pull request.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {commitScope === 'current' && (
              <Button size="sm" variant="outline" onClick={() => setCommitScope('all')}>
                Show all commits
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={!readConnected} onClick={openCreate}>
              <Plus className="size-3.5" />
              Publish artifact
            </Button>
          </div>
        </div>
      )}

      {items.length > 0 && selected && (
        <div className="grid items-start gap-4 @4xl/pr-detail:grid-cols-[260px_minmax(0,1fr)]">
          <nav
            aria-label="Pull request artifacts"
            className="space-y-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-2"
          >
            {items.map((item) => {
              const isSelected = item.number === selected.number
              const Icon = item.type === 'embedded_html' ? FileCode2 : FileText
              return (
                <button
                  key={item.number}
                  type="button"
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => {
                    setSelectedNumber(item.number)
                    setShowSource(false)
                  }}
                  className={`flex w-full flex-col gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-2 text-left transition-colors ${
                    isSelected
                      ? 'border-primary/40 bg-surface-selection text-ink-primary'
                      : 'border-transparent text-ink-secondary hover:bg-control-hover/60 hover:text-ink-primary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-primary">
                      <Icon className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-micro">
                      {pullArtifactFormatLabel(item.type)}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-tertiary">
                    <CommitBadge commitOid={item.commitOid} headSha={detail.pull.headSha} />
                    {item.creator?.login && <span className="truncate">{item.creator.login}</span>}
                  </div>
                </button>
              )
            })}
          </nav>

          <section
            aria-label={`Artifact ${selected.name}`}
            className="min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-4 py-2.5">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-sm font-medium text-ink-primary">{selected.name}</h3>
                  <Badge variant="secondary" className="px-1.5 py-0 text-micro">
                    {pullArtifactFormatLabel(selected.type)}
                  </Badge>
                  <CommitBadge commitOid={displayCommitOid} headSha={detail.pull.headSha} />
                </div>
                <p className="text-micro text-ink-tertiary">
                  {displayActor ? `Updated by ${displayActor}` : 'Artifact'}
                  {displayUpdatedAt
                    ? ` · ${formatDateTime(displayUpdatedAt, { dateStyle: 'medium', timeStyle: 'short' })}`
                    : ''}
                  {versions.length > 1 ? ` · ${versions.length} versions` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {versions.length > 1 && (
                  <div className="flex items-center gap-1">
                    <History className="size-3.5 text-ink-tertiary" aria-hidden="true" />
                    <ChoicePicker
                      aria-label="Artifact version"
                      value={String(selectedVersion)}
                      disabled={versionsLoading}
                      onValueChange={(value) =>
                        setSelectedVersion(value === 'latest' ? 'latest' : Number(value))
                      }
                    >
                      <option value="latest">Latest (v{versions[0]?.version})</option>
                      {versions.slice(1).map((ver) => (
                        <option key={ver.version} value={String(ver.version)}>
                          v{ver.version}
                          {ver.commitOid ? ` · ${ver.commitOid.slice(0, 7)}` : ''}
                        </option>
                      ))}
                    </ChoicePicker>
                  </div>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  aria-pressed={showSource}
                  onClick={() => setShowSource((current) => !current)}
                >
                  {showSource ? <Eye className="size-3.5" /> : <Code2 className="size-3.5" />}
                  {showSource ? uiText('Preview') : 'Source'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  disabled={!readConnected}
                  onClick={() => openEdit(selected)}
                >
                  <Pencil className="size-3.5" />
                  {uiText('Edit')}
                </Button>
                <Button
                  size="sm"
                  variant={confirmDelete ? 'destructive' : 'ghost'}
                  className="h-7 px-2 text-xs"
                  disabled={!readConnected || deleting}
                  onClick={() => void handleDelete(selected)}
                >
                  <Trash2 className="size-3.5" />
                  {deleting ? 'Deleting…' : confirmDelete ? 'Confirm delete' : uiText('Delete')}
                </Button>
                <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs">
                  <a
                    href={selected.url ?? pullArtifactUrl(detail.pull.url, selected.number)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    GitHub
                    <ArrowUpRight className="size-3.5" />
                  </a>
                </Button>
              </div>
            </header>

            {showSource ? (
              <div className="max-h-[70vh] overflow-auto bg-surface-l1 p-4">
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-ink-primary">
                  <code>{displayBody}</code>
                </pre>
              </div>
            ) : selected.type === 'embedded_html' ? (
              <iframe
                key={`${selected.number}:${selectedVersion}:${selected.updatedAt}:${previewTheme.mode}`}
                title={selected.name}
                className="h-[68vh] min-h-[420px] w-full border-0 bg-background"
                sandbox="allow-scripts allow-downloads"
                referrerPolicy="no-referrer"
                srcDoc={artifactPreviewHtml(displayBody, previewTheme)}
              />
            ) : (
              <div className="min-w-0 px-5 py-4 text-sm leading-relaxed">
                <MessageResponse baseURL={detail.pull.url} fileBaseURL={fileBaseURL}>
                  {displayBody || '_Empty artifact._'}
                </MessageResponse>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
