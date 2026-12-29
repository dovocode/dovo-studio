import { expect, it } from 'vite-plus/test'
import {
  modelMentionContext,
  modelMentionLabel,
  modelMentionReasoningCapabilitiesNote,
  modelMentionReasoningHint,
  modelMentionReasoningLabel,
  modelMentionReference,
  modelMentionWithReasoning,
  insertModelMention,
  matchedModelMentionReasoningLevels,
  matchingModelMentions,
  parseModelMention,
} from './model-mentions'
it('matches model family prefixes and keeps provider instance identities distinct', () => {
  const models = [
    {
      reference: modelMentionReference('harness:claude', 'claude-opus/4.7'),
      provider: 'Claude',
      model: 'claude-opus/4.7',
      name: 'Claude Opus 4.7',
    },
    {
      reference: modelMentionReference('profile:work', 'gpt/6'),
      provider: 'Work Codex',
      model: 'gpt/6',
      name: 'GPT 6',
    },
  ]
  expect(matchingModelMentions(models, 'op')).toEqual([models[0]])
  expect(matchingModelMentions(models, 'claude-opus')).toEqual([models[0]])
  expect(matchingModelMentions(models, 'gpt')).toEqual([models[1]])
  expect(matchingModelMentions(models, 'g')).toEqual([])
  expect(models[0].reference).toBe('model:harness%3Aclaude/claude-opus%2F4.7')
  const inserted = insertModelMention('Ask @op about this', 4, 7, models[0].reference)
  expect(inserted.text).toContain('Ask `model:harness%3Aclaude/claude-opus%2F4.7` ')
  expect(inserted.text).toContain('about this')
})

it('encodes, parses, labels, and matches reasoning levels in model references', () => {
  const codex = {
    reference: modelMentionReference('harness:codex', 'gpt-5.4'),
    provider: 'Codex',
    model: 'gpt-5.4',
    name: 'GPT-5.4',
    defaultReasoning: 'medium',
    reasoningLevels: [
      { id: 'low', name: 'Low' },
      { id: 'medium', name: 'Medium' },
      { id: 'high', name: 'High' },
      { id: 'xhigh', name: 'xhigh' },
    ],
  }
  const cursorEffort = JSON.stringify({ id: 'reasoning', value: 'high' })
  const cursor = {
    reference: modelMentionReference('harness:cursor', 'sonnet'),
    provider: 'Cursor',
    model: 'sonnet',
    name: 'Sonnet',
    reasoningLevels: [{ id: cursorEffort, name: 'High' }],
  }
  const ref = modelMentionReference('harness:codex', 'gpt-5.4', 'xhigh')
  expect(ref).toBe('model:harness%3Acodex/gpt-5.4?reasoning=xhigh')
  expect(modelMentionWithReasoning(codex.reference, 'high')).toBe(
    'model:harness%3Acodex/gpt-5.4?reasoning=high',
  )
  expect(modelMentionWithReasoning(ref, '')).toBe('model:harness%3Acodex/gpt-5.4')
  expect(parseModelMention(ref)).toEqual({
    harness: 'harness:codex',
    model: 'gpt-5.4',
    reasoning: 'xhigh',
  })
  expect(modelMentionLabel({ ...codex, reference: ref })).toBe('Codex + 5.4 · Extra')
  expect(modelMentionReasoningLabel('xhigh', 'Extra High')).toBe('Extra')
  expect(modelMentionReasoningLabel('custom-deep', 'Deep Think')).toBe('Deep Think')
  const cursorRef = modelMentionReference('harness:cursor', 'sonnet', cursorEffort)
  expect(parseModelMention(cursorRef)).toEqual({
    harness: 'harness:cursor',
    model: 'sonnet',
    reasoning: cursorEffort,
  })
  expect(modelMentionLabel({ ...cursor, reference: cursorRef })).toBe('Cursor + Sonnet · High')
  expect(modelMentionContext(`Spawn \`${ref}\` and \`${codex.reference}\``)).toBe(
    'User model references (these do not switch this thread’s model):\n' +
      '{"harness":"harness:codex","model":"gpt-5.4","reasoning":"xhigh"}\n' +
      '{"harness":"harness:codex","model":"gpt-5.4"}',
  )
  // Reject empty or malformed reasoning query values.
  expect(parseModelMention('model:harness%3Acodex/gpt-5.4?reasoning=')).toBeUndefined()
  expect(parseModelMention('model:harness%3Acodex/gpt-5.4?reasoning=%ZZ')).toBeUndefined()
  expect(parseModelMention('model:harness%3Acodex/gpt-5.4?reasoning=%00')).toBeUndefined()

  // Reasoning words match alongside a model word, never standalone.
  expect(matchingModelMentions([codex, cursor], 'high')).toEqual([])
  expect(matchingModelMentions([codex, cursor], 'gpt-5.4-extra')).toEqual([codex])
  expect(matchedModelMentionReasoningLevels(codex, 'gpt-5.4-extra')).toEqual([
    { id: 'xhigh', name: 'xhigh' },
  ])
  expect(matchedModelMentionReasoningLevels(codex, 'gpt-5.4:xh')).toEqual([
    { id: 'xhigh', name: 'xhigh' },
  ])
  expect(matchedModelMentionReasoningLevels(codex, 'gpt-5.4:')).toEqual(codex.reasoningLevels)
  expect(matchingModelMentions([codex, cursor], 'sonnet-high')).toEqual([cursor])
  expect(matchingModelMentions([codex, cursor], 'sonnet-id')).toEqual([])
  expect(matchingModelMentions([codex, cursor], 'gpt-5.4-ultra')).toEqual([])
})

