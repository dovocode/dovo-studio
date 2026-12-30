import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useCallback, useMemo, useState, useRef } from 'react'
import {
  type FlatList as RNFlatList,
  View,
  Pressable,
  Platform,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text } from '../../ui/content/text'
import { Switch } from '../../ui/controls/switch'
import { useTheme } from '../../ui/theme'
import {
  AppFlatList as FlatList,
  AppScrollView as ScrollView,
  type AppScrollViewRef,
  useViewportScrollbars,
  ViewportScrollbarOverlay,
} from '../../ui/layout/scroll'
import { parsePatch, type StructuredPatch } from 'diff'
import type { ReviewDiffProps } from './diff-lines'
import {
  highlightDiffRowSlice,
  highlightedDiffRows,
  parsedDiffLanguages,
  type HighlightedDiffRow,
} from './diff-syntax'
import { fileLanguage, type SyntaxTokenize } from '../../ui/content/syntax-highlighter'
import { diffContentWidth } from './diff-layout'
import { fileDiffRows } from './diff-lines'
import { useSyntax } from '../../ui/content/use-syntax'
import { SyntaxText } from '../../ui/content/syntax-text'
import { parseUnifiedHunks } from '@dovo/protocol'
import { carZoom, useCarMode } from '../../runtime/preferences/app-preferences'

const monospace = Platform.OS === 'ios' ? 'Menlo' : 'monospace'
const EAGER_HIGHLIGHT_PATCH_LIMIT = 16 * 1024
const EAGER_HIGHLIGHT_ROW_LIMIT = 200
const EAGER_HIGHLIGHT_SOURCE_LIMIT = 24 * 1024
const LAZY_HIGHLIGHT_CHUNK_ROWS = 100
const LAZY_HIGHLIGHT_CACHE_CHUNKS = 64
const DIFF_LINE_HEIGHT = 20
const diffKeyExtractor = (_: HighlightedDiffRow, index: number) => String(index)
const diffItemLayout = (_: ArrayLike<HighlightedDiffRow> | null | undefined, index: number) => ({
  length: DIFF_LINE_HEIGHT,
  offset: index * DIFF_LINE_HEIGHT,
  index,
})

