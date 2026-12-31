import { describe, expect, it } from 'vite-plus/test'
import {
  buildQuoteAnchorFromRange,
  extractArtifactCanonicalText,
  resolveQuoteAnchor,
} from './artifact-comments.js'

describe('artifact quote-anchored comment engine', () => {
  it('extracts canonical HTML body text while skipping head, script, style, template, and noscript', () => {
    const html = `<!doctype html>
<html>
  <head>
    <title>Ignored title</title>
    <style>body { color: red; }</style>
  </head>
  <body>
    <script>const secret = "ignored";</script>
    <noscript>No JS</noscript>
    <template><p>Template text</p></template>
    <section id="summary">
      <h1>Quarterly Review</h1>
      <p>Latency dropped by 42% &amp; throughput doubled.</p>
    </section>
  </body>
</html>`
    const canonical = extractArtifactCanonicalText({ format: 'html', content: html })
    expect(canonical.text).toContain('Quarterly Review')
    expect(canonical.text).toContain('Latency dropped by 42% & throughput doubled.')
    expect(canonical.text).not.toContain('Ignored title')
    expect(canonical.text).not.toContain('color: red')
    expect(canonical.text).not.toContain('ignored')
    expect(canonical.text).not.toContain('No JS')
    expect(canonical.text).not.toContain('Template text')

    const resolution = resolveQuoteAnchor(canonical, {
      exact: 'Latency dropped by 42% & throughput doubled.',
    })
    expect(resolution.status).toBe('anchored')
    expect(resolution.rung).toBe('exact')
    expect(resolution.section).toBe('summary')
  })

  it('disambiguates repeated quotes with prefix/suffix context and section tie-breaks, and never guesses on ties', () => {
    const html = `<body>
      <section id="intro"><p>Note: retry on timeout.</p></section>
      <section id="details"><p>Note: retry on timeout.</p></section>
      <section id="appendix"><p>Warning: retry on timeout. Always log.</p></section>
    </body>`
    const canonical = extractArtifactCanonicalText({ format: 'html', content: html })

    // Ambiguous without context or section -> orphaned, never guesses.
    expect(resolveQuoteAnchor(canonical, { exact: 'retry on timeout' }).status).toBe('orphaned')

    // Unique prefix/suffix disambiguates appendix.
    const byContext = resolveQuoteAnchor(canonical, {
      exact: 'retry on timeout',
      prefix: 'Warning: ',
      suffix: '. Always log.',
    })
    expect(byContext.status).toBe('anchored')
    expect(byContext.section).toBe('appendix')

    // Equal context across intro and details -> section breaks the tie.
    const bySection = resolveQuoteAnchor(canonical, {
      exact: 'retry on timeout',
      prefix: 'Note: ',
      suffix: '.',
      section: 'details',
    })
    expect(bySection.status).toBe('anchored')
    expect(bySection.section).toBe('details')

    // Equal context and wrong/missing section -> still orphaned.
    expect(
      resolveQuoteAnchor(canonical, {
        exact: 'retry on timeout',
        prefix: 'Note: ',
        suffix: '.',
      }).status,
    ).toBe('orphaned')
  })

  it('re-anchors across whitespace reflow on rung 2 and returns the updated revision text', () => {
    const v1 = extractArtifactCanonicalText({
      format: 'markdown',
      content: '# Deployment\n\nKeep the pairing code required on every LAN device.\n',
    })
    const start = v1.text.indexOf('Keep the pairing code required')
    const anchor = buildQuoteAnchorFromRange(
      v1,
      start,
      start + 'Keep the pairing code required on every LAN device.'.length,
    )
    expect(anchor).toBeDefined()
    expect(anchor?.section).toBe('deployment')

    // Revision 2 wraps the sentence onto multiple lines with indentation.
    const v2 = extractArtifactCanonicalText({
      format: 'markdown',
      content: '# Deployment\n\nKeep the pairing code\n  required on every\nLAN device.\n',
    })
    const resolved = resolveQuoteAnchor(v2, anchor!)
    expect(resolved.status).toBe('anchored')
    expect(resolved.rung).toBe('whitespace')
    expect(resolved.matchedText).toBe('Keep the pairing code\n  required on every\nLAN device.')
    expect(resolved.section).toBe('deployment')
  })

  it('marks deleted passages as orphaned and re-anchors automatically when the passage returns', () => {
    const v1 = extractArtifactCanonicalText({
      format: 'markdown',
      content: '# Notes\n\nRoll back migrations in reverse order.\n',
    })
    const anchor = { exact: 'Roll back migrations in reverse order.' }
    expect(resolveQuoteAnchor(v1, anchor).status).toBe('anchored')

    const v2 = extractArtifactCanonicalText({
      format: 'markdown',
      content: '# Notes\n\nUse expand-contract for schema changes.\n',
    })
    expect(resolveQuoteAnchor(v2, anchor).status).toBe('orphaned')

    const v3 = extractArtifactCanonicalText({
      format: 'markdown',
      content: '# Notes\n\nUse expand-contract. Roll back migrations in reverse order.\n',
    })
    const r3 = resolveQuoteAnchor(v3, anchor)
    expect(r3.status).toBe('anchored')
    expect(r3.matchedText).toBe('Roll back migrations in reverse order.')
  })

  it('normalizes CRLF and Unicode NFC before matching', () => {
    const composed = 'Caf\u00e9 metrics'
    const decomposed = 'Cafe\u0301 metrics'
    const canonical = extractArtifactCanonicalText({
      format: 'code',
      content: `// ${composed}\r\nexport const ok = true\r\n`,
    })
    const res = resolveQuoteAnchor(canonical, { exact: decomposed })
    expect(res.status).toBe('anchored')
    expect(res.rung).toBe('exact')
  })
})
