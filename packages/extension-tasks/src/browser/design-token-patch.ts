import type { BrowserElement, VisualTokenPatch } from '@dovo/protocol'

type ElementStyles = Pick<BrowserElement, 'selector' | 'computedCss' | 'sourceLocation'>

export const designProperties = [
  { key: 'padding', label: 'Padding', step: 4, unit: 'px' },
  { key: 'gap', label: 'Gap', step: 4, unit: 'px' },
  { key: 'borderRadius', label: 'Corner radius', step: 2, unit: 'px' },
  { key: 'fontSize', label: 'Text size', step: 1, unit: 'px' },
  { key: 'fontWeight', label: 'Text weight', step: 100, unit: '' },
  { key: 'opacity', label: 'Opacity', step: 0.1, unit: '' },
  { key: 'color', label: 'Text color' },
  { key: 'backgroundColor', label: 'Background color' },
] as const
export type DesignProperty = (typeof designProperties)[number]['key']

const limits: Partial<Record<DesignProperty, readonly [number, number]>> = {
  fontSize: [1, 400],
  fontWeight: [100, 900],
  opacity: [0, 1],
}

/** Computed values can hold one number per side, and a step moves every side. */
export function stepDesignValue(property: DesignProperty, value: string, direction: 1 | -1) {
  const definition = designProperties.find((entry) => entry.key === property)
  if (!definition || !('step' in definition)) return value
  const [least, most] = limits[property] ?? [0, 999]
  const move = (current: number) =>
    String(
      Number(Math.min(most, Math.max(least, current + direction * definition.step)).toFixed(2)),
    )
  const numbers = definition.unit ? /(\d*\.?\d+)px/g : /\d*\.?\d+/g
  if (!numbers.test(value)) return `${move(least)}${definition.unit}`
  return value.replace(numbers, (match) => `${move(parseFloat(match))}${definition.unit}`)
}

export type DesignEdit = { value: string; token: string }
export type DesignEdits = Partial<Record<DesignProperty, DesignEdit>>

/** Without a source location the agent has to find the file from the selector. */
export type DesignPatch = Omit<VisualTokenPatch, 'sourceFile' | 'line'> &
  Partial<Pick<VisualTokenPatch, 'sourceFile' | 'line'>>

export function designPatch(element: ElementStyles, edits: DesignEdits): DesignPatch | null {
  const changed = designProperties.flatMap(({ key }) => {
    const before = element.computedCss?.[key] ?? ''
    const value = edits[key]?.value.trim() || before
    const token = edits[key]?.token.trim() ?? ''
    return value !== before || token ? [{ key, before, value, token }] : []
  })
  if (!changed.length) return null
  const source = element.sourceLocation
  return {
    ...(source ? { sourceFile: source.file, line: source.line } : {}),
    selector: element.selector,
    beforeCss: Object.fromEntries(changed.map(({ key, before }) => [key, before])),
    afterCss: Object.fromEntries(changed.map(({ key, value }) => [key, value])),
    tokenMapping: Object.fromEntries(
      changed.filter(({ token }) => token).map(({ key, token }) => [key, token]),
    ),
  }
}

export function designPatchText(patch: DesignPatch) {
  const target = patch.sourceFile
    ? `${patch.sourceFile}:${patch.line}`
    : `the source of ${patch.selector}`
  return [
    `Change these styles in ${target}:`,
    ...Object.entries(patch.afterCss).map(([key, value]) => {
      const token = patch.tokenMapping[key]
      const before = patch.beforeCss[key] || 'not set'
      return `- ${key}: ${before} to ${value}${token ? ` (use the token ${token})` : ''}`
    }),
  ].join('\n')
}

/** Replace the text added last time, so changing a value twice does not ask for both. */
export function mergeDesignText(comment: string, previous: string, next: string) {
  if (previous && comment.includes(previous)) return comment.replace(previous, () => next)
  return [comment.trimEnd(), next].filter(Boolean).join('\n\n')
}
