import type { Automation } from '@dovo/studio-core'

const LAYER_GAP_X = 280
const ROW_GAP_Y = 150
const START_X = 64
const START_Y = 64

/** Compute deterministic left-to-right topological positions for an automation graph. */
export function autoLayoutAutomation(flow: Automation): Automation {
  if (!flow.nodes.length) return flow
  const nodeIds = new Set(flow.nodes.map((node) => node.id))
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const node of flow.nodes) {
    inDegree.set(node.id, 0)
    outgoing.set(node.id, [])
  }
  for (const edge of flow.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue
    outgoing.get(edge.source)?.push(edge.target)
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1)
  }
  const layerById = new Map<string, number>()
  const queue: string[] = []
  for (const node of flow.nodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      layerById.set(node.id, 0)
      queue.push(node.id)
    }
  }
  let head = 0
  while (head < queue.length) {
    const id = queue[head++]!
    const currentLayer = layerById.get(id) ?? 0
    for (const target of outgoing.get(id) ?? []) {
      const nextLayer = Math.max(layerById.get(target) ?? 0, currentLayer + 1)
      layerById.set(target, nextLayer)
      const remaining = (inDegree.get(target) ?? 1) - 1
      inDegree.set(target, remaining)
      if (remaining === 0) queue.push(target)
    }
  }
  // Place any nodes inside cycles in the next column so every node gets a clean position.
  const maxLayer = Math.max(0, ...layerById.values())
  for (const node of flow.nodes) {
    if (!layerById.has(node.id)) {
      layerById.set(node.id, maxLayer + 1)
    }
  }
  const layers = new Map<number, Automation['nodes']>()
  for (const node of flow.nodes) {
    const layer = layerById.get(node.id) ?? 0
    const bucket = layers.get(layer) ?? []
    bucket.push(node)
    layers.set(layer, bucket)
  }
  const positions = new Map<string, { x: number; y: number }>()
  for (const [layer, bucket] of layers) {
    bucket.forEach((node, row) => {
      positions.set(node.id, {
        x: START_X + layer * LAYER_GAP_X,
        y: START_Y + row * ROW_GAP_Y,
      })
    })
  }
  return {
    ...flow,
    nodes: flow.nodes.map((node) => ({
      ...node,
      position: positions.get(node.id) ?? node.position,
    })),
  }
}

/** Create a disabled duplicate of an automation with fresh identity and clear copy name. */
export function duplicateAutomation(flow: Automation, id: string): Automation {
  return {
    ...flow,
    id,
    name: flow.name.endsWith(' (copy)') ? flow.name : `${flow.name} (copy)`,
    enabled: false,
    nodes: flow.nodes.map((node) => ({
      ...node,
      position: { ...node.position },
      data: { ...node.data },
    })),
    edges: flow.edges.map((edge) => ({ ...edge })),
  }
}

/** Export an automation graph cleanly as formatted JSON. */
export function serializeAutomationJson(flow: Automation): string {
  return JSON.stringify(
    {
      version: 1,
      name: flow.name,
      enabled: flow.enabled,
      nodes: flow.nodes,
      edges: flow.edges,
    },
    null,
    2,
  )
}

function yamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  const text = String(value)
  if (!text.length || /[\n\r:#{}[\],&*?|<>=!%@`"'\\]|^\s|\s$/.test(text)) {
    return JSON.stringify(text)
  }
  if (/^(?:true|false|null|yes|no|on|off|\d+(?:\.\d+)?)$/i.test(text)) {
    return JSON.stringify(text)
  }
  return text
}

function toYaml(value: unknown, indent = 0): string {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) {
    if (!value.length) return '[]'
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const nested = toYaml(item, indent + 2)
          return `${pad}- ${nested.trimStart()}`
        }
        return `${pad}- ${yamlScalar(item)}`
      })
      .join('\n')
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
    if (!entries.length) return '{}'
    return entries
      .map(([key, entry]) => {
        if (entry !== null && typeof entry === 'object') {
          const isEmpty = Array.isArray(entry)
            ? entry.length === 0
            : Object.keys(entry).length === 0
          if (isEmpty) return `${pad}${key}: ${Array.isArray(entry) ? '[]' : '{}'}`
          return `${pad}${key}:\n${toYaml(entry, indent + 2)}`
        }
        return `${pad}${key}: ${yamlScalar(entry)}`
      })
      .join('\n')
  }
  return `${pad}${yamlScalar(value)}`
}

/** Export an automation graph cleanly as YAML. */
export function serializeAutomationYaml(flow: Automation): string {
  return `${toYaml({
    version: 1,
    name: flow.name,
    enabled: flow.enabled,
    nodes: flow.nodes,
    edges: flow.edges,
  })}\n`
}

/** Parse and validate an imported automation JSON payload. */
export function parseAutomationImport(raw: string): {
  name?: string
  nodes: Automation['nodes']
  edges: Automation['edges']
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Import file must be valid JSON.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Import file must contain an automation object.')
  }
  const record = parsed as Record<string, unknown>
  if (!Array.isArray(record.nodes) || !Array.isArray(record.edges)) {
    throw new Error('Import file must include "nodes" and "edges" arrays.')
  }
  const nodes: Automation['nodes'] = []
  const nodeIds = new Set<string>()
  for (const item of record.nodes) {
    if (!item || typeof item !== 'object') continue
    const node = item as Record<string, unknown>
    const id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : ''
    const pos = node.position as Record<string, unknown> | undefined
    const data = node.data as Record<string, unknown> | undefined
    if (
      !id ||
      nodeIds.has(id) ||
      !pos ||
      typeof pos.x !== 'number' ||
      typeof pos.y !== 'number' ||
      !data ||
      typeof data.kind !== 'string'
    ) {
      throw new Error('Imported automation contains an invalid node entry.')
    }
    nodeIds.add(id)
    nodes.push({
      id,
      type: 'automation',
      position: { x: pos.x, y: pos.y },
      data: data as Automation['nodes'][number]['data'],
    })
  }
  const edges: Automation['edges'] = []
  for (const item of record.edges) {
    if (!item || typeof item !== 'object') continue
    const edge = item as Record<string, unknown>
    if (
      typeof edge.id !== 'string' ||
      typeof edge.source !== 'string' ||
      typeof edge.target !== 'string'
    ) {
      throw new Error('Imported automation contains an invalid edge entry.')
    }
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      edges.push({ id: edge.id, source: edge.source, target: edge.target })
    }
  }
  return {
    ...(typeof record.name === 'string' && record.name.trim() ? { name: record.name.trim() } : {}),
    nodes,
    edges,
  }
}
