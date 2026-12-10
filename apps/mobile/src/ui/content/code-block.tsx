import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Platform, Pressable, ScrollView, View } from 'react-native'
import { useTheme } from '../theme'
import { fileLanguage, syntaxLanguage, type SyntaxTokenize } from './syntax-highlighter'
import { useSyntax } from './use-syntax'
import { SyntaxText } from './syntax-text'
import { Text } from './text'

const CODE_LINE_HEIGHT = 20

/** Inline source viewer: one native selectable paragraph keeps copied code intact. */
export function CodeBlock({
  content,
  language,
  path,
  showLineNumbers = false,
  highlightLine,
  onCopy,
  copied = false,
  maxHeight,
}: {
  content: string
  language?: string
  path?: string
  showLineNumbers?: boolean
  highlightLine?: number
  onCopy?: () => void
  copied?: boolean
  maxHeight?: number
}) {
  const uiText = useInterfaceText()

  const { colors, highContrast, syntaxTheme, typography } = useTheme()
  const [wrap, setWrap] = useState(false)
  const verticalScroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const resolvedLanguage = language ?? fileLanguage(path)
  const lang = syntaxLanguage(resolvedLanguage)
  const highlight = useCallback(
    (tokenize: SyntaxTokenize) => tokenize(content, lang),
    [content, lang],
  )
  const syntax = useSyntax([lang], highlight)
  const lines = syntax?.value
  const breaks = useMemo(() => content.match(/\r\n|\r|\n/g) ?? [], [content])
  const lineCount = breaks.length + 1
  const borderColor = colors.border ?? colors.surface
  const hairline = highContrast ? 1 : 0.5
  const monoFont =
    typography?.monospaceFontFamily ?? (Platform.OS === 'ios' ? 'Menlo' : 'monospace')
  const validHighlight =
    highlightLine !== undefined && highlightLine >= 1 && highlightLine <= lineCount
      ? highlightLine
      : undefined
  useEffect(() => {
    if (!validHighlight || !maxHeight || wrap) return
    const timer = setTimeout(() => {
      verticalScroll.current?.scrollTo({
        y: Math.max(0, (validHighlight - 4) * CODE_LINE_HEIGHT),
        animated: false,
      })
    }, 30)
    return () => clearTimeout(timer)
  }, [validHighlight, maxHeight, wrap, content])
  const lineNumbers = useMemo(
    () =>
      showLineNumbers && !wrap
        ? Array.from({ length: lineCount }, (_, index) => index + 1)
        : undefined,
    [showLineNumbers, wrap, lineCount],
  )
  const code = (
    <View style={{ position: 'relative', flexShrink: 0 }}>
      {validHighlight !== undefined && !wrap && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: (validHighlight - 1) * CODE_LINE_HEIGHT,
            left: -12,
            right: -12,
            height: CODE_LINE_HEIGHT,
            backgroundColor: colors.selection ?? colors.surface,
            borderRadius: 4,
          }}
        />
      )}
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
    </View>
  )
  const body = wrap ? (
    <View style={{ padding: 14 }}>{code}</View>
  ) : lineNumbers ? (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      <View
        pointerEvents="none"
        style={{
          paddingVertical: 14,
          paddingLeft: 10,
          paddingRight: 10,
          borderRightWidth: hairline,
          borderRightColor: borderColor,
          alignItems: 'flex-end',
          flexShrink: 0,
        }}
      >
        {lineNumbers.map((number) => (
          <Text
            key={number}
            style={{
              color: number === validHighlight ? (colors.accent ?? syntaxTheme.fg) : colors.muted,
              fontFamily: monoFont,
              fontSize: 11.5,
              lineHeight: CODE_LINE_HEIGHT,
              fontWeight: number === validHighlight ? '700' : '400',
              fontVariant: ['tabular-nums'],
              includeFontPadding: false,
            }}
          >
            {number}
          </Text>
        ))}
      </View>
      <ScrollView
        horizontal
        directionalLockEnabled
        nestedScrollEnabled
        alwaysBounceHorizontal={false}
        alwaysBounceVertical={false}
        showsHorizontalScrollIndicator
        style={{ flex: 1, minWidth: 0 }}
        contentContainerStyle={{ padding: 14, minWidth: '100%' }}
      >
        {code}
      </ScrollView>
    </View>
  ) : (
    <ScrollView
      horizontal
      directionalLockEnabled
      nestedScrollEnabled
      alwaysBounceHorizontal={false}
      alwaysBounceVertical={false}
      showsHorizontalScrollIndicator
      style={{ maxWidth: '100%', flexGrow: 0 }}
      contentContainerStyle={{ padding: 14, minWidth: '100%' }}
    >
      {code}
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
          <Text
            numberOfLines={1}
            style={{
              color: colors.muted,
              fontSize: 12,
              fontWeight: '600',
              textTransform: resolvedLanguage ? 'uppercase' : 'none',
              letterSpacing: resolvedLanguage ? 0.3 : 0,
            }}
          >
            {resolvedLanguage || uiText('Code')}
          </Text>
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
                  fontSize: 11,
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
              style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 8 }}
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
            style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 8 }}
          >
            <Text style={{ color: syntaxTheme.fg, fontSize: 12, fontWeight: '500' }}>
              {wrap ? uiText('Scroll') : uiText('Wrap')}
            </Text>
          </Pressable>
        </View>
      </View>
      {maxHeight ? (
        <ScrollView
          ref={validHighlight !== undefined ? verticalScroll : undefined}
          nestedScrollEnabled
          showsVerticalScrollIndicator
          style={{ maxHeight }}
        >
          {body}
        </ScrollView>
      ) : (
        body
      )}
    </View>
  )
}
