import { expect, it } from 'vite-plus/test'
import { join } from 'node:path'
import { checkFixture } from './check-browser-fixtures.mjs'

const file = join(import.meta.dirname, 'check-example-browser.mjs')
const fixture = (ui, tag) => `
const mocks = {'@dovo/studio-ui': ${JSON.stringify(ui)}}
const built = await build({
  stdin: { contents: "import { Button as Action, Tooltip, type Props } from '@dovo/studio-ui'; Action(Tooltip)", loader:'tsx' },
  format: 'esm',
})
await page.addScriptTag({${tag}content:built.outputFiles[0].text})
`

it('reports the missing runtime export by its original name before starting Chromium', () => {
  expect(checkFixture(fixture('export const Tooltip=()=>null;', "type:'module',"), file)).toEqual([
    'stdin imports missing Button from @dovo/studio-ui',
  ])
})
it('accepts aliases and comma-separated exports, ignoring type-only imports', () => {
  expect(
    checkFixture(fixture('export const Button=()=>null,Tooltip=()=>null;', "type:'module',"), file),
  ).toEqual([])
})

it('checks every call of a fixture helper, including both platform branches', () => {
  const script = `
    async function bundle(contents) {
      const stubs = {'@dovo/studio-ui':'export const Button=1'}
      return build({stdin:{contents}})
    }
    const browser = await chromium.launch()
    for (const mobile of [true, false]) {
      const source = mobile ? "import {Button} from '@dovo/studio-ui'" : "import {Dialog} from '@dovo/studio-ui'"
      await bundle(source)
    }`
  expect(checkFixture(script, file)).toEqual(['stdin imports missing Dialog from @dovo/studio-ui'])
  expect(checkFixture(script.replace('Dialog', 'Button'), file)).toEqual([])
})

it('resolves a shared esbuild loader selected by a Set of stub paths', () => {
  const script = `
    const options = (contents) => ({ stdin: { contents } })
    await build({...options("import {decode} from '@dovo/protocol'"), plugins:[{setup(b){
      const paths = new Set(['@dovo/protocol', 'react-native'])
      b.onResolve({filter:/.*/}, ({path})=>paths.has(path)?{path,namespace:'mock'}:undefined)
      b.onLoad({filter:/.*/,namespace:'mock'}, ()=>({contents:'export const encode=1'}))
    }}]})`
  expect(checkFixture(script, file)).toEqual(['stdin imports missing decode from @dovo/protocol'])
  expect(checkFixture(script.replace('const encode', 'const decode'), file)).toEqual([])
})
it('rejects a module loaded as a classic script', () => {
  expect(checkFixture(fixture('export { Button, Tooltip } from "./controls";', ''), file)).toEqual([
    'built needs type="module"',
  ])
})
it('checks imports in the actual components bundled from stdin against protocol stubs', () => {
  const source = `const built = await bundleBrowser({stdin:{resolveDir:process.cwd(),contents:"import {ProjectDirectoryTree} from './packages/extension-tasks/src/detail/project-directory-tree'"}},
    [{path:'@dovo/protocol',contents:'export const decode=()=>{};'}])`
  expect(checkFixture(source, file)).toContain(
    'packages/extension-tasks/src/detail/project-directory-tree.tsx imports missing projectFilePath from @dovo/protocol',
  )
})

it('follows esbuild namespaces, keeps separate builds isolated and checks each stub branch', () => {
  const script = String.raw`
    const built = await build({
      stdin: { contents: "import { Button } from '@dovo/studio-ui'; Button()" },
      plugins: [{ setup(b) {
        b.onResolve({ filter: /^@dovo\/studio-ui$/ }, () => ({ path:'ui',namespace:'fx' }))
        b.onLoad({filter:/.*/,namespace:'fx'}, ({path}) => ({
          contents: path === 'core' ? 'export const Button=1' : 'export const Input=1'
        }))
      }}]
    })
    await build({stdin:{contents:"import { Other } from '@dovo/studio-ui'; Other()"}})
  `
  expect(checkFixture(script, file)).toEqual(['stdin imports missing Button from @dovo/studio-ui'])
  expect(checkFixture(script.replace('const Input', 'const Button'), file)).toEqual([])
})

it('checks the module type when the output was saved in a variable', () => {
  const script = `const guest = (await build({format:'esm'})).outputFiles[0].text
    await page.addScriptTag({ content:guest })`
  expect(checkFixture(script, file)).toEqual(['guest needs type="module"'])
  expect(checkFixture(script.replace('content:', "type:'module',content:"), file)).toEqual([])
})

it('checks imports made by a reachable fixture module', () => {
  const script = `const mocks = {
    '@dovo/studio-core': "export { decode } from '@dovo/protocol'",
    '@dovo/protocol': "export const encode=()=>{}"
  }
  await build({stdin:{contents:"import { decode } from '@dovo/studio-core';decode()"}})`
  expect(checkFixture(script, file)).toEqual([
    'stub @dovo/studio-core imports missing decode from @dovo/protocol',
  ])
  expect(checkFixture(script.replace('const encode', 'const decode'), file)).toEqual([])
})

it('rejects a classic external script tag for the module entry', () => {
  const script = `const entry = await build({format:'esm'}); const html = '<script src="/app.mjs"></script>'`
  expect(checkFixture(script, file)).toEqual(['entry needs type="module"'])
  expect(checkFixture(script.replace('script src', 'script type="module" src'), file)).toEqual([])
})
