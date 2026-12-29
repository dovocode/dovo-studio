import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const { parse } = createRequire(new URL('../../packages/runtime/package.json', import.meta.url))(
  'yaml',
)
const jobs = (name) =>
  parse(readFileSync(new URL('../../.github/workflows/' + name + '.yml', import.meta.url), 'utf8'))
    .jobs

await test('the hosted Mac release checks the selected Xcode before compiling the icon', () => {
  const mac = jobs('release-desktop').mac
  assert.equal(mac['runs-on'], 'xcode-27')
  const selected = mac.steps.findIndex((step) => step.run?.includes('xcode-select'))
  const icon = mac.steps.findIndex((step) => step.run?.includes('mac-icon-toolchain.mjs'))
  assert.ok(selected >= 0 && selected < icon)
  assert.match(mac.steps[selected].run, /xcodebuild -version/)
})

await test('mobile iOS workflows target the xcode-27 runner', () => {
  assert.equal(jobs('check-mobile')['mobile-native']['runs-on'], 'xcode-27')
  const selectPlatforms = jobs('release-mobile').prepare.steps.find(
    (step) => step.id === 'platforms',
  )
  assert.match(selectPlatforms.run, /platform:"ios",runner:"xcode-27"/)
})

await test('both native caches restore between pod install and simulator build and stay within the same native inputs', () => {
  const { steps } = jobs('check-mobile')['mobile-native']
  const prepare = steps.findIndex((step) => step.run?.includes('--prepare-only'))
  const native = steps.findIndex((step) => step.id === 'native')
  const build = steps.findIndex((step) => step.run?.includes('--prepared'))
  assert.ok(prepare >= 0 && prepare < native && native < build)
  for (const input of [
    'runner.arch',
    'xcodebuild -version',
    '--show-sdk-build-version',
    'Podfile.lock',
    'app.config',
    'modules/**',
    'pnpm-lock.yaml',
  ])
    assert.ok(steps[native].run.includes(input), input)
  const caches = steps
    .slice(native + 1, build)
    .filter((step) => step.uses?.startsWith('actions/cache@'))
    .map((step) => step.with)
  assert.equal(caches.length, 2)
  const prefixes = caches.map((cache) => cache['restore-keys'].trim())
  assert.equal(new Set(prefixes).size, 2)
  for (const [index, cache] of caches.entries()) {
    assert.ok(cache.path.includes('work/mobile-smoke-build/'))
    assert.ok(prefixes[index].startsWith('${{ steps.native.outputs.prefix }}-'))
    assert.ok(cache.key.startsWith(prefixes[index] + '${{ hashFiles('))
  }
})
