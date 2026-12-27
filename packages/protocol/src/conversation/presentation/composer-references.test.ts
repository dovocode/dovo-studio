import { expect, it } from 'vite-plus/test'
import {
  composerAvatarBase64,
  composerBotAvatarSignature,
  composerModelReference,
  composerReferenceBots,
  composerReferenceIcon,
  composerReferenceStudioItems,
  composerReferences,
  composerStudioItemsSignature,
  composerTextReferences,
  messageReferences,
  parseBotAvatarSignature,
  parseStudioItemsSignature,
  studioMessageReferences,
} from './composer-references'
import type { ResourceSettings } from '../../shared/resources'
import { resolveScopedAgents } from '../../runtime/connection/scoped-settings'
import { runtimeDefaultsSchema } from '../../runtime/connection/runtime-setup'
import { decode } from '../../shared/schema'
import { defaultTaskHarness, type Repository } from '../../workspace'
const resources: ResourceSettings = {
  skills: [{ name: 'review', enabled: true, description: 'Review', content: 'Review changes' }],
  mcpServers: [
    {
      name: 'docs',
      enabled: true,
      transport: 'stdio',
      command: 'docs',
      args: [],
      url: '',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
    },
  ],
}
it('renders completed message references at the end without changing composer typing rules', () => {
  for (const text of ['Read @src/file.ts', '$review', '@docs', '`model:harness%3Acodex/gpt`']) {
    const [reference] = messageReferences(text, resources)
    expect(reference).toBeDefined()
    expect(reference.end).toBe(text.length)
  }
  expect(composerReferences('@src/file.ts', resources)).toEqual([])
  for (const text of ['`@src/file.ts`', '```\n@src/file.ts\n```', '[@docs](https://example.com)'])
    expect(messageReferences(text, resources)).toEqual([])
})
it('recognizes completed references with UTF-16 source offsets, without changing the draft', () => {
  const text = '🚀 @src/file.ts $review @docs `model:harness%3Acodex/gpt%2Fexact` '
  const references = composerReferences(text, resources)
  expect(
    references.map((reference) => [
      reference.kind,
      reference.label,
      text.slice(reference.start, reference.end),
    ]),
  ).toEqual([
    ['file', 'file.ts', '@src/file.ts'],
    ['skill', 'review', '$review'],
    ['mcp', 'docs', '@docs'],
    ['model', 'Codex + gpt/exact', '`model:harness%3Acodex/gpt%2Fexact`'],
  ])
})
it('renders a saved model reference with its separator inside inline code', () => {
  const token = '`model:harness%3Aclaude/opus `'
  const source = `🚀 ${token}`
  expect(composerReferences(source, resources)).toEqual([
    {
      start: 3,
      end: source.length,
      kind: 'model',
      label: 'Claude Code + opus',
      provider: 'claude',
    },
  ])
  expect(messageReferences(source, resources)).toEqual(composerReferences(source, resources))
  expect(composerReferences('`model:harness%3Aclaude/opus other text`', resources)).toEqual([])
})
it('renders reasoning levels on model chips in composer and sent messages', () => {
  const source = 'Ask `model:harness%3Acodex/gpt-5.4?reasoning=xhigh` to review'
  const expected = [
    {
      start: 4,
      end: 51,
      kind: 'model',
      label: 'Codex + 5.4 · Extra',
      provider: 'codex',
    },
  ]
  expect(composerReferences(source, resources)).toEqual(expected)
  expect(messageReferences(source, resources)).toEqual(expected)
})
it('leaves typing, email, unknown names, code, links and malformed models as text', () => {
  expect(composerTextReferences('@src/file.ts', resources)).toEqual([])
  for (const text of [
    'person@example.com @person $other ',
    '`@src/file.ts `',
    '# Heading @src/file.ts here',
    '[`model:codex/gpt`](https://example.com)',
    '```ts\n@src/file.ts \n```',
    '[@src/file.ts ](https://example.com)',
    '`model:%ZZ/model`',
    '`model:host/%00`',
  ])
    expect(composerReferences(text, resources)).toEqual([])
})

