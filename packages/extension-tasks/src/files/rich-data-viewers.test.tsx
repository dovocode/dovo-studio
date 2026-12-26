import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { EditableCsvViewer, isMultilineCsvCell } from './rich-data-viewers'
import { scopedHtmlArtifactId } from './saved-file-preview'
import { HtmlArtifactSearchAndCommentBar } from '../chat/competitive-workspace-ui'
import { botResourcesFromImportPlan } from '../bots/bot-create'
import { formatTerminalOutputQuote } from '../terminal/terminal-pane'

describe('Track C UI regression tests (#10, #12, #15, #16, #20, #30)', () => {
  it('renders a textarea instead of single-line input for multiline CSV cells (#12) and honors TSV file paths (#10)', () => {
    expect(isMultilineCsvCell('line1\nline2')).toBe(true)
    expect(isMultilineCsvCell('single line')).toBe(false)

    const tsv = '"Name, Full"\tNotes\n"Alice, A"\t"First line\nSecond line"'
    const html = renderToStaticMarkup(<EditableCsvViewer initialText={tsv} filePath="notes.tsv" />)
    expect(html).toContain('Name, Full')
    expect(html).toContain('<textarea')
    expect(html).toContain('First line\nSecond line')
  })

  it('scopes HTML artifact annotations by repository, task, and checkout within 200 chars (#15)', () => {
    const repoA = scopedHtmlArtifactId({ repositoryId: 'repo-a', path: 'index.html' })
    const repoB = scopedHtmlArtifactId({ repositoryId: 'repo-b', path: 'index.html' })
    const taskA = scopedHtmlArtifactId({
      taskId: 'task-1',
      checkoutId: 'chk-1',
      path: 'index.html',
    })
    const taskB = scopedHtmlArtifactId({
      taskId: 'task-2',
      checkoutId: 'chk-1',
      path: 'index.html',
    })

    expect(repoA).not.toBe(repoB)
    expect(taskA).not.toBe(taskB)
    expect(repoA).not.toBe(taskA)

    const longPath = `${'nested/'.repeat(40)}index.html`
    const longScopedA = scopedHtmlArtifactId({ repositoryId: 'repo-a', path: longPath })
    const longScopedB = scopedHtmlArtifactId({ repositoryId: 'repo-b', path: longPath })
    expect(longScopedA.length).toBeLessThanOrEqual(200)
    expect(longScopedB.length).toBeLessThanOrEqual(200)
    expect(longScopedA).not.toBe(longScopedB)
  })

  it('renders HTML annotation comment bar with explicit type="button" (#16)', () => {
    const html = renderToStaticMarkup(
      <HtmlArtifactSearchAndCommentBar
        artifactText="<h1>Hello</h1>"
        selectedText="Hello"
        annotations={[]}
        onAddAnnotation={async () => {}}
      />,
    )
    expect(html).toContain('Add to chat')
    expect(html).toContain('type="button"')
  })

  it('maps imported plan skills into deduplicated BotResources (#20)', () => {
    const resources = botResourcesFromImportPlan({
      sourceKind: 'orca',
      sourcePath: '/tmp/bot',
      sourceFingerprint: 'abc123',
      suggestedName: 'Ops Bot',
      suggestedRole: 'Ops assistant',
      suggestedResponsibilities: 'Watch releases',
      skills: [
        { name: 'deploy-check', description: 'Check deploys', content: '# Check\nVerify health' },
        { name: 'deploy-check', description: 'Duplicate', content: 'ignored' },
        { name: 'incident-notes', description: 'Take notes', content: '# Notes' },
      ],
      routines: [],
      comesOver: [],
      changes: [],
      staysBehind: [],
    })
    expect(resources?.skills).toHaveLength(2)
    expect(resources?.skills.map((s) => s.name)).toEqual(['deploy-check', 'incident-notes'])
    expect(resources?.skills.every((s) => s.enabled)).toBe(true)
  })

  it('keeps the tail of long terminal output with an explicit truncation notice (#30)', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `line-${i}: ${'x'.repeat(30)}`)
    lines.push('Error: final crash stack trace at main.ts:42')
    const full = lines.join('\n')

    const quoted = formatTerminalOutputQuote(full, { maxChars: 500, bufferTruncated: true })
    expect(quoted).toContain('Error: final crash stack trace at main.ts:42')
    expect(quoted).toContain('truncated to 500 chars')
    expect(quoted).toContain('replay buffer also truncated')
    expect(quoted).not.toContain('line-0:')

    const shortQuote = formatTerminalOutputQuote('ok\ndone', { bufferTruncated: true })
    expect(shortQuote).toContain('2 lines, replay buffer truncated')
    expect(shortQuote).toContain('ok\ndone')
  })
})
