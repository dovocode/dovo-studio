import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from './browser/harness.mjs'
import { built } from './browser/mobile-conversation.mjs'
import { waitForMobileDraft } from './browser/mobile-draft-storage.mjs'
import { startRuntime } from '../packages/runtime/dist/index.js'
import { defaultTaskHarness, SCRATCH_PROJECT_ID } from '../packages/protocol/dist/index.js'

const ownerToken = randomUUID()
const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
const { store } = runtime.services
const id = 'settled'
const task = () => store.taskSummary(id)
const edit = (after) =>
  store.patch({ collection: 'tasks', id, changes: { draft: { before: task().draft, after } } })
const requests = []
async function within(promise) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Draft sync request timed out')), 5000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
const complete = Promise.withResolvers()
let hold,
  loseReply = false
let raceOnSend = false
async function post(path, input, defer) {
  requests.push({ path, input, defer })
  if (raceOnSend && path === '/api/tasks/message') {
    raceOnSend = false
    await post(path, { id, messageId: randomUUID(), text: input.text, queueOnly: true })
  }
  const response = await fetch('http://127.0.0.1:' + runtime.port + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  const value = await response.json()
  if (response.status === 409 && value.mutationRejected) return value
  assert.equal(response.status, 200, JSON.stringify(value))
  if (hold) {
    const gate = hold
    hold = undefined
    gate.started.resolve()
    await within(gate.release.promise)
  }
  if (loseReply && input.write) {
    loseReply = false
    throw new Error('Dropped reply after commit')
  }
  if (input.write?.text === 'complete') complete.resolve()
  return value
}
function delayNextReply() {
  hold = { started: Promise.withResolvers(), release: Promise.withResolvers() }
  return hold
}
let browser
try {
  store.update((w) => ({
    ...w,
    tasks: [
      {
        id,
        repositoryId: SCRATCH_PROJECT_ID,
        title: 'Draft sync fixture',
        agentId: '',
        harness: defaultTaskHarness('codex'),
        execution: 'main',
        status: 'draft',
        createdAt: new Date().toISOString(),
        messages: [],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.exposeFunction('post', post)
  await page.evaluate(() => {
    window.mode = 'stage'
    window.draftIdentitySupported = true
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await waitForMobileDraft(page)
  const refresh = (flags = {}) =>
    page.evaluate(
      ({ draft, flags, queue, draftConsumption }) => {
        Object.assign(window, flags)
        window.setTask((t) => ({ ...t, draft, queue, draftConsumption }))
      },
      {
        draft: task().draft,
        queue: task().queue,
        draftConsumption: task().draftConsumption,
        flags,
      },
    )
  const button = (name) => page.getByRole('button', { name, exact: true })
  const start = button('Sync draft text')
  const stop = button('Stop draft sync')
  const input = page.getByRole('textbox', { name: 'Message' })
  const synced = () => page.getByText('Draft sync is on', { exact: true }).waitFor()
  const confirm = () => page.evaluate(() => window.consent.buttons[1].onPress())
  const writes = () => requests.filter((r) => r.input.write).map((r) => r.input.write.text)
  await input.fill('first')
  assert.equal(await start.count(), 0)
  await refresh({ supported: true })
  await start.click()
  assert.match(await page.evaluate(() => window.consent.message), /Share unsent text/)
  assert.equal(requests.length, 0)
  await refresh({ owner: 'second' })
  await page.waitForFunction(
    () =>
      window.actions.draft.key === 'dovo.draft.second.settled' && window.actions.draftSync.canStart,
  )
  await confirm()
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))
  assert.equal(await stop.count(), 0)
  assert.equal(await input.inputValue(), '')
  await refresh({ owner: 'computer' })
  await page.waitForFunction(
    () => window.actions.draft.ready && window.actions.draft.text === 'first',
  )
  await start.click()
  await confirm()
  await synced()
  assert.deepEqual(writes(), ['first'])
  assert.equal(task().draft, 'first')

  edit('from computer')
  await refresh()
  await page.waitForFunction(() => window.actions.draft.text === 'from computer')
  await input.fill('part')
  await input.fill('complete')
  await within(complete.promise)
  await synced()
  assert.deepEqual(writes(), ['first', 'complete'])

  await refresh({ online: false })
  await page.getByText(/Offline. Draft sync/).waitFor()
  await input.fill('phone offline')
  edit('computer offline')
  await refresh({ online: true })
  await page.getByText('computer offline', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), 'phone offline')
  await button('Use computer text').click()
  await synced()
  assert.equal(await input.inputValue(), 'computer offline')

  const race = delayNextReply()
  edit('racing edit')
  await refresh()
  await within(race.started.promise)
  await input.fill('keep this')
  race.release.resolve()
  await button('Keep phone text').click()
  await synced()
  assert.equal(task().draft, 'keep this')
  loseReply = true
  await input.fill('saved despite lost reply')
  await button('Retry').waitFor()
  assert.equal(task().draft, 'saved despite lost reply')
  await button('Retry').click()
  await synced()
  assert.equal(await input.inputValue(), task().draft)

  const sentOnComputer = task().draft
  await post('/api/tasks/message', {
    id,
    messageId: randomUUID(),
    text: sentOnComputer,
    queueOnly: true,
  })
  assert.equal(task().draft, '')
  await button('Send').click()
  await button('Use computer text').waitFor()
  assert.deepEqual(
    task().queue.map((item) => item.text),
    [sentOnComputer],
  )
  await button('Keep phone text').click()
  await synced()
  await refresh({ versioned: true, firstSetupSupported: true })
  await input.fill('simultaneous send')
  raceOnSend = true
  await button('Send').click()
  await button('Keep phone text').waitFor()
  const send = requests.find((r) => r.path === '/api/tasks/message' && r.input.draftSyncVersion)
  assert.equal(send?.defer, false)
  assert.equal(await input.inputValue(), 'simultaneous send')
  assert.deepEqual(
    task().queue.map((item) => item.text),
    [sentOnComputer, 'simultaneous send'],
  )
  await button('Use computer text').click()
  await synced()
  assert.equal(await input.inputValue(), '')
  await input.fill('send immediately')
  await button('Send').click()
  await start.waitFor()
  await page.waitForFunction(() => !window.actions.busy && !window.actions.draft.text)
  assert.deepEqual(
    task().queue.map((item) => item.text),
    [sentOnComputer, 'simultaneous send', 'send immediately'],
  )
  assert.equal(task().draft, '')
  const count = requests.length
  await refresh()
  await page.waitForFunction(() => window.actions.draftSync.canStart)
  await input.fill('private')
  await start.click()
  await confirm()
  await button('Keep phone text').waitFor()
  assert.equal(requests.length, count + 1)
  await stop.click()
  assert.equal(await input.inputValue(), 'private')
  assert.equal(task().draft, '')
  const late = delayNextReply()
  await start.click()
  await confirm()
  await within(late.started.promise)
  await refresh({ visible: false })
  await stop.waitFor({ state: 'detached' })
  late.release.resolve()
  await refresh({ visible: true })
  await start.waitFor()
  assert.equal(await input.inputValue(), 'private')
  assert.equal(task().draft, '')
  assert.deepEqual(errors, [])
  console.log(
    'Mobile draft sync passed consent, owner change, reconnect, conflicting edits, lost replies, stop, navigation and queue-only Send with a local runtime.',
  )
} finally {
  await browser?.close()
  await runtime.close()
}
