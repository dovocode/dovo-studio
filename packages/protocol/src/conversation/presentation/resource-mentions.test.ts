import { expect, it } from 'vite-plus/test'
import {
  commandSuggestions,
  composerMention,
  insertPrompt,
  mentionedResources,
  promptSuggestions,
  resourceSuggestions,
} from './resource-mentions.js'
import type { ResourceSettings } from '../../shared/resources.js'

const resources = {
  skills: [
    { name: 'release-notes', description: 'Write notes', enabled: false, content: 'Steps' },
    { name: 'review', description: 'Review code', enabled: true, content: 'Check' },
  ],
  mcpServers: [
    { name: 'linear', enabled: true, transport: 'http', url: 'https://mcp.example' },
    { name: 'figma', enabled: false, transport: 'http', url: 'https://mcp.example' },
  ],
} as unknown as ResourceSettings

it('detects the mention being typed for each trigger', () => {
  for (const [token, query] of [
    ['@file', ''],
    ['@file:', ''],
    ['@file:src/README', 'src/README'],
  ])
    expect(composerMention('see ' + token, 4 + token.length)).toEqual({
      trigger: '@file:',
      start: 4,
      query,
    })
  for (const [token, query] of [
    ['@symbol', ''],
    ['@symbol:', ''],
    ['@symbol:buildCatalog', 'buildCatalog'],
  ])
    expect(composerMention('see ' + token, 4 + token.length)).toEqual({
      trigger: '@symbol:',
      start: 4,
      query,
    })
  for (const token of ['@@file', 'email@file:path'])
    expect(composerMention(token, token.length)).toBeUndefined()
  expect(composerMention('Use $rev', 8)).toEqual({ trigger: '$', start: 4, query: 'rev' })
  expect(composerMention('/rel', 4)).toEqual({ trigger: '/', start: 0, query: 'rel' })
  expect(composerMention('line\n  /re', 10)).toEqual({ trigger: '/', start: 7, query: 're' })
  expect(composerMention('see src/app', 11)).toBeUndefined()
  expect(composerMention('costs $5', 8)).toEqual({ trigger: '$', start: 6, query: '5' })
  expect(composerMention('ask @lin', 8)).toEqual({ trigger: '@', start: 4, query: 'lin' })
})

it('suggests skills for $ and / and only enabled MCP servers for @', () => {
  expect(resourceSuggestions(resources, '@file:', '')).toEqual([])
  expect(resourceSuggestions(resources, '$', '').map((item) => item.name)).toEqual([
    'review',
    'release-notes',
  ])
  expect(resourceSuggestions(resources, '/', 'rel').map((item) => item.name)).toEqual([
    'release-notes',
  ])
  expect(resourceSuggestions(resources, '@', '').map((item) => item.name)).toEqual(['linear'])
})

it.each(['\u3000', '\u00a0'])(
  'recognizes non-ASCII whitespace before composer triggers',
  (space) => {
    for (const trigger of ['@', '#', '$', '/'] as const) {
      const text = 'line\n' + space + trigger + 're'
      expect(composerMention(text, text.length)).toEqual({ trigger, start: 6, query: 're' })
    }
  },
)

it('searches skill descriptions after name matches, preserving ordering and limits', () => {
  const searchable = {
    ...resources,
    skills: [
      { name: 'z-review', description: '', enabled: true, content: '' },
      { name: 'review-off', description: '', enabled: false, content: '' },
      { name: 'review-on', description: '', enabled: true, content: '' },
      { name: 'alpha', description: 'REVIEW changes', enabled: true, content: '' },
      { name: 'beta', description: 'Review changes', enabled: false, content: '' },
    ],
  }
  for (const trigger of ['$', '/'] as const) {
    expect(resourceSuggestions(searchable, trigger, 'review').map((item) => item.name)).toEqual([
      'review-on',
      'review-off',
      'z-review',
      'alpha',
      'beta',
    ])
    expect(resourceSuggestions(searchable, trigger, 'review', 4).map((item) => item.name)).toEqual([
      'review-on',
      'review-off',
      'z-review',
      'alpha',
    ])
  }
  expect(resourceSuggestions(searchable, '@', 'review')).toEqual([])
})

it('keeps reserved prefixes and filenames out of runtime resource selection', () => {
  const settings = {
    ...resources,
    mcpServers: ['file', 'thread', 'linear'].map((name) => ({ ...resources.mcpServers[0], name })),
  }
  const text = '@file:Makefile @thread:history @file:"notes/with @linear $review.txt"'
  expect(mentionedResources(text, settings)).toEqual({ skills: [], mcpServers: [] })
  expect(
    mentionedResources(text + ' @linear $review', settings).mcpServers.map((server) => server.name),
  ).toEqual(['linear'])
})

it('finds the skills and servers a message names', () => {
  const found = mentionedResources(
    '/release-notes for v2, check with @linear. Not $reviewer',
    resources,
  )
  expect(found.skills.map((skill) => skill.name)).toEqual(['release-notes'])
  expect(found.mcpServers.map((server) => server.name)).toEqual(['linear'])
  expect(mentionedResources('email me@linear.app about @figma', resources).mcpServers).toEqual([])
})

it('offers saved prompts for # and inserts their text', () => {
  const prompts = [
    { id: '1', name: 'bugfix', text: 'Reproduce first, then fix with a test.' },
    { id: '2', name: 'docs', text: 'Update the docs for this change.' },
  ]
  expect(composerMention('Please #bu', 10)).toEqual({ trigger: '#', start: 7, query: 'bu' })
  expect(promptSuggestions(prompts, 'bu').map((prompt) => prompt.id)).toEqual(['1'])
  expect(promptSuggestions(prompts, 'test').map((prompt) => prompt.id)).toEqual(['1'])
  expect(insertPrompt('Please #bu now', 7, 10, 'Fix it.')).toEqual({
    text: 'Please Fix it. now',
    caret: 14,
  })
})

it('suggests /goal for ACP and Grok threads only when native goals are advertised', () => {
  expect(commandSuggestions('go', 'acp', false).map((item) => item.id)).toEqual([])
  expect(commandSuggestions('go', 'acp', true).map((item) => item.id)).toEqual(['goal'])
  expect(commandSuggestions('go', 'grok', false).map((item) => item.id)).toEqual([])
  expect(commandSuggestions('go', 'grok', true).map((item) => item.id)).toEqual(['goal'])
})

it('keeps @ mention active for space-separated effort tokens while closing on ordinary prose', () => {
  expect(composerMention('Ask @opus xhigh', 15)).toEqual({
    trigger: '@',
    start: 4,
    query: 'opus xhigh',
  })
  expect(composerMention('Ask @claude max', 15)).toEqual({
    trigger: '@',
    start: 4,
    query: 'claude max',
  })
  expect(composerMention('Ask @gpt low', 12)).toEqual({
    trigger: '@',
    start: 4,
    query: 'gpt low',
  })
  expect(composerMention('Ask @bot hi', 11)).toBeUndefined()
  expect(composerMention('Ask @unknown hello', 18)).toBeUndefined()
  expect(composerMention('Ask @opus and', 13)).toBeUndefined()
})
