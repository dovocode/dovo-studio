import { expect, it } from 'vite-plus/test'
import { workflowGraph } from './workflow-graph'
import {
  hasWorkflowGraphStructure,
  pipelineGraphColumns,
  type ForgePipelineJob,
} from '@dovo/protocol'
const job = (id: string, name: string): ForgePipelineJob => ({
  id,
  name,
  status: 'success',
  url: 'https://github.com/o/r/actions/runs/1',
})
it('maps static and matrix names, dependencies, and retains unknown live jobs', () => {
  const graph = workflowGraph(
    `jobs:
  check:
    name: Tests
  browser:
    needs: check
  publish:
    needs: [check, browser]
  dynamic:
    name: "Build \${{ matrix.os }}"
`,
    [job('1', 'Tests'), job('2', 'browser (0)'), job('3', 'browser (1)'), job('4', 'Build Linux')],
  )
  expect(graph[0].jobIds).toEqual(['1'])
  expect(graph[1].jobIds).toEqual(['2', '3'])
  expect(graph[2].needs).toEqual(['check', 'browser'])
  expect(graph.at(-1)).toMatchObject({ id: 'live:4', jobIds: ['4'], needs: [] })
  expect(pipelineGraphColumns(graph, []).map((column) => column.map((node) => node.id))).toEqual([
    ['check', 'dynamic', 'live:4'],
    ['browser'],
    ['publish'],
  ])
})
it('does not guess when two definitions have the same displayed name', () => {
  const graph = workflowGraph('jobs:\n  a: {name: Same}\n  b: {name: Same}', [job('1', 'Same')])
  expect(graph.map((node) => node.jobIds)).toEqual([[], [], ['1']])
  expect(
    pipelineGraphColumns(graph, [job('1', 'Same')])
      .flat()
      .map((node) => node.jobIds),
  ).toEqual([[], [], ['1']])
})
it('rejects malformed workflow definitions and aliases without executing expressions', () => {
  for (const text of [
    'jobs: [broken',
    'jobs: [one, two]',
    'jobs: {a: {needs: 12}}',
    'jobs: {a: &job {}, b: *job}',
    'x: &jobs\n  a: {}\njobs: *jobs\n',
    'x: &env\n  A: "1"\njobs:\n  a:\n    env: *env\n',
    'hello',
  ])
    expect(() => workflowGraph(text, [])).toThrow(Error)
})
it('parses workflows that use YAML anchors outside jobs', () => {
  const jobs = [job('1', 'mobile-native'), job('2', 'android-native')]
  const graph = workflowGraph(
    `name: Mobile integration
on:
  push:
    paths: &mobile-paths
      - apps/mobile/**
  pull_request:
    paths: *mobile-paths
jobs:
  mobile-native:
    runs-on: macos-15
  android-native:
    runs-on: ubuntu-latest
`,
    jobs,
  )
  expect(graph).toEqual([
    { id: 'mobile-native', name: 'mobile-native', needs: [], jobIds: ['1'] },
    { id: 'android-native', name: 'android-native', needs: [], jobIds: ['2'] },
  ])
  expect(hasWorkflowGraphStructure(graph, jobs)).toBe(false)
})
it('detects when a workflow graph adds structure beyond a flat job list', () => {
  const flatJobs = [job('1', 'mobile-native'), job('2', 'android-native')]
  expect(hasWorkflowGraphStructure(undefined, flatJobs)).toBe(false)
  expect(hasWorkflowGraphStructure([], flatJobs)).toBe(false)
  expect(
    hasWorkflowGraphStructure(
      [
        { id: 'mobile-native', name: 'mobile-native', needs: [], jobIds: ['1'] },
        { id: 'android-native', name: 'android-native', needs: [], jobIds: ['2'] },
      ],
      flatJobs,
    ),
  ).toBe(false)
  // Multi-stage dependencies
  expect(
    hasWorkflowGraphStructure(
      [
        { id: 'build', name: 'build', needs: [], jobIds: ['1'] },
        { id: 'publish', name: 'publish', needs: ['build'], jobIds: ['2'] },
      ],
      [job('1', 'build'), job('2', 'publish')],
    ),
  ).toBe(true)
  // Matrix grouping
  expect(
    hasWorkflowGraphStructure(
      [{ id: 'browser', name: 'browser', needs: [], jobIds: ['1', '2'] }],
      [job('1', 'browser (0)'), job('2', 'browser (1)')],
    ),
  ).toBe(true)
  // Unreported planned job
  expect(
    hasWorkflowGraphStructure(
      [
        { id: 'build', name: 'build', needs: [], jobIds: ['1'] },
        { id: 'deploy', name: 'deploy', needs: [], jobIds: [] },
      ],
      [job('1', 'build')],
    ),
  ).toBe(true)
  // Renamed node / single matrix shard
  expect(
    hasWorkflowGraphStructure(
      [{ id: 'browser', name: 'browser', needs: [], jobIds: ['1'] }],
      [job('1', 'browser (0)')],
    ),
  ).toBe(true)
})
it('keeps graph status complete after fetching more job pages', () => {
  const graph = workflowGraph('jobs: {browser: {}}', [job('2', 'browser (1)')])
  expect(
    pipelineGraphColumns(graph, [job('1', 'browser (0)'), job('2', 'browser (1)')])[0][0].jobIds,
  ).toEqual(['2', '1'])
})
it('handles unavailable and cyclic dependencies without recursion failures', () => {
  expect(
    pipelineGraphColumns(
      [
        { id: 'a', name: 'A', needs: ['b'], jobIds: [] },
        { id: 'b', name: 'B', needs: ['a', 'missing'], jobIds: [] },
      ],
      [],
    ).flat(),
  ).toHaveLength(2)
})
it('retains unmatched jobs from later pages without guessing overlapping matrix names', () => {
  const graph = workflowGraph('jobs: {a: {name: Test}, b: {name: "Test (Linux)"}}', [
    job('1', 'Test (Linux)'),
  ])
  expect(graph.map((node) => node.jobIds)).toEqual([[], [], ['1']])
  const nodes = pipelineGraphColumns(graph, [
    job('1', 'Test (Linux)'),
    job('2', 'Dynamic Mac'),
  ]).flat()
  expect(nodes.find((node) => node.id === 'live:2')).toMatchObject({ jobIds: ['2'] })
  expect(
    nodes.filter((node) => node.id === 'a' || node.id === 'b').map((node) => node.jobIds),
  ).toEqual([[], []])
})