it('keeps complete paths containing Markdown punctuation', () => {
  const text = 'Read @src/__tests__/my_file.ts please'
  const [reference] = composerReferences(text, resources)
  expect(text.slice(reference.start, reference.end)).toBe('@src/__tests__/my_file.ts')
  expect(reference.label).toBe('my_file.ts')
})

it('reads explicit files and scoped agent references in sent prose', () => {
  const source =
    '🚀 @file:Makefile @file:"docs/Review Notes.md" @Review Bot (`agent:home/project/review`)'
  expect(
    messageReferences(source, resources).map(({ kind, label, start, end }) => [
      kind,
      label,
      source.slice(start, end),
    ]),
  ).toEqual([
    ['file', 'Makefile', '@file:Makefile'],
    ['file', 'Review Notes.md', '@file:"docs/Review Notes.md"'],
    ['agent', '@Review Bot', '@Review Bot (`agent:home/project/review`)'],
  ])
  for (const literal of [
    '@file:"incomplete path',
    '`example @file:README`',
    '`@file:Makefile`',
    '# @file:Makefile',
    '[@file:Makefile](url)',
  ])
    expect(messageReferences(literal, resources)).toEqual([])
})

it('uses the referenced harness for model icons, including custom agents and ACP installs', () => {
  const agents = [{ id: 'work', provider: 'claude' as const }]
  for (const [harness, provider] of [
    ['harness:codex', 'codex'],
    ['harness:opencode', 'opencode'],
    ['agent:work', 'claude'],
    ['acp:my-install', 'acp'],
  ]) {
    const reference = `model:${encodeURIComponent(harness)}/same-model`
    expect(composerModelReference(reference, agents)?.provider).toBe(provider)
    const source = `Use \`${reference}\` please`
    const [chip] = composerReferences(source, { ...resources, agents })
    expect(chip.provider).toBe(provider)
    expect(source.slice(chip.start, chip.end)).toBe(`\`${reference}\``)
  }
  // An unknown or removed harness keeps its model text without a guessed brand.
  expect(composerModelReference('model:agent%3Amissing/same-model', agents)).toEqual({
    start: 0,
    end: 32,
    kind: 'model',
    label: 'same-model',
  })
  expect(composerModelReference('model:harness%3Aunknown/same-model')?.provider).toBeUndefined()
})

it('uses the scoped agent provider while preserving the saved mention and fallback', () => {
  const text = '@Review agent (`agent:mac/project/review%2F1`)'
  const agents = [{ id: 'review/1', provider: 'claude' as const }]
  expect(messageReferences(text, { ...resources, agents })).toEqual([
    { start: 0, end: text.length, kind: 'agent', label: '@Review agent', provider: 'claude' },
  ])
  expect(messageReferences(text, resources)[0]).toMatchObject({
    kind: 'agent',
    label: '@Review agent',
  })
  expect(messageReferences(text, resources)[0]?.provider).toBeUndefined()
  expect(
    messageReferences('@Review agent (`agent:mac/project/%ZZ`)', { ...resources, agents })[0]
      ?.provider,
  ).toBeUndefined()
})

it('identifies the file type and reference kind without adding a label prefix', () => {
  expect(
    ['App.tsx', 'package.json', 'README.md', '.env', 'logo.png', 'run.sh', 'unknown.bin'].map(
      (label) => composerReferenceIcon({ kind: 'file', label }),
    ),
  ).toEqual([
    'file-code',
    'file-data',
    'file-text',
    'file-config',
    'file-image',
    'file-terminal',
    'file-file',
  ])
  expect(composerReferenceIcon({ kind: 'skill', label: 'review' })).toBe('skill')
  expect(composerReferenceIcon({ kind: 'mcp', label: 'docs' })).toBe('mcp')
})

