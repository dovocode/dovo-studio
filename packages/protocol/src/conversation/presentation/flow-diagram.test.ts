import { describe, expect, it } from 'vite-plus/test'
import { parseFlowDiagram } from './flow-diagram.js'

describe('parseFlowDiagram', () => {
  it('parses the plain-text flow DSL with branching tones and subtitles', () => {
    const source = `
Azure Artifact Signing | SignCompleted metric
->
Azure Function | Check monthly signature count
->
[green] Below 4,900 | Continue signing || [red] 4,900 or above | Remove signer role
->
Next billing month | Automatically restore signer permissions
`
    const diagram = parseFlowDiagram(source, 'flow')
    expect(diagram).not.toBeNull()
    expect(diagram!.steps).toHaveLength(4)
    expect(diagram!.steps[0]!.cards).toEqual([
      { title: 'Azure Artifact Signing', subtitle: 'SignCompleted metric', tone: 'default' },
    ])
    expect(diagram!.steps[2]!.cards).toEqual([
      { title: 'Below 4,900', subtitle: 'Continue signing', tone: 'green' },
      { title: '4,900 or above', subtitle: 'Remove signer role', tone: 'red' },
    ])
    expect(diagram!.steps[3]!.cards).toEqual([
      {
        title: 'Next billing month',
        subtitle: 'Automatically restore signer permissions',
        tone: 'default',
      },
    ])
  })

  it('parses JSON flow diagrams with tone aliases and connector labels', () => {
    const source = JSON.stringify({
      title: 'Signing quota guard',
      steps: [
        { title: 'Azure Artifact Signing', subtitle: 'SignCompleted metric' },
        {
          arrow: 'every 5m',
          branches: [
            { title: 'Below 4,900', subtitle: 'Continue signing', tone: 'success' },
            { title: '4,900 or above', subtitle: 'Remove signer role', tone: 'danger' },
          ],
        },
      ],
    })
    const diagram = parseFlowDiagram(source, 'diagram')
    expect(diagram?.title).toBe('Signing quota guard')
    expect(diagram?.steps[1]?.connectorLabel).toBe('every 5m')
    expect(diagram?.steps[1]?.cards.map((c) => c.tone)).toEqual(['green', 'red'])
  })

  it('automatically upgrades Unicode box-drawing flowcharts in unlabeled code blocks', () => {
    const ascii = `
┌──────────────────────────────────────────────────────────┐
│                  Azure Artifact Signing                  │
│                   SignCompleted metric                   │
└──────────────────────────────────────────────────────────┘
                             ↓
┌──────────────────────────────────────────────────────────┐
│                      Azure Function                      │
│              Check monthly signature count               │
└──────────────────────────────────────────────────────────┘
                             ↓
┌────────────────────────────┐┌────────────────────────────┐
│     [green] Below 4,900    ││   [red] 4,900 or above     │
│      Continue signing      ││     Remove signer role     │
└────────────────────────────┘└────────────────────────────┘
                             ↓
┌──────────────────────────────────────────────────────────┐
│                    Next billing month                    │
│         Automatically restore signer permissions         │
└──────────────────────────────────────────────────────────┘
`
    const diagram = parseFlowDiagram(ascii, '')
    expect(diagram).not.toBeNull()
    expect(diagram!.steps).toHaveLength(4)
    expect(diagram!.steps[0]!.cards[0]).toEqual({
      title: 'Azure Artifact Signing',
      subtitle: 'SignCompleted metric',
      tone: 'default',
    })
    expect(diagram!.steps[2]!.cards).toEqual([
      { title: 'Below 4,900', subtitle: 'Continue signing', tone: 'green' },
      { title: '4,900 or above', subtitle: 'Remove signer role', tone: 'red' },
    ])
  })

  it('ignores normal code blocks and non-flow ASCII art without false positives', () => {
    expect(parseFlowDiagram('const x = 1\nconst y = 2\n', 'ts')).toBeNull()
    expect(parseFlowDiagram('src/\n├── index.ts\n└── app.ts\n', '')).toBeNull()
    expect(parseFlowDiagram('┌─────────┐\n│ One box │\n└─────────┘\n', 'text')).toBeNull()
  })
})
