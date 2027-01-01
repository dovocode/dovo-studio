import { describe, expect, it } from 'vite-plus/test'
import type { Automation } from '@dovo/studio-core'
import {
  autoLayoutAutomation,
  duplicateAutomation,
  parseAutomationImport,
  serializeAutomationJson,
  serializeAutomationYaml,
} from './automation-helpers'

const baseNodeData = {
  trigger: 'manual' as const,
  schedule: '',
  timezone: '',
  objective: '',
  agentId: '',
  repositoryId: '',
}

const sampleFlow: Automation = {
  id: 'auto-1',
  name: 'Nightly release',
  enabled: true,
  nodes: [
    {
      id: 'n1',
      type: 'automation',
      position: { x: 400, y: 300 },
      data: { ...baseNodeData, kind: 'trigger', label: 'Cron', trigger: 'manual' },
    },
    {
      id: 'n2',
      type: 'automation',
      position: { x: 10, y: 10 },
      data: { ...baseNodeData, kind: 'task', label: 'Run tests', objective: 'Run test suite' },
    },
    {
      id: 'n3',
      type: 'automation',
      position: { x: 10, y: 10 },
      data: { ...baseNodeData, kind: 'review', label: 'Approve deploy' },
    },
  ],
  edges: [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3' },
  ],
}

describe('automation-helpers', () => {
  it('lays out DAG nodes monotonically left-to-right by topological depth', () => {
    const laidOut = autoLayoutAutomation(sampleFlow)
    const byId = new Map(laidOut.nodes.map((node) => [node.id, node.position]))
    expect(byId.get('n1')!.x).toBeLessThan(byId.get('n2')!.x)
    expect(byId.get('n2')!.x).toBeLessThan(byId.get('n3')!.x)
  })

  it('duplicates an automation disabled with a fresh id and copy suffix', () => {
    const copy = duplicateAutomation(sampleFlow, 'auto-2')
    expect(copy.id).toBe('auto-2')
    expect(copy.name).toBe('Nightly release (copy)')
    expect(copy.enabled).toBe(false)
    expect(copy.nodes).toHaveLength(3)
    expect(copy.nodes[0]).not.toBe(sampleFlow.nodes[0])
  })

  it('round-trips JSON export and import and emits readable YAML', () => {
    const json = serializeAutomationJson(sampleFlow)
    const imported = parseAutomationImport(json)
    expect(imported.name).toBe('Nightly release')
    expect(imported.nodes).toHaveLength(3)
    expect(imported.edges).toHaveLength(2)

    const yaml = serializeAutomationYaml(sampleFlow)
    expect(yaml).toContain('name: Nightly release')
    expect(yaml).toContain('nodes:')
    expect(yaml).toContain('edges:')
  })

  it('rejects malformed import payloads', () => {
    expect(() => parseAutomationImport('not json')).toThrow('valid JSON')
    expect(() => parseAutomationImport(JSON.stringify({ nodes: [] }))).toThrow('edges')
  })
})
