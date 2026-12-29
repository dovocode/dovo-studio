const blocks = 'p,li,ul,ol,h1,h2,h3,h4,h5,h6,pre,blockquote,table,tr,td,th,hr,figure,details'

/** The inline code a double-click landed on. Code blocks keep the normal word selection. */
export function inlineCodeAt(target: EventTarget | null) {
  const code = target instanceof Element ? target.closest('code') : null
  return code && !code.closest('pre') ? code : undefined
}

export function selectContents(element: Element) {
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/**
 * A triple-click ends its selection at the very start of the next block. The browser then copies
 * that block's list marker, although no text in it looks selected. End at the last selected text.
 */
export function withoutTrailingBlock(range: Range) {
  if (range.collapsed || range.endOffset !== 0) return undefined
  const { endContainer } = range
  const endBlock = (
    endContainer instanceof Element ? endContainer : endContainer.parentElement
  )?.closest(blocks)
  if (!endBlock) return undefined
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  walker.currentNode = endContainer
  let previous = walker.previousNode() as Text | null
  while (previous && !previous.data.trim()) previous = walker.previousNode() as Text | null
  if (!previous || previous.parentElement?.closest(blocks) === endBlock) return undefined
  if (range.comparePoint(previous, previous.length) !== 0) return undefined
  const trimmed = range.cloneRange()
  trimmed.setEnd(previous, previous.length)
  return trimmed
}

/** Runs before the browser copies, so the clipboard gets the corrected selection. */
export function trimCopiedSelection() {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  const trimmed = range && withoutTrailingBlock(range)
  if (!selection || !trimmed) return
  selection.removeAllRanges()
  selection.addRange(trimmed)
}
