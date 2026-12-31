import { expect, it } from 'vite-plus/test'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import { ToolSchema } from '@modelcontextprotocol/sdk/types.js'
import { noStudioTools } from '@dovo/protocol'
import { projectToolActionSchema } from '../agent-tools/code-catalog.js'
import { studioToolCommand, studioToolDefinitions } from './tool-definitions.js'

it('validates both restore definitions through the advertised automation schema', () => {
  const tool = studioToolDefinitions({ ...noStudioTools(), automations: true }).find(
    (entry) => entry.name === 'studio_automations',
  )
  if (!tool) throw new Error('Missing automation tool')
  const validate = new AjvJsonSchemaValidator().getValidator(ToolSchema.parse(tool).inputSchema)
  const definition = { id: 'flow', name: 'Flow', nodes: [], edges: [] }
  const command = { action: 'restore', id: 'run', expected: definition, definition }
  expect(validate({ command }).valid).toBe(true)
  for (const enabled of [true, false, null])
    expect(
      validate({ command: { ...command, definition: { ...definition, enabled } } }).valid,
    ).toBe(true)
  expect(
    validate({ command: { ...command, definition: { ...definition, enabled: 'true' } } }).valid,
  ).toBe(false)
  expect(
    validate({ command: { ...command, definition: { ...definition, future: true } } }).valid,
  ).toBe(true)
  for (const field of ['expected', 'definition']) {
    for (const invalid of [null, { id: 'flow' }, { ...definition, nodes: 'invalid' }]) {
      expect(validate({ command: { ...command, [field]: invalid } }).valid).toBe(false)
    }
  }
})

const commands = [
  { name: 'studio_threads', command: { action: 'read', id: 'thread-42' } },
  {
    name: 'studio_automations',
    command: { action: 'run', id: 'workflow-42', requestId: 'run-42' },
  },
  {
    name: 'studio_automations',
    command: {
      action: 'dryRun',
      automation: { id: 'workflow-42', name: 'Workflow', nodes: [], edges: [] },
      input: { payload: { ref: 'main' }, sourceUnchanged: true },
      stopAt: 'task-42',
    },
  },
  { name: 'studio_browsers', command: { action: 'snapshot', id: 'tab-42' } },
  { name: 'studio_browsers', command: { action: 'elements', id: 'tab-42' } },
  { name: 'studio_browsers', command: { action: 'certificate', id: 'tab-42' } },
  {
    name: 'studio_browsers',
    command: {
      action: 'upload',
      id: 'tab-42',
      selector: '#dropzone',
      drop: true,
      paths: ['README.md'],
      attachmentIds: ['123e4567-e89b-42d3-a456-426614174000'],
      checkoutId: 'linked-1',
    },
  },
  {
    name: 'studio_browsers',
    command: {
      action: 'upload',
      id: 'tab-42',
      chooserId: '123e4567-e89b-42d3-a456-426614174000',
      paths: ['README.md'],
    },
  },
  {
    name: 'studio_browsers',
    command: { action: 'dialog', id: 'tab-42', accept: true, text: 'Confirmed' },
  },
  { name: 'studio_browsers', command: { action: 'type', id: 'tab-42', selector: '#q', text: '!' } },
  {
    name: 'studio_browsers',
    command: { action: 'viewport', id: 'tab-42', width: 1024, height: 768 },
  },
  {
    name: 'studio_browsers',
    command: { action: 'screenshot', id: 'tab-42', selector: '#card', fullPage: false },
  },
  {
    name: 'studio_browsers',
    command: {
      action: 'wait',
      id: 'tab-42',
      condition: { kind: 'download', after: 12 },
      timeoutMs: 2000,
    },
  },
  { name: 'studio_ui', command: { action: 'theme-set', sessionId: 'ui-42', mode: 'dark' } },
  { name: 'studio_ui', command: { action: 'skin-read', sessionId: 'ui-42' } },
  {
    name: 'studio_ui',
    command: { action: 'skin-set', sessionId: 'ui-42', skin: 'winter', effects: 'lively' },
  },
  {
    name: 'studio_ui',
    command: {
      action: 'skin-save',
      sessionId: 'ui-42',
      skin: { name: 'Sakura Twilight', description: 'Soft sakura petals.' },
      activate: true,
    },
  },
  {
    name: 'studio_ui',
    command: { action: 'skin-delete', sessionId: 'ui-42', skinId: 'custom-sakura-twilight' },
  },
  { name: 'studio_diagnostics', command: { action: 'health' } },
  { name: 'studio_diagnostics', command: { action: 'desktop_readiness' } },
  { name: 'studio_diagnostics', command: { action: 'wait_for_desktop_ready', timeoutMs: 2000 } },
  { name: 'studio_diagnostics', command: { action: 'event', id: 'event-42', offset: 8000 } },
]
it.each(commands)('validates structured and encoded $name commands', ({ name, command }) => {
  for (const value of [command, JSON.stringify(command)])
    expect(studioToolCommand(name, { command: value, runtimeId: 'runtime-42' })).toEqual(command)
})
it.each(commands)(
  'rejects a misplaced target before $name can run locally',
  ({ name, command }) => {
    for (const value of [
      { ...command, runtimeId: 'remote' },
      JSON.stringify({ ...command, runtimeId: 'remote' }),
    ])
      expect(() => studioToolCommand(name, { command: value })).toThrow(
        'Put runtimeId beside command',
      )
  },
)
it.each([
  'null',
  '[]',
  'true',
  '42',
  '"nested-string"',
  '{}',
  '{"action":"other"}',
  '{"action":"read"}',
])('rejects invalid encoded Studio commands: %s', (command) => {
  expect(() => studioToolCommand('studio_threads', { command })).toThrow(/Expected|Missing/)
})
it('rejects malformed metadata without echoing it', () => {
  expect(() => studioToolCommand('studio_threads', { command: 'private-metadata{' })).toThrow(
    'Studio command must contain a valid JSON object.',
  )
  expect(() => studioToolCommand('other', { command: {} })).toThrow('Unknown Studio tool')
})

