import { useInterfaceText } from '@dovo/studio-core/interface-language'
import * as studioCore from '@dovo/studio-core'
import { useSettingsDraft, useConfirmation, type WorkspaceContextValue } from '@dovo/studio-core'
import { useHarnessInstructions } from '@dovo/studio-core/harness-instructions'
import {
  harnessInstructionReadSchema,
  providerDisplayName,
  runtimeComputerName,
  runtimeReachability,
} from '@dovo/protocol'
import { Button, ChoicePicker, Disclosure, FormField, Textarea } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Copy } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  buildSimpleFileDiffLines,
  classifyDiffLine,
  instructionMetrics,
} from './agents-refinements'

function useSelectedInstructionsWorkspace<T>(select: (store: WorkspaceContextValue) => T): T {
  const selector =
    'useWorkspaceSelector' in studioCore ? studioCore.useWorkspaceSelector : undefined
  const sameFields =
    'sameWorkspaceFields' in studioCore ? studioCore.sameWorkspaceFields : undefined
  if (typeof selector === 'function')
    return selector(
      select,
      typeof sameFields === 'function' ? (sameFields as (a: T, b: T) => boolean) : Object.is,
    )
  return select(studioCore.useWorkspace())
}

export function HarnessInstructions() {
  const uiText = useInterfaceText()

  const {
    request,
    connected,
    syncError,
    hasSnapshot,
    harnessInstructionsSupported,
    runtimeHost,
    activeRuntimeId,
    connection,
  } = useSelectedInstructionsWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    syncError: store.syncError,
    hasSnapshot: !!store.snapshot,
    harnessInstructionsSupported: store.snapshot?.harnessInstructionsSupported === true,
    runtimeHost: store.snapshot?.runtimeHost,
    activeRuntimeId: store.activeRuntimeId,
    connection: store.connection,
  }))
  const [opened, setOpened] = useState(false)
  const editor = useHarnessInstructions({
    scope: JSON.stringify([activeRuntimeId, connection?.address, connection?.token]),
    request,
    connected,
    supported: harnessInstructionsSupported && opened,
  })
  useSettingsDraft(editor.dirty, editor.busy)
  const confirm = useConfirmation(
    JSON.stringify([activeRuntimeId, editor.selected?.id, editor.draft]),
  )
  const file = editor.selected
  const draft = editor.draft
  const [copiedPath, setCopiedPath] = useState(false)
  const [compareFileId, setCompareFileId] = useState('')
  const [compareText, setCompareText] = useState<string | null>(null)
  const [compareLoading, setCompareLoading] = useState(false)
  const metrics = useMemo(() => instructionMetrics(draft?.text ?? ''), [draft?.text])

  useEffect(() => {
    if (!compareFileId || !connected || !harnessInstructionsSupported) {
      setCompareText(null)
      return
    }
    if (compareFileId === file?.id) {
      setCompareFileId('')
      setCompareText(null)
      return
    }
    let active = true
    setCompareLoading(true)
    void request(
      '/api/agents/instructions/read',
      { id: compareFileId },
      harnessInstructionReadSchema,
    )
      .then((res) => {
        if (active) setCompareText(res.text)
      })
      .catch(() => {
        if (active) setCompareText(null)
      })
      .finally(() => {
        if (active) setCompareLoading(false)
      })
    return () => {
      active = false
    }
  }, [compareFileId, connected, harnessInstructionsSupported, file?.id, request])

  const comparisonLines = useMemo(
    () =>
      compareFileId && compareText !== null && draft
        ? buildSimpleFileDiffLines(compareText, draft.text)
        : [],
    [compareFileId, compareText, draft],
  )
  const compareTarget = editor.files.find((item) => item.id === compareFileId)
  return (
    <Disclosure
      title={uiText('Harness instruction files')}
      data-setting-label="Harness instruction files"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true)
      }}
    >
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">
          Edit the files each harness reads on {runtimeComputerName({ snapshot: { runtimeHost } })}.
          Files can be shared by several profiles. Review the diff before saving.
        </p>
        {!harnessInstructionsSupported ? (
          <p role="status" className="text-xs text-muted-foreground">
            {connected && hasSnapshot
              ? uiText('Update Dovo on this computer to edit harness instruction files.')
              : runtimeReachability({ connected, error: syncError }) === 'offline'
                ? uiText('Reconnect this computer to read or save files. Your drafts are kept.')
                : uiText('Connecting…')}
          </p>
        ) : (
          <>
            <FormField label="Instruction file">
              <ChoicePicker
                aria-label={uiText('Harness instruction file')}
                value={file?.id ?? ''}
                disabled={editor.disabled || !editor.files.length}
                onValueChange={editor.select}
              >
                {!editor.files.length && (
                  <option value="">
                    {editor.loading ? 'Loading files…' : 'No files available'}
                  </option>
                )}
                {editor.files.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.provider === 'acp' && item.name === 'GEMINI.md'
                      ? 'Antigravity'
                      : providerDisplayName(item.provider)}{' '}
                    · {item.name} · {item.profiles.join(', ')}
                  </option>
                ))}
              </ChoicePicker>
            </FormField>
            {file && (
              <div className="space-y-1 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 flex-1 break-all font-mono">{file.path}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-micro tabular-nums text-foreground">
                      {metrics.lines} lines · {metrics.chars.toLocaleString()} chars · ~
                      {metrics.approxTokens.toLocaleString()} tokens
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        void copyTextToClipboard(file.path)
                          .then(() => {
                            setCopiedPath(true)
                            setTimeout(() => setCopiedPath(false), 1600)
                          })
                          .catch(() => {})
                      }}
                    >
                      <Copy aria-hidden="true" className="mr-1 size-3" />
                      {copiedPath ? uiText('Copied') : uiText('Copy path')}
                    </Button>
                  </div>
                </div>
                {draft && draft.resolvedPath !== file.path && (
                  <p className="break-all">Linked file: {draft.resolvedPath}</p>
                )}
                <p>{file.description}</p>
                {draft && !draft.exists && (
                  <p>{uiText('This file does not exist yet. Saving creates it.')}</p>
                )}
              </div>
            )}
            <Textarea
              aria-label={uiText('Harness instructions')}
              className="min-h-64 font-mono text-xs"
              value={draft?.text ?? ''}
              disabled={editor.disabled || !draft}
              onChange={(event) => editor.text(event.target.value)}
            />
            {editor.files.length > 1 && draft && (
              <div className="space-y-2">
                <FormField label={uiText('Compare with another file')}>
                  <ChoicePicker
                    aria-label={uiText('Compare with another instruction file')}
                    value={compareFileId}
                    disabled={editor.disabled}
                    onValueChange={setCompareFileId}
                  >
                    <option value="">{uiText('None')}</option>
                    {editor.files
                      .filter((item) => item.id !== file?.id)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.provider === 'acp' && item.name === 'GEMINI.md'
                            ? 'Antigravity'
                            : providerDisplayName(item.provider)}{' '}
                          · {item.name}
                        </option>
                      ))}
                  </ChoicePicker>
                </FormField>
                {compareLoading && (
                  <p className="text-xs text-muted-foreground">Loading comparison file…</p>
                )}
                {compareTarget && compareText !== null && !compareLoading && (
                  <div
                    aria-label="Cross-file instruction comparison"
                    className="overflow-x-auto rounded-lg border border-border-hairline bg-surface-inset font-mono text-xs"
                  >
                    <div className="border-b border-border-hairline bg-muted/40 px-2.5 py-1 text-micro text-muted-foreground">
                      - {compareTarget.name} / + {file?.name}
                    </div>
                    {comparisonLines.map((line, index) => {
                      const tone = classifyDiffLine(line)
                      const cls =
                        tone === 'add'
                          ? 'bg-status-success/15 text-status-success'
                          : tone === 'remove'
                            ? 'bg-destructive/15 text-destructive'
                            : 'text-foreground'
                      return (
                        <div key={index} className={`whitespace-pre-wrap px-2.5 py-0.5 ${cls}`}>
                          {line || ' '}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            {draft?.diff && (
              <div
                aria-label="Harness instruction diff"
                className="overflow-x-auto rounded-lg border border-border-hairline bg-surface-inset font-mono text-xs"
              >
                {draft.diff.split('\n').map((line, index) => {
                  const tone = classifyDiffLine(line)
                  const cls =
                    tone === 'add'
                      ? 'bg-status-success/15 text-status-success'
                      : tone === 'remove'
                        ? 'bg-destructive/15 text-destructive'
                        : tone === 'hunk'
                          ? 'bg-status-info/15 text-status-info'
                          : tone === 'meta'
                            ? 'font-medium text-muted-foreground'
                            : 'text-foreground'
                  return (
                    <div key={index} className={`whitespace-pre-wrap px-2.5 py-0.5 ${cls}`}>
                      {line || ' '}
                    </div>
                  )
                })}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={editor.disabled || !draft}
                onClick={() => void editor.review()}
              >
                {uiText('Review diff')}
              </Button>
              <Button
                size="sm"
                disabled={editor.disabled || !draft?.reviewed}
                onClick={() => void editor.save()}
              >
                {uiText('Save instruction file')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={editor.disabled || !file}
                onClick={() => void editor.reload()}
              >
                {uiText('Reload disk version')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={editor.disabled || !draft || draft.text === draft.original}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Discard instruction draft?',
                      description:
                        'Your edits to this file will be removed. The file on disk stays unchanged.',
                      confirmLabel: 'Discard draft',
                      destructive: true,
                    })
                  )
                    editor.reset()
                }}
              >
                {uiText('Discard draft')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {uiText(
                'Reload keeps your draft for a new diff review. Start a new harness session to use saved changes.',
              )}
            </p>
            <Button variant="ghost" size="sm" disabled={editor.disabled} onClick={editor.retry}>
              {uiText('Reload file list')}
            </Button>
          </>
        )}
        {editor.error && (
          <p role="alert" className="text-xs text-destructive">
            {editor.error}
          </p>
        )}
        {editor.notice && (
          <p role="status" className="text-xs text-muted-foreground">
            {editor.notice}
          </p>
        )}
        {!connected && harnessInstructionsSupported && (
          <p role="status" className="text-xs text-muted-foreground">
            {uiText('Reconnect this computer to read or save files. Your drafts are kept.')}
          </p>
        )}
        {editor.notices.map((notice) => (
          <p key={notice} role="status" className="text-xs text-muted-foreground">
            {notice}
          </p>
        ))}
      </div>
    </Disclosure>
  )
}
