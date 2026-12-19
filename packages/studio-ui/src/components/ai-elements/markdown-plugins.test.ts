import { expect, it } from 'vite-plus/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Streamdown } from 'streamdown'
import { markdownPluginsForLinks } from './markdown-plugins'

it('resolves repository links before hardening while retaining Markdown and HTML sanitization', () => {
  const html = renderToStaticMarkup(
    createElement(Streamdown, {
      mode: 'static',
      linkSafety: { enabled: false },
      rehypePlugins: markdownPluginsForLinks(
        'https://github.com/dovo/studio/pull/7',
        'https://github.com/dovo/studio/blob/abc123/',
      ),
      children:
        '## Review\n\n[Setup](docs/setup.md) · [Checklist](#testing)\n\n<strong>Release highlights</strong><ul><li>Improved updates</li></ul>\n\n[Unsafe](javascript:alert(1))\n\n<script>alert("unsafe")</script>',
    }),
  )
  expect(html).toContain('href="https://github.com/dovo/studio/blob/abc123/docs/setup.md"')
  expect(html).toContain('href="https://github.com/dovo/studio/pull/7#testing"')
  expect(html).toContain('data-streamdown="heading-2"')
  expect(html).toContain('data-streamdown="strong">Release highlights</span>')
  expect(html).not.toContain('&lt;strong&gt;')
  expect(html).not.toContain('javascript:')
  expect(html).not.toContain('<script>')
})

it('renders local chat files before sanitization without allowing script links', () => {
  const html = renderToStaticMarkup(
    createElement(Streamdown, {
      mode: 'static',
      linkSafety: { enabled: false },
      rehypePlugins: markdownPluginsForLinks(undefined, undefined, true),
      children:
        '[Screenshot](</tmp/a b.png>) · [Source](src/app.ts:12) · [File](file:///tmp/report.pdf)\n\n![Image](/tmp/shot.png)\n\n[Unsafe](javascript:alert(1))',
    }),
  )
  expect(html).toContain('https://dovo-local-file.invalid/?path=%2Ftmp%2Fa%2520b.png')
  expect(html).toContain('https://dovo-local-file.invalid/?path=src%2Fapp.ts')
  expect(html).toContain('https://dovo-local-file.invalid/?path=file%3A%2F%2F%2Ftmp%2Freport.pdf')
  expect(html).toContain('https://dovo-local-file.invalid/?path=%2Ftmp%2Fshot.png')
  expect(html).not.toContain('javascript:')
})

it('names read-only task checkboxes from their own Markdown item, excluding nested tasks', () => {
  const html = renderToStaticMarkup(
    createElement(Streamdown, {
      mode: 'static',
      rehypePlugins: markdownPluginsForLinks(),
      children:
        '- [x] Review **desktop** UI\n  - [ ] Check mobile UI\n- [ ] Verify [settings](https://example.com)',
    }),
  )
  const checkboxes = html.match(/<input[^>]+>/g) ?? []
  expect(checkboxes).toHaveLength(3)
  expect(checkboxes[0]).toContain('aria-label="Review desktop UI"')
  expect(checkboxes[0]).toContain('checked=""')
  expect(checkboxes[1]).toContain('aria-label="Check mobile UI"')
  expect(checkboxes[2]).toContain('aria-label="Verify settings"')
  for (const checkbox of checkboxes) expect(checkbox).toContain('disabled=""')
})

