import { describe, expect, it } from 'vite-plus/test'
import { history, undo } from 'prosemirror-history'
import type { Node } from 'prosemirror-model'
import { EditorState, TextSelection, type Command, type Transaction } from 'prosemirror-state'
import type { ModelMention } from '@dovo/protocol'
import { modelMentionSuggestions } from '@dovo/studio-core/model-mentions'
import { contextReferences, expandReferences } from './composer-references'
import {
  changeChipReasoning,
  editBelow,
  leaveCodeBlock,
  leaveTrailingCodeBlock,
  replaceBeforeCaret,
  splitListItem,
  unifiedDiffSlice,
} from './rich-composer-commands'
import { inlineMathSpans, mathElements, parseInlineMath } from './inline-math'
import {
  effortShortcut,
  insertedReasoning,
  modelEffort,
  moveEffort,
  selectedEffort,
  withoutStickyReasoning,
  type EffortChoice,
} from './model-effort'
import { parseRichMarkdown, serializeRichMarkdown } from './rich-markdown'

const parse = (text: string) => {
  const result = parseRichMarkdown(text)
  if (!result.supported) throw new Error(result.reason)
  return result.value
}
const editor = (text: string) => {
  const value = parse(text)
  const state = EditorState.create({
    doc: value.doc,
    plugins: [history(), contextReferences(() => ({ skills: [], mcpServers: [] }))],
  })
  return state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)))
}
const markdown = (doc: Node) => serializeRichMarkdown(expandReferences(doc), parse('')).text
const run = (state: EditorState, command: Command) => {
  let next = state
  const handled = command(state, (tr: Transaction) => {
    next = state.apply(tr)
  })
  return { handled, state: next }
}
const type = (state: EditorState, text: string) => state.apply(state.tr.insertText(text))

const opus: ModelMention = {
  name: 'Claude Opus',
  provider: 'Claude',
  model: 'opus',
  reference: 'model:harness%3Aclaude/opus',
  reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id, name: id })),
  defaultReasoning: 'high',
}
const row = (query: string, sticky: Record<string, string> = {}) => {
  const [suggestion] = modelMentionSuggestions([opus], [], { query, reasoningSupported: true })
  const effort = modelEffort(suggestion, [opus], sticky)
  if (!effort) throw new Error('Expected effort levels')
  return effort
}
const auto: EffortChoice = { kind: 'auto' }

describe('reasoning effort in the @ list (#104, #105, #107)', () => {
  it('starts ArrowRight on the default, and inserts no level until one is chosen', () => {
    const effort = row('opus')
    expect(insertedReasoning(effort, auto)).toBeUndefined()
    const first = moveEffort(effort, auto, 'ArrowRight')!
    expect(insertedReasoning(effort, first)).toBe('high')
    expect(insertedReasoning(effort, moveEffort(effort, first, 'ArrowRight')!)).toBe('xhigh')
  })

  it('starts on a remembered level, inserts it, and lets the provider default replace it', () => {
    const sticky = { [opus.reference]: 'xhigh' }
    const effort = row('opus', sticky)
    expect(effort.origin).toBe('sticky')
    expect(insertedReasoning(effort, auto)).toBe('xhigh')
    expect(insertedReasoning(effort, { kind: 'provider-default' })).toBeUndefined()
    expect(withoutStickyReasoning({ ...sticky, other: 'low' }, opus.reference)).toEqual({
      other: 'low',
    })
  })

  it('prefers a typed level over a remembered one', () => {
    const effort = row('opus max', { [opus.reference]: 'low' })
    expect(effort.origin).toBe('typed')
    expect(insertedReasoning(effort, auto)).toBe('max')
  })

  it('ignores a remembered level that the model no longer offers', () => {
    const effort = row('opus', { [opus.reference]: 'retired' })
    expect(effort).toMatchObject({ origin: 'default', start: 2 })
  })

  it('moves left through the levels to the provider default, then releases the key', () => {
    const effort = row('opus')
    const lowest: EffortChoice = { kind: 'level', index: 0 }
    const provider = moveEffort(effort, lowest, 'ArrowLeft')!
    expect(provider).toEqual({ kind: 'provider-default' })
    expect(selectedEffort(effort, provider)).toBeNull()
    expect(moveEffort(effort, provider, 'ArrowLeft')).toBeUndefined()
    expect(moveEffort(effort, auto, 'ArrowLeft')).toBeUndefined()
  })

  it('jumps to a level with Alt and a digit, including the characters Option types', () => {
    const effort = row('opus')
    const press = (event: Partial<KeyboardEvent>) =>
      effortShortcut(effort, { key: '4', altKey: true, ...event })
    expect(insertedReasoning(effort, press({ code: 'Digit4', key: '¢' })!)).toBe('xhigh')
    expect(press({ altKey: false, code: 'Digit4' })).toBeUndefined()
    expect(press({ code: 'Digit6', key: '6' })).toBeUndefined()
    expect(
      effortShortcut(
        { ...effort, levels: effort.levels.slice(0, 2) },
        {
          key: '4',
          code: 'Digit4',
          altKey: true,
        },
      ),
    ).toBeUndefined()
  })
})

