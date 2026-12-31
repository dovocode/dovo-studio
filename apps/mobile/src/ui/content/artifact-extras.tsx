import { useEffect, useState } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { AppScrollView as ScrollView } from '../layout/scroll'
import {
  artifactAnnotationAddResponseSchema,
  artifactAnnotationsListResponseSchema,
  artifactResponseSchema,
  diffArtifactRevisions,
  type Artifact,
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

/** Mobile revision diff (#90) and HTML artifact annotations (#91) panel inside ArtifactBrowser. */
export function ArtifactExtras({
  artifact,
  versions,
  read,
  connected,
  embedded = false,
}: {
  artifact: Artifact
  versions: readonly ArtifactMetadata[]
  read: Runtime['read']
  connected: boolean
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
  const [annotations, setAnnotations] = useState<
    Array<{ id: string; selectedText: string; comment: string; createdAt: string }>
  >([])
  const [selectedText, setSelectedText] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!showAnnotations || !connected) return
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
  }, [showAnnotations, connected, read, artifact.id])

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

  const hasDiffOption = versions.length >= 2
  const isHtml = artifact.format === 'html' || artifact.format === 'mdx'
  if (!hasDiffOption && !isHtml) return null

  const diff =
    showDiff && prevContent !== null
      ? diffArtifactRevisions(
          prevContent,
          artifact.format === 'mdx' ? (artifact.source ?? artifact.content) : artifact.content,
          200,
        )
      : null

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
        {isHtml && (
          <Action
            secondary
            label={
              showAnnotations ? uiText('Hide') : `${uiText('Comment')} (${annotations.length})`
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
      {showAnnotations && isHtml && (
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
