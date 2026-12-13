import { expect, it } from 'vite-plus/test'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fixture } from '../testing/fixture.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isolateRegression, regressionIsolationEnabled } from './isolate-regression.js'

it('excludes JavaScript and TypeScript test and declaration files from isolation candidates', async () => {
  const f = await fixture()
  try {
    const cwd = f.directory
    const git = async (...args: string[]) =>
      (await promisify(execFile)('git', args, { cwd })).stdout.trim()
    const files = [
      'price.test.ts',
      'rate.test.mts',
      'fee.test.cts',
      'price-test.ts',
      'rate_test.mts',
      'test-fee.cts',
      'test.ts',
      'test/helper.ts',
      'tests/helper.mts',
      '__tests__/helper.cts',
      'spec/helper.ts',
      'specs/helper.mts',
      'price.spec.ts',
      'types.d.ts',
      'types.d.mts',
      'types.d.cts',
      'legacy-test.js',
      'legacy_test.mjs',
      'test-legacy.cjs',
      'test.js',
    ]
    for (const rel of files) {
      const full = join(cwd, rel)
      await mkdir(dirname(full), { recursive: true })
      await writeFile(full, 'export const v = 1\n')
    }
    await git('add', ...files)
    const before = await git('write-tree')
    for (const rel of files) {
      await writeFile(join(cwd, rel), 'export const v = 2\n')
    }
    await git('add', ...files)
    const after = await git('write-tree')
    const result = await isolateRegression(cwd, before, after, AbortSignal.timeout(10000))
    expect(result).toBe('No changed JavaScript or TypeScript source files eligible for isolation.')
    expect(await git('write-tree')).toBe(after)
  } finally {
    await f.cleanup()
  }
})

it.runIf(regressionIsolationEnabled())(
  'checks a proposed revert twice offline without modifying the checkout or index',
  async () => {
    const f = await fixture()
    try {
      const cwd = f.directory
      const git = async (...args: string[]) =>
        (await promisify(execFile)('git', args, { cwd })).stdout.trim()
      const file = join(cwd, 'price.js')
      await writeFile(file, 'module.exports=42')
      await writeFile(
        join(cwd, 'price.test.js'),
        "require('node:test')('price',()=>require('node:assert').equal(require('./price'),42))",
      )
      await git('add', 'price.js', 'price.test.js')
      const before = await git('write-tree')
      await writeFile(file, 'module.exports=0')
      await git('add', 'price.js')
      const after = await git('write-tree')
      const result = await isolateRegression(cwd, before, after, AbortSignal.timeout(60000))
      expect(result).toContain('Restoring "price.js"')
      expect(result).toContain('passed all 1 tests twice')
      expect(await git('write-tree')).toBe(after)
      expect(await readFile(file, 'utf8')).toBe('module.exports=0')
      await writeFile(
        join(cwd, 'price.test.js'),
        "require('node:test')('price '+require('./price'),()=>require('node:assert').equal(require('./price'),42))",
      )
      await git('add', 'price.test.js')
      const renamed = await git('write-tree')
      expect(await isolateRegression(cwd, before, renamed, AbortSignal.timeout(60000))).toContain(
        'No tested single-file revert passed twice',
      )
      expect(await git('write-tree')).toBe(renamed)
    } finally {
      await f.cleanup()
    }
  },
  65000,
)