describe('model chips (#106)', () => {
  it('changes the effort in place, keeps the caret, and restores it with one undo', () => {
    const source = '`model:harness%3Aclaude/opus?reasoning=high` compare'
    let state = editor(source)
    state = state.apply(state.tr.setMeta('context-references$', true).insertText('!'))
    let position = -1
    state.doc.descendants((node, at) => {
      if (node.attrs.kind === 'model') position = at
    })
    const caret = state.doc.content.size - state.selection.from
    const changed = state.apply(changeChipReasoning(state, position, 'xhigh')!)
    expect(markdown(changed.doc)).toBe('`model:harness%3Aclaude/opus?reasoning=xhigh` compare!')
    expect(changed.doc.content.size - changed.selection.from).toBe(caret)
    expect(markdown(run(changed, undo).state.doc)).toBe(
      '`model:harness%3Aclaude/opus?reasoning=high` compare!',
    )
  })

  it('leaves text and stale positions alone', () => {
    const state = editor('plain text')
    expect(changeChipReasoning(state, 1, 'high')).toBeNull()
    expect(changeChipReasoning(state, 9_999, 'high')).toBeNull()
  })
})

describe('code blocks at the end of a draft (#110)', () => {
  const code = '```ts\nconst a = 1\nconst b = 2\n```'

  it('leaves the last line of a trailing block and keeps both blocks in Markdown', () => {
    const left = run(editor(code), leaveTrailingCodeBlock)
    expect(left.handled).toBe(true)
    expect(markdown(type(left.state, 'below').doc)).toBe(`${code}\n\nbelow`)
    const modEnter = run(editor(code), leaveCodeBlock)
    expect(markdown(type(modEnter.state, 'below').doc)).toBe(`${code}\n\nbelow`)
  })

  it('does not steal ArrowDown inside the block or when text follows it', () => {
    const state = editor(code)
    const firstLine = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
    expect(run(firstLine, leaveTrailingCodeBlock).handled).toBe(false)
    const followed = editor(`${code}\n\nafter`)
    const inside = followed.apply(
      followed.tr.setSelection(
        TextSelection.create(followed.doc, followed.doc.child(0).nodeSize - 1),
      ),
    )
    expect(run(inside, leaveTrailingCodeBlock).handled).toBe(false)
  })

  it('adds a line for a click below code only', () => {
    expect(editBelow(editor('text'))).toBeNull()
    expect(editBelow(editor(code))!.doc.childCount).toBe(2)
  })
})

describe('lists and undo (#111)', () => {
  it('continues a list item, then leaves the list from the empty item', () => {
    const second = run(editor('- first'), splitListItem).state
    expect(second.doc.child(0).childCount).toBe(2)
    const left = run(second, splitListItem).state
    expect(markdown(type(left, 'after').doc)).toBe('- first\n\nafter')
    expect(run(editor('plain'), splitListItem).handled).toBe(false)
  })

  it('removes an inserted mention in one undo and keeps the text typed before it', () => {
    const typed = type(type(editor(''), 'Ask '), '@opus')
    const inserted = typed.apply(
      replaceBeforeCaret(typed, 5, '`model:harness%3Aclaude/opus?reasoning=high` ', true),
    )
    expect(markdown(inserted.doc)).toContain('?reasoning=high`')
    expect(markdown(run(inserted, undo).state.doc)).toBe('Ask @opus')
  })
})

describe('inline math (#112)', () => {
  it('finds math and leaves prices and unclosed text alone', () => {
    const sources = (text: string) => inlineMathSpans(text).map((span) => span.source)
    expect(sources('It is $O(n \\log n)$, not $\\sum_{i=1}^n$.')).toEqual([
      'O(n \\log n)',
      '\\sum_{i=1}^n',
    ])
    expect(sources('It costs $5 and then $10.')).toEqual([])
    expect(sources('Set $HOME or $$block$$ or \\$x$')).toEqual([])
  })

  it('builds MathML for common notation and refuses anything else', () => {
    expect(mathElements(parseInlineMath('\\sum_{i=1}^n')!)).toEqual({
      tag: 'msubsup',
      children: [
        { tag: 'mo', text: '∑' },
        {
          tag: 'mrow',
          children: [
            { tag: 'mi', text: 'i' },
            { tag: 'mo', text: '=' },
            { tag: 'mn', text: '1' },
          ],
        },
        { tag: 'mi', text: 'n' },
      ],
    })
    expect(parseInlineMath('O(n \\log n)')).not.toBeNull()
    for (const source of [
      '\\href{https://example.com}{x}',
      '\\includegraphics{x}',
      '\\frac{a}',
      'a^',
      '{'.repeat(40) + 'x' + '}'.repeat(40),
    ])
      expect(parseInlineMath(source), source).toBeNull()
  })

  it('sends exactly the TeX that was typed', () => {
    for (const text of ['$O(n \\log n)$', '$\\{a\\}$ and $a*b*c$', '$x_1$ then $y_{i}^{2}$']) {
      const value = parse(text)
      expect(serializeRichMarkdown(type(editor(text), '!').doc, value).text).toBe(`${text}!`)
    }
  })
})

describe('pasted diffs (#113)', () => {
  const diff = ['@@ -1,4 +1,4 @@', '-old', '+new', ' ', ' keep  ', '-last', '+end'].join('\n')
  const paste = (text: string) => {
    const state = editor('')
    return markdown(state.apply(state.tr.replaceSelection(unifiedDiffSlice(text)!)).doc)
  }

  it('keeps a context line that is one space, and trailing spaces', () => {
    expect(paste(diff)).toBe(`\`\`\`diff\n${diff}\n\`\`\``)
    expect(paste(diff.replaceAll('\n', '\r\n'))).toBe(`\`\`\`diff\n${diff}\n\`\`\``)
  })

  it('separates the text around a patch and ignores ordinary text', () => {
    const patch = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n${diff}`
    expect(paste(`Please apply:\n\n${patch}\n\nThanks`)).toBe(
      `Please apply:\n\n\`\`\`diff\n${patch}\n\`\`\`\n\nThanks`,
    )
    expect(unifiedDiffSlice('- one\n+ two\n \n@@ not a hunk @@')).toBeNull()
  })
})
