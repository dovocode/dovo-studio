import { chromium } from 'playwright'
import { expect, it } from 'vite-plus/test'
import { decode, artifactCreateSchema } from '@dovo/protocol'
import { compileArtifactBundle } from './artifact-bundle.js'

const bundleFiles = [
  {
    path: 'pages/index.html',
    content:
      '<!doctype html><html><head><link rel="stylesheet" href="../styles/main.css"></head><body><button id="count">0</button><img id="logo" src="../assets/logo.svg"><script type="module" src="../scripts/main.js"></script></body></html>',
  },
  {
    path: 'styles/main.css',
    content:
      '@import "./colors.css"; #count { color: rgb(10, 20, 30); background-image: url(../assets/logo.svg) }',
  },
  { path: 'styles/colors.css', content: 'body { --bundle-color: blue }' },
  {
    path: 'scripts/main.js',
    content:
      'import { step } from "./step.js"; document.querySelector("#count").onclick = event => event.target.textContent = step(Number(event.target.textContent));',
  },
  { path: 'scripts/step.js', content: 'export const step = value => value + 2;' },
  {
    path: 'assets/logo.svg',
    content:
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="blue"/></svg>',
  },
]
it('bundles nested HTML, CSS imports, module imports and assets without using the host filesystem', async () => {
  const content = await compileArtifactBundle(bundleFiles, 'pages/index.html')
  expect(content).toContain('value + 2')
  expect(content).toContain('data:image/svg+xml')
  expect(content).toContain('--bundle-color')
  expect(content).not.toContain('src="../')
  expect(content).not.toContain('href="../')
})
it.each(['../outside.html', '/absolute.html', 'C:/secret', 'a/../b', 'a\\b', 'a%2fb', 'a//b'])(
  'rejects non-portable artifact paths: %s',
  (path) => {
    expect(() =>
      decode(artifactCreateSchema, {
        taskId: 'thread',
        title: 'Folder',
        format: 'html',
        files: [{ path, content: '' }],
      }),
    ).toThrow(/relative file path/)
  },
)
it.each([
  ['index.html', 'INDEX.html'],
  ['images', 'images/logo.svg'],
])('rejects duplicate and file/folder collisions: %s, %s', (first, second) => {
  expect(() =>
    decode(artifactCreateSchema, {
      taskId: 'thread',
      title: 'Folder',
      format: 'html',
      files: [
        { path: first, content: '' },
        { path: second, content: '' },
      ],
    }),
  ).toThrow(/distinct file paths/)
})
it('reports missing files, external dependencies, invalid assets and invalid entrypoints', async () => {
  for (const content of [
    '<script src="missing.js"></script>',
    '<script src="https://example.com/main.js"></script>',
    '<script type="module">import "node:fs";</script>',
    '<script type="module">import "react";</script>',
    '<link rel="stylesheet" href="/etc/passwd">',
  ])
    await expect(
      compileArtifactBundle([{ path: 'index.html', content }], 'index.html'),
    ).rejects.toThrow(/artifact|bundled/i)
  await expect(
    compileArtifactBundle([{ path: 'index.html', content: '' }], 'missing.html'),
  ).rejects.toThrow('entry file')
  await expect(
    compileArtifactBundle(
      [
        { path: 'index.html', content: '' },
        { path: 'asset.png', content: 'not-base64!', encoding: 'base64' },
      ],
      'index.html',
    ),
  ).rejects.toThrow('base64')
})

it('preserves classic script globals used by HTML event handlers', async () => {
  const content = await compileArtifactBundle(
    [
      {
        path: 'index.html',
        content: '<button onclick="increment()">Go</button><script src="main.js"></script>',
      },
      { path: 'main.js', content: 'function increment(){document.body.dataset.clicked="yes"}' },
    ],
    'index.html',
  )
  expect(content).toContain('function increment()')
})

it('builds TypeScript script entries and resolves their emitted JavaScript import names', async () => {
  const content = await compileArtifactBundle(
    [
      {
        path: 'index.html',
        content:
          '<div id="total"></div><script type="module" src="/src/main.ts"></script><script src="src/label.tsx"></script>',
      },
      {
        path: 'src/main.ts',
        content:
          'import { add } from "./math.js"; import { unit } from "./units"; const total: number = add(2, 3); document.title = `${total} ${unit}`;',
      },
      { path: 'src/math.ts', content: 'export const add = (a: number, b: number) => a + b' },
      { path: 'src/units/index.tsx', content: 'export const unit: string = "items"' },
      { path: 'src/label.tsx', content: 'const label = "ready" as string; document.title = label' },
    ],
    'index.html',
  )
  expect(content).toContain('a + b')
  expect(content).toContain('"items"')
  expect(content).not.toContain(': number')
  expect(content).not.toContain('as string')
})

it('still rejects invalid TypeScript and TypeScript syntax in a JavaScript file', async () => {
  for (const [path, content] of [
    ['main.ts', 'const broken: = 1'],
    ['main.js', 'const typed: number = 1'],
  ])
    await expect(
      compileArtifactBundle(
        [
          { path: 'index.html', content: `<script type="module" src="${path}"></script>` },
          { path, content },
        ],
        'index.html',
      ),
    ).rejects.toThrow(`Could not build artifact file ${path}`)
})