it.runIf(regressionIsolationEnabled())(
  'isolates dependency-free TypeScript (.ts, .mts, .cts) regressions offline, excludes test files, and rejects changed tests',
  async () => {
    const f = await fixture()
    try {
      const cwd = f.directory
      const git = async (...args: string[]) =>
        (await promisify(execFile)('git', args, { cwd })).stdout.trim()
      const goodPrice =
        'export interface Price { amount: number }\nexport function getPrice(tax: number): number {\n  const value: Price = { amount: 40 + tax }\n  return value.amount\n}\n'
      const brokenPrice =
        'export interface Price { amount: number }\nexport function getPrice(_tax: number): number {\n  const value: Price = { amount: 0 }\n  return value.amount\n}\n'
      const goodPriceTest =
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { getPrice, type Price } from './price.ts'\ntest('ts price', () => {\n  const expected: Price = { amount: 42 }\n  assert.equal(getPrice(2), expected.amount)\n})\n"
      const goodRate = 'export const scale = (n: number): number => n * 2\n'
      const brokenRate = 'export const scale = (n: number): number => n * 3\n'
      const harmlessRate = 'export const scale = (n: number): number => n + n\n'
      const goodRateTest =
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { scale } from './rate.mts'\ntest('mts rate', () => assert.equal(scale(21), 42))\n"
      const goodFee =
        'function fee(base: number): number { return base + 2 }\nmodule.exports = { fee }\n'
      const brokenFee =
        'function fee(base: number): number { return base + 9 }\nmodule.exports = { fee }\n'
      const goodFeeTest =
        "const test = require('node:test')\nconst assert = require('node:assert/strict')\nconst { fee } = require('./fee.cts')\ntest('cts fee', () => assert.equal(fee(40), 42))\n"

      const priceFile = join(cwd, 'price.ts')
      const priceTestFile = join(cwd, 'price.test.ts')
      const rateFile = join(cwd, 'rate.mts')
      const rateTestFile = join(cwd, 'rate.test.mts')
      const feeFile = join(cwd, 'fee.cts')
      const feeTestFile = join(cwd, 'fee.test.cts')

      await writeFile(priceFile, goodPrice)
      await writeFile(priceTestFile, goodPriceTest)
      await writeFile(rateFile, goodRate)
      await writeFile(rateTestFile, goodRateTest)
      await writeFile(feeFile, goodFee)
      await writeFile(feeTestFile, goodFeeTest)
      await git(
        'add',
        'price.ts',
        'price.test.ts',
        'rate.mts',
        'rate.test.mts',
        'fee.cts',
        'fee.test.cts',
      )
      const before = await git('write-tree')

      // .ts regression
      await writeFile(priceFile, brokenPrice)
      await git('add', 'price.ts')
      const afterTs = await git('write-tree')
      const tsResult = await isolateRegression(cwd, before, afterTs, AbortSignal.timeout(60000))
      expect(tsResult).toContain('Restoring "price.ts"')
      expect(tsResult).toContain('passed all 3 tests twice')
      expect(await git('write-tree')).toBe(afterTs)
      expect(await readFile(priceFile, 'utf8')).toBe(brokenPrice)

      // Reject changed test names on .ts
      await writeFile(
        priceTestFile,
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { getPrice } from './price.ts'\ntest('ts price ' + getPrice(2), () => assert.equal(getPrice(2), 42))\n",
      )
      await git('add', 'price.test.ts')
      const renamedTs = await git('write-tree')
      expect(await isolateRegression(cwd, before, renamedTs, AbortSignal.timeout(60000))).toContain(
        'No tested single-file revert passed twice',
      )
      expect(await git('write-tree')).toBe(renamedTs)

      // .mts regression
      await writeFile(priceFile, goodPrice)
      await writeFile(priceTestFile, goodPriceTest)
      await writeFile(rateFile, brokenRate)
      await git('add', 'price.ts', 'price.test.ts', 'rate.mts')
      const afterMts = await git('write-tree')
      const mtsResult = await isolateRegression(cwd, before, afterMts, AbortSignal.timeout(60000))
      expect(mtsResult).toContain('Restoring "rate.mts"')
      expect(mtsResult).toContain('passed all 3 tests twice')
      expect(await git('write-tree')).toBe(afterMts)
      expect(await readFile(rateFile, 'utf8')).toBe(brokenRate)

      // .cts regression
      await writeFile(rateFile, goodRate)
      await writeFile(feeFile, brokenFee)
      await git('add', 'rate.mts', 'fee.cts')
      const afterCts = await git('write-tree')
      const ctsResult = await isolateRegression(cwd, before, afterCts, AbortSignal.timeout(60000))
      expect(ctsResult).toContain('Restoring "fee.cts"')
      expect(ctsResult).toContain('passed all 3 tests twice')
      expect(await git('write-tree')).toBe(afterCts)
      expect(await readFile(feeFile, 'utf8')).toBe(brokenFee)

      // Never suggest reverting a modified *-test.ts file even when reverting it would make tests pass
      await writeFile(feeFile, goodFee)
      const extraTestFile = join(cwd, 'extra-test.ts')
      await writeFile(
        extraTestFile,
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { getPrice } from './price.ts'\ntest('extra ts price', () => assert.equal(getPrice(2), 42))\n",
      )
      await git('add', 'fee.cts', 'extra-test.ts')
      const beforeExtra = await git('write-tree')
      await writeFile(
        extraTestFile,
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { getPrice } from './price.ts'\ntest('extra ts price', () => assert.equal(getPrice(2), 99))\n",
      )
      await writeFile(rateFile, harmlessRate)
      await git('add', 'extra-test.ts', 'rate.mts')
      const afterExtra = await git('write-tree')
      const extraResult = await isolateRegression(
        cwd,
        beforeExtra,
        afterExtra,
        AbortSignal.timeout(60000),
      )
      expect(extraResult).toContain('No tested single-file revert passed twice')
      expect(extraResult).not.toContain('extra-test.ts')
      expect(await git('write-tree')).toBe(afterExtra)
    } finally {
      await f.cleanup()
    }
  },
  90000,
)