it('resolves built-in and scoped agent model references with the same settings as the picker', () => {
  const project: Repository = { id: 'project', name: 'Project', path: '/project', branch: 'main' }
  const defaults = decode(runtimeDefaultsSchema, {
    scopedSettings: {
      environment: { agents: [{ ...defaultTaskHarness('codex'), id: 'work', name: 'Work' }] },
      shared: [],
    },
  })
  const agents = resolveScopedAgents(defaults, project, [])
  const neon = '`model:agent%3Adovo%3Aantigravity/gemini-4-neon`'
  for (const context of [resources, { ...resources, agents }]) {
    expect(messageReferences(neon, context)[0]).toMatchObject({
      label: 'Antigravity + 4 Neon',
      start: 0,
      end: neon.length,
    })
  }
  expect(composerModelReference('model:agent%3Awork/gpt-6', agents)?.label).toBe('Work + 6')
  expect(composerModelReference('model:agent%3Adovo%3Acodex/gpt', agents)?.provider).toBe('codex')
  expect(composerModelReference('model:agent%3Adovo%3Aantigravity/gemini', agents)?.provider).toBe(
    'antigravity',
  )
  expect(composerModelReference('model:acp%3Aantigravity-acp/gemini', agents)?.provider).toBe(
    'antigravity',
  )
  expect(
    messageReferences('@Antigravity (`agent:mac/project/dovo%3Aantigravity`)', {
      ...resources,
      agents,
    })[0]?.provider,
  ).toBe('antigravity')
  expect(composerModelReference('model:agent%3Awork/gpt', agents)?.provider).toBe('codex')
  const overridden = resolveScopedAgents(
    defaults,
    { ...project, agents: [{ ...defaultTaskHarness('claude'), id: 'work', name: 'Work' }] },
    [],
  )
  expect(composerModelReference('model:agent%3Awork/gpt', overridden)?.provider).toBe('claude')
})

const dory = '@Dory (`studio:host-a:thread:dory`)'
it('projects complete Bot mentions with exact source offsets and stable targets', () => {
  const source =
    `🚀 Ask @docs and ${dory} then @Dory van 🌷 (` + '`studio:host-b:thread:other`' + ')'
  const references = messageReferences(source, resources)
  expect(
    references.map(({ kind, label, start, end }) => [kind, label, source.slice(start, end)]),
  ).toEqual([
    ['mcp', 'docs', '@docs'],
    ['bot', '@Dory', dory],
    ['bot', '@Dory van 🌷', '@Dory van 🌷 (`studio:host-b:thread:other`)'],
  ])
  expect(composerReferences(dory, resources)[0]?.kind).toBe('bot')
  expect(composerReferenceIcon({ kind: 'bot', label: '@Dory' })).toBe('model')
})
it('keeps Bot examples, links, browser targets and incomplete mentions as source', () => {
  for (const source of [
    `# ${dory}`,
    '```text\n' + dory + '\n```',
    '``example ' + dory + '``',
    `[${dory}](https://example.com)`,
    '@Dory (`studio:host:browser:tab`)',
    '@Dory (`studio:host:thread:`)',
    '@Dory (`studio:host:thread:dory`',
  ])
    expect(composerReferences(source, resources).filter((r) => r.kind === 'bot')).toEqual([])
})

