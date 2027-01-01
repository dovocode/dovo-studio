import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { DiffView } from '../preview/diff-view'
import { useEffect, useMemo, useState } from 'react'
import { Image, Pressable, View, useWindowDimensions } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import {
  AUTO_HIGHLIGHT_DIFF_LIMIT,
  canAutoHighlightPreview,
  canCacheFilePreview,
  changedFileFingerprint,
  createMemoryFilePreviewCache,
  createTrimmedUnifiedPatch,
  filePreviewIdentity,
  filePreviewLabel,
  filePreviewMaxSideSize,
  filePreviewSchema,
  fileSizeLabel,
  parseDelimitedTable,
  parseJupyterNotebook,
  readSavedCheckpointPreview,
  savedCheckpointPreviewKey,
  type FilePreview,
  type ChangedFile,
} from '@dovo/protocol'

const previewMemoryCache = createMemoryFilePreviewCache()
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'
import { CodeBlock } from '../../ui/content/code-block'
import { fileLanguage } from '../../ui/content/syntax-highlighter'

function selectMobileSavedFilePreview(runtime: Runtime) {
  return {
    read: runtime.read,
    connection: runtime.connection,
    connected: runtime.connected,
    readCache: runtime.readCache,
    fastPatchPreviewSupported: runtime.snapshot?.fastPatchPreviewSupported === true,
    richDataViewersSupported: runtime.snapshot?.richDataViewersSupported === true,
  }
}

