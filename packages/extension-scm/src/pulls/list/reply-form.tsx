import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { pullActionResultSchema, type PullComment } from '@dovo/studio-core'
import { Button, Textarea } from '@dovo/studio-ui'
import { useRef, useState, useSyncExternalStore } from 'react'
import { integrationMutationError } from '../../connections/mutation-error'
import { useSelectedWorkspace } from '../../workspace-selector'
import { createPullStateCache, usePullStateKey } from '../retained-state'
import type { PullActionContext } from './actions'

const replyDrafts = createPullStateCache<string>(100)

export function usePullReplyKey(
  { repositoryId, detail: { pull } }: Pick<PullActionContext, 'repositoryId' | 'detail'>,
  commentId: string,
) {
  const pullKey = usePullStateKey(repositoryId, pull.number, pull.connectionId, pull.url)
  return JSON.stringify([pullKey, commentId])
}

export function usePullReplyDraft(key: string) {
  return useSyncExternalStore(
    replyDrafts.subscribe,
    () => replyDrafts.read(key) ?? '',
    () => '',
  )
}

export function PullReplyForm({
  repositoryId,
  detail,
  comment,
  draftKey,
  onDone,
  onClose,
}: Pick<PullActionContext, 'repositoryId' | 'detail' | 'onDone'> & {
  comment: PullComment
  draftKey: string
  onClose: (posted: boolean) => void
}) {
  const uiText = useInterfaceText()
  const { request, connected } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
  }))
  const body = usePullReplyDraft(draftKey)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const ready = connected && !detail.stale && !detail.refreshError && !!body.trim()
  const post = async () => {
    if (pending.current || !ready) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await request(
        '/api/scm/pulls/action',
        {
          repositoryId,
          number: detail.pull.number,
          headSha: detail.pull.headSha,
          expectedDestination: detail.destination ?? detail.pull.destination,
          connectionId: detail.pull.connectionId,
          action: 'reply',
          body,
          commentId: comment.id,
          ...(comment.threadId ? { threadId: comment.threadId } : {}),
        },
        pullActionResultSchema,
      )
      replyDrafts.delete(draftKey)
      onClose(true)
      onDone()
    } catch (cause) {
      setError(
        `${integrationMutationError(cause)} ${uiText('Refresh the PR before you retry if the response was lost.')}`,
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <form
      aria-label={uiText('Reply to {value0}', { value0: comment.author })}
      className="space-y-2 border-t border-border-hairline px-3 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        void post()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          void post()
        }
        if (event.key === 'Escape' && !busy) {
          event.stopPropagation()
          onClose(false)
        }
      }}
    >
      <Textarea
        autoFocus
        aria-label={uiText('Reply to {value0}', { value0: comment.author })}
        placeholder={uiText('Write a reply…')}
        className="min-h-20 text-sm"
        maxLength={60000}
        value={body}
        disabled={busy}
        onChange={(event) => replyDrafts.write(draftKey, event.target.value)}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onClose(false)}
        >
          {uiText(body.trim() ? 'Keep draft' : 'Cancel')}
        </Button>
        <Button type="submit" size="sm" aria-busy={busy} disabled={busy || !ready}>
          {uiText(busy ? 'Posting…' : 'Reply')}
        </Button>
      </div>
    </form>
  )
}