it('attaches validated Bot avatars to Bot mention chips and round-trips avatar signatures', () => {
  const webpAvatar = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
  const pngAvatar = 'data:image/png;base64,iVBORw0KGgo='
  expect(composerAvatarBase64(webpAvatar)).toBe(
    'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  )
  expect(composerAvatarBase64('data:image/svg+xml;base64,PHN2Zz4=')).toBeUndefined()
  expect(composerAvatarBase64('https://example.com/bot.png')).toBeUndefined()
  expect(composerAvatarBase64('javascript:alert(1)')).toBeUndefined()

  const bots = composerReferenceBots([
    {
      runtimeId: 'host-a',
      tasks: [
        { id: 'dory', bot: { avatar: webpAvatar } },
        { id: 'no-avatar', bot: {} },
        { id: 'unsafe', bot: { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' } },
      ],
    },
    {
      runtimeId: 'host-b',
      tasks: [{ id: 'other', bot: { avatar: pngAvatar } }],
    },
  ])
  expect(bots).toEqual([
    { reference: 'studio:host-a:thread:dory', avatar: webpAvatar },
    { reference: 'studio:host-b:thread:other', avatar: pngAvatar },
  ])
  expect(parseBotAvatarSignature(composerBotAvatarSignature(bots))).toEqual(bots)

  const [exactChip] = composerReferences(`Let ${dory} help`, { ...resources, bots })
  expect(exactChip).toMatchObject({ kind: 'bot', label: '@Dory', avatar: webpAvatar })

  const [fallbackChip] = messageReferences('Ask @Dory (`studio:other-host:thread:dory`)', {
    ...resources,
    bots,
  })
  expect(fallbackChip).toMatchObject({ kind: 'bot', label: '@Dory', avatar: webpAvatar })

  const [missingAvatarChip] = messageReferences('Ask @Plain (`studio:host-a:thread:no-avatar`)', {
    ...resources,
    bots,
  })
  expect(missingAvatarChip?.kind).toBe('bot')
  expect(missingAvatarChip?.avatar).toBeUndefined()
})

it('resolves @studio: and studio: pills for threads, browser tabs, and fallbacks with distinct icons', () => {
  const webpAvatar = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
  const studioItems = composerReferenceStudioItems(
    [
      {
        runtimeId: 'host-a',
        tasks: [
          { id: '2e854a49-4cc2-4a5a-97d8-f40b971dc227', title: 'Fix Device Hub tunnel' },
          { id: 'dory', title: 'Dory', bot: { avatar: webpAvatar } },
        ],
      },
    ],
    [
      {
        id: 'tab-1',
        title: 'Medium — Stories',
        url: 'https://medium.com/story',
        kind: 'web',
        runtimeId: 'host-a',
        profileId: 'default',
      },
      {
        id: 'tab-2',
        title: '',
        url: 'https://www.github.com/dovocode/dovo-studio',
        kind: 'remote',
        runtimeId: 'host-a',
        profileId: 'default',
      },
      {
        id: 'priv-1',
        title: 'Secret',
        url: 'https://private.example',
        kind: 'web',
        runtimeId: 'host-a',
        profileId: 'private-123',
      },
    ],
  )
  expect(parseStudioItemsSignature(composerStudioItemsSignature(studioItems))).toEqual(studioItems)
  expect(studioItems.some((item) => item.label === 'Secret')).toBe(false)

  const ctx = { ...resources, studioItems }
  const text =
    'Check @studio:host-a:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227, studio:host-a:browser:desktop:tab-1 and @studio:host-a:browser:tab-2. Also studio:other:thread:99998888-1111-2222-3333-444455556666 and @studio:host-a:thread:dory'
  const refs = messageReferences(text, ctx)
  expect(refs.map((r) => [r.kind, r.label, r.reference, text.slice(r.start, r.end)])).toEqual([
    [
      'thread',
      'Fix Device Hub tunnel',
      'studio:host-a:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227',
      '@studio:host-a:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227',
    ],
    [
      'browser',
      'Medium — Stories',
      'studio:host-a:browser:desktop:tab-1',
      'studio:host-a:browser:desktop:tab-1',
    ],
    ['browser', 'github.com', 'studio:host-a:browser:tab-2', '@studio:host-a:browser:tab-2'],
    [
      'thread',
      'Thread · 99998888',
      'studio:other:thread:99998888-1111-2222-3333-444455556666',
      'studio:other:thread:99998888-1111-2222-3333-444455556666',
    ],
    ['thread', 'Dory', 'studio:host-a:thread:dory', '@studio:host-a:thread:dory'],
  ])
  expect(refs[4]?.avatar).toBe(webpAvatar)

  // Saved browser mention format renders as a browser pill, never as a bot mention.
  const [savedBrowser] = messageReferences(
    'Open @Docs Tab (`studio:host-a:browser:desktop:tab-9`)',
    ctx,
  )
  expect(savedBrowser).toMatchObject({
    kind: 'browser',
    label: 'Docs Tab',
    reference: 'studio:host-a:browser:desktop:tab-9',
  })

  // studioMessageReferences isolates assistant replies from composer @file/$skill/@mcp/model chips.
  const assistantText =
    'Read @src/app.ts with $review and check @studio:host-a:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227'
  expect(studioMessageReferences(assistantText, ctx).map((r) => [r.kind, r.label])).toEqual([
    ['thread', 'Fix Device Hub tunnel'],
  ])
  expect(composerReferenceIcon({ kind: 'thread', label: 'Fix' })).toBe('thread')
  expect(composerReferenceIcon({ kind: 'browser', label: 'Medium' })).toBe('browser')
  expect(composerReferenceIcon({ kind: 'runtime', label: 'Mac Studio' })).toBe('runtime')
  expect(composerReferenceIcon({ kind: 'studio', label: 'Studio' })).toBe('studio')
})

it('parses saved and @runtime: handoff mentions as runtime pills while ignoring bare prose runtime tags', () => {
  const studioItems = composerReferenceStudioItems([
    { runtimeId: 'mac-id', name: 'Mac Studio', tasks: [] },
  ])
  const ctx = { ...resources, studioItems }
  const text =
    'Hand off to @Mac Studio (`runtime:mac-id`) or @runtime:mac-id and @runtime:deadbeef-1234-5678, keeping Docker runtime:latest untouched.'
  const refs = messageReferences(text, ctx)
  expect(refs.map((r) => [r.kind, r.label, r.reference, text.slice(r.start, r.end)])).toEqual([
    ['runtime', 'Mac Studio', 'runtime:mac-id', '@Mac Studio (`runtime:mac-id`)'],
    ['runtime', 'Mac Studio', 'runtime:mac-id', '@runtime:mac-id'],
    ['runtime', 'Runtime · deadbeef', 'runtime:deadbeef-1234-5678', '@runtime:deadbeef-1234-5678'],
  ])
  expect(studioMessageReferences(text, ctx).map((r) => [r.kind, r.label])).toEqual([
    ['runtime', 'Mac Studio'],
    ['runtime', 'Mac Studio'],
    ['runtime', 'Runtime · deadbeef'],
  ])
})

it('parses escaped or whitespace-padded runtime mentions and resolves their machine icon', () => {
  const studioItems = parseStudioItemsSignature(
    composerStudioItemsSignature(
      composerReferenceStudioItems([
        {
          runtimeId: 'fb0156f2-5369-4f49-ba26-d23fd7277896',
          name: 'mac-studio-van-dominic',
          runtimeIcon: 'desktop',
          tasks: [],
        },
        {
          runtimeId: 'laptop-1',
          name: 'MacBook',
          runtimeIcon: 'laptop',
          tasks: [],
        },
      ]),
    ),
  )
  const ctx = { ...resources, studioItems }
  const text =
    'Push the zip to \\@mac-studio-van-dominic (`runtime:fb0156f2-5369-4f49-ba26-d23fd7277896`) or @MacBook ( `runtime:laptop-1` )'
  const refs = messageReferences(text, ctx)
  expect(
    refs.map((r) => [
      r.kind,
      r.label,
      r.reference,
      r.runtimeIcon,
      composerReferenceIcon(r),
      text.slice(r.start, r.end),
    ]),
  ).toEqual([
    [
      'runtime',
      'mac-studio-van-dominic',
      'runtime:fb0156f2-5369-4f49-ba26-d23fd7277896',
      'desktop',
      'runtime-desktop',
      '\\@mac-studio-van-dominic (`runtime:fb0156f2-5369-4f49-ba26-d23fd7277896`)',
    ],
    [
      'runtime',
      'MacBook',
      'runtime:laptop-1',
      'laptop',
      'runtime-laptop',
      '@MacBook ( `runtime:laptop-1` )',
    ],
  ])
})
