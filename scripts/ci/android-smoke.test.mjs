import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runAndroidSmoke, waitForAndroidDevice } from './android-smoke.mjs'

const offline = 'Command failed (host:transport:emulator-5554): device offline'
const launch = { launchAppCommand: { appId: 'com.dovo.studio', clearState: true } }
const driverLost =
  "maestro.android.DeviceServerDiedException: Device server died during 'viewHierarchy' on emulator-5554: StatusRuntimeException: UNAVAILABLE: End of stream or IOException"
const driverLostShort =
  "maestro.android.DeviceServerDiedException: Device server died during 'deviceInfo' on emulator-5554 (1327ms since last byte, connection age 7474ms): StatusRuntimeException: UNAVAILABLE"

async function interruptedSetup(directory, commands, log) {
  const capture = join(directory, '.maestro', 'tests', 'capture')
  const flow = join(capture, 'android-recovery')
  await mkdir(flow, { recursive: true })
  await writeFile(join(capture, 'maestro.log'), log)
  const entries = commands.length
    ? [
        { command: launch, metadata: { status: 'COMPLETED' } },
        ...commands.map((command, index) => ({
          command,
          metadata: { status: index === commands.length - 1 ? 'RUNNING' : 'COMPLETED' },
        })),
      ]
    : [{ command: launch, metadata: { status: 'RUNNING' } }]
  await writeFile(join(flow, 'commands.json'), JSON.stringify(entries))
}

async function report(directory, command, message) {
  const flow = join(directory, '.maestro', 'tests', 'capture', 'android-recovery')
  await mkdir(flow, { recursive: true })
  await writeFile(
    join(flow, 'commands.json'),
    JSON.stringify([
      { command: { applyConfigurationCommand: {} }, metadata: { status: 'COMPLETED' } },
      { command, metadata: { status: 'FAILED', error: { message } } },
    ]),
  )
}

async function fixture(context) {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-android-smoke-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

void test('restarts Maestro after ADB reports device offline during the clean launch', async (context) => {
  const diagnostics = await fixture(context)
  const attempts = []
  const events = []
  const result = await runAndroidSmoke(
    diagnostics,
    async (directory) => {
      attempts.push(directory)
      events.push('launch')
      if (attempts.length === 2) return 0
      await report(directory, launch, offline)
      return 1
    },
    async () => events.push('reconnect'),
  )
  assert.equal(result, 0)
  assert.deepEqual(events, ['launch', 'reconnect', 'launch'])
  assert.notEqual(attempts[0], attempts[1])
})

void test('returns a later assertion failure and never retries it', async (context) => {
  const diagnostics = await fixture(context)
  const result = await runAndroidSmoke(
    diagnostics,
    async (directory) => {
      await report(directory, { assertConditionCommand: {} }, offline)
      return 1
    },
    async () => assert.fail('the flow already passed launch'),
  )
  assert.equal(result, 1)
})

void test('restarts a lost Maestro driver only before tapping Connect', async (context) => {
  const diagnostics = await fixture(context)
  const tap = (idRegex) => ({ tapOnElement: { selector: { idRegex } } })
  const name = tap('This phone’s name')
  const erase = { eraseTextCommand: {} }
  for (const [commands, log, expectedRuns] of [
    [[], driverLostShort, 3],
    [[name, erase], driverLost, 3],
    [[name], driverLostShort, 3],
    [[name, erase], 'Timed out waiting for keyboard', 1],
    [[tap('Connect')], driverLost, 1],
    [[tap('Connect'), tap('Message'), erase], driverLost, 1],
  ]) {
    let runs = 0
    let reconnects = 0
    const result = await runAndroidSmoke(
      diagnostics,
      async (directory) => {
        runs++
        await interruptedSetup(directory, commands, log)
        return 1
      },
      async () => reconnects++,
    )
    assert.equal(result, 1)
    assert.equal(runs, expectedRuns)
    assert.equal(reconnects, expectedRuns - 1)
  }
})

void test('recovers on a third attempt when ADB drops twice during clean launch', async (context) => {
  const diagnostics = await fixture(context)
  const attempts = []
  const events = []
  const result = await runAndroidSmoke(
    diagnostics,
    async (directory) => {
      attempts.push(directory)
      events.push('launch')
      if (attempts.length === 3) return 0
      await report(directory, launch, offline)
      return 1
    },
    async () => events.push('reconnect'),
  )
  assert.equal(result, 0)
  assert.deepEqual(events, ['launch', 'reconnect', 'launch', 'reconnect', 'launch'])
  assert.equal(new Set(attempts).size, 3)
})

void test('reports failure after exhausting bounded clean-launch retries', async (context) => {
  const diagnostics = await fixture(context)
  let attempts = 0
  let retries = 0
  const result = await runAndroidSmoke(
    diagnostics,
    async (directory) => {
      attempts++
      await report(directory, launch, offline)
      return 1
    },
    async () => retries++,
  )
  assert.equal(result, 1)
  assert.equal(attempts, 3)
  assert.equal(retries, 2)
})

void test('waits for ADB boot and stable package manager readiness before retrying', async () => {
  let clock = 0
  const delays = []
  const calls = []
  let bootChecks = 0
  let pathChecks = 0
  await waitForAndroidDevice(
    async (args) => {
      const command = args.join(' ')
      calls.push(command)
      if (command === 'wait-for-device') return ''
      if (command === 'shell getprop sys.boot_completed') {
        bootChecks++
        return bootChecks === 1 ? '0\n' : '1\n'
      }
      if (command === 'shell pm path com.dovo.studio') {
        pathChecks++
        if (pathChecks === 1) throw new Error('adb: device offline')
        return 'package:/data/app/com.dovo.studio/base.apk\n'
      }
      throw new Error(`Unexpected ADB command: ${command}`)
    },
    {
      timeoutMs: 15000,
      settleMs: 2000,
      pollMs: 1000,
      now: () => clock,
      delay: async (ms) => {
        delays.push(ms)
        clock += ms
      },
    },
  )
  assert.deepEqual(delays, [1000, 1000, 2000])
  assert.equal(calls.filter((command) => command === 'shell pm path com.dovo.studio').length, 3)
})

void test('fails waitForAndroidDevice with the last ADB error when the deadline expires', async () => {
  let clock = 0
  await assert.rejects(
    () =>
      waitForAndroidDevice(
        async () => {
          throw new Error('adb: device offline')
        },
        {
          timeoutMs: 2500,
          settleMs: 1000,
          pollMs: 1000,
          now: () => clock,
          delay: async (ms) => {
            clock += ms
          },
        },
      ),
    /device offline/,
  )
})
