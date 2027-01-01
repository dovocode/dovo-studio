// Adapted from Vercel AI Elements (MIT), packages/elements/src/message.tsx.
import {
  Component,
  memo,
  lazy,
  isValidElement,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
} from 'react'
import {
  canContainFlowDiagram,
  isMdxUiBlockLanguage,
  isRichCardLanguage,
  isSvgBlockLanguage,
  parseFlowDiagram,
  parseMdxUiBlock,
  parseRichCardList,
  parseSourceCitationLink,
  parseSvgDiagram,
  splitMdxUiMarkdown,
  resolveMarkdownLink,
  parseStudioLink,
  studioNavigationURL,
  localMarkdownURL,
  markdownURLLocalPath,
  messageReferences,
  studioMessageReferences,
  composerAvatarBase64,
  composerReferenceIcon,
  composerIconMasks,
  harnessIconData,
  type ComposerReference,
  type ComposerReferenceResources,
} from '@dovo/protocol'
import { Check, Copy, FoldHorizontal, UnfoldHorizontal } from 'lucide-react'
import { copyTextToClipboard } from '../../clipboard'
import {
  compareTableCellValues,
  extractCodeLanguage,
  extractCodeNodeText,
  extractHtmlTableMatrix,
  formatTableAsCsv,
  formatTableAsMarkdown,
} from './chat-table-utils'
import { Streamdown, defaultComponents } from 'streamdown'
import { createPierreCodePlugin } from '../../pierre-code-plugin'
import { resolveCodeTheme } from '@dovo/studio-core/code-themes'
import { useAppPreferences } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { cn } from '../../lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { FileTypeIcon } from '../../file-tree'
import { MdxSignalsContext, type MdxSignalsRuntime } from './mdx-signals-context'
import { MdxUiBlockView } from './mdx-ui-blocks'
import { InlineSourceCitationPill, RichCardListView, SvgDiagramView } from './rich-ui-blocks'
import { markdownPluginsForLinks } from './markdown-plugins'

const FlowDiagramView = lazy(() =>
  import('./flow-diagram').then((mod) => ({ default: mod.FlowDiagramView })),
)

const codeBlockPreferenceKeys = [
  'codeBlockWrapDefault',
  'codeBlockLineNumbersDefault',
  'codeBlockAutoCollapseLines',
] as const