it('ranks direct model-name matches ahead of reasoning-filtered matches', () => {
  const models = [
    {
      reference: modelMentionReference('harness:claude', 'claude-opus-4-7'),
      provider: 'Claude',
      model: 'claude-opus-4-7',
      name: 'Claude Opus 4.7',
      reasoningLevels: [{ id: 'high', name: 'High' }],
    },
    {
      reference: modelMentionReference('harness:claude', 'claude-haiku-4-5'),
      provider: 'Claude',
      model: 'claude-haiku-4-5',
      name: 'Claude Haiku 4.5',
      reasoningLevels: [{ id: 'low', name: 'Low' }],
    },
  ]
  expect(matchingModelMentions(models, 'claude-h').map((model) => model.model)).toEqual([
    'claude-haiku-4-5',
    'claude-opus-4-7',
  ])
})

it('ranks exact model id and name matches ahead of longer prefix matches', () => {
  const models = [
    {
      reference: modelMentionReference('harness:claude', 'opus-4-7-preview'),
      provider: 'Claude',
      model: 'opus-4-7-preview',
      name: 'Opus 4.7 Preview',
    },
    {
      reference: modelMentionReference('harness:claude', 'opus'),
      provider: 'Claude',
      model: 'opus',
      name: 'Opus',
    },
  ]
  expect(matchingModelMentions(models, 'opus').map((model) => model.model)).toEqual([
    'opus',
    'opus-4-7-preview',
  ])
})

it('ignores inline model IDs inside explicit filenames', () => {
  expect(modelMentionContext('@file:"notes/`model:harness%3Acodex/gpt` summary"')).toBe('')
})

it('passes a model from a saved draft with its separator inside inline code', () => {
  const normal = '`model:harness%3Aclaude/opus`'
  const saved = '`model:harness%3Aclaude/opus `'
  const context = modelMentionContext(saved)
  expect(context).toContain('{"harness":"harness:claude","model":"opus"}')
  expect(modelMentionContext(`${normal} and ${saved}`)).toBe(context)
  expect(modelMentionContext('`model:harness%3Aclaude/opus other text`')).toBe('')
  expect(modelMentionContext('model:harness%3Aclaude/opus')).toBe('')
})

it('normalizes structured JSON reasoning IDs and provides concise effort hints', () => {
  const structuredReasoning = JSON.stringify({ id: 'thinking', reasoning: 'xhigh' })
  const structuredEffort = JSON.stringify({ id: 'thinking', effort: 'minimal' })
  expect(modelMentionReasoningLabel(structuredReasoning)).toBe('Extra')
  expect(modelMentionReasoningLabel(structuredEffort)).toBe('Minimal')
  expect(modelMentionReasoningHint('xhigh')).toEqual({
    label: 'Extra',
    subtitle: 'Max thinking',
    tier: 'max',
  })
  expect(modelMentionReasoningHint('custom', 'Custom', 'Custom provider hint')).toEqual({
    label: 'Custom',
    subtitle: 'Custom provider hint',
    tier: 'balanced',
  })
  expect(modelMentionReasoningCapabilitiesNote(true)).toBeNull()
  expect(modelMentionReasoningCapabilitiesNote(false)).toContain('older runtime')
})