export function DiffView({
  patch,
  path,
  previousPath,
  before,
  after,
  focusedLine,
  focusedSide = 'after',
  onLinePress,
  onDiscardHunk,
  annotations = [],
  wrapLines,
}: ReviewDiffProps) {
  const uiText = useInterfaceText()

  const { colors, styles, code, syntaxTheme, typography } = useTheme()
  const monoFont = typography?.monospaceFontFamily ?? monospace
  const codeColors = code
    ? {
        ...colors,
        background: code.colors.background,
        surface: code.colors.background,
        text: code.colors.text,
        muted: code.colors.gutter,
      }
    : colors
  const addition = code?.colors.addition ?? colors.success
  const deletion = code?.colors.deletion ?? colors.error
  const changeAlpha = syntaxTheme.type === 'dark' ? '33' : '15'
  const { width, fontScale } = useWindowDimensions()
  const car = useCarMode()
  const textScale = fontScale * (car ? carZoom : 1)
  const insets = useSafeAreaInsets()
  const [localWrap, setWrap] = useState(false)
  const wrap = wrapLines ?? localWrap
  const parsedPatch = useMemo<{ files?: StructuredPatch[]; rows: HighlightedDiffRow[] }>(() => {
    try {
      const files = parsePatch(patch)
      const rows = files.flatMap(fileDiffRows)
      if (rows.length) return { files, rows }
    } catch {
      // Keep malformed/provider-limited patches readable as raw text.
    }
    return { rows: patch.split('\n').map((text) => ({ text, kind: 'header' as const })) }
  }, [patch])
  const plainRows = parsedPatch.rows
  const parsedHunks = useMemo(
    () => (onDiscardHunk ? parseUnifiedHunks(patch) : []),
    [onDiscardHunk, patch],
  )
  const languages = useMemo(
    () =>
      parsedPatch.files
        ? parsedDiffLanguages(parsedPatch.files, path, previousPath)
        : [fileLanguage(previousPath ?? path), fileLanguage(path)],
    [parsedPatch.files, path, previousPath],
  )
  const useChunkedHighlight =
    patch.length > EAGER_HIGHLIGHT_PATCH_LIMIT ||
    plainRows.length > EAGER_HIGHLIGHT_ROW_LIMIT ||
    (before?.length ?? 0) + (after?.length ?? 0) > EAGER_HIGHLIGHT_SOURCE_LIMIT
  const oldLanguage = useMemo(() => fileLanguage(previousPath ?? path), [previousPath, path])
  const newLanguage = useMemo(() => fileLanguage(path), [path])
  const highlight = useCallback(
    (tokenize: SyntaxTokenize) =>
      useChunkedHighlight
        ? { rows: undefined, tokenize }
        : {
            rows: highlightedDiffRows(
              patch,
              path,
              previousPath,
              tokenize,
              { before, after },
              parsedPatch.files,
            ),
            tokenize,
          },
    [useChunkedHighlight, patch, path, previousPath, before, after, parsedPatch.files],
  )
  const syntax = useSyntax(languages, highlight)
  const chunkCache = useRef<{
    key: string
    patch: string
    chunks: Map<number, (HighlightedDiffRow['spans'] | undefined)[]>
  }>({ key: '', patch: '', chunks: new Map() })
  const lazyTokenize = useChunkedHighlight ? syntax?.value?.tokenize : undefined
  const chunkCacheKey = `${oldLanguage ?? ''}:${newLanguage ?? ''}:${syntaxTheme.name}:${path ?? ''}:${previousPath ?? ''}`
  if (chunkCache.current.key !== chunkCacheKey || chunkCache.current.patch !== patch) {
    chunkCache.current = { key: chunkCacheKey, patch, chunks: new Map() }
  }
  const getRowSpans = useCallback(
    (item: HighlightedDiffRow, index: number) => {
      if (item.spans) return item.spans
      if (!lazyTokenize || item.kind === 'header') return undefined
      const chunkIndex = Math.floor(index / LAZY_HIGHLIGHT_CHUNK_ROWS)
      let spans = chunkCache.current.chunks.get(chunkIndex)
      if (!spans) {
        const start = chunkIndex * LAZY_HIGHLIGHT_CHUNK_ROWS
        spans = highlightDiffRowSlice(
          plainRows,
          start,
          start + LAZY_HIGHLIGHT_CHUNK_ROWS,
          oldLanguage,
          newLanguage,
          lazyTokenize,
        )
        if (chunkCache.current.chunks.size >= LAZY_HIGHLIGHT_CACHE_CHUNKS) {
          const oldest = chunkCache.current.chunks.keys().next().value
          if (oldest !== undefined) chunkCache.current.chunks.delete(oldest)
        }
        chunkCache.current.chunks.set(chunkIndex, spans)
      }
      return spans[index - chunkIndex * LAZY_HIGHLIGHT_CHUNK_ROWS]
    },
    [lazyTokenize, plainRows, oldLanguage, newLanguage],
  )
  const rows: HighlightedDiffRow[] = syntax?.value?.rows ?? plainRows
  const contentWidth = useMemo(
    () =>
      diffContentWidth(
        plainRows.map((row) => row.text),
        width,
        textScale,
      ),
    [plainRows, width, textScale],
  )
  const listRef = useRef<RNFlatList<HighlightedDiffRow>>(null)
  const horizontalScrollRef = useRef<AppScrollViewRef>(null)
  useEffect(() => {
    const index = plainRows.findIndex((row) => row[focusedSide] === focusedLine)
    if (focusedLine === undefined || index < 0) return
    const frame = requestAnimationFrame(() =>
      listRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: false }),
    )
    return () => cancelAnimationFrame(frame)
  }, [plainRows, focusedLine, focusedSide])
  const render = useCallback(
    ({ item, index }: { item: HighlightedDiffRow; index: number }) => {
      const spans = getRowSpans(item, index)
      return (
        <View>
          <View
            style={{
              flexDirection: 'row',
              backgroundColor:
                focusedLine !== undefined && item[focusedSide] === focusedLine
                  ? (code?.colors.selection ?? colors.selection)
                  : item.kind === 'addition'
                    ? `${addition}${changeAlpha}`
                    : item.kind === 'deletion'
                      ? `${deletion}${changeAlpha}`
                      : item.kind === 'header'
                        ? codeColors.surface
                        : codeColors.background,
              minHeight: DIFF_LINE_HEIGHT,
            }}
          >
            <Pressable
              // Keep the gutter on the first visual line when source wraps.
              style={{ justifyContent: 'flex-start' }}
              disabled={!onLinePress || (item.after === undefined && item.before === undefined)}
              accessibilityRole="button"
              accessibilityLabel={uiText('Comment on {value0} line {value1}', {
                value0: item.kind === 'deletion' ? 'old' : 'new',
                value1: item.kind === 'deletion' ? item.before : item.after,
              })}
              onPress={() => {
                const line = item.kind === 'deletion' ? item.before : item.after
                if (line !== undefined)
                  onLinePress?.(line, item.kind === 'deletion' ? 'deletions' : 'additions')
              }}
            >
              <Text
                style={{
                  width: 68 * textScale,

                  color: codeColors.muted,
                  fontFamily: monoFont,
                  fontSize: 11,
                  lineHeight: DIFF_LINE_HEIGHT,
                  includeFontPadding: false,
                  textAlign: 'right',
                  paddingRight: 6,
                }}
              >
                {item.before ?? ''} {item.after ?? ''}
              </Text>
            </Pressable>
            <Text
              selectable
              style={{
                flex: 1,
                color: item.kind === 'header' ? codeColors.muted : codeColors.text,
                fontFamily: monoFont,
                fontSize: 13,
                lineHeight: DIFF_LINE_HEIGHT,
                includeFontPadding: false,
              }}
            >
              <Text
                style={{
                  color:
                    item.kind === 'addition'
                      ? addition
                      : item.kind === 'deletion'
                        ? deletion
                        : colors.muted,
                }}
              >
                {item.kind === 'addition' ? '+' : item.kind === 'deletion' ? '−' : ' '}
              </Text>
              {spans?.length ? <SyntaxText tokens={spans} /> : item.text || ' '}
            </Text>
            {item.kind === 'header' &&
              item.hunkIndex !== undefined &&
              onDiscardHunk &&
              parsedHunks[item.hunkIndex] && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Discard hunk #{value0}', {
                    value0: item.hunkIndex + 1,
                  })}
                  hitSlop={12}
                  onPress={() => onDiscardHunk(parsedHunks[item.hunkIndex!]!)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    justifyContent: 'center',
                    borderRadius: 8,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  })}
                >
                  <Text style={{ color: colors.error, fontSize: 12, fontWeight: '600' }}>
                    {uiText('Discard')}
                  </Text>
                </Pressable>
              )}
          </View>
          {annotations.length > 0 &&
            annotations
              .filter((annotation) =>
                annotation.side === 'deletions'
                  ? annotation.line === item.before && item.kind === 'deletion'
                  : annotation.line === item.after && item.kind !== 'deletion',
              )
              .map((annotation, index) => (
                <View key={index} style={{ padding: 12, backgroundColor: colors.surface }}>
                  <Text style={styles.muted}>
                    <InterfaceText>{'Review comment'}</InterfaceText>
                  </Text>
                  <Text style={styles.text}>{annotation.text}</Text>
                </View>
              ))}
        </View>
      )
    },
    [
      getRowSpans,
      focusedLine,
      focusedSide,
      code?.colors.selection,
      colors.selection,
      colors.muted,
      colors.error,
      colors.surface,
      addition,
      deletion,
      changeAlpha,
      codeColors.surface,
      codeColors.background,
      codeColors.muted,
      codeColors.text,
      onLinePress,
      uiText,
      textScale,
      monoFont,
      onDiscardHunk,
      parsedHunks,
      annotations,
      styles.muted,
      styles.text,
    ],
  )
  const scrollbars = useViewportScrollbars({
    contentWidth: !wrap ? contentWidth : undefined,
    contentHeight: !wrap ? rows.length * DIFF_LINE_HEIGHT + insets.bottom + 12 : undefined,
    resetKey: `${wrap}:${path ?? ''}:${previousPath ?? ''}:${patch.length}`,
  })
  const handleScrollVertical = useCallback(
    (offset: number) => {
      scrollbars.syncScrollOffset('y', offset)
      listRef.current?.scrollToOffset({ offset, animated: false })
    },
    [scrollbars.syncScrollOffset],
  )
  const handleScrollHorizontal = useCallback(
    (offset: number) => {
      scrollbars.syncScrollOffset('x', offset)
      horizontalScrollRef.current?.scrollTo({ x: offset, animated: false })
    },
    [scrollbars.syncScrollOffset],
  )
  const list = (
    <FlatList
      ref={listRef}
      onScrollToIndexFailed={(info) =>
        listRef.current?.scrollToOffset({
          offset: info.averageItemLength * info.index,
          animated: false,
        })
      }
      key={wrap ? 'wrap' : 'scroll'}
      data={rows}
      extraData={lazyTokenize}
      keyExtractor={diffKeyExtractor}
      renderItem={render}
      getItemLayout={!wrap && annotations.length === 0 ? diffItemLayout : undefined}
      initialNumToRender={35}
      maxToRenderPerBatch={20}
      updateCellsBatchingPeriod={60}
      windowSize={7}
      removeClippedSubviews={Platform.OS === 'android'}
      surfaceColor={codeColors.background}
      showsVerticalScrollIndicator={wrap}
      onLayout={scrollbars.onVerticalLayout}
      onScroll={scrollbars.onVerticalScroll}
      onContentSizeChange={scrollbars.onVerticalContentSizeChange}
      scrollEventThrottle={32}
      style={{ flex: 1, width: wrap ? '100%' : contentWidth }}
      contentContainerStyle={{ paddingBottom: insets.bottom + 12 }}
      scrollIndicatorInsets={{ bottom: insets.bottom, right: 1 }}
    />
  )
  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: codeColors.background }}>
      {wrapLines === undefined && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            paddingHorizontal: 12,
            minHeight: 44,
            backgroundColor: colors.surface,
          }}
        >
          <Text style={styles.muted}>
            <InterfaceText>{'Wrap lines'}</InterfaceText>
          </Text>
          <Switch
            accessibilityLabel={uiText('Wrap diff lines')}
            value={wrap}
            onValueChange={setWrap}
          />
        </View>
      )}
      {syntax?.error && (
        <Text accessibilityRole="alert" style={[styles.muted, { color: codeColors.muted }]}>
          {syntax.error}
        </Text>
      )}
      <View
        onLayout={scrollbars.onViewportLayout}
        style={{ flex: 1, minHeight: 0, position: 'relative' }}
      >
        {wrap ? (
          list
        ) : (
          <ScrollView
            ref={horizontalScrollRef}
            horizontal
            surfaceColor={codeColors.background}
            showsHorizontalScrollIndicator={false}
            onLayout={scrollbars.onHorizontalLayout}
            onScroll={scrollbars.onHorizontalScroll}
            onContentSizeChange={scrollbars.onHorizontalContentSizeChange}
            scrollEventThrottle={32}
            style={{ flex: 1, width: '100%' }}
            contentContainerStyle={{ flexGrow: 1, width: contentWidth }}
          >
            {list}
          </ScrollView>
        )}
        <ViewportScrollbarOverlay
          metrics={scrollbars.metrics}
          active={scrollbars.active}
          showVertical={!wrap}
          showHorizontal={!wrap}
          thumbColor={codeColors.text}
          insetBottom={insets.bottom + 6}
          onScrollVertical={!wrap ? handleScrollVertical : undefined}
          onScrollHorizontal={!wrap ? handleScrollHorizontal : undefined}
        />
      </View>
    </View>
  )
}