function ChatWideTableSlot({ children }: { children: ReactNode }) {
  const [constrained, setConstrained] = useState(false)
  const [copiedMode, setCopiedMode] = useState<'md' | 'csv' | null>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const sortStateRef = useRef<{ col: number; dir: 'asc' | 'desc' } | null>(null)

  useEffect(() => {
    if (!copiedMode) return
    const timer = setTimeout(() => setCopiedMode(null), 1500)
    return () => clearTimeout(timer)
  }, [copiedMode])

  useEffect(() => {
    const root = innerRef.current
    if (!root) return
    const table = root.querySelector('table')
    if (!table) return
    const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead th'))
    if (!headers.length) return

    const tbody = table.querySelector('tbody')
    if (!tbody) return
    const rows = Array.from(tbody.querySelectorAll('tr'))
    rows.forEach((row, idx) => {
      if (!row.dataset.dovoOrigIdx) row.dataset.dovoOrigIdx = String(idx)
    })

    const cleanups: Array<() => void> = []
    headers.forEach((th, colIdx) => {
      th.style.cursor = 'pointer'
      th.title = 'Click to sort column'
      const handleClick = () => {
        const current = sortStateRef.current
        const nextDir: 'asc' | 'desc' | null =
          current?.col === colIdx ? (current.dir === 'asc' ? 'desc' : null) : 'asc'
        sortStateRef.current = nextDir ? { col: colIdx, dir: nextDir } : null
        headers.forEach((header, idx) => {
          if (nextDir && idx === colIdx) {
            header.setAttribute('aria-sort', nextDir === 'asc' ? 'ascending' : 'descending')
            header.dataset.sortDir = nextDir
          } else {
            header.removeAttribute('aria-sort')
            delete header.dataset.sortDir
          }
        })
        const currentRows = Array.from(tbody.querySelectorAll('tr'))
        currentRows.sort((rowA, rowB) => {
          if (!nextDir) {
            return Number(rowA.dataset.dovoOrigIdx ?? 0) - Number(rowB.dataset.dovoOrigIdx ?? 0)
          }
          const cellA = rowA.querySelectorAll('td, th')[colIdx]?.textContent ?? ''
          const cellB = rowB.querySelectorAll('td, th')[colIdx]?.textContent ?? ''
          const cmp = compareTableCellValues(cellA, cellB)
          return nextDir === 'asc' ? cmp : -cmp
        })
        for (const row of currentRows) tbody.appendChild(row)
      }
      th.addEventListener('click', handleClick)
      cleanups.push(() => th.removeEventListener('click', handleClick))
    })
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [children])

  const copyTable = (mode: 'md' | 'csv') => {
    const table = innerRef.current?.querySelector('table')
    if (!table) return
    const matrix = extractHtmlTableMatrix(table)
    const text = mode === 'md' ? formatTableAsMarkdown(matrix) : formatTableAsCsv(matrix)
    if (!text) return
    void copyTextToClipboard(text)
      .then(() => setCopiedMode(mode))
      .catch(() => {})
  }

  return (
    <div
      data-chat-wide-surface="table"
      data-wide-constrained={constrained ? 'true' : undefined}
      className="group/wide-table min-w-0 max-w-full"
    >
      <div ref={innerRef} data-chat-wide-table-inner className="relative min-w-0 max-w-full">
        <div
          data-hide-on-print="true"
          className="absolute top-2 right-2 z-10 flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/wide-table:opacity-100"
        >
          <button
            type="button"
            onClick={() => copyTable('md')}
            aria-label="Copy table as Markdown"
            className="inline-flex items-center gap-1 rounded-md border border-border-hairline bg-surface-l2/90 px-1.5 py-0.5 text-micro text-ink-secondary shadow-2xs backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
          >
            {copiedMode === 'md' ? (
              <Check className="size-3 text-status-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3" aria-hidden="true" />
            )}
            <span>{copiedMode === 'md' ? 'Copied' : 'MD'}</span>
          </button>
          <button
            type="button"
            onClick={() => copyTable('csv')}
            aria-label="Copy table as CSV"
            className="inline-flex items-center gap-1 rounded-md border border-border-hairline bg-surface-l2/90 px-1.5 py-0.5 text-micro text-ink-secondary shadow-2xs backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
          >
            {copiedMode === 'csv' ? (
              <Check className="size-3 text-status-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3" aria-hidden="true" />
            )}
            <span>{copiedMode === 'csv' ? 'Copied' : 'CSV'}</span>
          </button>
          <button
            type="button"
            onClick={() => setConstrained((value) => !value)}
            aria-pressed={!constrained}
            aria-label={constrained ? 'Allow table to expand wider' : 'Fit table to thread width'}
            className="studio-chat-wide-toggle items-center gap-1 rounded-md border border-border-hairline bg-surface-l2/90 px-1.5 py-0.5 text-micro text-ink-secondary shadow-2xs backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
          >
            {constrained ? (
              <UnfoldHorizontal className="size-3" aria-hidden="true" />
            ) : (
              <FoldHorizontal className="size-3" aria-hidden="true" />
            )}
            <span>{constrained ? 'Wide' : 'Fit'}</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function ChatCodeBlockFrame({ children, ...rest }: ComponentProps<'pre'>) {
  const uiText = useInterfaceText()
  const { codeBlockWrapDefault, codeBlockLineNumbersDefault, codeBlockAutoCollapseLines } =
    useAppPreferences(codeBlockPreferenceKeys)
  const rawText = useMemo(() => extractCodeNodeText(children), [children])
  const language = useMemo(() => extractCodeLanguage(children), [children])
  const lineCount = useMemo(() => (rawText ? rawText.split('\n').length : 0), [rawText])
  const isLong = codeBlockAutoCollapseLines > 0 && lineCount > codeBlockAutoCollapseLines
  const [collapsedOverride, setCollapsedOverride] = useState<boolean | null>(null)
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null)
  const [lineNumbersOverride, setLineNumbersOverride] = useState<boolean | null>(null)
  const collapsed = collapsedOverride ?? isLong
  const wrap = wrapOverride ?? codeBlockWrapDefault
  const lineNumbers = lineNumbersOverride ?? codeBlockLineNumbersDefault
  const DefaultPre = (defaultComponents.pre ?? 'pre') as (p: ComponentProps<'pre'>) => ReactNode

  return (
    <div
      className="dovo-code-frame group relative my-2"
      data-code-wrap={wrap ? 'true' : 'false'}
      data-code-line-numbers={lineNumbers ? 'true' : 'false'}
      data-code-collapsed={collapsed ? 'true' : 'false'}
    >
      <div
        className="mb-1 flex items-center justify-end gap-1.5 text-micro text-ink-tertiary opacity-80 transition-opacity group-hover:opacity-100"
        data-hide-on-print="true"
      >
        <span className="mr-auto flex items-center gap-1.5 font-mono">
          {language && (
            <span className="rounded border border-border-hairline bg-surface-l2/80 px-1.5 py-0.5 text-micro font-medium text-ink-secondary">
              {language}
            </span>
          )}
          {lineCount > 1 && <span>{lineCount} lines</span>}
        </span>
        <button
          type="button"
          className={cn(
            'rounded border border-border-hairline px-1.5 py-0.5 hover:bg-surface-l2',
            lineNumbers && 'border-primary/40 bg-primary/10 text-primary',
          )}
          aria-pressed={lineNumbers}
          onClick={() => setLineNumbersOverride(!lineNumbers)}
        >
          #
        </button>
        <button
          type="button"
          className={cn(
            'rounded border border-border-hairline px-1.5 py-0.5 hover:bg-surface-l2',
            wrap && 'border-primary/40 bg-primary/10 text-primary',
          )}
          aria-pressed={wrap}
          onClick={() => setWrapOverride(!wrap)}
        >
          {uiText('Wrap')}
        </button>
        {isLong && (
          <button
            type="button"
            className="rounded border border-border-hairline px-1.5 py-0.5 hover:bg-surface-l2"
            aria-expanded={!collapsed}
            onClick={() => setCollapsedOverride(!collapsed)}
          >
            {collapsed ? `Expand (${lineCount})` : 'Collapse'}
          </button>
        )}
      </div>
      <div className="dovo-code-body">
        <DefaultPre {...rest}>{children}</DefaultPre>
      </div>
    </div>
  )
}

class RichBlockErrorBoundary extends Component<
  { fallbackLabel: string; resetKey?: string; children: ReactNode },
  { hasError: boolean; lastResetKey?: string }
> {
  constructor(props: { fallbackLabel: string; resetKey?: string; children: ReactNode }) {
    super(props)
    this.state = { hasError: false, lastResetKey: props.resetKey }
  }
  static getDerivedStateFromError() {
    return { hasError: true }
  }
  static getDerivedStateFromProps(
    props: { resetKey?: string },
    state: { hasError: boolean; lastResetKey?: string },
  ) {
    if (state.hasError && props.resetKey !== state.lastResetKey) {
      return { hasError: false, lastResetKey: props.resetKey }
    }
    return null
  }
  override render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="my-2 rounded-lg border border-border-hairline bg-surface-l2/70 px-3 py-2 text-xs text-ink-secondary"
        >
          Could not render {this.props.fallbackLabel}.
        </div>
      )
    }
    return this.props.children
  }
}
const MermaidResponse = lazy(() => import('./mermaid-response'))
const markdownControls = {
  code: { copy: true, download: true },
  table: false,
  mermaid: { copy: true, download: true, fullscreen: true, panZoom: true },
}
// The workbench owns link destinations and confirmation; keep real anchors so
// its thread and application click handlers can present the single chooser.
const markdownLinkSafety = { enabled: false }
const noReferenceChips: ReadonlyMap<string, ComposerReference & { source: string }> = new Map()
const messageCodeThemeKeys = ['themePalette', 'codeTheme', 'importedCodeThemes'] as const

