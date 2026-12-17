/**
 * Isolated-world reversible DOM page translation helpers.
 * Never mutates script/style/code/input elements and keeps original text nodes
 * in memory so "Show original" restores the page verbatim without reloading.
 */
export const TRANSLATE_TARGET_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'nl', label: 'Dutch' },
  { code: 'de', label: 'German' },
  { code: 'fr', label: 'French' },
  { code: 'es', label: 'Spanish' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ko', label: 'Korean' },
] as const

export type TranslateSegment = { id: number; text: string }

/** Runs inside the page's isolated world to index and return visible translatable text segments. */
export function extractTranslatableSegments(
  maxSegments = 240,
  maxChars = 40000,
): TranslateSegment[] {
  const skippedTags = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'CODE',
    'PRE',
    'KBD',
    'SAMP',
    'VAR',
    'TEXTAREA',
    'INPUT',
    'SELECT',
    'OPTION',
    'SVG',
    'MATH',
    'CANVAS',
  ])
  const state = (
    globalThis as unknown as {
      __dovoTranslate?: {
        nodes: Map<number, Text>
        originals: Map<Text, string>
      }
    }
  ).__dovoTranslate ?? { nodes: new Map<number, Text>(), originals: new Map<Text, string>() }
  ;(
    globalThis as unknown as {
      __dovoTranslate?: {
        nodes: Map<number, Text>
        originals: Map<Text, string>
      }
    }
  ).__dovoTranslate = state

  state.nodes.clear()
  const segments: TranslateSegment[] = []
  let totalChars = 0
  let nextId = 0

  const root = document.body
  if (!root) return segments
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let current: Node | null = walker.nextNode()
  while (current && segments.length < maxSegments && totalChars < maxChars) {
    const textNode = current as Text
    const parent = textNode.parentElement
    current = walker.nextNode()
    if (!parent) continue
    if (skippedTags.has(parent.tagName)) continue
    if (
      parent.closest(
        'script,style,noscript,code,pre,kbd,textarea,input,svg,[translate="no"],[contenteditable="true"]',
      )
    )
      continue
    const original = state.originals.get(textNode) ?? textNode.nodeValue ?? ''
    const trimmed = original.trim()
    if (trimmed.length < 2 || /^[\d\s.,:;!?@#$%^&*()_+\-=[\]{}|\\/<>~`'"]+$/.test(trimmed)) continue
    if (!state.originals.has(textNode)) state.originals.set(textNode, original)
    const id = nextId++
    state.nodes.set(id, textNode)
    const bounded = trimmed.slice(0, 1200)
    segments.push({ id, text: bounded })
    totalChars += bounded.length
  }
  return segments
}

/** Applies translated text back to indexed text nodes, preserving surrounding whitespace. */
export function applyTranslatedSegments(translations: TranslateSegment[]): number {
  const state = (
    globalThis as unknown as {
      __dovoTranslate?: {
        nodes: Map<number, Text>
        originals: Map<Text, string>
      }
    }
  ).__dovoTranslate
  if (!state) return 0
  let applied = 0
  for (const item of translations) {
    const node = state.nodes.get(item.id)
    if (!node || !node.isConnected) continue
    const original = state.originals.get(node) ?? node.nodeValue ?? ''
    const leading = original.match(/^\s*/)?.[0] ?? ''
    const trailing = original.match(/\s*$/)?.[0] ?? ''
    node.nodeValue = `${leading}${item.text.trim()}${trailing}`
    applied++
  }
  return applied
}

/** Restores every modified text node verbatim to its original content. */
export function restoreTranslatedPage(): number {
  const state = (
    globalThis as unknown as {
      __dovoTranslate?: {
        nodes: Map<number, Text>
        originals: Map<Text, string>
      }
    }
  ).__dovoTranslate
  if (!state) return 0
  let restored = 0
  for (const [node, original] of state.originals) {
    if (!node.isConnected) continue
    node.nodeValue = original
    restored++
  }
  state.originals.clear()
  state.nodes.clear()
  return restored
}