it('resolves each link context separately through Streamdown’s shared processor cache', () => {
  const render = (rehypePlugins: ReturnType<typeof markdownPluginsForLinks>) =>
    renderToStaticMarkup(
      createElement(Streamdown, {
        mode: 'static',
        linkSafety: { enabled: false },
        rehypePlugins,
        children: '[Setup](docs/setup.md) · [Shot](/tmp/shot.png) · [Unsafe](javascript:alert(1))',
      }),
    )
  const contexts = [
    ['https://github.com/a/one/pull/1', 'https://github.com/a/one/blob/main/'],
    ['https://github.com/b/two/pull/2', 'https://github.com/b/two/blob/dev/'],
    [undefined, undefined],
    ['https://github.com/a/one/pull/1', 'https://github.com/a/one/blob/main/'],
  ] as const
  for (let round = 0; round < 2; round++) {
    const [one, two, none, oneAgain] = contexts.map(([base, files]) =>
      render(markdownPluginsForLinks(base, files)),
    )
    expect(one).toContain('href="https://github.com/a/one/blob/main/docs/setup.md"')
    expect(two).toContain('href="https://github.com/b/two/blob/dev/docs/setup.md"')
    expect(two).not.toContain('github.com/a/one')
    expect(none).not.toContain('github.com')
    expect(oneAgain).toBe(one)
    const local = render(markdownPluginsForLinks(undefined, undefined, true))
    expect(local).toContain('https://dovo-local-file.invalid/?path=docs%2Fsetup.md')
    expect(local).toContain('https://dovo-local-file.invalid/?path=%2Ftmp%2Fshot.png')
    expect(local).not.toContain('github.com')
    const based = render(
      markdownPluginsForLinks('https://github.com/b/two/pull/2', undefined, true),
    )
    expect(based).toContain('href="https://github.com/b/two/pull/docs/setup.md"')
    expect(based).not.toContain('dovo-local-file.invalid')
    for (const html of [one, two, none, oneAgain, local, based])
      expect(html).not.toContain('javascript:')
  }
})

it.each([false, true])(
  'keeps internal settings, thread, browser, and runtime links through sanitization, local files %s',
  (localFiles) => {
    const html = renderToStaticMarkup(
      createElement(Streamdown, {
        mode: 'static',
        linkSafety: { enabled: false },
        rehypePlugins: markdownPluginsForLinks(undefined, undefined, localFiles),
        children:
          '[Voice pause](dovo://settings/speech?field=Voice%20pause) [Earlier thread](dovo://thread?runtimeId=runtime&threadId=old) [Remote tab](studio:mac-studio:browser:desktop:tab-1) [Mac Studio](runtime:mac-studio)',
      }),
    )
    expect(html.match(/href="https:\/\/dovo-navigation.invalid\//g)).toHaveLength(4)
    expect(html).not.toContain('dovo-local-file.invalid')
  },
)

it('renders markdown tables with vertical and horizontal scrolling enabled and intact inline code pills', async () => {
  const { readFileSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const css = readFileSync(
    resolve(import.meta.dirname, '../../../../web-ui/src/markdown.css'),
    'utf8',
  )
  const scrollBlocks = [
    ...css.matchAll(/\.studio-markdown \[data-streamdown='table-wrapper'\] > div\s*\{[^}]+\}/g),
  ].map((match) => match[0])
  expect(scrollBlocks.length).toBeGreaterThan(0)
  const combined = scrollBlocks.join('\n')
  expect(combined).toContain('overflow-x: auto;')
  expect(combined).toContain('overflow-y: auto;')
  expect(combined).not.toContain('overflow-y: hidden;')
  expect(css).toContain(":is(th, td) :is(code, [data-streamdown='inline-code'])")
  expect(css).toContain('box-decoration-break: clone')
  expect(css).toContain(
    ".studio-markdown :is(a, [data-streamdown='link']) :is(code, [data-streamdown='inline-code'])",
  )

  const html = renderToStaticMarkup(
    createElement(Streamdown, {
      mode: 'static',
      tableMaxHeight: 'min(65vh, 36rem)',
      linkSafety: { enabled: false },
      children:
        '| Workload | `fp-pipeline` | `zod` v4 |\n| --- | ---: | ---: |\n| Struct decode | **168,419 hz** | 26,362 hz |',
    }),
  )
  expect(html).toContain('max-height:min(65vh, 36rem)')
  expect(html).toContain('data-streamdown="table-wrapper"')
})