it('names the file when a reference differs only in letter case', async () => {
  const files = [
    { path: 'index.html', content: '<img src="images/Logo.PNG">' },
    { path: 'images/logo.png', content: 'AAAA', encoding: 'base64' as const },
  ]
  await expect(compileArtifactBundle(files, 'index.html')).rejects.toThrow(
    'Missing artifact file: images/Logo.PNG. File names are case-sensitive; the folder has images/logo.png',
  )
})

it('embeds media with a playable type', async () => {
  const content = await compileArtifactBundle(
    [
      { path: 'index.html', content: '<audio src="a.m4a"></audio><video src="b.mov"></video>' },
      { path: 'a.m4a', content: 'AAAA', encoding: 'base64' },
      { path: 'b.mov', content: 'AAAA', encoding: 'base64' },
    ],
    'index.html',
  )
  expect(content).toContain('data:audio/mp4;base64,AAAA')
  expect(content).toContain('data:video/quicktime;base64,AAAA')
})

it('rewrites object data and download links, and escapes closing script and style tags', async () => {
  const content = await compileArtifactBundle(
    [
      {
        path: 'index.html',
        content:
          '<link rel="stylesheet" href="theme.css"><object data="diagram.svg"></object><a href="report.csv" download="report.csv">CSV</a><script src="app.js"></script>',
      },
      {
        path: 'diagram.svg',
        content: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>',
      },
      { path: 'report.csv', content: 'name,value\na,1\n' },
      { path: 'theme.css', content: '/* </style> */ body { color: black; }' },
      { path: 'app.js', content: 'const closing = "</script>"; console.log(closing);' },
    ],
    'index.html',
  )
  expect(content).toContain('data="data:image/svg+xml;base64,')
  expect(content).toContain('href="data:text/csv;base64,')
  expect(content).toContain('<\\/script>')
  expect(content).not.toContain('const closing = "</script>"')
  expect(content).not.toContain('/* </style> */')
})

it('injects a runtime asset resolver only when scripts need dynamic or unreferenced bundled files', async () => {
  const staticOnly = await compileArtifactBundle(bundleFiles, 'pages/index.html')
  expect(staticOnly).not.toContain('resolveAsset')

  const dynamic = await compileArtifactBundle(
    [
      {
        path: 'pages/index.html',
        content:
          '<div id="app"></div><img id="hero" src="../images/before.png"><script>document.getElementById("app").innerHTML = `<img src="../images/after.webp">`; fetch("../data/stats.json"); document.getElementById("hero").src = "../images/before.png";</script>',
      },
      { path: 'images/before.png', content: 'AAAA', encoding: 'base64' },
      { path: 'images/after.webp', content: 'BBBB', encoding: 'base64' },
      { path: 'data/stats.json', content: '{"ok":true}' },
    ],
    'pages/index.html',
  )
  expect(dynamic).toContain('resolveAsset')
  expect(dynamic).toContain('"images/after.webp":"data:image/webp;base64,BBBB"')
  expect(dynamic).toContain('"images/before.png":"data:image/png;base64,AAAA"')
  expect(dynamic).toContain('"data/stats.json":"data:application/json;base64,')
  // Bootstrap script must run before user scripts in head.
  expect(dynamic.indexOf('resolveAsset')).toBeLessThan(
    dynamic.indexOf('fetch("../data/stats.json")'),
  )
})

it('rewrites dynamic asset references in a browser without splitting URL commas', async () => {
  const html = await compileArtifactBundle(
    [
      { path: 'pages/index.html', content: '<script>window.ready = true</script>' },
      { path: 'images/a,b.png', content: 'AAAA', encoding: 'base64' },
      { path: 'images/icon(2).svg', content: '<svg/>' },
      { path: 'images/icon.svg', content: '<svg/>' },
    ],
    'pages/index.html',
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent(html)
    const result = await page.evaluate(() => {
      const img = new Image()
      img.srcset = 'data:image/png;base64,BBBB 1x, ../images/a,b.png 2x'
      const host = document.createElement('div')
      host.innerHTML = '<svg><use xlink:href="../images/icon.svg#tick"/></svg>'
      const style = document.createElement('style')
      document.head.append(style)
      style.textContent = '.icon { mask: URL("../images/icon(2).svg#check") }'
      return Promise.resolve().then(() => ({
        srcset: img.srcset,
        href: host.querySelector('use')?.getAttribute('xlink:href'),
        css: style.textContent,
      }))
    })
    expect(result.srcset).toBe('data:image/png;base64,BBBB 1x, data:image/png;base64,AAAA 2x')
    expect(result.href).toMatch(/^data:image\/svg\+xml.*#tick$/)
    expect(result.css).toMatch(/data:image\/svg\+xml.*#check/)
  } finally {
    await browser.close()
  }
})

it('preserves local CSS fragments and inline data while bundling SVG references', async () => {
  const html = await compileArtifactBundle(
    [
      {
        path: 'index.html',
        content:
          '<style>.icon { filter: url(#blur); background: url(data:image/png;base64,AAAA) }</style><svg><use href="icons.svg#one"/><use xlink:href="icons.svg#two"/></svg>',
      },
      { path: 'icons.svg', content: '<svg/>' },
    ],
    'index.html',
  )
  expect(html).toContain('#blur')
  expect(html).toContain('data:image/png;base64,AAAA')
  expect(html).toMatch(/href="data:image\/svg\+xml;base64,[^"]+#one"/i)
  expect(html).toMatch(/xlink:href="data:image\/svg\+xml;base64,[^"]+#two"/i)
})
