import { createElement, useMemo, type CSSProperties, type ReactNode } from 'react'
import {
  parseSafeSkinSvg,
  scopeSafeSkinSvgIds,
  svgAttrsToReactProps,
  type SafeSkinSvgChild,
  type SafeSkinSvgNode,
} from '@dovo/studio-core/skin-svg'

function renderSafeNode(node: SafeSkinSvgNode, key: string): ReactNode {
  const props: Record<string, unknown> = {
    ...svgAttrsToReactProps(node.attrs),
    key,
  }
  const children = node.children.map((child: SafeSkinSvgChild, index: number) =>
    typeof child === 'string' ? child : renderSafeNode(child, `${key}-${index}`),
  )
  return createElement(node.tag, props, ...children)
}

/** Renders validated, presentation-only custom skin SVG markup as pure React elements (no innerHTML). */
export function SafeSkinSvg({
  markup,
  idPrefix,
  className,
  style,
  preserveAspectRatio,
}: {
  markup: string
  idPrefix: string
  className?: string
  style?: CSSProperties
  preserveAspectRatio?: string
}) {
  const scoped = useMemo(() => {
    try {
      return scopeSafeSkinSvgIds(parseSafeSkinSvg(markup), idPrefix)
    } catch {
      return null
    }
  }, [markup, idPrefix])

  if (!scoped) return null

  const rootProps: Record<string, unknown> = {
    ...svgAttrsToReactProps(scoped.attrs),
    className,
    style,
    'aria-hidden': 'true',
    focusable: 'false',
  }
  if (preserveAspectRatio) rootProps.preserveAspectRatio = preserveAspectRatio
  const children = scoped.children.map((child, index) =>
    typeof child === 'string' ? child : renderSafeNode(child, `${idPrefix}-${index}`),
  )
  return createElement('svg', rootProps, ...children)
}

/** Renders a sanitized custom SVG tile inside an infinitely repeating viewport `<pattern>`. */
export function SafeSkinSvgPattern({
  markup,
  patternId,
  scale = 36,
  className,
  style,
}: {
  markup: string
  patternId: string
  scale?: number
  className?: string
  style?: CSSProperties
}) {
  const scoped = useMemo(() => {
    try {
      return scopeSafeSkinSvgIds(parseSafeSkinSvg(markup), patternId)
    } catch {
      return null
    }
  }, [markup, patternId])

  if (!scoped) return null

  const viewBox = scoped.attrs.viewBox ?? `0 0 ${scale} ${scale}`
  const parts = viewBox.split(/\s+/).map(Number)
  const vbWidth = parts.length === 4 && parts[2]! > 0 ? parts[2]! : scale
  const vbHeight = parts.length === 4 && parts[3]! > 0 ? parts[3]! : scale
  const tileWidth = Math.max(12, Math.min(120, scale))
  const tileHeight = Math.max(12, Math.round((tileWidth * vbHeight) / vbWidth))
  const children = scoped.children.map((child, index) =>
    typeof child === 'string' ? child : renderSafeNode(child, `${patternId}-${index}`),
  )

  const innerSvgProps = {
    ...svgAttrsToReactProps(scoped.attrs),
    viewBox,
    width: String(tileWidth),
    height: String(tileHeight),
    preserveAspectRatio: 'xMidYMid meet',
  }

  return (
    <svg className={className} style={style} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={patternId} width={tileWidth} height={tileHeight} patternUnits="userSpaceOnUse">
          {createElement('svg', innerSvgProps, ...children)}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  )
}
