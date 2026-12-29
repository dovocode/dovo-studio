import { createRequire } from 'node:module'
import { describe, it } from 'vite-plus/test'
import plugin from './index.mjs'

const require = createRequire(import.meta.url)
const { RuleTester } = createRequire(require.resolve('vite-plus'))('oxlint/plugins-dev')
RuleTester.describe = describe
RuleTester.it = it
const tester = new RuleTester()
const fixtures = {
  'no-em-dash-copy': ['const title = "Ready \\u2014 send"', 'const title = "Ready. Send"'],
  'no-hermes-unsupported-apis': ['const copy = structuredClone(draft)', 'const copy = {...draft}'],
  'no-real-time-wait-in-tests': [
    'await page.waitForTimeout(500)',
    'await page.getByText("Saved").waitFor()',
  ],
  'no-wall-clock-in-tests': [
    'const started = Date.now()',
    'vi.useFakeTimers(); vi.setSystemTime(0); const started = Date.now()',
  ],
  'no-unbounded-retry': [
    'Effect.retry(request, {times: Infinity})',
    'Effect.retry(request, {times: 3})',
  ],
  'no-raw-mcp-registration': [
    'server.registerTool("open",{},handler)',
    'registerStudioTools(server)',
  ],
  'require-error-cause': [
    'try {save()} catch (error) {throw new Error("Save failed")}',
    'try {save()} catch (cause) {throw new Error("Save failed",{cause})}',
  ],
  'no-native-title-tooltip': [
    'const x = <button title="Open" />',
    'const x = <Tooltip title="Open"><button aria-label="Open"/></Tooltip>',
  ],
}
for (const [name, rule] of Object.entries(plugin.rules)) {
  const [invalid, valid] = fixtures[name]
  const filename = 'apps/mobile/src/settings.test.tsx'
  tester.run(name, rule, {
    valid: [{ filename, code: valid }],
    invalid: [{ filename, code: invalid, errors: [{ messageId: 'violation' }] }],
  })
}

tester.run('no-wall-clock-in-tests', plugin.rules['no-wall-clock-in-tests'], {
  valid: [{ filename: 'src/store.ts', code: 'const started = Date.now()' }],
  invalid: [
    {
      filename: 'src/store.test.ts',
      code: 'it("fixed",()=>{vi.useFakeTimers();Date.now()});it("real",()=>new Date())',
      errors: [{ messageId: 'violation' }],
    },
  ],
})
tester.run('no-unbounded-retry', plugin.rules['no-unbounded-retry'], {
  valid: [
    'if (manual) pool.live?.retry()',
    'Effect.retry(load, {schedule: Schedule.exponential(10), times: 3})',
    'Effect.retry(Schedule.recurs(4))',
  ],
  invalid: [
    'Effect.retry(load, Schedule.spaced(1000))',
    'pRetry(load, {retries: Number.POSITIVE_INFINITY})',
  ].map((code) => ({ code, errors: [{ messageId: 'violation' }] })),
})
