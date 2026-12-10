import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { ThemedToken } from '@pierre/highlights'
import { useAppPreferences, useResolvedTheme } from '@dovo/studio-core/preferences'
import { resolveCodeTheme } from '@dovo/studio-core/code-themes'
import {
  highlightCodeLines,
  normalizeCodeNewlines,
  readCachedCodeHighlight,
  type HighlightedCodeResult,
  type SourceCodeTheme,
} from './code-highlight'
import { cn } from './lib/utils'

const codeThemeKeys = ['themePalette', 'codeTheme', 'importedCodeThemes'] as const
const VIRTUALIZE_LINE_THRESHOLD = 400
const DEFER_HIGHLIGHT_BYTES = 128 * 1024
const ROW_HEIGHT_PX = 20
const VERTICAL_PADDING_PX = 12
const OVERSCAN_LINES = 40

function initialWindow(totalLines: number, focusLine?: number): [number, number] {
  if (totalLines <= VIRTUALIZE_LINE_THRESHOLD) return [0, totalLines]
  if (focusLine !== undefined) {
    const center = focusLine - 1
    return [Math.max(0, center - 60), Math.min(totalLines, center + 80)]
  }
  return [0, Math.min(totalLines, 120)]
}

function tokenStyle(token: ThemedToken, defaultFg: string): CSSProperties | undefined {
  const color = token.color && token.color !== defaultFg ? token.color : undefined
  const flags = token.fontStyle ?? 0
  const italic = (flags & 1) !== 0
  const bold = (flags & 2) !== 0
  const underline = (flags & 4) !== 0
  const strikethrough = (flags & 8) !== 0
  if (!color && !italic && !bold && !underline && !strikethrough) return undefined
  const decoration =
    underline && strikethrough
      ? 'underline line-through'
      : underline
        ? 'underline'
        : strikethrough
          ? 'line-through'
          : undefined
  return {
    ...(color ? { color } : {}),
    ...(italic ? { fontStyle: 'italic' } : {}),
    ...(bold ? { fontWeight: 700 } : {}),
    ...(decoration ? { textDecoration: decoration } : {}),
  }
}

const CodeLineRow = memo(function CodeLineRow({
  number,
  text,
  tokens,
  active,
  gutterWidthClass,
  gutterColor,
  defaultFg,
}: {
  number: number
  text: string
  tokens?: readonly ThemedToken[]
  active: boolean
  gutterWidthClass: string
  gutterColor?: string
  defaultFg: string
}) {
  return (
    <div
      data-preview-line={number}
      className={
        active
          ? 'flex h-5 bg-accent/15 pr-4 shadow-[inset_2px_0_0_var(--primary)]'
          : 'flex h-5 pr-4 hover:bg-foreground/[0.04]'
      }
    >
      <span
        aria-hidden="true"
        style={!active && gutterColor ? { color: gutterColor } : undefined}
        className={
          active
            ? `${gutterWidthClass} shrink-0 select-none border-r border-border/60 pr-3 text-right text-[11.5px] font-semibold tabular-nums text-primary`
            : `${gutterWidthClass} shrink-0 select-none border-r border-border/60 pr-3 text-right text-[11.5px] tabular-nums opacity-70`
        }
      >
        {number}
      </span>
      <span className="whitespace-pre pl-3">
        {tokens && tokens.length > 0
          ? tokens.map((token, index) => {
              const style = tokenStyle(token, defaultFg)
              return style ? (
                <span key={index} style={style}>
                  {token.content}
                </span>
              ) : (
                token.content
              )
            })
          : text || ' '}
      </span>
    </div>
  )
})

