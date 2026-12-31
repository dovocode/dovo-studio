import { useEffect, useState } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { AppScrollView as ScrollView } from '../layout/scroll'
import {
  artifactAnnotationAddResponseSchema,
  artifactAnnotationsListResponseSchema,
  artifactCommentDeleteResponseSchema,
  artifactCommentsListResponseSchema,
  artifactCommentThreadResponseSchema,
  artifactResponseSchema,
  diffArtifactRevisions,
  type Artifact,
  type ArtifactCommentThread,
  type ArtifactMetadata,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { Runtime } from '../../runtime/connection/context'
import { Action } from '../controls/action'
import { Field } from '../controls/field'
import { designTokens } from '@dovo/design'
import { CodeWell, DiffText } from './code-well'
import { Text } from './text'
import { useTheme } from '../theme'

/** Mobile revision diff and quote-anchored comments (with legacy annotation fallback on older runtimes). */
export function ArtifactExtras({
  artifact,
  versions,
  read,
  connected,
  artifactCommentsSupported = false,
  embedded = false,
}: {
  artifact: Artifact
  versions: readonly ArtifactMetadata[]
  read: Runtime['read']
  connected: boolean
  artifactCommentsSupported?: boolean
  embedded?: boolean
}) {
  const uiText = useInterfaceText()
  const { height: windowHeight } = useWindowDimensions()
  const diffMaxHeight = Math.max(150, Math.min(280, Math.round(windowHeight * 0.35)))
  const { colors, styles, highContrast } = useTheme()
  const [showDiff, setShowDiff] = useState(false)
  const [prevContent, setPrevContent] = useState<string | null>(null)
  const [prevRevision, setPrevRevision] = useState<number | null>(null)
  const [showAnnotations, setShowAnnotations] = useState(false)

  // Legacy annotation state (older runtimes without artifactCommentsSupported).
  const [annotations, setAnnotations] = useState<
    Array<{ id: string; selectedText: string; comment: string; createdAt: string }>
  >([])

  // Quote-anchored comment threads state.
  const [commentFilter, setCommentFilter] = useState<'open' | 'resolved' | 'all'>('open')
  const [threads, setThreads] = useState<ArtifactCommentThread[]>([])
  const [openCount, setOpenCount] = useState(0)
  const [resolvedCount, setResolvedCount] = useState(0)
  const [orphanedCount, setOrphanedCount] = useState(0)
  const [replyOpenId, setReplyOpenId] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')

  const [selectedText, setSelectedText] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const refreshThreads = () => {
    if (!connected || !artifactCommentsSupported) return
    void read(
      '/api/artifacts/comments/list',
      { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision, status: 'all' },
      artifactCommentsListResponseSchema,
    )
      .then((res) => {
        setThreads([...res.threads])
        setOpenCount(res.openCount)
        setResolvedCount(res.resolvedCount)
        setOrphanedCount(res.orphanedCount)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }

  useEffect(() => {
    if (!connected) return
    if (artifactCommentsSupported) {
      let active = true
      void read(
        '/api/artifacts/comments/list',
        { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision, status: 'all' },
        artifactCommentsListResponseSchema,
      )
        .then((res) => {
          if (!active) return
          setThreads([...res.threads])
          setOpenCount(res.openCount)
          setResolvedCount(res.resolvedCount)
          setOrphanedCount(res.orphanedCount)
        })
        .catch((cause: unknown) => {
          if (active && showAnnotations)
            setError(cause instanceof Error ? cause.message : String(cause))
        })
      return () => {
        active = false
      }
    }
    if (!showAnnotations) return
    let active = true
    void read(
      '/api/artifacts/annotations',
      { action: 'list', artifactId: artifact.id },
      artifactAnnotationsListResponseSchema,
    )
      .then((res) => {
        if (active) setAnnotations([...res.annotations])
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      active = false
    }
  }, [
    showAnnotations,
    connected,
    read,
    artifact.taskId,
    artifact.id,
    artifact.revision,
    artifactCommentsSupported,
  ])

  const toggleDiff = () => {
    if (showDiff) {
      setShowDiff(false)
      return
    }
    const previous =
      versions.find((v) => v.revision < artifact.revision) ??
      versions.find((v) => v.revision !== artifact.revision)
    if (!previous) return
    setShowDiff(true)
    setPrevRevision(previous.revision)
    setError('')
    void read(
      '/api/artifacts/read',
      { taskId: artifact.taskId, id: artifact.id, revision: previous.revision },
      artifactResponseSchema,
    )
      .then((res) => setPrevContent(res.artifact.content))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }

  const addAnnotation = () => {
    if (!connected || busy || !comment.trim()) return
    setBusy(true)
    setError('')
    if (artifactCommentsSupported) {
      if (!selectedText.trim()) {
        setBusy(false)
        setError('Enter an exact quote from the artifact to anchor this comment.')
        return
      }
      void read(
        '/api/artifacts/comments/create',
        {
          taskId: artifact.taskId,
          id: artifact.id,
          revision: artifact.revision,
          anchor: { exact: selectedText.trim() },
          body: comment.trim(),
        },
        artifactCommentThreadResponseSchema,
      )
        .then(() => {
          setSelectedText('')
          setComment('')
          setCommentFilter('open')
          refreshThreads()
        })
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
        .finally(() => setBusy(false))
      return
    }
    void read(
      '/api/artifacts/annotations',
      {
        action: 'add',
        artifactId: artifact.id,
        selectedText: selectedText.trim(),
        comment: comment.trim(),
      },
      artifactAnnotationAddResponseSchema,
    )
      .then((res) => {
        setAnnotations((prev) => [...prev, res.annotation])
        setSelectedText('')
        setComment('')
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  const submitReply = (threadId: string) => {
    if (!connected || busy || !replyText.trim()) return
    setBusy(true)
    setError('')
    void read(
      '/api/artifacts/comments/reply',
      {
        taskId: artifact.taskId,
        id: artifact.id,
        threadId,
        revision: artifact.revision,
        body: replyText.trim(),
      },
      artifactCommentThreadResponseSchema,
    )
      .then(() => {
        setReplyText('')
        setReplyOpenId(null)
        refreshThreads()
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  const toggleResolve = (thread: ArtifactCommentThread) => {
    if (!connected || busy) return
    setBusy(true)
    setError('')
    const requestPromise =
      thread.status === 'open'
        ? read(
            '/api/artifacts/comments/resolve',
            {
              taskId: artifact.taskId,
              id: artifact.id,
              threadId: thread.id,
              revision: artifact.revision,
              resolvedInRevision: artifact.revision,
            },
            artifactCommentThreadResponseSchema,
          )
        : read(
            '/api/artifacts/comments/reopen',
            {
              taskId: artifact.taskId,
              id: artifact.id,
              threadId: thread.id,
              revision: artifact.revision,
            },
            artifactCommentThreadResponseSchema,
          )
    void requestPromise
      .then(() => refreshThreads())
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  const deleteComment = (threadId: string, commentId: string) => {
    if (!connected || busy) return
    setBusy(true)
    setError('')
    void read(
      '/api/artifacts/comments/delete',
      {
        taskId: artifact.taskId,
        id: artifact.id,
        threadId,
        commentId,
        revision: artifact.revision,
      },
      artifactCommentDeleteResponseSchema,
    )
      .then(() => refreshThreads())
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  const hasDiffOption = versions.length >= 2
  const isHtml = artifact.format === 'html' || artifact.format === 'mdx'
  const showCommentToggle = artifactCommentsSupported || isHtml
  if (!hasDiffOption && !showCommentToggle) return null

  const diff =
    showDiff && prevContent !== null
      ? diffArtifactRevisions(
          prevContent,
          artifact.format === 'mdx' ? (artifact.source ?? artifact.content) : artifact.content,
          200,
        )
      : null

  const visibleThreads =
    commentFilter === 'all' ? threads : threads.filter((thread) => thread.status === commentFilter)

  return (
    <View
      style={{
        borderTopWidth: 0.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {hasDiffOption && (
          <Action
            secondary
            label={showDiff ? uiText('Hide') : uiText('Changes')}
            disabled={!connected}
            onPress={toggleDiff}
          />
        )}
        {showCommentToggle && (
          <Action
            secondary
            label={
              showAnnotations
                ? uiText('Hide')
                : artifactCommentsSupported
                  ? `${uiText('Comments')} (${openCount})`
                  : `${uiText('Comment')} (${annotations.length})`
            }
            disabled={!connected}
            onPress={() => setShowAnnotations((v) => !v)}
          />
        )}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {diff &&
        (embedded ? (
          <View>
            <Text style={[styles.muted, { fontSize: 12, marginBottom: 4 }]}>
              {`v${prevRevision} → v${artifact.revision} (+${diff.added} / -${diff.removed})`}
            </Text>
            <CodeWell on="card">
              <DiffText>
                {diff.lines
                  .map(
                    (entry) =>
                      `${entry.kind === 'add' ? '+' : entry.kind === 'remove' ? '-' : ' '} ${entry.line}`,
                  )
                  .join('\n')}
              </DiffText>
            </CodeWell>
          </View>
        ) : (
          <ScrollView
            style={{ maxHeight: diffMaxHeight }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            <Text style={[styles.muted, { fontSize: 12, marginBottom: 4 }]}>
              {`v${prevRevision} → v${artifact.revision} (+${diff.added} / -${diff.removed})`}
            </Text>
            <CodeWell on="card">
              <DiffText>
                {diff.lines
                  .map(
                    (entry) =>
                      `${entry.kind === 'add' ? '+' : entry.kind === 'remove' ? '-' : ' '} ${entry.line}`,
                  )
                  .join('\n')}
              </DiffText>
            </CodeWell>
          </ScrollView>
        ))}
      {showAnnotations && artifactCommentsSupported && (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Action
              secondary={commentFilter !== 'open'}
              label={`${uiText('Open')} (${openCount})`}
              onPress={() => setCommentFilter('open')}
            />
            <Action
              secondary={commentFilter !== 'resolved'}
              label={`${uiText('Resolved')} (${resolvedCount})`}
              onPress={() => setCommentFilter('resolved')}
            />
            <Action
              secondary={commentFilter !== 'all'}
              label={`${uiText('All')} (${openCount + resolvedCount})`}
              onPress={() => setCommentFilter('all')}
            />
          </View>
          {orphanedCount > 0 && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              {`${orphanedCount} ${orphanedCount === 1 ? 'thread is' : 'threads are'} orphaned in v${artifact.revision}.`}
            </Text>
          )}
          {visibleThreads.map((thread) => {
            const orphaned = thread.anchorState.status === 'orphaned'
            const quoteText = thread.anchorState.matchedText ?? thread.anchor.exact
            const section = thread.anchorState.section ?? thread.anchor.section
            return (
              <View
                key={thread.id}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: designTokens.radius.control,
                  borderWidth: highContrast ? 1 : 0.5,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                  gap: 6,
                }}
              >
                <Text style={[styles.muted, { fontSize: 12 }]}>
                  {[
                    orphaned ? `Orphaned in v${artifact.revision}` : 'Anchored',
                    section ? `#${section}` : null,
                    thread.status === 'resolved'
                      ? `Resolved${thread.resolvedInRevision ? ` in v${thread.resolvedInRevision}` : ''}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                  {`“${quoteText}”`}
                </Text>
                {thread.comments.map((entry, idx) => (
                  <View key={entry.id} style={{ gap: 2 }}>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {`${entry.author.kind === 'agent' ? 'Agent · ' : ''}${entry.author.label}`}
                    </Text>
                    <Text style={styles.text}>{entry.body}</Text>
                    {idx === 0 && thread.comments.length === 1 && (
                      <View
                        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}
                      >
                        <Action
                          secondary
                          label={uiText('Reply')}
                          disabled={!connected || busy}
                          onPress={() =>
                            setReplyOpenId((current) => (current === thread.id ? null : thread.id))
                          }
                        />
                        <Action
                          secondary
                          label={thread.status === 'open' ? uiText('Resolve') : uiText('Reopen')}
                          disabled={!connected || busy}
                          onPress={() => toggleResolve(thread)}
                        />
                        <Action
                          secondary
                          label={uiText('Delete')}
                          disabled={!connected || busy}
                          onPress={() => deleteComment(thread.id, entry.id)}
                        />
                      </View>
                    )}
                  </View>
                ))}
                {thread.comments.length > 1 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                    <Action
                      secondary
                      label={uiText('Reply')}
                      disabled={!connected || busy}
                      onPress={() =>
                        setReplyOpenId((current) => (current === thread.id ? null : thread.id))
                      }
                    />
                    <Action
                      secondary
                      label={thread.status === 'open' ? uiText('Resolve') : uiText('Reopen')}
                      disabled={!connected || busy}
                      onPress={() => toggleResolve(thread)}
                    />
                    {thread.comments[0] && (
                      <Action
                        secondary
                        label={uiText('Delete thread')}
                        disabled={!connected || busy}
                        onPress={() => deleteComment(thread.id, thread.comments[0]!.id)}
                      />
                    )}
                  </View>
                )}
                {replyOpenId === thread.id && (
                  <View style={{ gap: 6, marginTop: 4 }}>
                    <Field
                      label={uiText('Reply')}
                      value={replyText}
                      onChangeText={setReplyText}
                      multiline
                    />
                    <Action
                      label={uiText('Send')}
                      disabled={!connected || busy || !replyText.trim()}
                      onPress={() => submitReply(thread.id)}
                    />
                  </View>
                )}
              </View>
            )
          })}
          <Field label={uiText('Quote')} value={selectedText} onChangeText={setSelectedText} />
          <Field label={uiText('Comment')} value={comment} onChangeText={setComment} multiline />
          <Action
            label={uiText('Send')}
            disabled={!connected || busy || !selectedText.trim() || !comment.trim()}
            onPress={addAnnotation}
          />
        </View>
      )}
      {showAnnotations && !artifactCommentsSupported && isHtml && (
        <View style={{ gap: 8 }}>
          {annotations.map((item) => (
            <View
              key={item.id}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: designTokens.radius.control,
                borderWidth: highContrast ? 1 : 0,
                borderColor: colors.border,
                backgroundColor: colors.background,
                gap: 2,
              }}
            >
              {!!item.selectedText && (
                <Text
                  style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}
                >{`"${item.selectedText}"`}</Text>
              )}
              <Text style={styles.text}>{item.comment}</Text>
            </View>
          ))}
          <Field label={uiText('Context')} value={selectedText} onChangeText={setSelectedText} />
          <Field label={uiText('Comment')} value={comment} onChangeText={setComment} multiline />
          <Action
            label={uiText('Send')}
            disabled={!connected || busy || !comment.trim()}
            onPress={addAnnotation}
          />
        </View>
      )}
    </View>
  )
}
