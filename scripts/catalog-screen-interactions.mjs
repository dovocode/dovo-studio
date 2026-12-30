import assert from 'node:assert/strict'

/** Lazy screen controllers must finish mounting before transition and accessibility checks. */
export async function waitForCatalogScreen(page, storyId) {
  if (!storyId.startsWith('dovo-screens-desktop') || storyId.endsWith('--workspace-loading')) return
  await page.locator('#storybook-root').waitFor()
  await page.waitForFunction(() => {
    const root = document.querySelector('#storybook-root')
    return (
      root?.children.length && !/Loading extension…|Opening workspace…/.test(root.textContent ?? '')
    )
  })
  const content = {
    'dovo-screens-desktop-detail-and-overlays--selected-issue':
      'Please compare the narrow layout as well.',
    'dovo-screens-desktop-detail-and-overlays--selected-issue-page':
      'Please compare the narrow layout as well.',
    'dovo-screens-desktop-detail-and-overlays--selected-pipeline-page':
      'The narrow sidebar exceeds its container.',
  }[storyId]
  if (content) await page.getByText(content, { exact: false }).first().waitFor()
}

/** Exercise real screen compositions against synthetic, disconnected catalog providers. */
export async function checkScreenInteractions(page, origin) {
  const requests = []
  const errors = []
  const captureRequest = (request) => {
    const url = new URL(request.url())
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      (url.origin !== new URL(origin).origin || url.pathname.startsWith('/api/'))
    )
      requests.push(`${request.method()} ${url.origin}${url.pathname}`)
  }
  const captureError = (error) => errors.push(error.message)
  page.on('request', captureRequest)
  page.on('pageerror', captureError)
  const open = async (id) => {
    await page.goto(`${origin}/iframe.html?id=${id}&viewMode=story&globals=theme:dark`)
    await page.locator('#storybook-root').waitFor()
    await waitForCatalogScreen(page, id)
  }
  const visible = async (text) => {
    await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible' })
  }
  let checks = 0
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await open('dovo-screens-desktop--tasks')
    const navigation = page.getByRole('navigation', { name: 'Main navigation' })
    const selected = navigation.locator('button[aria-current="page"]')
    await selected.waitFor()
    assert.equal(await selected.getAttribute('aria-expanded'), 'true')
    await selected.click()
    assert.equal(await selected.getAttribute('aria-expanded'), 'false')
    await selected.click()
    assert.equal(await selected.getAttribute('aria-expanded'), 'true')
    await navigation.getByRole('button', { name: 'Issues', exact: true }).click()
    await page.getByRole('main', { name: 'Issues page' }).waitFor()
    await visible('Unify sidebar selection and page headers')
    await navigation.getByRole('button', { name: 'Pull requests', exact: true }).click()
    await page.getByRole('main', { name: 'Pull requests page' }).waitFor()
    await visible('Keep Dovo navigation consistent')
    checks += 3
    await open('dovo-screens-desktop--pipelines')
    await visible('Verify consistent UI components')
    checks++

    for (const [id, content] of [
      ['selected-pull-page', 'Requested reviewers'],
      ['selected-issue-page', 'Please compare the narrow layout as well.'],
      ['selected-pipeline-page', 'The narrow sidebar exceeds its container.'],
    ]) {
      await open(`dovo-screens-desktop-detail-and-overlays--${id}`)
      await visible(content)
      if (id === 'selected-issue-page') {
        const completed = page.getByRole('checkbox', { name: 'Define tokens', exact: true })
        const pending = page.getByRole('checkbox', {
          name: 'Review screen compositions',
          exact: true,
        })
        assert.equal(await completed.isChecked(), true)
        assert.equal(await pending.isChecked(), false)
        assert.equal(await completed.isDisabled(), true)
        assert.equal(await pending.isDisabled(), true)
      }
      checks++
    }

    await open('dovo-screens-desktop--jira')
    const jiraFilters = page.getByRole('button', { name: 'Filters', exact: true })
    await jiraFilters.waitFor()
    assert.equal(await jiraFilters.isDisabled(), true, 'Unconfigured Jira cannot filter a source')
    await page.getByRole('button', { name: 'Connect Jira', exact: true }).waitFor()
    // Configured-source filters and chips are exercised by check-jira-views-browser.mjs.
    await open('dovo-screens-desktop--usage')
    const usageChart = page.getByRole('region', { name: 'Daily usage', exact: true })
    await usageChart.getByRole('status').filter({ hasText: 'No usage in this period.' }).waitFor()
    assert.equal(await usageChart.getByRole('img').count(), 0, 'Empty usage has no chart bars')
    await open('dovo-screens-desktop--appearance')
    const terminalPreview = page.getByRole('region', { name: 'Terminal font preview' })
    await terminalPreview.focus()
    assert.equal(await terminalPreview.evaluate((node) => node === document.activeElement), true)
    await open('dovo-screens-desktop--shortcuts')
    const shortcuts = page.getByRole('region', { name: 'Keyboard shortcuts settings' })
    await shortcuts.focus()
    await shortcuts.press('End')
    await page.waitForFunction(() => {
      const region = document.querySelector('[aria-label="Keyboard shortcuts settings"]')
      return region && region.scrollTop > 0
    })
    checks += 4

    await open('dovo-screens-desktop--runtime')
    assert.equal(await page.getByRole('button', { name: 'Check updates', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Computer updates', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Computer updates', exact: true })
      .getByRole('button', { name: 'Check updates', exact: true })
      .waitFor()
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[role="button"],button')].some(
        (node) =>
          node.textContent === 'Check updates' && node.getAttribute('aria-disabled') !== 'true',
      ),
    )
    checks++
    await page.setViewportSize({ width: 390, height: 900 })
    await open('dovo-screens-mobile--full-composer')
    await visible('Full native composer')
    const input = page.getByRole('textbox').first()
    await input.waitFor()
    await input.fill('Compare the mobile sidebar and preserve this local draft.')
    await input.blur()
    assert.equal(
      await input.inputValue(),
      'Compare the mobile sidebar and preserve this local draft.',
      'The complete mobile composer must retain an editable local draft while disconnected',
    )
    const send = page.getByRole('button', { name: 'Send when online', exact: true })
    assert.equal(await send.isEnabled(), true, 'Offline composer must allow a local send attempt')
    await send.click()
    const deliveryError = page.getByRole('alert')
    await deliveryError.waitFor()
    assert.match(await deliveryError.innerText(), /Runtime requests is disabled/)
    assert.equal(
      await input.inputValue(),
      'Compare the mobile sidebar and preserve this local draft.',
      'The catalog rejects delivery through its synthetic runtime and must retain the draft',
    )
    await input.fill('')
    checks++

    await open('dovo-screens-mobile--automations')
    const attention = page.getByRole('button', { name: 'Needs attention', exact: true })
    assert.equal(await attention.getAttribute('aria-pressed'), 'false')
    await attention.press('Space')
    assert.equal(await attention.getAttribute('aria-pressed'), 'true')
    await attention.press('Space')
    assert.equal(await attention.getAttribute('aria-pressed'), 'false')
    checks++

    assert.deepEqual(errors, [], 'Screen compositions must not throw browser errors')
    assert.deepEqual(requests, [], 'Catalog screen interactions must not contact live services')
    return checks
  } finally {
    page.off('request', captureRequest)
    page.off('pageerror', captureError)
  }
}
