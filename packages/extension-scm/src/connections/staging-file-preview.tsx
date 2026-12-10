import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import {
  RuntimeRequestError,
  filePreviewSchema,
  fileSizeLabel,
  type FilePreview,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { useDiffOptions } from '@dovo/studio-ui/code-themes'
import { PullPatch } from '../pulls/detail/patch'

export function StagingFilePreview({
  repositoryId,
  taskId,
  path,
  comparison,
  paths,
  onNavigate,
  onBack,
}: {
  repositoryId: string
  taskId?: string
  path: string
  comparison: 'staged' | 'unstaged'
  paths: readonly string[]
  onNavigate: (path: string) => void
  onBack: () => void
}) {
  const uiText = useInterfaceText()

  const { request, connected, snapshot } = useWorkspace()
  const diffs = useDiffOptions()
  const [split, setSplit] = useState(diffs.defaultSplit)
  const [fullPath, setFullPath] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    path: string
    full: boolean
    preview?: FilePreview
    error?: string
    unsupported?: true
  } | null>(null)
  const supportsFastPatch = snapshot?.fastPatchPreviewSupported === true
  const full = fullPath === `${comparison}:${path}`
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => back.current?.focus(), [])
  useEffect(() => {
    let active = true
    setResult(null)
    if (connected)
      void request(
        '/api/scm/file-preview',
        {
          repositoryId,
          taskId,
          path,
          comparison,
          ...(full ? { full: true } : supportsFastPatch ? { patchOnly: true } : {}),
        },
        filePreviewSchema,
      ).then(
        (preview) => {
          if (active) setResult({ path, full, preview })
        },
        (error: unknown) => {
          if (active)
            setResult(
              error instanceof RuntimeRequestError && [404, 405].includes(error.status ?? 0)
                ? { path, full, unsupported: true }
                : { path, full, error: String(error) },
            )
        },
      )
    return () => {
      active = false
    }
  }, [request, connected, repositoryId, taskId, path, comparison, full, supportsFastPatch, attempt])
  const currentResult = result?.path === path && result.full === full ? result : null
  const preview = connected ? currentResult?.preview : undefined
  const position = paths.indexOf(path)
  const previous = position > 0 ? paths[position - 1] : undefined
  const next = position >= 0 ? paths[position + 1] : undefined
  const complete =
    preview &&
    [preview.before, preview.after].every(
      (side) => !side || (side.kind === 'text' && !side.truncated),
    )
  const truncatedText = Boolean(
    preview &&
    [preview.before, preview.after].some((side) => side?.kind === 'text' && side.truncated),
  )
  // PullPatch supplies safe filenames itself and expects only unified diff hunks.
  const hunkStart = preview?.patch?.search(/^@@ /m) ?? -1
  const patch = hunkStart >= 0 ? preview?.patch?.slice(hunkStart) : undefined
  const noTextChanges = Boolean(
    complete &&
    !patch &&
    (preview?.patch === '' ||
      (preview?.before && preview?.after && preview.before.text === preview.after.text)),
  )
  return (
    <section
      aria-label={`${comparison === 'staged' ? 'Staged' : 'Unstaged'} file review`}
      className="flex h-full min-h-0 min-w-0 flex-col gap-3 pt-1"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <Button ref={back} size="sm" variant="ghost" onClick={onBack}>
          ← Back to staging
        </Button>
        <div className="flex items-center gap-2">
          {complete && patch && (
            <Button
              size="sm"
              variant={split ? 'secondary' : 'ghost'}
              className="h-7 px-2 text-xs"
              aria-label="Split diff"
              aria-pressed={split}
              onClick={() => setSplit((value) => !value)}
            >
              Split
            </Button>
          )}
          <nav
            aria-label={`${comparison === 'staged' ? 'Staged' : 'Unstaged'} file navigation`}
            className="flex items-center gap-2"
          >
            <Button
              size="sm"
              variant="outline"
              disabled={!previous}
              onClick={() => {
                if (previous) onNavigate(previous)
              }}
            >
              {uiText('Previous')}
            </Button>
            <span aria-live="polite" aria-atomic="true" className="text-xs text-muted-foreground">
              {position >= 0 ? `${position + 1} of ${paths.length}` : 'File no longer listed'}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={!next}
              onClick={() => {
                if (next) onNavigate(next)
              }}
            >
              {uiText('Next')}
            </Button>
          </nav>
        </div>
      </div>
      <div className="shrink-0">
        <h3 className="break-all font-mono text-xs font-medium">{path}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {comparison === 'staged'
            ? 'Staged changes · HEAD → index'
            : 'Unstaged changes · index → working file'}
        </p>
      </div>
      {!connected ? (
        <p role="status" className="text-xs text-muted-foreground">
          Connect to the runtime to review this file.
        </p>
      ) : currentResult?.unsupported ? (
        <p role="status" className="text-xs text-muted-foreground">
          Update Dovo on this computer to review staged and unstaged changes. Your commit draft and
          selections are kept.
        </p>
      ) : currentResult?.error ? (
        <div className="space-y-2 text-xs">
          <p role="alert" className="break-words text-destructive">
            Could not load this comparison: {currentResult.error}
          </p>
          <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            Retry preview
          </Button>
        </div>
      ) : !preview ? (
        <p role="status" className="text-xs text-muted-foreground">
          Loading comparison…
        </p>
      ) : (
        <div className="flex max-h-[70dvh] min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border">
          {complete && patch ? (
            <PullPatch
              file={{
                path,
                patch,
                status: !preview.before ? 'added' : !preview.after ? 'removed' : 'modified',
                additions: 0,
                deletions: 0,
              }}
              split={split}
              virtualized
              allowInlineComment={false}
              allowInlineRange={false}
            />
          ) : (
            <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-xs">
              {truncatedText && supportsFastPatch && !full && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setFullPath(`${comparison}:${path}`)}
                  >
                    Load full diff
                  </Button>
                  <span className="text-muted-foreground">
                    Files over 2 MB show a compact preview. Full diffs support up to 8 MB per side.
                  </span>
                </div>
              )}
              {noTextChanges && (
                <p className="text-muted-foreground">
                  No text changes. The file mode or type may have changed.
                </p>
              )}
              {(['before', 'after'] as const).map((name) => {
                const side = preview[name]
                return (
                  <section key={name} className="min-w-0 space-y-2">
                    <h4 className="font-medium">
                      {name === 'before'
                        ? comparison === 'staged'
                          ? 'HEAD'
                          : 'Index'
                        : comparison === 'staged'
                          ? 'Index'
                          : 'Working file'}
                      {side && ` · ${fileSizeLabel(side.size)}`}
                    </h4>
                    {!side ? (
                      <p className="text-muted-foreground">File absent.</p>
                    ) : side.image ? (
                      <img
                        src={side.image}
                        alt={`${name} preview of ${path}`}
                        className="max-h-64 max-w-full object-contain"
                      />
                    ) : side.text !== undefined ? (
                      <pre className="overflow-auto whitespace-pre rounded-md border p-2.5 font-mono">
                        {side.text || '(empty file)'}
                      </pre>
                    ) : (
                      <p className="text-muted-foreground">
                        {side.notice ?? 'Binary file. No text preview available.'}
                      </p>
                    )}
                    {side?.truncated && (
                      <p className="text-muted-foreground">
                        First 64 KB shown. This compact preview omits the rest of this side.
                      </p>
                    )}
                  </section>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
