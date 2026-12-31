import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import {
  briefDecisionSaveResponseSchema,
  briefListResponseSchema,
  briefPrototypeResponseSchema,
  briefSaveResponseSchema,
  briefWorkItemResponseSchema,
  type BriefSummary,
} from '@dovo/protocol'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'

export type PromoteToBriefMode =
  | {
      kind: 'decision'
      title: string
      ruling: string
      body?: string
      sourceTaskId?: string
      sourceMessageId?: string
      sourceQuestionId?: string
    }
  | {
      kind: 'work'
      title: string
      description?: string
    }
  | {
      kind: 'prototype'
      taskId: string
      artifactId: string
      artifactRevision?: number
      title: string
    }

const selectTransport = (value: WorkspaceContextValue) => ({
  request: value.request,
  connected: value.connected,
})

export function PromoteToBriefDialog({
  open,
  onOpenChange,
  repositoryId,
  defaultBriefId,
  defaultBriefTitle,
  mode,
  onPromoted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  repositoryId?: string
  defaultBriefId?: string
  defaultBriefTitle?: string
  mode: PromoteToBriefMode
  onPromoted?: (briefId: string) => void
}) {
  const uiText = useInterfaceText()

  const { request, connected } = useWorkspaceSelector(selectTransport, sameWorkspaceFields)
  const [briefs, setBriefs] = useState<BriefSummary[]>([])
  const [selectedBriefId, setSelectedBriefId] = useState<string>(defaultBriefId ?? '__new__')
  const [newBriefTitle, setNewBriefTitle] = useState(defaultBriefTitle ?? '')
  const [title, setTitle] = useState(mode.title)
  const [ruling, setRuling] = useState(mode.kind === 'decision' ? mode.ruling : '')
  const [body, setBody] = useState(
    mode.kind === 'decision'
      ? (mode.body ?? '')
      : mode.kind === 'work'
        ? (mode.description ?? '')
        : '',
  )
  const [status, setStatus] = useState<'draft' | 'local-accepted'>('local-accepted')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (!open || !connected) return
    let active = true
    setTitle(mode.title)
    setRuling(mode.kind === 'decision' ? mode.ruling : '')
    setBody(
      mode.kind === 'decision'
        ? (mode.body ?? '')
        : mode.kind === 'work'
          ? (mode.description ?? '')
          : '',
    )
    setError(undefined)
    void request('/api/briefs/list', repositoryId ? { repositoryId } : {}, briefListResponseSchema)
      .then((res) => {
        if (!active) return
        setBriefs(res.briefs)
        if (defaultBriefId && res.briefs.some((b) => b.brief.id === defaultBriefId)) {
          setSelectedBriefId(defaultBriefId)
        } else if (res.briefs.length > 0) {
          setSelectedBriefId(res.briefs[0]!.brief.id)
        } else {
          setSelectedBriefId('__new__')
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load Briefs.')
      })
    return () => {
      active = false
    }
  }, [open, connected, repositoryId, defaultBriefId, mode, request])

  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      let targetBriefId = selectedBriefId
      if (targetBriefId === '__new__') {
        const createdTitle = newBriefTitle.trim() || title.trim() || 'Project Brief'
        const created = await request(
          '/api/briefs/save',
          {
            repositoryId: repositoryId ?? null,
            title: createdTitle,
            ...(mode.kind === 'decision' && mode.sourceTaskId
              ? { bindTaskId: mode.sourceTaskId }
              : mode.kind === 'prototype'
                ? { bindTaskId: mode.taskId }
                : {}),
          },
          briefSaveResponseSchema,
        )
        targetBriefId = created.brief.id
      }

      if (mode.kind === 'decision') {
        await request(
          '/api/briefs/decision/save',
          {
            briefId: targetBriefId,
            title: title.trim(),
            ruling: ruling.trim() || title.trim(),
            body: body.trim(),
            status,
            sourceTaskId: mode.sourceTaskId,
            sourceMessageId: mode.sourceMessageId,
            sourceQuestionId: mode.sourceQuestionId,
          },
          briefDecisionSaveResponseSchema,
        )
      } else if (mode.kind === 'work') {
        await request(
          '/api/briefs/work/save',
          {
            briefId: targetBriefId,
            title: title.trim(),
            description: body.trim(),
          },
          briefWorkItemResponseSchema,
        )
      } else {
        await request(
          '/api/briefs/prototype/save-from-artifact',
          {
            briefId: targetBriefId,
            taskId: mode.taskId,
            artifactId: mode.artifactId,
            artifactRevision: mode.artifactRevision,
            title: title.trim() || mode.title,
          },
          briefPrototypeResponseSchema,
        )
      }

      onPromoted?.(targetBriefId)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save to Brief.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col overflow-hidden">
        <DialogTitle className="shrink-0">
          {mode.kind === 'prototype'
            ? 'Save prototype to Brief'
            : mode.kind === 'work'
              ? 'Promote work item to Brief'
              : 'Promote decision to Brief'}
        </DialogTitle>
        <DialogDescription className="shrink-0">
          {mode.kind === 'prototype'
            ? 'Copies immutable prototype bytes into Brief storage so approved versions survive thread deletion.'
            : 'Saved in this Brief so future threads and worktrees receive it automatically.'}
        </DialogDescription>

        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pr-1">
          <div className="flex flex-col gap-1 text-xs font-medium">
            <span>Target Brief</span>
            <Select value={selectedBriefId} onValueChange={setSelectedBriefId}>
              <SelectTrigger aria-label="Target Brief" className="h-9 text-xs">
                <SelectValue placeholder="Choose a Brief" />
              </SelectTrigger>
              <SelectContent>
                {briefs.map((entry) => (
                  <SelectItem key={entry.brief.id} value={entry.brief.id}>
                    {entry.brief.title} ({entry.counts.acceptedDecisions} accepted)
                  </SelectItem>
                ))}
                <SelectItem value="__new__">+ Create new Brief</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {selectedBriefId === '__new__' && (
            <label className="flex flex-col gap-1 text-xs font-medium">
              <span>New Brief name</span>
              <Input
                aria-label="New Brief name"
                placeholder="e.g. Offline Sync, Checkout Redesign"
                value={newBriefTitle}
                onChange={(event) => setNewBriefTitle(event.target.value)}
              />
            </label>
          )}

          <label className="flex flex-col gap-1 text-xs font-medium">
            <span>{uiText('Title')}</span>
            <Input
              aria-label="Brief item title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>

          {mode.kind === 'decision' && (
            <>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span>One-line ruling (injected into future threads)</span>
                <Textarea
                  aria-label="Decision ruling"
                  rows={2}
                  value={ruling}
                  onChange={(event) => setRuling(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span>Context & tradeoffs (optional)</span>
                <Textarea
                  aria-label="Decision context"
                  rows={3}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                />
              </label>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium">Initial status:</span>
                <Button
                  type="button"
                  size="sm"
                  variant={status === 'local-accepted' ? 'default' : 'outline'}
                  onClick={() => setStatus('local-accepted')}
                >
                  Accepted (local)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={status === 'draft' ? 'default' : 'outline'}
                  onClick={() => setStatus('draft')}
                >
                  Draft
                </Button>
              </div>
            </>
          )}

          {mode.kind === 'work' && (
            <label className="flex flex-col gap-1 text-xs font-medium">
              <span>{uiText('Description')}</span>
              <Textarea
                aria-label="Work item description"
                rows={4}
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {uiText('Cancel')}
          </Button>
          <Button
            type="button"
            disabled={busy || !connected || !title.trim()}
            onClick={() => void submit()}
          >
            {busy
              ? uiText('Saving…')
              : mode.kind === 'prototype'
                ? 'Save prototype'
                : 'Save to Brief'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
