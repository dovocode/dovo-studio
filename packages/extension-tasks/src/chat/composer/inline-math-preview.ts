import type { Node } from 'prosemirror-model'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { inlineMathSpans, parseInlineMath, renderInlineMath } from './inline-math'

type MathRange = { from: number; to: number; source: string }

/** Math in the draft, with document positions. Code, chips and links stay literal. */
export function mathRanges(doc: Node): MathRange[] {
  const ranges: MathRange[] = []
  doc.descendants((block, position) => {
    if (!block.isTextblock) return true
    if (block.type.spec.code) return false
    block.forEach((node, offset) => {
      if (!node.isText || !node.text?.includes('$') || node.marks.length) return
      for (const span of inlineMathSpans(node.text))
        ranges.push({
          from: position + 1 + offset + span.start,
          to: position + 1 + offset + span.end,
          source: span.source,
        })
    })
    return false
  })
  return ranges
}

/** A caret that touches the span shows its TeX, so the source is always editable. */
export const editsMath = (state: EditorState, range: MathRange) =>
  state.selection.from <= range.to && state.selection.to >= range.from

function preview({ source, to }: MathRange) {
  return Decoration.widget(
    to,
    (view) => {
      const math = renderInlineMath(source)
      const element = document.createElement('span')
      element.className = 'dovo-math-preview'
      element.contentEditable = 'false'
      element.title = `$${source}$`
      if (math) element.append(math)
      element.addEventListener('mousedown', (event) => {
        event.preventDefault()
        view.focus()
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to - 1)))
      })
      return element
    },
    { side: -1, key: `math:${source}`, ignoreSelection: true },
  )
}

/** Shows `$...$` as math while the caret is elsewhere. The draft text never changes. */
export function mathDecorations(state: EditorState) {
  const ranges = mathRanges(state.doc).filter(
    (range) => !editsMath(state, range) && parseInlineMath(range.source),
  )
  if (!ranges.length) return DecorationSet.empty
  return DecorationSet.create(
    state.doc,
    ranges.flatMap((range) => [
      Decoration.inline(range.from, range.to, { class: 'dovo-math-source' }),
      preview(range),
    ]),
  )
}
