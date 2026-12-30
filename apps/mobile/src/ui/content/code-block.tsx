import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ThemedToken } from '@shikijs/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type FlatList as RNFlatList,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
} from 'react-native'
import { useTheme } from '../theme'
import {
  AppFlatList as FlatList,
  AppScrollView as ScrollView,
  type AppScrollViewRef,
  useViewportScrollbars,
  ViewportScrollbarOverlay,
} from '../layout/scroll'
import { fileLanguage, syntaxLanguage, type SyntaxTokenize } from './syntax-highlighter'
import { useSyntax } from './use-syntax'
import { SyntaxText } from './syntax-text'
import { Text } from './text'

const CODE_LINE_HEIGHT = 20
/** Single-Text blocks stay well under iOS CALayer texture limits; larger files render per-line rows. */
const MAX_SINGLE_TEXT_LINES = 80

type CodeRow = {
  lineNumber: number
  text: string
  tokens?: readonly ThemedToken[]
}

function codeContentWidth(
  lines: readonly string[],
  minWidth: number,
  fontScale: number,
  gutterWidth: number,
) {
  let columns = 0
  for (const line of lines) {
    let width = 0
    for (const character of line) {
      if (character === '\t') width += 8 - (width % 8)
      else width += (character.codePointAt(0) ?? 0) > 0xff ? 2 : 1
    }
    if (width > columns) columns = width
  }
  return Math.max(minWidth, Math.ceil((columns * 8.5 + 36) * fontScale) + gutterWidth)
}

