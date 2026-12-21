import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { TaskVisualization } from './task-visualization'
import { markdownCodeStyle } from './markdown-code-style'
import { CodeBlock } from './code-block'
import { MobileFlowDiagram } from './flow-diagram'
import { MobileMdxUiBlock } from './mdx-ui-blocks'
import { MobileRichCardList, MobileSvgDiagram } from './rich-ui-blocks'
import { MathBlock } from './math-block'
import { ServerImage } from './server-image'
import { Text } from './text'
import { useLinkOrigin } from './link-origin'
import { useSheetNavigation } from '../layout/sheet'
import { openAppLink } from './open-link'
import { nativeEffect } from '../../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { markdownParts } from './markdown-parts'
import { RichFile, TemplateCard } from './rich-file'
import { memo, lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react'
import { Alert, Platform, View } from 'react-native'
import { EnrichedMarkdownText, type MarkdownStyle } from 'react-native-enriched-markdown'
import {
  composerReferenceStudioItems,
  composerStudioItemsSignature,
  createRuntimeClient,
  indexTaskMdxSignals,
  localMarkdownPath,
  markdownFileName,
  mdxSignalDispatchResponseSchema,
  parseStudioItemsSignature,
  resolveMarkdownLink,
  runtimeComputerName,
} from '@dovo/protocol'
import { formatStudioMarkdown } from './markdown-studio-links'
import {
  useRuntimeSelector,
  sameRuntimeFields,
  type useRuntime,
} from '../../runtime/connection/provider'
import { useTheme, type MobileTheme } from '../theme'
import { carZoom, useCarMode } from '../../runtime/preferences/app-preferences'
const MermaidDiagram = lazy(() =>
  import('./mermaid-diagram').then((module) => ({ default: module.MermaidDiagram })),
)
const monospace = Platform.OS === 'ios' ? 'Menlo' : 'monospace'
const NO_MDX_SIGNAL_SNAPSHOT = {
  supported: false,
  entries: undefined,
} as const
function createMarkdownStyles({ colors, styles, code, typography, highContrast }: MobileTheme) {
  const monoFont = typography?.monospaceFontFamily ?? monospace
  const scale = typography?.textScale ?? 1
  const sz = (base: number) => Math.round(base * scale * 10) / 10
  const heading = {
    color: colors.text,
    fontWeight: '700',
    marginTop: 20,
    marginBottom: 8,
  }
  const markdownStyle: MarkdownStyle = {
    paragraph: {
      color: colors.text,
      fontSize: sz(17),
      lineHeight: sz(26),
      marginTop: 0,
      marginBottom: 12,
    },
    h1: {
      ...heading,
      fontSize: sz(27),
      lineHeight: sz(34),
    },
    h2: {
      ...heading,
      fontSize: sz(23),
      lineHeight: sz(30),
    },
    h3: {
      ...heading,
      fontSize: sz(20),
      lineHeight: sz(27),
    },
    h4: {
      ...heading,
      fontSize: sz(18),
      lineHeight: sz(25),
    },
    h5: {
      ...heading,
      fontSize: sz(17),
      lineHeight: sz(24),
    },
    h6: {
      ...heading,
      fontSize: sz(16),
      lineHeight: sz(23),
      color: colors.muted,
    },
    list: {
      color: colors.text,
      fontSize: sz(17),
      lineHeight: sz(26),
      marginTop: 0,
      marginBottom: 12,
      itemSpacing: 5,
      gapWidth: 8,
      markerMinWidth: 20,
      bulletColor: colors.muted,
      markerColor: colors.muted,
    },
    blockquote: {
      color: colors.muted,
      fontSize: sz(17),
      lineHeight: sz(26),
      backgroundColor: colors.surface,
      borderColor: colors.accent,
      borderWidth: 3,
      borderRadius: 6,
      padding: 12,
      marginTop: 4,
      marginBottom: 14,
      gapWidth: 10,
    },
    code: {
      fontFamily: monoFont,
      fontSize: sz(14.5),
      color: colors.text,
      backgroundColor: colors.elevated,
      borderColor: colors.border,
    },
    codeBlock: {
      ...markdownCodeStyle({ colors, code }),
      borderColor: colors.border,
      borderWidth: 1,
      fontFamily: monoFont,
      fontSize: sz(13),
      lineHeight: sz(20),
      padding: 14,
      borderRadius: 12,
      marginTop: 4,
      marginBottom: 14,
    },
    link: {
      color: colors.accent,
      underline: true,
    },
    linkVariants: {
      '^(?:file:|/(?!/)|[A-Za-z]:[\\\\/]|[^:/?#]+(?:/[^\\s]*)?$)': {
        color: colors.accent,
        backgroundColor: colors.elevated,
        underline: false,
        fontFamily: monoFont,
      },
      '^studio:[^\\s:]+:thread:': {
        color: colors.text,
        backgroundColor: colors.selection,
        underline: false,
      },
      '^studio:[^\\s:]+:browser:': {
        color: colors.accent,
        backgroundColor: colors.elevated,
        underline: false,
      },
      '^runtime:': {
        color: colors.success,
        backgroundColor: colors.elevated,
        underline: false,
      },
      '^(?:studio:|dovo://)': {
        color: colors.text,
        backgroundColor: colors.elevated,
        underline: false,
      },
    },
    strong: {
      color: colors.text,
    },
    image: {
      maxHeight: 360,
      resizeMode: 'contain',
      borderRadius: 10,
      marginTop: 8,
      marginBottom: 14,
    },
    thematicBreak: {
      color: colors.border,
      height: 1,
      marginTop: 16,
      marginBottom: 16,
    },
    table: {
      color: colors.text,
      fontSize: 14.5,
      lineHeight: 21,
      marginTop: 8,
      marginBottom: 16,
      headerTextColor: highContrast ? colors.text : colors.muted,
      headerBackgroundColor: colors.elevated,
      rowEvenBackgroundColor: colors.background,
      rowOddBackgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: highContrast ? 1 : 0.5,
      borderRadius: 12,
      cellPaddingHorizontal: 14,
      cellPaddingVertical: 11,
      horizontalOverflow: 0,
    },
    taskList: {
      checkedColor: colors.accent,
      borderColor: colors.muted,
      checkedTextColor: colors.muted,
      checkboxSize: 18,
      checkboxBorderRadius: 4,
      checkedStrikethrough: false,
    },
  }
  // Conversation reading: generous body text, quiet inline code and roomy lists.
  const chatMarkdownStyle: MarkdownStyle = {
    ...markdownStyle,
    paragraph: {
      ...markdownStyle.paragraph,
      ...styles.chatText,
      marginBottom: 14,
    },
    h1: { ...heading, fontSize: 24, lineHeight: 30, marginTop: 18 },
    h2: { ...heading, fontSize: 21, lineHeight: 27, marginTop: 18 },
    h3: { ...heading, fontSize: 19, lineHeight: 25, marginTop: 16 },
    h4: { ...heading, fontSize: 17, lineHeight: 25, marginTop: 16 },
    h5: { ...heading, fontSize: 17, lineHeight: 25, marginTop: 14 },
    h6: { ...heading, fontSize: 15, lineHeight: 22, marginTop: 14, color: colors.muted },
    list: {
      ...markdownStyle.list,
      ...styles.chatText,
      marginBottom: 14,
      itemSpacing: 6,
      // Bullets sit at the text margin, with a wide gap before the item text.
      marginLeft: 0,
      gapWidth: 18,
      markerMinWidth: 8,
      bulletSize: 5,
    },
    blockquote: {
      ...markdownStyle.blockquote,
      ...styles.chatText,
      color: colors.muted,
      padding: 12,
      marginBottom: 14,
    },
    // Inline code renders as a crisp, compact monospace pill that stays legible against body prose.
    code: {
      fontFamily: monoFont,
      fontSize: 14.5,
      color: colors.text,
      backgroundColor: colors.elevated,
      borderColor: colors.border,
    },
  }
  return {
    markdownStyle,
    chatMarkdownStyle,
  }
}
type CachedMarkdownStyles = {
  markdownStyle: MarkdownStyle
  chatMarkdownStyle: MarkdownStyle
  carMarkdownStyle?: MarkdownStyle
  carChatMarkdownStyle?: MarkdownStyle
}
const markdownStylesCache = new WeakMap<MobileTheme, CachedMarkdownStyles>()
function resolveMarkdownStyle(
  theme: MobileTheme,
  variant: 'default' | 'chat',
  car: boolean,
): MarkdownStyle {
  let cached = markdownStylesCache.get(theme)
  if (!cached) {
    cached = createMarkdownStyles(theme)
    markdownStylesCache.set(theme, cached)
  }
  if (!car) return variant === 'chat' ? cached.chatMarkdownStyle : cached.markdownStyle
  if (variant === 'chat') {
    cached.carChatMarkdownStyle ??= zoomMarkdown(cached.chatMarkdownStyle)
    return cached.carChatMarkdownStyle
  }
  cached.carMarkdownStyle ??= zoomMarkdown(cached.markdownStyle)
  return cached.carMarkdownStyle
}
const markdownWrapperStyle = { width: '100%' as const, gap: 8 }
const enrichedContainerStyle = {
  width: '100%' as const,
  maxWidth: '100%' as const,
  minWidth: 0,
  flexShrink: 1,
}
const md4cFlagsDefault = { latexMath: false, hardSoftBreaks: false }
const md4cFlagsHardBreaks = { latexMath: false, hardSoftBreaks: true }
/** Car mode: the same styles with every font size and line height enlarged. */
function zoomMarkdown(style: MarkdownStyle): MarkdownStyle {
  return Object.fromEntries(
    Object.entries(style).map(([element, value]) => {
      if (!value || typeof value !== 'object') return [element, value]
      const scaled: Record<string, unknown> = { ...value }
      for (const field of ['fontSize', 'lineHeight', 'checkboxSize', 'bulletSize'])
        if (typeof scaled[field] === 'number') scaled[field] = (scaled[field] as number) * carZoom
      return [element, scaled]
    }),
  ) as MarkdownStyle
}
const selectMarkdownConnection = (
  value: ReturnType<typeof useRuntime>,
  includeStudioItems: boolean,
) => {
  if (!includeStudioItems) {
    return {
      connection: value.connection,
      connected: value.connected,
      studioItemsSig: '',
    }
  }
  const activeOwner = (value.overviews ?? []).find((owner) => owner.profile.id === value.activeId)
  const taskSources = [
    ...(value.snapshot
      ? [
          {
            runtimeId: value.snapshot.runtimeId ?? value.activeId ?? 'local',
            name:
              activeOwner || value.snapshot.runtimeHost
                ? runtimeComputerName({
                    profile: activeOwner?.profile,
                    snapshot: value.snapshot ?? activeOwner?.snapshot,
                  })
                : undefined,
            runtimeIcon: (value.snapshot ?? activeOwner?.snapshot)?.runtimeIcon,
            tasks: value.snapshot.workspace.tasks,
          },
        ]
      : []),
    ...(value.overviews ?? []).map((owner) => ({
      runtimeId:
        owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
      name: runtimeComputerName(owner),
      runtimeIcon: owner.snapshot?.runtimeIcon,
      tasks: owner.snapshot?.workspace.tasks,
    })),
  ]
  return {
    connection: value.connection,
    connected: value.connected,
    studioItemsSig: composerStudioItemsSignature(composerReferenceStudioItems(taskSources)),
  }
}

export const Markdown = memo(function Markdown({
  text,
  baseURL,
  fileBaseURL,
  preserveLineBreaks = false,
  variant = 'default',
  onLinkLongPress,
  onLinkPress,
  onQuoteSelection,
  taskId,
  onUseTemplate,
  streaming = false,
}: {
  text: string
  taskId?: string
  /** Text still growing; its intermediate prefixes are split without being cached. */
  streaming?: boolean
  onUseTemplate?: (prompt: string) => void
  baseURL?: string
  fileBaseURL?: string
  preserveLineBreaks?: boolean
  variant?: 'default' | 'chat'
  onLinkPress?: (url: string) => void
  onLinkLongPress?: (url: string) => void
  onQuoteSelection?: (text: string) => void
}) {
  const uiText = useInterfaceText()

  const hasStudioReference = text.includes('studio:') || text.includes('runtime:')
  const hasMdxMarkup =
    /<[A-Z]/.test(text) || text.includes('$signal:') || text.includes('{{signal:')
  const { connection, connected, studioItemsSig } = useRuntimeSelector(
    (value) => selectMarkdownConnection(value, hasStudioReference),
    sameRuntimeFields,
  )
  const mdxSignalSnapshot = useRuntimeSelector(
    (value) =>
      hasMdxMarkup
        ? {
            supported: Boolean(value.snapshot?.mdxSignalsSupported),
            entries: value.snapshot?.mdxSignals,
          }
        : NO_MDX_SIGNAL_SNAPSHOT,
    sameRuntimeFields,
  )
  const mdxSignalsSupported = mdxSignalSnapshot.supported
  const mdxSignalEntries = mdxSignalSnapshot.entries
  const mdxSignals = useMemo(() => {
    if (!hasMdxMarkup || !taskId) return undefined
    const signals = indexTaskMdxSignals(mdxSignalEntries, taskId)
    return {
      signals,
      supported: mdxSignalsSupported && connected && Boolean(connection),
      dispatch:
        mdxSignalsSupported && connected && connection
          ? (req: { key: string; event: string; payload?: unknown; confirmed?: boolean }) =>
              createRuntimeClient(connection).request(
                '/api/mdx-signals/dispatch',
                { taskId, ...req },
                mdxSignalDispatchResponseSchema,
              )
          : undefined,
    }
  }, [hasMdxMarkup, mdxSignalsSupported, mdxSignalEntries, taskId, connected, connection])
  const studioItems = useMemo(() => parseStudioItemsSignature(studioItemsSig), [studioItemsSig])
  const origin = useLinkOrigin(taskId)
  const navigateAfterSheet = useSheetNavigation()
  const [previewPath, setPreviewPath] = useState<string>()
  const previewFile = async (path: string) => {
    if (!taskId || !connection || !connected)
      throw new Error('Reconnect to the file’s computer to preview it.')
    setPreviewPath(path)
  }
  const theme = useTheme()
  const { styles } = theme
  const contextMenuItems = useMemo(
    () =>
      onQuoteSelection && Platform.OS !== 'web'
        ? [
            {
              text: uiText('Add quote to draft'),
              onPress: ({ text }: { text: string }) => onQuoteSelection(text),
            },
          ]
        : undefined,
    [onQuoteSelection, uiText],
  )
  const parts = useMemo(
    () => markdownParts(text, !!taskId && !baseURL && !fileBaseURL, streaming),
    [text, taskId, baseURL, fileBaseURL, streaming],
  )
  const car = useCarMode()
  const style = resolveMarkdownStyle(theme, variant, car)
  const md4cFlags = preserveLineBreaks ? md4cFlagsHardBreaks : md4cFlagsDefault
  const linkHandlerState = useRef({
    taskId,
    baseURL,
    fileBaseURL,
    previewFile,
    navigateAfterSheet,
    onLinkPress,
    onLinkLongPress,
    origin,
    uiText,
  })
  linkHandlerState.current = {
    taskId,
    baseURL,
    fileBaseURL,
    previewFile,
    navigateAfterSheet,
    onLinkPress,
    onLinkLongPress,
    origin,
    uiText,
  }
  const handleLinkPress = useCallback(({ url }: { url: string }) => {
    const {
      taskId,
      baseURL,
      fileBaseURL,
      previewFile,
      navigateAfterSheet,
      onLinkPress,
      origin,
      uiText,
    } = linkHandlerState.current
    if (taskId && !baseURL && !fileBaseURL && localMarkdownPath(url) !== undefined) {
      void previewFile(url).catch((error: unknown) =>
        Alert.alert(
          uiText('Could not preview file'),
          error instanceof Error ? error.message : String(error),
        ),
      )
      return
    }
    const target = resolveMarkdownLink(url, baseURL, fileBaseURL)
    if (target) {
      void runClientEffect(
        nativeEffect(() =>
          navigateAfterSheet(() => {
            if (onLinkPress) {
              onLinkPress(target)
              return
            }
            void openAppLink(target, false, origin).catch((error: unknown) =>
              Alert.alert(uiText('Could not open link'), String(error)),
            )
          }),
        ).pipe(
          Effect.catch((error) =>
            nativeEffect(() => Alert.alert(uiText('Could not open link'), String(error))),
          ),
        ),
      )
    } else {
      Alert.alert(uiText('Desktop link'), uiText('Open this file or link on your desktop.'))
    }
  }, [])
  const handleLinkLongPress = useCallback(({ url }: { url: string }) => {
    const {
      taskId,
      baseURL,
      fileBaseURL,
      previewFile,
      navigateAfterSheet,
      onLinkLongPress,
      origin,
      uiText,
    } = linkHandlerState.current
    if (taskId && !baseURL && !fileBaseURL && localMarkdownPath(url) !== undefined) {
      void previewFile(url).catch((error: unknown) =>
        Alert.alert(uiText('Could not preview file'), String(error)),
      )
      return
    }
    const target = resolveMarkdownLink(url, baseURL, fileBaseURL)
    if (!target) return
    navigateAfterSheet(() => {
      if (onLinkLongPress) onLinkLongPress(target)
      else
        void openAppLink(target, false, origin).catch((error: unknown) =>
          Alert.alert(uiText('Could not open link'), String(error)),
        )
    })
  }, [])
  return (
    <View style={markdownWrapperStyle}>
      {previewPath && (
        <RichFile
          key={previewPath}
          taskId={taskId}
          path={previewPath}
          label={markdownFileName(previewPath)}
          previewOnly
          onClose={() => setPreviewPath(undefined)}
        />
      )}
      {parts.map((part) =>
        part.kind === 'visualization' ? (
          <TaskVisualization
            key={part.offset}
            taskId={taskId}
            path={part.path}
            label={part.label}
          />
        ) : part.kind === 'template' ? (
          <TemplateCard key={part.offset} template={part.template} onUse={onUseTemplate} />
        ) : part.kind === 'file' || part.kind === 'video' ? (
          <RichFile key={part.offset} taskId={taskId} path={part.path} label={part.label} />
        ) : part.kind === 'svg' ? (
          <MobileSvgDiagram key={part.offset} diagram={part.diagram} source={part.text} />
        ) : part.kind === 'cards' ? (
          <MobileRichCardList key={part.offset} list={part.list} />
        ) : part.kind === 'mdx-ui' ? (
          <MobileMdxUiBlock
            key={part.offset}
            block={part.block}
            source={part.text}
            onOpenFile={taskId ? (path) => void previewFile(path) : undefined}
            mdxSignals={mdxSignals}
          />
        ) : part.kind === 'flow' ? (
          <MobileFlowDiagram key={part.offset} diagram={part.diagram} source={part.text} />
        ) : part.kind === 'mermaid' ? (
          <Suspense
            key={part.offset}
            fallback={
              <Text style={styles.muted}>
                <InterfaceText>{'Rendering diagram…'}</InterfaceText>
              </Text>
            }
          >
            <MermaidDiagram chart={part.text} />
          </Suspense>
        ) : part.kind === 'code' ? (
          part.language?.toLowerCase() === 'math' ? (
            <MathBlock key={part.offset} content={part.text} />
          ) : (
            <CodeBlock key={part.offset} content={part.text} language={part.language} />
          )
        ) : part.kind === 'image' ? (
          (() => {
            const imageURL = 'url' in part ? part.url : part.path
            const imageLabel = 'alt' in part ? part.alt : part.label
            let uri: string | undefined
            try {
              const url = new URL(imageURL, fileBaseURL ?? baseURL)
              if (
                ['http:', 'https:'].includes(url.protocol) ||
                /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(imageURL)
              )
                uri = url.toString()
            } catch {
              /* A server-local path is resolved through its thread. */
            }
            return uri ? (
              <ServerImage key={part.offset} taskId={taskId} source={{ uri }} label={imageLabel} />
            ) : taskId ? (
              <ServerImage
                key={part.offset}
                source={{ taskId, path: imageURL }}
                label={imageLabel}
                onOpenOriginal={() => previewFile(imageURL)}
              />
            ) : (
              <Text key={part.offset} style={styles.muted}>
                <InterfaceText values={{ value0: imageLabel }}>
                  {'Image unavailable: {value0}'}
                </InterfaceText>
              </Text>
            )
          })()
        ) : (
          <EnrichedMarkdownText
            key={part.offset}
            markdown={
              hasStudioReference
                ? formatStudioMarkdown(part.text, studioItems, streaming)
                : part.text
            }
            flavor="github"
            markdownStyle={style}
            selectable
            contextMenuItems={contextMenuItems}
            enableLinkPreview={false}
            allowFontScaling
            lineBreakStrategyIOS="standard"
            enableTaskListItemToggle={false}
            md4cFlags={md4cFlags}
            containerStyle={enrichedContainerStyle}
            onLinkPress={handleLinkPress}
            onLinkLongPress={handleLinkLongPress}
          />
        ),
      )}
    </View>
  )
})
