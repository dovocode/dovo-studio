import assert from 'node:assert/strict'
import { chromium } from './browser/harness.mjs'
import { waitForMobileDraft } from './browser/mobile-draft-storage.mjs'
import { built } from './browser/mobile-conversation.mjs'
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await waitForMobileDraft(page)
  const input = page.getByRole('textbox', { name: 'Message' })
  await input.fill('Stage this')
  // Same-tick admission must reject a second request before React publishes busy.
  await page.evaluate(() => {
    window.actions.run(() => window.actions.submit('stage'))
    window.actions.run(() => window.actions.submit('stage'))
  })
  await page.waitForFunction(() => window.requests.length === 1)
  const first = await page.evaluate(() => window.requests[0])
  assert.equal(first.path, '/api/tasks/message')
  assert.equal(first.input.queueOnly, true)
  assert.equal(first.input.draftIdentity, undefined)
  assert.equal(await input.isEnabled(), true)
  assert.equal(await input.evaluate((element) => element === document.activeElement), true)
  assert.equal(await page.evaluate(() => !!window.keyboardDismissed), false)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy && window.actions.error === 'Send failed')
  assert.equal(await page.evaluate(() => window.actions.defaultSendMode), 'stage')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit()))
  await page.waitForFunction(() => window.requests.length === 2)
  const retry = await page.evaluate(() => window.requests[1])
  assert.equal(retry.input.messageId, first.input.messageId)
  assert.equal(retry.input.queueOnly, true)
  // A newer draft must survive completion of the previous request.
  await input.fill('Next draft while sending')
  await page.evaluate(() => {
    window.fail = false
    window.finish()
  })
  await page.waitForFunction(() => !window.actions.busy)
  assert.equal(await input.inputValue(), 'Next draft while sending')
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      queuePaused: true,
      queue: [
        {
          id: 'staged',
          role: 'user',
          text: 'Stage this',
          createdAt: new Date().toISOString(),
        },
      ],
    })),
  )
  await page.waitForFunction(() => window.actions.defaultSendMode === 'direct')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit()))
  await page.waitForFunction(() => window.requests.length === 3)
  assert.equal(await page.evaluate(() => window.requests[2].input.sendNow), true)
  assert.equal(await page.evaluate(() => window.requests[2].input.queueOnly), undefined)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await page.evaluate(() => {
    window.draftIdentitySupported = true
  })
  await input.fill('Queue behind paused item')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit('queue')))
  await page.waitForFunction(() => window.requests.length === 4)
  // Queuing on a paused queue stages cleanly with queueOnly=true instead of silently resuming held items.
  assert.equal(await page.evaluate(() => window.requests[3].input.queueOnly), true)
  assert.match(await page.evaluate(() => window.requests[3].input.draftIdentity), /^[a-f0-9]{64}$/)
  assert.equal(await page.evaluate(() => window.requests[3].input.preserveQueuePause), undefined)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      queuePaused: false,
      queue: task.queue.map((message, index) => ({ ...message, paused: index === 0 })),
    })),
  )
  await page.waitForFunction(
    () => !window.task.queuePaused && window.actions.defaultSendMode === 'direct',
  )
  await input.fill('Behind paused first prompt')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit()))
  await page.waitForFunction(() => window.requests.length === 5)
  assert.equal(await page.evaluate(() => window.requests[4].input.sendNow), true)
  assert.equal(await page.evaluate(() => window.requests[4].input.queueOnly), undefined)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await input.fill('Unsupported stage')
  await page.evaluate(() => {
    window.stagingSupported = false
    window.setTask((task) => ({ ...task }))
  })
  await page.waitForFunction(() => !window.actions.stageSupported)
  await page.evaluate(() => void window.actions.run(() => window.actions.submit('stage')))
  await page.waitForFunction(() => window.actions.error.includes('stage queued messages'))
  assert.equal(await page.evaluate(() => window.requests.length), 5)
  await page.evaluate(() => {
    window.stagingSupported = true
    window.setTask((task) => ({
      ...task,
      status: 'review',
      activeRunId: undefined,
      queue: [],
      queuePaused: false,
    }))
  })
  await page.waitForFunction(() => window.actions.stageSupported)
  await input.fill('Gap prompt A')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit('stage')))
  await page.waitForFunction(() => window.requests.length === 6)
  const gapA = await page.evaluate(() => window.requests[5].input.messageId)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  assert.equal(await input.inputValue(), '')
  assert.equal(
    await page.evaluate(() => !!window.task.queue?.length || !!window.task.queuePaused),
    false,
  )
  await input.fill('Gap prompt B')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit()))
  await page.waitForFunction(() => window.requests.length === 7)
  assert.equal(await page.evaluate(() => window.requests[6].input.queueOnly), true)
  const gapB = await page.evaluate(() => window.requests[6].input.messageId)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await page.evaluate(
    ({ gapA, gapB }) =>
      window.setTask((task) => ({
        ...task,
        queuePaused: true,
        queue: [
          { id: gapA, role: 'user', text: 'Gap prompt A' },
          { id: gapB, role: 'user', text: 'Gap prompt B' },
        ],
      })),
    { gapA, gapB },
  )
  await page.waitForFunction(() => window.actions.defaultSendMode === 'direct')
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      status: 'review',
      activeRunId: undefined,
      queuePaused: false,
    })),
  )
  await page.waitForFunction(() => window.actions.defaultSendMode === 'queue')
  // A remote start also clears staging intent when the queue snapshot skipped acceptance.
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, status: 'review', activeRunId: undefined, queue: [] })),
  )
  await input.fill('Gap prompt C')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit('stage')))
  await page.waitForFunction(() => window.requests.length === 8)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(
    () => !window.actions.busy && window.actions.defaultSendMode === 'stage',
  )
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, status: 'running', activeRunId: 'new-remote-run' })),
  )
  await page.waitForFunction(() => window.actions.defaultSendMode === 'queue')
  // Idle automatic additions must not inherit staging or require Run queue, even before snapshots.
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, status: 'review', activeRunId: undefined })),
  )
  await input.fill('Automatic prompt A')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit()))
  await page.waitForFunction(() => window.requests.length === 9)
  assert.equal(await page.evaluate(() => window.requests[8].input.queueOnly), undefined)
  assert.equal(await page.evaluate(() => window.requests[8].input.preserveQueuePause), true)
  await input.fill('Automatic prompt B')
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  assert.equal(await input.inputValue(), 'Automatic prompt B')
  assert.equal(await page.evaluate(() => window.actions.defaultSendMode), 'queue')
  await page.evaluate(() => void window.actions.run(() => window.actions.submit()))
  await page.waitForFunction(() => window.requests.length === 10)
  assert.deepEqual(
    await page.evaluate(() => window.requests.slice(8).map((request) => request.input.text)),
    ['Automatic prompt A', 'Automatic prompt B'],
  )
  assert.equal(await page.evaluate(() => window.requests[9].input.queueOnly), undefined)
  assert.equal(await page.evaluate(() => window.requests[9].input.preserveQueuePause), true)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await input.fill('Automatic retry')
  await page.evaluate(() => {
    window.fail = true
    void window.actions.run(() => window.actions.submit())
  })
  await page.waitForFunction(() => window.requests.length === 11)
  const automaticId = await page.evaluate(() => window.requests[10].input.messageId)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      queuePaused: true,
      queue: [{ id: 'other', role: 'user', text: 'Paused elsewhere' }],
    })),
  )
  assert.equal(await page.evaluate(() => window.actions.defaultSendMode), 'queue')
  await page.evaluate(() => {
    window.fail = false
    void window.actions.run(() => window.actions.submit())
  })
  await page.waitForFunction(() => window.requests.length === 12)
  const automaticRetry = await page.evaluate(() => window.requests[11].input)
  assert.equal(automaticRetry.messageId, automaticId)
  assert.equal(automaticRetry.preserveQueuePause, true)
  assert.equal(automaticRetry.queueOnly, undefined)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  // Send now bypasses a paused head and retains its request identity after a failed transport.
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      status: 'review',
      queuePaused: true,
      queue: [{ id: 'held', role: 'user', text: 'Wait', paused: true }],
    })),
  )
  await input.fill('Send only this now')
  const directIndex = await page.evaluate(() => window.requests.length)
  await page.evaluate(() => {
    window.fail = true
    void window.actions.run(() => window.actions.submit('direct'))
  })
  await page.waitForFunction((index) => window.requests.length === index + 1, directIndex)
  const direct = await page.evaluate((index) => window.requests[index].input, directIndex)
  assert.equal(direct.sendNow, true)
  assert.equal(direct.queueOnly, undefined)
  assert.equal(direct.preserveQueuePause, undefined)
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await page.evaluate(() => {
    window.fail = false
    void window.actions.run(() => window.actions.submit('direct'))
  })
  await page.waitForFunction((index) => window.requests.length === index + 2, directIndex)
  assert.equal(
    await page.evaluate((index) => window.requests[index + 1].input.messageId, directIndex),
    direct.messageId,
  )
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  assert.equal(await page.evaluate(() => window.task.queuePaused), true)
  assert.deepEqual(await page.evaluate(() => window.task.queue.map((message) => message.id)), [
    'held',
  ])
  await input.fill('Old runtime must not receive a direct send')
  await page.evaluate(() => {
    window.directSupported = false
    window.setTask((task) => ({ ...task }))
  })
  await page.evaluate(() => void window.actions.run(() => window.actions.submit('direct')))
  await page.waitForFunction(() => window.actions.error.includes('send without resuming'))
  assert.equal(await page.evaluate(() => window.requests.length), directIndex + 2)
  for (const bot of [true, false]) {
    await page.evaluate((bot) => {
      window.directSupported = true
      window.firstSetupSupported = true
      window.fail = false
      window.setTask((task) => ({
        ...task,
        id: bot ? 'bot-first-send' : 'ordinary-first-send',
        title: bot ? 'Stable Bot name' : 'Ordinary name',
        status: 'draft',
        messages: [],
        turns: [],
        queue: [],
        queuePaused: false,
        autoProject: false,
        draftTurnSettings: bot ? { model: 'stale-hidden-model', reasoning: 'high' } : undefined,
        draftPlan: bot,
        bot: bot
          ? {
              role: 'Reviewer',
              responsibilities: 'Review',
              state: 'active',
              revision: '11111111-1111-4111-8111-111111111111',
              createdAt: '2026-11-12T00:00:00Z',
              updatedAt: '2026-11-12T00:00:00Z',
            }
          : undefined,
      }))
    }, bot)
    await input.fill(bot ? 'Bot first prompt' : 'Ordinary first prompt')
    const before = await page.evaluate(() => window.requests.length)
    await page.evaluate(() => void window.actions.run(() => window.actions.submit('direct')))
    await page.waitForFunction((index) => window.requests.length > index, before)
    const request = await page.evaluate(() => window.requests.at(-1))
    assert.equal(request.path, '/api/tasks/message')
    if (bot) {
      assert.equal(request.input.initialTitle, undefined)
      assert.equal(request.input.selectProject, undefined)
      assert.equal(request.input.turnSettings, undefined)
      assert.equal(request.input.plan, undefined)
    } else
      assert.deepEqual(request.input.initialTitle, {
        before: 'Ordinary name',
        after: 'Ordinary first prompt',
      })
    await page.evaluate(() => window.finish())
    await page.waitForFunction(() => !window.actions.busy)
    if (bot) assert.equal(await page.evaluate(() => window.task.title), 'Stable Bot name')
  }
  // The native input reflects the visible draft, including pending-send suppression.
  // Preparation must validate its text before publishing a pending message clears it.
  await page.evaluate(() => {
    window.setTask((task) => ({
      ...task,
      draftAttachments: [{ id: 'file', name: 'note.txt', mime: 'text/plain', size: 3 }],
    }))
    window.holdPreparation = true
  })
  await input.fill('Send with attachment')
  const attachmentIndex = await page.evaluate(() => window.requests.length)
  const prepareSend = () =>
    page.evaluate(() => {
      window.releasePreparation = null
      window.actions.composerInput.current = { readText: async () => window.actions.draft.text }
      void window.actions.run(() => window.actions.submit())
    })
  await prepareSend()
  await page.waitForFunction(() => !!window.releasePreparation)
  assert.equal(await input.inputValue(), 'Send with attachment')
  await page.evaluate(() => window.releasePreparation())
  await page.waitForFunction((index) => window.requests.length === index + 1, attachmentIndex)
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1).input.attachmentIds), ['file'])
  assert.equal(await page.evaluate(() => window.requests.at(-1).input.text), 'Send with attachment')
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.actions.busy)
  await input.fill('Original attachment draft')
  await prepareSend()
  await page.waitForFunction(() => !!window.releasePreparation)
  await input.fill('Newer attachment draft')
  await page.evaluate(() => window.releasePreparation())
  await page.waitForFunction(() => !window.actions.busy)
  assert.match(await page.evaluate(() => window.actions.error), /draft changed while preparing/)
  assert.equal(await page.evaluate(() => window.requests.length), attachmentIndex + 1)
  assert.equal(await input.inputValue(), 'Newer attachment draft')
  assert.deepEqual(errors, [])
  console.log(
    'Mobile queue staging: capability gate, atomic queue-only payload, synchronous admission, retry identity, editable focused input, newer draft preservation, paused default and explicit Send passed.',
  )
} finally {
  await browser.close()
}