/** Inline source viewer: short blocks keep one selectable paragraph; numbered or long files use per-line rows. */
export function CodeBlock({
  content,
  language,
  path,
  showLineNumbers = false,
  highlightLine,
  locationLine,
  locationEndLine,
  onOpenLocation,
  onCopy,
  copied = false,
  maxHeight,
}: {
  content: string
  language?: string
  path?: string
  showLineNumbers?: boolean
  highlightLine?: number
  locationLine?: number
  locationEndLine?: number
  onOpenLocation?: () => void
  onCopy?: () => void
  copied?: boolean
  maxHeight?: number
}) {
  const uiText = useInterfaceText()

  const { colors, highContrast, syntaxTheme, typography } = useTheme()
  const { width: windowWidth, fontScale } = useWindowDimensions()
  const [wrap, setWrap] = useState(false)
  const listRef = useRef<RNFlatList<CodeRow>>(null)
  const horizontalScrollRef = useRef<AppScrollViewRef>(null)
  const verticalScrollRef = useRef<AppScrollViewRef>(null)
  const resolvedLanguage = language ?? fileLanguage(path)
  const lang = syntaxLanguage(resolvedLanguage)
  const highlight = useCallback(
    (tokenize: SyntaxTokenize) => tokenize(content, lang),
    [content, lang],
  )
  const syntax = useSyntax([lang], highlight)
  const lines = syntax?.value
  const rawLines = useMemo(() => content.split(/\r\n|\r|\n/), [content])
  const breaks = useMemo(() => content.match(/\r\n|\r|\n/g) ?? [], [content])
  const lineCount = rawLines.length
  const lineMode = showLineNumbers || lineCount > MAX_SINGLE_TEXT_LINES
  const borderColor = colors.border ?? colors.surface
  const hairline = highContrast ? 1 : 0.5
  const monoFont =
    typography?.monospaceFontFamily ?? (Platform.OS === 'ios' ? 'Menlo' : 'monospace')
  const validHighlight =
    highlightLine !== undefined && highlightLine >= 1 && highlightLine <= lineCount
      ? highlightLine
      : undefined
  const rows = useMemo<CodeRow[]>(
    () =>
      lineMode
        ? rawLines.map((text, index) => ({
            lineNumber: index + 1,
            text,
            tokens: lines?.[index],
          }))
        : [],
    [lineMode, rawLines, lines],
  )
  const gutterWidth = showLineNumbers
    ? Math.ceil((Math.max(2, String(lineCount).length) * 7.5 + 22) * fontScale)
    : 0
  const contentWidth = useMemo(
    () =>
      lineMode && !wrap
        ? codeContentWidth(rawLines, Math.max(260, windowWidth - 48), fontScale, gutterWidth)
        : 0,
    [lineMode, wrap, rawLines, windowWidth, fontScale, gutterWidth],
  )
  const scrollbars = useViewportScrollbars({
    contentWidth: !wrap && contentWidth ? contentWidth : undefined,
    contentHeight: !wrap && lineMode ? lineCount * CODE_LINE_HEIGHT + 20 : undefined,
    resetKey: `${wrap}:${path ?? ''}:${lineCount}:${content.length}`,
  })
  const handleScrollHorizontal = useCallback(
    (offset: number) => {
      scrollbars.syncScrollOffset('x', offset)
      horizontalScrollRef.current?.scrollTo({ x: offset, animated: false })
    },
    [scrollbars.syncScrollOffset],
  )
  useEffect(() => {
    if (!lineMode || !maxHeight || validHighlight === undefined) return
    const index = validHighlight - 1
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: false })
    })
    return () => cancelAnimationFrame(frame)
  }, [lineMode, maxHeight, validHighlight, wrap, content])
  const renderRow = useCallback(
    ({ item }: { item: CodeRow }) => {
      const highlighted = item.lineNumber === validHighlight
      return (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            minHeight: CODE_LINE_HEIGHT,
            paddingRight: 14,
            backgroundColor: highlighted ? (colors.selection ?? colors.surface) : 'transparent',
          }}
        >
          {showLineNumbers && (
            <View
              pointerEvents="none"
              style={{
                width: gutterWidth,
                paddingLeft: 8,
                paddingRight: 10,
                borderRightWidth: hairline,
                borderRightColor: borderColor,
                alignItems: 'flex-end',
                alignSelf: 'stretch',
                flexShrink: 0,
              }}
            >
              <Text
                style={{
                  color: highlighted ? (colors.accent ?? syntaxTheme.fg) : colors.muted,
                  fontFamily: monoFont,
                  fontSize: 12,
                  lineHeight: CODE_LINE_HEIGHT,
                  fontWeight: highlighted ? '700' : '400',
                  fontVariant: ['tabular-nums'],
                  includeFontPadding: false,
                }}
              >
                {item.lineNumber}
              </Text>
            </View>
          )}
          <Text
            selectable
            style={{
              flex: 1,
              minWidth: 0,
              paddingLeft: showLineNumbers ? 12 : 14,
              color: syntaxTheme.fg,
              fontFamily: monoFont,
              fontSize: 13,
              lineHeight: CODE_LINE_HEIGHT,
              includeFontPadding: false,
            }}
          >
            {item.tokens?.length ? <SyntaxText tokens={item.tokens} /> : item.text || ' '}
          </Text>
        </View>
      )
    },
    [
      validHighlight,
      colors.selection,
      colors.surface,
      colors.accent,
      colors.muted,
      showLineNumbers,
      gutterWidth,
      hairline,
      borderColor,
      syntaxTheme.fg,
      monoFont,
    ],
  )
  const listHeight = maxHeight
    ? wrap && lineCount > 8
      ? maxHeight
      : Math.min(maxHeight, Math.max(CODE_LINE_HEIGHT * 2, lineCount * CODE_LINE_HEIGHT) + 20)
    : undefined
  const inlineCode = (
    <Text
      selectable
      style={{
        color: syntaxTheme.fg,
        fontFamily: monoFont,
        fontSize: 13,
        lineHeight: CODE_LINE_HEIGHT,
        includeFontPadding: false,
        flexShrink: 0,
        ...(wrap ? {} : { alignSelf: 'flex-start' as const }),
      }}
    >
      {lines
        ? lines.map((tokens, index) => (
            <Text key={index}>
              {index > 0 ? breaks[index - 1] : ''}
              <SyntaxText tokens={tokens} />
            </Text>
          ))
        : content || ' '}
    </Text>
  )
  const virtualizedList =
    lineMode && listHeight !== undefined ? (
      <FlatList
        ref={listRef}
        key={wrap ? 'wrap' : 'scroll'}
        data={rows}
        keyExtractor={(item) => String(item.lineNumber)}
        renderItem={renderRow}
        surfaceColor={syntaxTheme.bg}
        showsVerticalScrollIndicator={wrap}
        onLayout={scrollbars.onVerticalLayout}
        onScroll={scrollbars.onVerticalScroll}
        onContentSizeChange={scrollbars.onVerticalContentSizeChange}
        scrollEventThrottle={32}
        initialNumToRender={35}
        maxToRenderPerBatch={20}
        updateCellsBatchingPeriod={60}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android'}
        getItemLayout={
          !wrap
            ? (_, index) => ({
                length: CODE_LINE_HEIGHT,
                offset: index * CODE_LINE_HEIGHT,
                index,
              })
            : undefined
        }
        initialScrollIndex={
          !wrap && validHighlight !== undefined ? Math.max(0, validHighlight - 5) : undefined
        }
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({
            offset: Math.max(0, info.averageItemLength * info.index - 80),
            animated: false,
          })
        }}
        style={{ height: listHeight, width: wrap ? '100%' : contentWidth }}
        contentContainerStyle={{ paddingTop: 10, paddingBottom: 10 }}
        scrollIndicatorInsets={{ bottom: 0, right: 1 }}
      />
    ) : null
  const handleScrollVertical = useCallback(
    (offset: number) => {
      scrollbars.syncScrollOffset('y', offset)
      if (virtualizedList) {
        listRef.current?.scrollToOffset({ offset, animated: false })
      } else {
        verticalScrollRef.current?.scrollTo({ y: offset, animated: false })
      }
    },
    [scrollbars.syncScrollOffset, virtualizedList],
  )
  const body = lineMode ? (
    virtualizedList ? (
      wrap ? (
        virtualizedList
      ) : (
        <ScrollView
          ref={horizontalScrollRef}
          horizontal
          surfaceColor={syntaxTheme.bg}
          showsHorizontalScrollIndicator={false}
          onLayout={scrollbars.onHorizontalLayout}
          onScroll={scrollbars.onHorizontalScroll}
          onContentSizeChange={scrollbars.onHorizontalContentSizeChange}
          scrollEventThrottle={32}
          style={{ height: listHeight, width: '100%' }}
          contentContainerStyle={{ width: contentWidth, flexGrow: 1 }}
        >
          {virtualizedList}
        </ScrollView>
      )
    ) : wrap ? (
      <View style={{ paddingVertical: 10 }}>
        {rows.map((item) => (
          <View key={item.lineNumber}>{renderRow({ item })}</View>
        ))}
      </View>
    ) : (
      <ScrollView
        ref={horizontalScrollRef}
        horizontal
        surfaceColor={syntaxTheme.bg}
        showsHorizontalScrollIndicator={false}
        onLayout={scrollbars.onHorizontalLayout}
        onScroll={scrollbars.onHorizontalScroll}
        onContentSizeChange={scrollbars.onHorizontalContentSizeChange}
        scrollEventThrottle={32}
        style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
        contentContainerStyle={{ paddingVertical: 10, width: contentWidth }}
      >
        <View style={{ width: contentWidth }}>
          {rows.map((item) => (
            <View key={item.lineNumber}>{renderRow({ item })}</View>
          ))}
        </View>
      </ScrollView>
    )
  ) : wrap ? (
    <View style={{ padding: 14 }}>{inlineCode}</View>
  ) : (
    <ScrollView
      ref={horizontalScrollRef}
      horizontal
      surfaceColor={syntaxTheme.bg}
      showsHorizontalScrollIndicator={false}
      onLayout={scrollbars.onHorizontalLayout}
      onScroll={scrollbars.onHorizontalScroll}
      onContentSizeChange={scrollbars.onHorizontalContentSizeChange}
      scrollEventThrottle={32}
      style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
      contentContainerStyle={{ padding: 14, minWidth: '100%' }}
    >
      {inlineCode}
    </ScrollView>
  )
  return (
    <View
      style={{
        backgroundColor: syntaxTheme.bg,
        borderColor,
        borderWidth: hairline,
        borderRadius: 14,
        overflow: 'hidden',
      }}
    >
      {syntax?.error && (
        <Text
          accessibilityRole="alert"
          style={{ color: syntaxTheme.fg, padding: 14, fontSize: 13 }}
        >
          {syntax.error}
        </Text>
      )}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingLeft: 12,
          paddingRight: 8,
          paddingVertical: 4,
          borderBottomWidth: hairline,
          borderColor,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          {path ? (
            onOpenLocation ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  locationLine !== undefined
                    ? `${path}:${locationLine}${locationEndLine ? `-${locationEndLine}` : ''}`
                    : path
                }
                onPress={onOpenLocation}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  minHeight: 32,
                  flexShrink: 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{
                    color: colors.accent ?? syntaxTheme.fg,
                    fontSize: 12,
                    fontWeight: '600',
                    lineHeight: 16,
                    flexShrink: 1,
                  }}
                >
                  {path}
                  {locationLine !== undefined
                    ? `:${locationLine}${locationEndLine ? `-${locationEndLine}` : ''}`
                    : ''}
                </Text>
                {!!resolvedLanguage && (
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.muted,
                      fontSize: 12,
                      fontWeight: '500',
                      lineHeight: 16,
                    }}
                  >
                    {resolvedLanguage}
                  </Text>
                )}
              </Pressable>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{
                    color: syntaxTheme.fg,
                    fontSize: 12,
                    fontWeight: '600',
                    lineHeight: 16,
                    flexShrink: 1,
                  }}
                >
                  {path}
                  {locationLine !== undefined
                    ? `:${locationLine}${locationEndLine ? `-${locationEndLine}` : ''}`
                    : ''}
                </Text>
                {!!resolvedLanguage && (
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.muted,
                      fontSize: 12,
                      fontWeight: '500',
                      lineHeight: 16,
                    }}
                  >
                    {resolvedLanguage}
                  </Text>
                )}
              </View>
            )
          ) : (
            <Text
              numberOfLines={1}
              style={{
                color: colors.muted,
                fontSize: 12,
                fontWeight: '600',
                lineHeight: 16,
              }}
            >
              {resolvedLanguage || uiText('Code')}
            </Text>
          )}
          {validHighlight !== undefined && (
            <View
              style={{
                borderRadius: 999,
                paddingHorizontal: 7,
                paddingVertical: 1,
                backgroundColor: colors.selection ?? colors.surface,
              }}
            >
              <Text
                style={{
                  color: colors.accent ?? syntaxTheme.fg,
                  fontSize: 12,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                }}
              >
                L{validHighlight}
              </Text>
            </View>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          {onCopy && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copied ? uiText('Copied') : uiText('Copy code')}
              onPress={onCopy}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
            >
              <Text
                style={{
                  color: copied ? (colors.accent ?? syntaxTheme.fg) : syntaxTheme.fg,
                  fontSize: 12,
                  fontWeight: '500',
                }}
              >
                {copied ? uiText('Copied') : uiText('Copy')}
              </Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              wrap ? uiText('Scroll code horizontally') : uiText('Wrap code lines')
            }
            onPress={() => setWrap((value) => !value)}
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
          >
            <Text style={{ color: syntaxTheme.fg, fontSize: 12, fontWeight: '500' }}>
              {wrap ? uiText('Scroll') : uiText('Wrap')}
            </Text>
          </Pressable>
        </View>
      </View>
      <View onLayout={scrollbars.onViewportLayout} style={{ position: 'relative' }}>
        {maxHeight && !virtualizedList ? (
          <ScrollView
            ref={verticalScrollRef}
            surfaceColor={syntaxTheme.bg}
            showsVerticalScrollIndicator={wrap}
            scrollIndicatorInsets={{ bottom: 0, right: 1 }}
            onLayout={scrollbars.onVerticalLayout}
            onScroll={scrollbars.onVerticalScroll}
            onContentSizeChange={scrollbars.onVerticalContentSizeChange}
            scrollEventThrottle={32}
            style={{ maxHeight }}
          >
            {body}
          </ScrollView>
        ) : (
          body
        )}
        <ViewportScrollbarOverlay
          metrics={scrollbars.metrics}
          active={scrollbars.active}
          showVertical={Boolean(maxHeight) && !wrap}
          showHorizontal={!wrap}
          thumbColor={syntaxTheme.fg}
          onScrollVertical={maxHeight && !wrap ? handleScrollVertical : undefined}
          onScrollHorizontal={!wrap ? handleScrollHorizontal : undefined}
        />
      </View>
    </View>
  )
}
