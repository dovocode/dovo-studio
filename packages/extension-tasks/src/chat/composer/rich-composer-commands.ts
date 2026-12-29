import { exitCode, liftEmptyBlock } from 'prosemirror-commands'
import { closeHistory } from 'prosemirror-history'
import { Fragment, Slice, type Node } from 'prosemirror-model'
import { TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { modelMentionWithReasoning, parseModelMention } from '@dovo/protocol'
import { parseRichMarkdown, richSchema } from './rich-markdown'
import { splitUnifiedDiffPaste } from './unified-diff-paste'

const { nodes, marks } = richSchema

/** Continues the current list item. An empty item leaves the list instead. */
export const splitListItem: Command = (state, dispatch) => {
  const { $from, $to } = state.selection
  if ($from.depth < 2 || $from.node(-1).type !== nodes.list_item || !$from.sameParent($to))
    return false
  if (!$from.parent.content.size) return liftEmptyBlock(state, dispatch)
  if (dispatch) dispatch(state.tr.delete($from.pos, $to.pos).split($from.pos, 2).scrollIntoView())
  return true
}

/** Leaves a code block that ends the draft. Without this there is no line below to move to. */
export const leaveTrailingCodeBlock: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.type.spec.code) return false
  if ($from.parent.textContent.slice($from.parentOffset).includes('\n')) return false
  if ($from.indexAfter(-1) !== $from.node(-1).childCount) return false
  if (!dispatch) return true
  dispatch(withParagraphAfter(closeHistory(state.tr), $from.after()))
  return true
}

function withParagraphAfter(tr: Transaction, position: number) {
  tr.insert(position, nodes.paragraph.create())
  return tr.setSelection(TextSelection.create(tr.doc, position + 1)).scrollIntoView()
}

/** A click below the text edits at the end, on a new line when the draft ends in code. */
export function editBelow(state: EditorState): Transaction | null {
  return state.doc.lastChild?.type.spec.code
    ? withParagraphAfter(closeHistory(state.tr), state.doc.content.size)
    : null
}

export { exitCode as leaveCodeBlock }

/** Plain text pastes literally: single newlines are line breaks, blank lines split paragraphs. */
function plainParagraphs(text: string) {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((chunk) =>
      nodes.paragraph.create(
        null,
        chunk
          .split('\n')
          .flatMap((line, index) => [
            ...(index ? [nodes.hard_break.create()] : []),
            ...(line ? [richSchema.text(line)] : []),
          ]),
      ),
    )
}

export const plainTextSlice = (text: string) =>
  new Slice(Fragment.from(plainParagraphs(text)), 1, 1)

/**
 * A paste that contains a unified diff, with each patch in its own code block. Paragraphs cannot
 * hold a line with one space, so a patch pasted as prose would lose its empty context lines.
 */
export function unifiedDiffSlice(text: string): Slice | null {
  const parts = splitUnifiedDiffPaste(text)
  if (!parts.some((part) => part.kind === 'diff')) return null
  const blocks = parts.flatMap((part) =>
    part.kind === 'diff'
      ? [nodes.code_block.create({ params: 'diff' }, richSchema.text(part.text))]
      : plainParagraphs(part.text.replace(/^\n+|\n+$/g, '')),
  )
  return new Slice(Fragment.from(blocks), 0, 0)
}

/** Replaces the text before the caret as one undo step, separate from the text typed before it. */
export function replaceBeforeCaret(
  state: EditorState,
  length: number,
  text: string,
  markdown?: boolean,
): Transaction {
  const { from } = state.selection
  const begin = from - length
  const parsed = markdown && text.trim() ? parseRichMarkdown(text) : null
  const tr = closeHistory(state.tr).replaceRange(
    begin,
    from,
    parsed?.supported ? new Slice(parsed.value.doc.content, 1, 1) : plainTextSlice(text),
  )
  // Markdown parsing trims the separator after an inserted reference.
  if (parsed?.supported && text.endsWith(' ') && !parsed.value.doc.textContent.endsWith(' '))
    tr.replaceSelectionWith(richSchema.text(' '), false)
  return tr.scrollIntoView()
}

/** The model reference inside a chip, without a separator that older drafts saved with it. */
export const chipModelReference = (node: Node | null | undefined) =>
  node?.type === nodes.context_reference && node.attrs.kind === 'model'
    ? node.textContent.trim()
    : undefined

/** Changes one model chip's effort. The caret stays, and one undo restores the earlier effort. */
export function changeChipReasoning(
  state: EditorState,
  position: number,
  reasoning: string | undefined,
): Transaction | null {
  if (position < 0 || position > state.doc.content.size) return null
  const node = state.doc.nodeAt(position)
  const reference = chipModelReference(node)
  if (!node || !reference || !parseModelMention(reference)) return null
  const next = modelMentionWithReasoning(reference, reasoning)
  if (next === reference) return null
  return closeHistory(state.tr).replaceWith(
    position,
    position + node.nodeSize,
    richSchema.text(next, [marks.code.create()]),
  )
}