export type MessageResponseProps = {
  children: string
  isStreaming?: boolean
  preserveLineBreaks?: boolean
  baseURL?: string
  fileBaseURL?: string
  localFiles?: {
    open: (path: string) => void
    image: (path: string, alt: string) => ReactNode
    remoteImage?: (uri: string, alt: string) => ReactNode
  }
  referenceResources?: ComposerReferenceResources
  studioOnly?: boolean
  previewLink?: (href: string, link: ReactNode) => ReactNode
  mdxSignals?: MdxSignalsRuntime
  /** Internal recursion depth guard for Markdown rendered inside MDX components. */
  mdxDepth?: number
}

const MAX_NESTED_MDX_DEPTH = 8

const MessageResponseImpl = memo(function MessageResponseImpl({
  children,
  isStreaming = false,
  preserveLineBreaks = false,
  baseURL,
  fileBaseURL,
  localFiles,
  referenceResources,
  studioOnly = false,
  previewLink,
  mdxSignals,
  mdxDepth = 0,
}: MessageResponseProps) {
  const inheritedMdxSignals = useContext(MdxSignalsContext)
  const effectiveMdxSignals = mdxSignals ?? inheritedMdxSignals
  const { themePalette, codeTheme, importedCodeThemes } = useAppPreferences(messageCodeThemeKeys)
  const referenced = useMemo(() => {
    const hasStudioToken = children.includes('studio:') || children.includes('runtime:')
    if (!referenceResources && !hasStudioToken) return { text: children, chips: noReferenceChips }
    const effectiveResources: ComposerReferenceResources = referenceResources ?? {
      skills: [],
      mcpServers: [],
    }
    const chips = new Map<string, ComposerReference & { source: string }>()
    // Keep authored links separate from the links used only by this render.
    let prefix = 'https://dovo-reference.invalid/'
    while (children.includes(prefix)) prefix += '_/'
    let text = ''
    let offset = 0
    const found =
      studioOnly || !referenceResources
        ? studioMessageReferences(children, effectiveResources)
        : messageReferences(children, effectiveResources)
    for (const reference of found) {
      const href = `${prefix}${chips.size}`
      chips.set(href, { ...reference, source: children.slice(reference.start, reference.end) })
      const label = reference.label.replace(/[\\[\]]/g, '\\$&')
      text += `${children.slice(offset, reference.start)}[${label}](${href})`
      offset = reference.end
    }
    return { text: text + children.slice(offset), chips: chips.size ? chips : noReferenceChips }
  }, [children, referenceResources, studioOnly])
  const markdownPlugins = useMemo(
    () => ({
      code: createPierreCodePlugin([
        resolveCodeTheme(codeTheme, importedCodeThemes, themePalette, 'light'),
        resolveCodeTheme(codeTheme, importedCodeThemes, themePalette, 'dark'),
      ]),
    }),
    [themePalette, codeTheme, importedCodeThemes],
  )
  const urlTransform = useCallback(
    (url: string) => {
      if (referenced.chips.has(url)) return url
      if (localFiles && !baseURL && !fileBaseURL) {
        if (markdownURLLocalPath(url) !== undefined) return url
        const local = localMarkdownURL(url)
        if (local) return local
      }
      return resolveMarkdownLink(url, baseURL, fileBaseURL) ?? ''
    },
    [baseURL, fileBaseURL, localFiles, referenced.chips],
  )
  const rehypePlugins = useMemo(
    () => markdownPluginsForLinks(baseURL, fileBaseURL, !!localFiles),
    [baseURL, fileBaseURL, localFiles],
  )
  const components = useMemo(
    () => ({
      a: (props: ComponentProps<'a'>) => {
        const reference = props.href && referenced.chips.get(props.href)
        if (reference) return <MessageReference reference={reference} />
        const internal = props.href && parseStudioLink(props.href)
        if (internal) {
          const iconKey =
            internal.kind === 'settings'
              ? 'file-config'
              : internal.kind === 'browser'
                ? 'browser'
                : internal.kind === 'runtime'
                  ? 'runtime'
                  : internal.kind === 'studio'
                    ? 'studio'
                    : 'thread'
          const pillKind =
            internal.kind === 'settings'
              ? 'studio'
              : internal.kind === 'browser'
                ? 'browser'
                : internal.kind === 'runtime'
                  ? 'runtime'
                  : internal.kind === 'studio'
                    ? 'studio'
                    : 'thread'
          const linkTitle =
            internal.kind === 'settings'
              ? 'Open settings. No value will change.'
              : internal.kind === 'browser'
                ? 'Open referenced browser tab'
                : internal.kind === 'runtime'
                  ? 'Switch to referenced computer'
                  : 'Open referenced thread'
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  {...props}
                  className="dovo-composer-reference dovo-composer-reference-link"
                  data-reference-kind={pillKind}
                >
                  <span
                    className="dovo-composer-reference-icon"
                    data-reference-icon={iconKey}
                    aria-hidden="true"
                    style={{
                      maskImage: `url("${composerIconMasks[iconKey]}")`,
                      maskSize: 'contain',
                      maskRepeat: 'no-repeat',
                      backgroundColor: 'currentColor',
                    }}
                  />
                  <span className="dovo-composer-reference-label">
                    {internal.kind === 'settings'
                      ? `Settings › ${internal.label}${internal.field ? ` › ${internal.field}` : ''}`
                      : props.children}
                  </span>
                </a>
              </TooltipTrigger>
              <TooltipContent>{linkTitle}</TooltipContent>
            </Tooltip>
          )
        }
        const path = props.href ? markdownURLLocalPath(props.href, true) : undefined
        if (path !== undefined && localFiles)
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="inline-flex max-w-full items-baseline gap-1 rounded-md border border-border/60 bg-muted/40 px-1.5 py-0.5 align-baseline text-left text-xs font-medium text-primary hover:bg-muted"
                  onClick={() => localFiles.open(path)}
                >
                  <FileTypeIcon path={path} />
                  <span className="wrap-anywhere">{props.children}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>{path}</TooltipContent>
            </Tooltip>
          )
        const linkText = extractCodeNodeText(props.children)
        const citation = linkText ? parseSourceCitationLink(linkText, props.href) : null
        if (citation) {
          const pill = <InlineSourceCitationPill {...props} citation={citation} />
          return props.href && previewLink ? previewLink(props.href, pill) : pill
        }
        const link = <defaultComponents.a {...props} />
        return props.href && previewLink ? previewLink(props.href, link) : link
      },
      img: ({ src, alt }: ComponentProps<'img'>) => {
        const path = typeof src === 'string' ? markdownURLLocalPath(src) : undefined
        return path !== undefined && localFiles ? (
          localFiles.image(path, alt ?? 'Image')
        ) : typeof src === 'string' && localFiles?.remoteImage ? (
          localFiles.remoteImage(src, alt ?? 'Image')
        ) : (
          <defaultComponents.img src={src} alt={alt} />
        )
      },
      code: (codeProps: ComponentProps<'code'> & { 'data-block'?: unknown }) => {
        if ('data-block' in codeProps) {
          const langMatch = codeProps.className?.match(/language-([^\s]+)/)
          const language = langMatch?.[1]?.toLowerCase() ?? ''
          if (
            isSvgBlockLanguage(language) ||
            isRichCardLanguage(language) ||
            isMdxUiBlockLanguage(language) ||
            language === '' ||
            canContainFlowDiagram(language)
          ) {
            const rawCode = extractCodeNodeText(codeProps.children)
            if (rawCode) {
              if (isSvgBlockLanguage(language)) {
                const svg = parseSvgDiagram(rawCode, language)
                if (svg)
                  return (
                    <RichBlockErrorBoundary fallbackLabel="SVG diagram" resetKey={rawCode}>
                      <SvgDiagramView diagram={svg} source={rawCode} />
                    </RichBlockErrorBoundary>
                  )
              }
              if (isRichCardLanguage(language)) {
                const cards = parseRichCardList(rawCode, language)
                if (cards)
                  return (
                    <RichBlockErrorBoundary fallbackLabel="card list" resetKey={rawCode}>
                      <RichCardListView list={cards} />
                    </RichBlockErrorBoundary>
                  )
              }
              if (isMdxUiBlockLanguage(language) || language === '') {
                const mdxUi = parseMdxUiBlock(rawCode, {
                  allowMixedMarkdown: isMdxUiBlockLanguage(language),
                })
                if (mdxUi) {
                  return (
                    <RichBlockErrorBoundary fallbackLabel="interactive block" resetKey={rawCode}>
                      <MdxUiBlockView
                        block={mdxUi}
                        source={rawCode}
                        onOpenFile={localFiles?.open}
                        renderMarkdown={
                          mdxDepth < MAX_NESTED_MDX_DEPTH
                            ? (nested) => (
                                <MessageResponseImpl
                                  preserveLineBreaks={preserveLineBreaks}
                                  baseURL={baseURL}
                                  fileBaseURL={fileBaseURL}
                                  localFiles={localFiles}
                                  referenceResources={referenceResources}
                                  studioOnly={studioOnly}
                                  previewLink={previewLink}
                                  mdxDepth={mdxDepth + 1}
                                >
                                  {nested}
                                </MessageResponseImpl>
                              )
                            : undefined
                        }
                      />
                    </RichBlockErrorBoundary>
                  )
                }
              }
              if (canContainFlowDiagram(language)) {
                const diagram = parseFlowDiagram(rawCode, language)
                if (diagram)
                  return (
                    <RichBlockErrorBoundary fallbackLabel="flow diagram" resetKey={rawCode}>
                      <Suspense
                        fallback={
                          <div
                            role="status"
                            aria-label="Loading flow diagram"
                            className="my-2 h-36 w-full animate-pulse rounded-md border border-border bg-muted/30 motion-reduce:animate-none"
                          />
                        }
                      >
                        <FlowDiagramView diagram={diagram} source={rawCode} />
                      </Suspense>
                    </RichBlockErrorBoundary>
                  )
              }
            }
          }
        }
        if (!('data-block' in codeProps)) {
          const inlineText = extractCodeNodeText(codeProps.children).trim()
          if (inlineText.startsWith('<')) {
            const mdxUi = parseMdxUiBlock(inlineText)
            if (mdxUi) {
              return (
                <RichBlockErrorBoundary fallbackLabel="interactive block" resetKey={inlineText}>
                  <MdxUiBlockView
                    block={mdxUi}
                    source={inlineText}
                    inline
                    onOpenFile={localFiles?.open}
                    renderMarkdown={
                      mdxDepth < MAX_NESTED_MDX_DEPTH
                        ? (nested) => (
                            <MessageResponseImpl
                              preserveLineBreaks={preserveLineBreaks}
                              baseURL={baseURL}
                              fileBaseURL={fileBaseURL}
                              localFiles={localFiles}
                              referenceResources={referenceResources}
                              studioOnly={studioOnly}
                              previewLink={previewLink}
                              mdxDepth={mdxDepth + 1}
                            >
                              {nested}
                            </MessageResponseImpl>
                          )
                        : undefined
                    }
                  />
                </RichBlockErrorBoundary>
              )
            }
          }
          const internalCode = inlineText.startsWith('studio:')
            ? parseStudioLink(inlineText)
            : undefined
          const inlineHref = internalCode ? studioNavigationURL(inlineText) : undefined
          if (internalCode && inlineHref) {
            const iconKey =
              internalCode.kind === 'browser'
                ? 'browser'
                : internalCode.kind === 'runtime'
                  ? 'runtime'
                  : internalCode.kind === 'studio'
                    ? 'studio'
                    : 'thread'
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <a
                    href={inlineHref}
                    className="dovo-composer-reference dovo-composer-reference-link"
                    data-reference-kind={
                      internalCode.kind === 'settings' ? 'studio' : internalCode.kind
                    }
                  >
                    <span
                      className="dovo-composer-reference-icon"
                      data-reference-icon={iconKey}
                      aria-hidden="true"
                      style={{
                        maskImage: `url("${composerIconMasks[iconKey]}")`,
                        maskSize: 'contain',
                        maskRepeat: 'no-repeat',
                        backgroundColor: 'currentColor',
                      }}
                    />
                    <span className="dovo-composer-reference-label">{inlineText}</span>
                  </a>
                </TooltipTrigger>
                <TooltipContent>{inlineText}</TooltipContent>
              </Tooltip>
            )
          }
        }
        const DefaultCode = defaultComponents.code as (
          p: ComponentProps<'code'> & { 'data-block'?: unknown },
        ) => ReactNode
        return <DefaultCode {...codeProps} />
      },
      pre: (preProps: ComponentProps<'pre'>) => {
        const onlyChild = preProps.children
        if (isValidElement<ComponentProps<'code'> & { 'data-block'?: unknown }>(onlyChild)) {
          const langMatch = onlyChild.props.className?.match(/language-([^\s]+)/)
          const language = langMatch?.[1]?.toLowerCase() ?? ''
          const rawCode = extractCodeNodeText(onlyChild.props.children)
          if (
            rawCode &&
            ((isSvgBlockLanguage(language) && parseSvgDiagram(rawCode, language)) ||
              (isRichCardLanguage(language) && parseRichCardList(rawCode, language)) ||
              ((isMdxUiBlockLanguage(language) || language === '') &&
                parseMdxUiBlock(rawCode, { allowMixedMarkdown: isMdxUiBlockLanguage(language) })) ||
              (canContainFlowDiagram(language) && parseFlowDiagram(rawCode, language)))
          ) {
            const DefaultPre = (defaultComponents.pre ?? 'pre') as (
              p: ComponentProps<'pre'>,
            ) => ReactNode
            return <DefaultPre {...preProps} />
          }
        }
        return <ChatCodeBlockFrame {...preProps} />
      },
      table: (tableProps: ComponentProps<'table'>) => {
        const DefaultTable = defaultComponents.table as (p: ComponentProps<'table'>) => ReactNode
        return (
          <ChatWideTableSlot>
            <DefaultTable {...tableProps} />
          </ChatWideTableSlot>
        )
      },
    }),
    [
      baseURL,
      fileBaseURL,
      localFiles,
      mdxDepth,
      preserveLineBreaks,
      previewLink,
      referenceResources,
      referenced.chips,
      studioOnly,
    ],
  )
  const mdxSegments = useMemo(() => splitMdxUiMarkdown(referenced.text), [referenced.text])
  const hasInlineMdxUi = useMemo(
    () => mdxSegments.some((segment) => segment.kind === 'mdx-ui'),
    [mdxSegments],
  )
  const renderNestedMarkdown = useCallback(
    (nested: string) => (
      <MessageResponseImpl
        preserveLineBreaks={preserveLineBreaks}
        baseURL={baseURL}
        fileBaseURL={fileBaseURL}
        localFiles={localFiles}
        referenceResources={referenceResources}
        studioOnly={studioOnly}
        previewLink={previewLink}
        mdxDepth={mdxDepth + 1}
      >
        {nested}
      </MessageResponseImpl>
    ),
    [
      baseURL,
      fileBaseURL,
      localFiles,
      mdxDepth,
      preserveLineBreaks,
      previewLink,
      referenceResources,
      studioOnly,
    ],
  )
  const renderMarkdownBlock = (text: string, streaming: boolean) => {
    const props = {
      className: cn(
        'studio-markdown min-w-0 max-w-full',
        preserveLineBreaks && '[&_p]:whitespace-pre-wrap',
      ),
      plugins: markdownPlugins,
      controls: markdownControls,
      linkSafety: markdownLinkSafety,
      codeBlockMaxHeight: 400,
      tableMaxHeight: 'min(65dvh, 36rem)',
      lineNumbers: false,
      urlTransform,
      rehypePlugins,
      mode: streaming ? ('streaming' as const) : ('static' as const),
      isAnimating: streaming,
      children: text,
      components,
    }
    const markdown = <Streamdown {...props} />
    return /(?:^|\n) {0,3}(?:`{3,}|~{3,})mermaid(?:\s|$)/i.test(text) ? (
      <Suspense fallback={markdown}>
        <MermaidResponse {...props} />
      </Suspense>
    ) : (
      markdown
    )
  }
  const content = !hasInlineMdxUi ? (
    renderMarkdownBlock(referenced.text, isStreaming)
  ) : (
    <div className="min-w-0 max-w-full">
      {mdxSegments.map((segment, index) =>
        segment.kind === 'mdx-ui' ? (
          <RichBlockErrorBoundary
            key={`mdx-${segment.offset}`}
            fallbackLabel="interactive block"
            resetKey={segment.source}
          >
            <MdxUiBlockView
              block={segment.block}
              source={segment.source}
              onOpenFile={localFiles?.open}
              renderMarkdown={mdxDepth < MAX_NESTED_MDX_DEPTH ? renderNestedMarkdown : undefined}
            />
          </RichBlockErrorBoundary>
        ) : (
          <div key={`md-${segment.offset}`} className="min-w-0 max-w-full">
            {renderMarkdownBlock(segment.text, isStreaming && index === mdxSegments.length - 1)}
          </div>
        ),
      )}
    </div>
  )
  return (
    <MdxSignalsContext.Provider value={effectiveMdxSignals}>{content}</MdxSignalsContext.Provider>
  )
})

function MessageReference({ reference }: { reference: ComposerReference & { source: string } }) {
  const botAvatar =
    (reference.kind === 'bot' || reference.kind === 'thread') &&
    composerAvatarBase64(reference.avatar)
      ? reference.avatar
      : undefined
  const icon = !botAvatar && reference.provider ? harnessIconData[reference.provider] : undefined
  const navHref = reference.reference ? studioNavigationURL(reference.reference) : undefined
  const content = (
    <>
      {botAvatar ? (
        <img
          src={botAvatar}
          alt=""
          aria-hidden="true"
          className="dovo-composer-reference-icon dovo-composer-reference-avatar rounded-full object-cover"
          data-reference-avatar="bot"
        />
      ) : icon ? (
        <svg
          className="dovo-composer-reference-icon"
          data-harness={reference.provider}
          viewBox={icon.viewBox}
          fill={icon.fill ?? 'currentColor'}
          aria-hidden="true"
        >
          {icon.paths.map((path, index) => (
            <path key={index} d={path.d} opacity={path.opacity} />
          ))}
        </svg>
      ) : (
        <span
          className="dovo-composer-reference-icon"
          data-reference-icon={composerReferenceIcon(reference)}
          aria-hidden="true"
          style={{
            maskImage: `url("${composerIconMasks[composerReferenceIcon(reference)]}")`,
            maskSize: 'contain',
            maskRepeat: 'no-repeat',
            backgroundColor: 'currentColor',
          }}
        />
      )}
      <span className="dovo-composer-reference-label">{reference.label}</span>
    </>
  )
  if (navHref) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <a
            href={navHref}
            className="dovo-composer-reference dovo-composer-reference-link"
            data-reference-kind={reference.kind}
            aria-label={`${reference.kind}: ${reference.source}`}
          >
            {content}
          </a>
        </TooltipTrigger>
        <TooltipContent>{reference.source}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="dovo-composer-reference"
          data-reference-kind={reference.kind}
          aria-label={`${reference.kind}: ${reference.source}`}
        >
          {content}
        </span>
      </TooltipTrigger>
      <TooltipContent>{reference.source}</TooltipContent>
    </Tooltip>
  )
}

export default MessageResponseImpl