it('produces action-targeted validation errors, suggests closest actions, and normalizes ergonomic inputs', () => {
  expect(() => studioToolCommand('studio_threads', { command: { action: 'read' } })).toThrow(
    /studio_threads action="read": Missing required field: id\. Allowed fields:/,
  )
  expect(() => studioToolCommand('studio_threads', { command: { action: 'messages' } })).toThrow(
    /did you mean "read"\?/,
  )
  expect(() => studioToolCommand('studio_diagnostics', { command: { action: 'logs' } })).toThrow(
    /did you mean "activity"\?/,
  )
  expect(
    studioToolCommand('studio_threads', {
      command: { action: 'wait', id: 'thread-42', timeoutMs: 45000 },
    }),
  ).toEqual({ action: 'wait', id: 'thread-42', timeoutMs: 45000 })
  expect(
    studioToolCommand('studio_threads', {
      command: { action: 'wait', id: 'thread-42', timeoutMs: 90000 },
    }),
  ).toEqual({ action: 'wait', id: 'thread-42', timeoutMs: 60000 })
  expect(
    studioToolCommand('studio_threads', {
      command: { action: 'read', id: 'thread-42', detail: true, limit: 5 },
    }),
  ).toEqual({ action: 'read', id: 'thread-42', detail: 'full', limit: 5 })
  expect(
    studioToolCommand('studio_diagnostics', {
      command: {
        action: 'activity',
        taskId: 'thread-42',
        kind: 'tool',
        errorsOnly: true,
        limit: 10,
      },
    }),
  ).toEqual({
    action: 'activity',
    scope: 'thread-42',
    kind: 'tool',
    errorsOnly: true,
    limit: 10,
  })
  expect(
    studioToolCommand('studio_threads', {
      command: { action: 'snapshots', ids: ['t-1', 't-2'] },
    }),
  ).toEqual({ action: 'snapshots', ids: ['t-1', 't-2'] })
  expect(
    studioToolCommand('studio_browsers', {
      command: {
        action: 'batch',
        id: 'tab-42',
        steps: [
          { action: 'fill', selector: '#q', text: 'dovo' },
          { action: 'click', selector: 'button' },
          { action: 'snapshot' },
        ],
      },
    }),
  ).toMatchObject({ action: 'batch', id: 'tab-42' })
})

it('deduplicates studio_threads harness schema and preserves strict validation on projected action schemas', () => {
  const defs = studioToolDefinitions({
    threads: true,
    automations: true,
    browsers: true,
    ui: true,
    diagnostics: true,
  })
  const threadsTool = defs.find((t) => t.name === 'studio_threads')!
  const automationsTool = defs.find((t) => t.name === 'studio_automations')!
  expect(JSON.stringify(threadsTool.inputSchema).length).toBeLessThan(13_500)
  expect((threadsTool.inputSchema as { $defs?: Record<string, unknown> }).$defs).toHaveProperty(
    'TaskHarness',
  )

  const validator = new AjvJsonSchemaValidator()
  for (const [tool, validInput, invalidInput] of [
    [
      threadsTool,
      { command: { action: 'read', id: 'thread-1', limit: 10 }, runtimeId: 'rt-1' },
      { command: { action: 'read' } },
    ],
    [
      automationsTool,
      { command: { action: 'read', id: 'auto-1' } },
      { command: { action: 'read', extraBogus: true } },
    ],
  ] as const) {
    const projected = projectToolActionSchema(tool, 'read')
    expect(projected).toBeDefined()
    expect(JSON.stringify(projected!.inputSchema).length).toBeLessThan(700)
    const validateFull = validator.getValidator(ToolSchema.parse(tool).inputSchema)
    const validateProjected = validator.getValidator(ToolSchema.parse(projected!).inputSchema)
    expect(validateProjected(validInput).valid).toBe(validateFull(validInput).valid)
    expect(validateProjected(validInput).valid).toBe(true)
    expect(validateProjected(invalidInput).valid).toBe(validateFull(invalidInput).valid)
    expect(validateProjected(invalidInput).valid).toBe(false)
  }
})