export function SavedFilePreview({
  file,
  taskId,
  turnId,
  commitSha,
  checkoutId,
  working = false,
  sideThreadSnapshot,
  branchComparison,
  wrapLines,
  focusedLine,
}: {
  file: ChangedFile
  taskId: string
  turnId?: string
  commitSha?: string
  checkoutId?: string
  branchComparison?: string
  working?: boolean
  sideThreadSnapshot?: { before: string; after: string }
  wrapLines?: boolean
  focusedLine?: number
}) {
  const uiText = useInterfaceText()

  const { styles, colors } = useTheme()

  const {
    read,
    connection,
    connected,
    readCache,
    fastPatchPreviewSupported: supportsFastPatch,
    richDataViewersSupported,
  } = useSelectedRuntime(runtimeProvider, selectMobileSavedFilePreview)
  const { height: windowHeight } = useWindowDimensions()
  const [manualFullKey, setManualFullKey] = useState('')
  const [autoUpgradeKey, setAutoUpgradeKey] = useState('')
  const [compactKey, setCompactKey] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [richView, setRichView] = useState(false)
  const ownerKey = JSON.stringify([
    connection?.address,
    connection?.token,
    taskId,
    turnId,
    commitSha,
    checkoutId,
    working,
    branchComparison,
    sideThreadSnapshot?.before,
    sideThreadSnapshot?.after,
    file.path,
  ])
  const { path, before, after } = file
  const checkpointFingerprint = file.preview?.savedCheckpoint?.fingerprint
  const checkpointKey =
    checkpointFingerprint && turnId
      ? savedCheckpointPreviewKey(taskId, turnId, checkoutId, path, checkpointFingerprint)
      : undefined
  const metadataAutoEligible = canAutoHighlightPreview(file.preview)
  const forcedCompact = compactKey === ownerKey
  const manualFull = manualFullKey === ownerKey
  const autoUpgradedPatch = supportsFastPatch && autoUpgradeKey === ownerKey
  const autoPatchOnly =
    !forcedCompact &&
    !manualFull &&
    !checkpointKey &&
    supportsFastPatch &&
    (metadataAutoEligible || autoUpgradedPatch)
  const full = manualFull
  const patchOnly = autoPatchOnly

  const contentKey = useMemo(
    () => changedFileFingerprint({ path, before, after, viewed: false }),
    [path, before, after],
  )
  const scope = JSON.stringify([
    ownerKey,
    contentKey,
    filePreviewIdentity(file.preview),
    file.workingRevision,
  ])
  const cacheableInMemory = !checkpointKey && (!working || Boolean(file.workingRevision))
  const memoryCacheKey = JSON.stringify([scope, full, patchOnly])
  const cachedMemoryPreview = useMemo(
    () => (cacheableInMemory && attempt === 0 ? previewMemoryCache.get(memoryCacheKey) : undefined),
    [cacheableInMemory, memoryCacheKey, attempt],
  )
  const key = JSON.stringify([scope, full, patchOnly, attempt])
  const [result, setResult] = useState<{
    key: string
    cache: typeof readCache
    preview: FilePreview | null
    error: string
  } | null>(null)
  const [compact, setCompact] = useState<{ scope: string; preview: FilePreview } | null>(null)
  const current =
    result?.key === key && (!checkpointKey || result.cache === readCache)
      ? result
      : cachedMemoryPreview
        ? { key, cache: readCache, preview: cachedMemoryPreview, error: '' }
        : null
  const preview =
    current?.preview ?? ((full || patchOnly) && compact?.scope === scope ? compact.preview : null)
  const completeText =
    preview &&
    [preview.before, preview.after].every(
      (side) => !side || (side.kind === 'text' && !side.truncated),
    )
  const hasFullText = Boolean(
    completeText &&
    (!preview.before || preview.before.text !== undefined) &&
    (!preview.after || preview.after.text !== undefined),
  )
  const diff = useMemo(
    () =>
      completeText
        ? {
            path: file.path,
            before: preview.before?.text ?? '',
            after: preview.after?.text ?? '',
            viewed: false,
          }
        : null,
    [completeText, preview, file.path],
  )
  const error = current?.error ?? ''
  useEffect(() => {
    let active = true
    if (cachedMemoryPreview) {
      if (!full && !patchOnly && !checkpointKey) setCompact({ scope, preview: cachedMemoryPreview })
      if (
        supportsFastPatch &&
        !forcedCompact &&
        !full &&
        !patchOnly &&
        !checkpointKey &&
        [cachedMemoryPreview.before, cachedMemoryPreview.after].some(
          (side) => side?.kind === 'text' && side.truncated,
        ) &&
        filePreviewMaxSideSize(cachedMemoryPreview) <= AUTO_HIGHLIGHT_DIFF_LIMIT
      ) {
        setAutoUpgradeKey(ownerKey)
      }
      return
    }
    const load = async () => {
      if (!active) return null
      return read(
        sideThreadSnapshot
          ? '/api/tasks/side-thread/file-preview'
          : commitSha
            ? '/api/tasks/commits/file-preview'
            : '/api/tasks/file/preview',
        sideThreadSnapshot
          ? {
              id: taskId,
              path,
              ...sideThreadSnapshot,
              full,
              ...(supportsFastPatch ? { patch: true } : {}),
              ...(patchOnly ? { patchOnly: true } : {}),
            }
          : {
              id: taskId,
              path,
              turnId,
              checkoutId,
              working,
              branchComparison,
              full,
              patch: true,
              ...(patchOnly ? { patchOnly: true } : {}),
              sha: commitSha,
              checkpointFingerprint: checkpointKey ? checkpointFingerprint : undefined,
            },
        filePreviewSchema,
      )
    }
    const pending = checkpointKey
      ? readSavedCheckpointPreview(readCache, checkpointKey, connected ? load : undefined)
      : load()
    void pending.then(
      (loaded) => {
        if (!active) return
        if (loaded && cacheableInMemory && canCacheFilePreview(loaded, full)) {
          previewMemoryCache.set(memoryCacheKey, loaded)
        }
        if (!full && !patchOnly && loaded && !checkpointKey) setCompact({ scope, preview: loaded })
        if (
          supportsFastPatch &&
          !forcedCompact &&
          !full &&
          !patchOnly &&
          !checkpointKey &&
          loaded &&
          [loaded.before, loaded.after].some((side) => side?.kind === 'text' && side.truncated) &&
          filePreviewMaxSideSize(loaded) <= AUTO_HIGHLIGHT_DIFF_LIMIT
        ) {
          setAutoUpgradeKey(ownerKey)
        }
        setResult({ key, cache: readCache, preview: loaded, error: '' })
      },
      (cause: unknown) => {
        if (active)
          setResult({
            key,
            cache: readCache,
            preview: null,
            error: cause instanceof Error ? cause.message : String(cause),
          })
      },
    )
    return () => {
      active = false
    }
  }, [
    read,
    readCache,
    cacheableInMemory,
    cachedMemoryPreview,
    connected,
    checkpointFingerprint,
    checkpointKey,
    taskId,
    turnId,
    commitSha,
    checkoutId,
    working,
    path,
    key,
    memoryCacheKey,
    scope,
    full,
    patchOnly,
    supportsFastPatch,
    forcedCompact,
    ownerKey,
    branchComparison,
  ])
  const patch = useMemo(() => {
    if (preview?.patch !== undefined) return preview.patch
    if (!hasFullText || !diff) return undefined
    if (!checkpointKey && !sideThreadSnapshot) return undefined
    // Older cached checkpoints or older side-thread endpoints have both text sides without a patch.
    return createTrimmedUnifiedPatch(diff.path, diff.before, diff.after, { timeout: 250 })
  }, [preview?.patch, hasFullText, checkpointKey, sideThreadSnapshot, diff])
  const lowerPath = file.path.toLowerCase()
  const isDelimited = lowerPath.endsWith('.csv') || lowerPath.endsWith('.tsv')
  const isNotebook = lowerPath.endsWith('.ipynb')
  const canRichView = richDataViewersSupported && Boolean(diff && (isDelimited || isNotebook))

  const noTextChanges = Boolean(
    current?.preview &&
    completeText &&
    ((patch !== undefined && patch.trim().length === 0) ||
      (hasFullText && diff && diff.before === diff.after)),
  )
  const displayDiff =
    current?.preview &&
    diff &&
    patch !== undefined &&
    patch.trim().length > 0 &&
    patch.length <= AUTO_HIGHLIGHT_DIFF_LIMIT
  if (noTextChanges) {
    return (
      <View style={styles.content}>
        <Text style={styles.muted}>
          <InterfaceText>
            {'No text changes. This file was added, removed, or its file mode changed.'}
          </InterfaceText>
        </Text>
      </View>
    )
  }
  if (displayDiff) {
    if (canRichView && richView && hasFullText) {
      return (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 12, gap: 10 }}
        >
          <Action secondary label={uiText('Show diff view')} onPress={() => setRichView(false)} />
          {isNotebook
            ? (parseJupyterNotebook(diff.after)?.cells ?? []).map((cell, idx) => (
                <View key={idx} style={[styles.card, { gap: 4 }]}>
                  <Text style={styles.muted}>
                    {`${cell.cellType}${cell.executionCount !== undefined ? ` [${cell.executionCount}]` : ''}`}
                  </Text>
                  <Text>{cell.source}</Text>
                  {cell.outputs.map((out, oi) =>
                    out.kind === 'image-png' ? (
                      <Image
                        accessible
                        key={oi}
                        source={{ uri: `data:image/png;base64,${out.base64}` }}
                        accessibilityLabel={uiText('{value0} preview of {value1}', {
                          value0: `[${idx + 1}]`,
                          value1: file.path,
                        })}
                        style={{
                          height: Math.max(120, Math.min(180, Math.round(windowHeight * 0.24))),
                          width: '100%',
                          resizeMode: 'contain',
                        }}
                      />
                    ) : (
                      <Text key={oi} style={styles.muted}>
                        {out.kind === 'error'
                          ? `${out.ename}: ${out.evalue}`
                          : 'text' in out
                            ? out.text
                            : ''}
                      </Text>
                    ),
                  )}
                </View>
              ))
            : (() => {
                const parsed = parseDelimitedTable(diff.after)
                const colCount = Math.max(
                  parsed.headers.length,
                  ...parsed.rows.slice(0, 100).map((row) => row.length),
                )
                const colWidths = Array.from({ length: colCount }, (_, colIdx) => {
                  const maxLen = Math.max(
                    (parsed.headers[colIdx] ?? '').length,
                    ...parsed.rows.slice(0, 100).map((row) => (row[colIdx] ?? '').length),
                  )
                  return Math.min(220, Math.max(84, Math.round(maxLen * 8 + 20)))
                })
                const totalWidth = Math.max(
                  240,
                  colWidths.reduce((sum, w) => sum + w, 0),
                )
                return (
                  <ScrollView
                    horizontal
                    keyboardShouldPersistTaps="handled"
                    style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
                    contentContainerStyle={{ width: totalWidth }}
                  >
                    <View style={{ width: totalWidth }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          borderBottomWidth: 1,
                          borderColor: colors.border,
                        }}
                      >
                        {Array.from({ length: colCount }, (_, colIdx) => (
                          <Text
                            key={colIdx}
                            style={{
                              width: colWidths[colIdx],
                              paddingHorizontal: 8,
                              paddingVertical: 6,
                              fontWeight: '600',
                              color: colors.text,
                            }}
                          >
                            {parsed.headers[colIdx] ?? ''}
                          </Text>
                        ))}
                      </View>
                      {parsed.rows.slice(0, 100).map((row, ri) => (
                        <View
                          key={ri}
                          style={{
                            flexDirection: 'row',
                            borderBottomWidth: 0.5,
                            borderColor: colors.border,
                          }}
                        >
                          {Array.from({ length: colCount }, (_, colIdx) => (
                            <Text
                              key={colIdx}
                              style={[
                                styles.muted,
                                {
                                  width: colWidths[colIdx],
                                  paddingHorizontal: 8,
                                  paddingVertical: 6,
                                },
                              ]}
                            >
                              {row[colIdx] ?? ''}
                            </Text>
                          ))}
                        </View>
                      ))}
                    </View>
                  </ScrollView>
                )
              })()}
        </ScrollView>
      )
    }
    return (
      <View style={{ flex: 1 }}>
        {canRichView && (
          <View style={{ paddingHorizontal: 12, paddingTop: 6 }}>
            <Action
              secondary
              label={isNotebook ? uiText('Open notebook view') : uiText('Open table view')}
              onPress={() => {
                if (!hasFullText) setManualFullKey(ownerKey)
                setRichView(true)
              }}
            />
          </View>
        )}
        <DiffView
          path={diff.path}
          before={hasFullText ? diff.before : undefined}
          after={hasFullText ? diff.after : undefined}
          patch={patch}
          wrapLines={wrapLines}
          focusedLine={focusedLine}
        />
      </View>
    )
  }
  if (checkpointKey && !preview) {
    return (
      <View style={styles.content}>
        {error ? (
          <>
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setAttempt((value) => value + 1)}
              style={styles.card}
            >
              <Text>{uiText('Retry full diff')}</Text>
            </Pressable>
          </>
        ) : current && connected ? (
          <>
            <Text accessibilityRole="alert" style={styles.muted}>
              {uiText('Saved diff could not be loaded.')}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setAttempt((value) => value + 1)}
              style={styles.card}
            >
              <Text>{uiText('Retry full diff')}</Text>
            </Pressable>
          </>
        ) : (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {current && !connected
              ? uiText('Reconnect to open this file.')
              : uiText('Loading full diff…')}
          </Text>
        )}
      </View>
    )
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { gap: 12 }]}
    >
      <Text style={styles.muted}>
        {filePreviewLabel(file)} ·{' '}
        {working
          ? uiText('Current working checkout · preview only.')
          : file.preview?.kind === 'submodule' ||
              preview?.before?.kind === 'submodule' ||
              preview?.after?.kind === 'submodule'
            ? uiText('Submodule commit references saved in Git.')
            : uiText('Full contents saved in Git.')}
      </Text>
      {current?.preview && diff && !displayDiff && (
        <Text accessibilityRole="alert" style={styles.error}>
          <InterfaceText>
            {
              'The diff is unavailable or too large for the viewer. Complete contents are shown below.'
            }
          </InterfaceText>
        </Text>
      )}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : !current ? (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {full || patchOnly ? uiText('Loading full diff…') : uiText('Loading compact preview…')}
        </Text>
      ) : null}
      {((current?.preview &&
        [current.preview.before, current.preview.after].some(
          (side) => side?.kind === 'text' && side.truncated,
        )) ||
        (!checkpointKey && diff && !full && !patch) ||
        error) && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={full ? uiText('Retry full diff') : uiText('Load full diff')}
          onPress={() => {
            setCompactKey('')
            setManualFullKey(ownerKey)
            setAttempt((value) => value + 1)
          }}
          style={styles.card}
        >
          <Text>{full ? uiText('Retry full diff') : uiText('Load full diff')}</Text>
        </Pressable>
      )}
      {full && (current?.preview?.before?.truncated || current?.preview?.after?.truncated) && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'This computer returned only a compact preview. Update it to load larger text diffs.'}
          </InterfaceText>
        </Text>
      )}
      {full && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Show compact preview')}
          onPress={() => {
            setManualFullKey('')
            setAutoUpgradeKey('')
            setCompactKey(ownerKey)
          }}
          style={styles.card}
        >
          <Text>
            <InterfaceText>{'Show compact preview'}</InterfaceText>
          </Text>
        </Pressable>
      )}
      {(full || preview?.before?.truncated || preview?.after?.truncated) && (
        <Text style={styles.muted}>
          <InterfaceText
            values={{
              value0: working
                ? uiText('The working file is unchanged.')
                : uiText('Full snapshots remain saved.'),
            }}
          >
            {'Text diffs support up to 8 MB per side. {value0}'}
          </InterfaceText>
        </Text>
      )}
      {(['before', 'after'] as const).map((name) => {
        const side = preview?.[name]
        const metadata = file.preview?.[name]
        return (
          <View key={name} style={[styles.card, { gap: 8 }]}>
            <Text>
              {name === 'before' ? uiText('Before') : uiText('After')}
              {(side || metadata) && side?.kind !== 'submodule' && metadata?.mode !== '160000'
                ? ` · ${fileSizeLabel(side?.size ?? metadata?.size ?? 0)}`
                : ''}
            </Text>
            {side?.image ? (
              <Image
                accessible
                source={{ uri: side.image }}
                accessibilityLabel={uiText('{value0} preview of {value1}', {
                  value0: name,
                  value1: file.path,
                })}
                style={{
                  width: '100%',
                  height: Math.max(160, Math.min(256, Math.round(windowHeight * 0.34))),
                }}
                resizeMode="contain"
              />
            ) : side?.text !== undefined ? (
              side.text.length > 256 * 1024 ? (
                <Text selectable>{side.text}</Text>
              ) : (
                <CodeBlock
                  content={side.text || '(empty file)'}
                  language={fileLanguage(file.path)}
                />
              )
            ) : side ? (
              <Text style={styles.muted}>
                {side.notice ?? uiText('Binary contents saved. No text preview.')}
              </Text>
            ) : preview ? (
              <Text style={styles.muted}>
                <InterfaceText>{'File absent.'}</InterfaceText>
              </Text>
            ) : metadata ? (
              <Text selectable style={styles.muted}>
                {metadata.hash}
              </Text>
            ) : null}
            {side?.truncated && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'First 64 KB shown. Load the full diff to compare changes beyond this preview.'}
                </InterfaceText>
              </Text>
            )}
          </View>
        )
      })}
    </ScrollView>
  )
}