export function CodePreview({
  text,
  path,
  line,
  className,
}: {
  text: string
  path?: string
  line?: number
  className?: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const scrollFrame = useRef<number | null>(null)
  const { themePalette, codeTheme, importedCodeThemes } = useAppPreferences(codeThemeKeys)
  const resolvedMode = useResolvedTheme()
  const activeTheme = useMemo(
    () => resolveCodeTheme(codeTheme, importedCodeThemes, themePalette, resolvedMode),
    [codeTheme, importedCodeThemes, themePalette, resolvedMode],
  )
  const normalized = useMemo(() => normalizeCodeNewlines(text), [text])
  const lines = useMemo(() => normalized.split('\n'), [normalized])
  const targetLine = line !== undefined && line >= 1 && line <= lines.length ? line : undefined
  const virtualized = lines.length > VIRTUALIZE_LINE_THRESHOLD
  const cached = useMemo(
    () => readCachedCodeHighlight(normalized, path, activeTheme),
    [normalized, path, activeTheme],
  )
  const [highlighted, setHighlighted] = useState<{
    source: string
    path: string | undefined
    theme: SourceCodeTheme
    result: HighlightedCodeResult
  }>()
  const activeResult =
    cached ??
    (highlighted &&
    highlighted.source === normalized &&
    highlighted.path === path &&
    highlighted.theme === activeTheme
      ? highlighted.result
      : undefined)

  useEffect(() => {
    if (cached) return
    let active = true
    let frameId: number | undefined
    const run = () => {
      void highlightCodeLines(normalized, path, activeTheme)
        .then((result) => {
          if (active) setHighlighted({ source: normalized, path, theme: activeTheme, result })
        })
        .catch((cause: unknown) => {
          console.error('Could not highlight code preview', cause)
        })
    }
    // Let huge files paint their initial virtualized window before WASM lexes the full file.
    if (normalized.length > DEFER_HIGHLIGHT_BYTES && typeof requestAnimationFrame === 'function') {
      frameId = requestAnimationFrame(run)
    } else {
      run()
    }
    return () => {
      active = false
      if (frameId !== undefined) cancelAnimationFrame(frameId)
    }
  }, [cached, normalized, path, activeTheme])

  const [windowState, setWindowState] = useState<{
    source: string
    targetLine?: number
    range: [number, number]
  }>(() => ({
    source: normalized,
    targetLine,
    range: initialWindow(lines.length, targetLine),
  }))

  const [start, end] = useMemo<[number, number]>(() => {
    if (!virtualized) return [0, lines.length]
    const raw =
      windowState.source === normalized && windowState.targetLine === targetLine
        ? windowState.range
        : initialWindow(lines.length, targetLine)
    const clampedStart = Math.max(0, Math.min(raw[0], lines.length))
    const clampedEnd = Math.max(clampedStart, Math.min(raw[1], lines.length))
    return [clampedStart, clampedEnd]
  }, [virtualized, lines.length, windowState, normalized, targetLine])

  const syncVisibleWindow = useCallback(
    (element: HTMLDivElement) => {
      if (!virtualized) return
      const top = Math.max(0, element.scrollTop - VERTICAL_PADDING_PX)
      const maxViewport = typeof window !== 'undefined' ? Math.max(window.innerHeight, 600) : 1200
      const viewport = Math.min(element.clientHeight || 600, maxViewport)
      const nextStart = Math.max(0, Math.floor(top / ROW_HEIGHT_PX) - OVERSCAN_LINES)
      const nextEnd = Math.min(
        lines.length,
        Math.ceil((top + viewport) / ROW_HEIGHT_PX) + OVERSCAN_LINES,
      )
      setWindowState((previous) => {
        if (
          previous.source === normalized &&
          previous.targetLine === targetLine &&
          previous.range[0] === nextStart &&
          previous.range[1] === nextEnd
        ) {
          return previous
        }
        return { source: normalized, targetLine, range: [nextStart, nextEnd] }
      })
    },
    [virtualized, lines.length, normalized, targetLine],
  )

  useEffect(() => {
    const element = container.current
    if (!element) return
    if (!virtualized) {
      if (!targetLine) return
      const target = element.querySelector(`[data-preview-line="${targetLine}"]`)
      if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center' })
      return
    }
    if (targetLine) {
      const viewport = element.clientHeight || 600
      element.scrollTop = Math.max(
        0,
        VERTICAL_PADDING_PX + (targetLine - 1) * ROW_HEIGHT_PX - (viewport - ROW_HEIGHT_PX) / 2,
      )
    }
    syncVisibleWindow(element)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => syncVisibleWindow(element))
    observer.observe(element)
    return () => observer.disconnect()
  }, [virtualized, targetLine, normalized, syncVisibleWindow])

  useEffect(
    () => () => {
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
    },
    [],
  )

  const handleScroll = useCallback(() => {
    if (!virtualized) return
    if (scrollFrame.current !== null) return
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null
      if (container.current) syncVisibleWindow(container.current)
    })
  }, [virtualized, syncVisibleWindow])

  const surfaceBg = activeResult?.bg ?? activeTheme.bg
  const surfaceFg = activeResult?.fg ?? activeTheme.fg
  const gutterColor = activeTheme.colors['editorLineNumber.foreground']
  const gutterWidthClass = lines.length >= 10_000 ? 'w-16' : lines.length >= 1_000 ? 'w-14' : 'w-12'
  const tokenLines = activeResult?.tokens
  const topPadding = VERTICAL_PADDING_PX + start * ROW_HEIGHT_PX
  const bottomPadding = VERTICAL_PADDING_PX + (lines.length - end) * ROW_HEIGHT_PX

  const renderedRows = []
  for (let index = start; index < end; index++) {
    const number = index + 1
    renderedRows.push(
      <CodeLineRow
        key={number}
        number={number}
        text={lines[index]!}
        tokens={tokenLines?.[index]}
        active={number === targetLine}
        gutterWidthClass={gutterWidthClass}
        gutterColor={gutterColor}
        defaultFg={surfaceFg}
      />,
    )
  }

  return (
    <div
      ref={container}
      data-code-preview
      data-code-language={activeResult?.lang ?? 'text'}
      data-code-highlighted={activeResult ? 'true' : 'false'}
      onScroll={virtualized ? handleScroll : undefined}
      style={{
        backgroundColor: surfaceBg,
        color: surfaceFg,
        fontFamily: 'var(--code-font-family, var(--font-mono))',
      }}
      className={cn(
        'min-h-0 flex-1 overflow-auto rounded-md border font-mono text-[13px] leading-5',
        className,
      )}
    >
      <div
        className="w-max min-w-full"
        style={{ paddingTop: topPadding, paddingBottom: bottomPadding }}
      >
        {renderedRows}
      </div>
    </div>
  )
}
