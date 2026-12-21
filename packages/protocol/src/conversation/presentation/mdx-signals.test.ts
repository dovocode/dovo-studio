import { describe, expect, it } from 'vite-plus/test'
import {
  indexTaskMdxSignals,
  parseMdxUiBlock,
  resolveMdxSignalPointer,
  resolveMdxSignalString,
  resolveMdxUiBlock,
  type MdxSignalEntry,
} from '../../index.js'

function makeSignal(overrides: Partial<MdxSignalEntry> & { key: string }): MdxSignalEntry {
  return {
    taskId: 'task-1',
    revision: 1,
    updatedAt: '2026-12-21T12:00:00.000Z',
    source: 'agent',
    ...overrides,
  }
}

describe('MDX signals pointer and string resolution', () => {
  it('resolves nested objects, arrays, and escaped JSON pointer tokens while blocking prototype keys', () => {
    const data = {
      deploy: {
        status: 'healthy',
        regions: [{ name: 'eu-west-1', latency: 18 }],
        'a/b': { 'c~d': 'escaped-ok' },
      },
    }

    expect(resolveMdxSignalPointer(data, '')).toEqual(data)
    expect(resolveMdxSignalPointer(data, '/deploy/status')).toBe('healthy')
    expect(resolveMdxSignalPointer(data, 'deploy/regions/0/name')).toBe('eu-west-1')
    expect(resolveMdxSignalPointer(data, '/deploy/a~1b/c~0d')).toBe('escaped-ok')
    expect(resolveMdxSignalPointer(data, '/deploy/regions/99/name')).toBeUndefined()
    expect(resolveMdxSignalPointer(data, '/__proto__/polluted')).toBeUndefined()
    expect(resolveMdxSignalPointer(data, '/deploy/constructor')).toBeUndefined()
    expect(resolveMdxSignalPointer(data, '/deploy/prototype')).toBeUndefined()
  })

  it('resolves $signal: references and {{signal:...}} interpolations with fallbacks', () => {
    const signals = indexTaskMdxSignals(
      [
        makeSignal({
          key: 'build',
          value: { state: 'passing', latencyMs: 42, passed: true },
        }),
        makeSignal({
          key: 'other',
          taskId: 'task-2',
          value: { state: 'ignored' },
        }),
      ],
      'task-1',
    )

    expect(resolveMdxSignalString('$signal:build/state', signals)).toBe('passing')
    expect(resolveMdxSignalString('$signal:build/latencyMs', signals)).toBe('42')
    expect(resolveMdxSignalString('$signal:build/missing|Pending', signals)).toBe('Pending')
    expect(resolveMdxSignalString('$signal:unknown/state|Idle', signals)).toBe('Idle')
    expect(resolveMdxSignalString('$signal:other/state|Isolated', signals)).toBe('Isolated')
    expect(
      resolveMdxSignalString(
        'Status: {{signal:build/state|unknown}} ({{signal:build/latencyMs|0}}ms)',
        signals,
      ),
    ).toBe('Status: passing (42ms)')
  })
})

describe('MDX UI <Slot>, $signal: bindings, and <SignalAction>', () => {
  it('swaps <Slot> with live parsed MDX and falls back cleanly when signal is absent', () => {
    const source = '<Slot name="deploy-card" fallback="Waiting for deploy" />'
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    expect(block?.nodes).toMatchObject([
      { kind: 'slot', name: 'deploy-card', fallback: 'Waiting for deploy' },
    ])

    // Without live signal: retains the slot node with fallback
    const unresolved = resolveMdxUiBlock(block!, new Map())
    expect(unresolved.nodes).toEqual(block?.nodes)

    // With live signal containing MDX: populates resolvedChildren on the slot node
    const signals = indexTaskMdxSignals(
      [
        makeSignal({
          key: 'deploy-card',
          mdx: '<Metric label="Rollout" value="100%" tone="success" />',
        }),
      ],
      'task-1',
    )
    const resolved = resolveMdxUiBlock(block!, signals)
    expect(resolved.nodes).toHaveLength(1)
    expect(resolved.nodes[0]).toMatchObject({
      kind: 'slot',
      name: 'deploy-card',
      liveRevision: 1,
      resolvedChildren: [
        {
          kind: 'metric',
          label: 'Rollout',
          value: '100%',
          tone: 'success',
        },
      ],
    })
  })

  it('guards against self-referential <Slot> cycles without recursing infinitely', () => {
    const source = '<Slot name="loop" fallback="Stopped" />'
    const block = parseMdxUiBlock(source)!
    const signals = indexTaskMdxSignals(
      [
        makeSignal({
          key: 'loop',
          mdx: '<Card title="Cycle"><Slot name="loop" fallback="Nested stop" /></Card>',
        }),
      ],
      'task-1',
    )

    const resolved = resolveMdxUiBlock(block, signals)
    expect(resolved.nodes).toHaveLength(1)
    expect(resolved.nodes[0]).toMatchObject({
      kind: 'slot',
      name: 'loop',
      resolvedChildren: [
        {
          kind: 'card',
          title: 'Cycle',
          children: [
            {
              kind: 'slot',
              name: 'loop',
              fallback: 'Nested stop',
            },
          ],
        },
      ],
    })
    const outerSlot = resolved.nodes[0] as {
      resolvedChildren?: Array<{ children?: Array<{ resolvedChildren?: unknown }> }>
    }
    expect(outerSlot.resolvedChildren?.[0]?.children?.[0]?.resolvedChildren).toBeUndefined()
  })

  it('resolves $signal: and {{signal:}} bindings inside component props', () => {
    const source = `
<Metric label="Latency" value="$signal:perf/p95|pending" delta="{{signal:perf/delta|0%}}" tone="success" />
<Badge label="$signal:perf/status|idle" tone="info" />
`
    const block = parseMdxUiBlock(source)!
    const signals = indexTaskMdxSignals(
      [
        makeSignal({
          key: 'perf',
          value: { p95: '18ms', delta: '-12%', status: 'healthy' },
        }),
      ],
      'task-1',
    )

    const resolved = resolveMdxUiBlock(block, signals)
    expect(resolved.nodes[0]).toMatchObject({
      kind: 'metric',
      label: 'Latency',
      value: '18ms',
      delta: '-12%',
    })
    expect(resolved.nodes[1]).toMatchObject({
      kind: 'badge',
      label: 'healthy',
    })
  })

  it('parses valid <SignalAction> tags and rejects invalid signal keys or missing events', () => {
    const valid = parseMdxUiBlock(
      '<SignalAction signal="deploy" event="retry" label="Retry deploy" tone="warning" confirm />',
    )
    expect(valid?.nodes).toEqual([
      {
        kind: 'signal-action',
        signal: 'deploy',
        event: 'retry',
        label: 'Retry deploy',
        tone: 'warning',
        confirm: true,
      },
    ])

    // Invalid key or missing event must fail parsing cleanly (zero-JS safety)
    expect(parseMdxUiBlock('<SignalAction signal="../escape" event="run" />')).toBeNull()
    expect(parseMdxUiBlock('<SignalAction signal="deploy" />')).toBeNull()
  })
})
