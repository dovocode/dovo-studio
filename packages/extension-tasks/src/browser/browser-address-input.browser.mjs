import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from '../../../../scripts/browser/harness.mjs'

async function buildAddressFixture() {
  const bundle = await build({
    stdin: {
      contents: `
        import { useRef, useState } from 'react'
        import { createRoot } from 'react-dom/client'
        import { BrowserAddressInput } from './src/browser/browser-address-input'

        const PRIVATE_A = 'private-00000000-0000-4000-8000-000000000001'
        const PRIVATE_B = 'private-00000000-0000-4000-8000-000000000002'

        const tabs = [
          { id: 'tab-github', title: 'GitHub Dashboard', url: 'https://github.com/dovo/studio', profileId: 'default', kind: 'web', visitedAt: 100 },
          { id: 'tab-local', title: 'Local Dev App', url: 'http://localhost:3000/settings', profileId: 'default', kind: 'web', visitedAt: 200 },
          { id: 'tab-private-a', title: 'Private Alpha Notes', url: 'https://private-a.example.test/notes', profileId: PRIVATE_A, kind: 'web', visitedAt: 300 },
          { id: 'tab-private-b', title: 'Private Beta Secret', url: 'https://private-b.example.test/secret', profileId: PRIVATE_B, kind: 'web', visitedAt: 300 },
        ]
        const bookmarks = [
          { id: 'bm-react', title: 'React Hooks Reference', url: 'https://react.dev/reference/react/hooks', profileId: 'default', kind: 'web', visitedAt: 150 },
          { id: 'bm-docs', title: 'Dovo Architecture Docs', url: 'https://docs.dovo.test/architecture', profileId: 'default', kind: 'web', visitedAt: 120 },
        ]
        const visits = [
          { id: 'hist-blog', title: 'Blog mentioning github', url: 'https://blog.example.test/migrating-from-github', profileId: 'default', kind: 'web', visitedAt: 180 },
          { id: 'hist-gh-root', title: 'GitHub', url: 'https://github.com/', profileId: 'default', kind: 'web', visitedAt: 170 },
          { id: 'hist-vite', title: 'Vite Guide', url: 'https://vite.dev/guide/', profileId: 'default', kind: 'web', visitedAt: 160 },
        ]

        window.events = []
        function Harness() {
          const [value, setValue] = useState('')
          const [profileId, setProfileId] = useState('default')
          const [customBangs, setCustomBangs] = useState([])
          const inputRef = useRef(null)
          window.setProfile = (next) => { setProfileId(next); setValue('') }
          window.setCustomBangs = (next) => setCustomBangs(next)
          window.setAddress = (next) => setValue(next)
          window.getAddress = () => value
          return (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                window.events.push({ type: 'form-submit', value })
              }}
            >
              <div style={{ position: 'relative', width: 520, display: 'flex', alignItems: 'center' }}>
                <BrowserAddressInput
                  value={value}
                  onChange={setValue}
                  inputRef={inputRef}
                  disabled={false}
                  shared
                  tabs={tabs}
                  bookmarks={bookmarks}
                  visits={visits}
                  profileId={profileId}
                  customBangs={customBangs}
                  onEditing={() => {}}
                  onChoose={(tab, newTab) => {
                    window.events.push({ type: 'choose', id: tab.id, url: tab.url, newTab })
                    setValue(tab.url)
                  }}
                  onNavigate={(url, newTab) => {
                    window.events.push({ type: 'navigate', url, newTab })
                  }}
                />
                <button type="submit">Go</button>
              </div>
            </form>
          )
        }
        createRoot(document.body).render(<Harness />)
      `,
      loader: 'tsx',
      resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
    },
    alias: {
      '@dovo/studio-ui': fileURLToPath(new URL('../../../web-ui/src/input.tsx', import.meta.url)),
    },
    conditions: ['development'],
    jsx: 'automatic',
    bundle: true,
    write: false,
  })
  return bundle.outputFiles[0].text
}

await test('Chrome-like @tabs, @bookmarks, @history scopes, typo ranking, Enter safety, and private isolation', async () => {
  const script = await buildAddressFixture()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: script })
    const input = page.getByRole('combobox')
    const listbox = page.getByRole('listbox', { name: 'Address suggestions' })

    // 1. Typing "@" shows all three scopes in normal profile; Tab activates selected scope.
    await input.click()
    await input.type('@')
    await listbox.waitFor()
    assert.equal(await listbox.getByRole('option').count(), 3)
    assert.equal(await listbox.getByText('Search with Google').count(), 0)

    await input.press('ArrowDown') // Bookmarks
    await input.press('Tab')
    await page.locator('[data-address-scope="bookmarks"]').waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await input.evaluate((el) => el === document.activeElement), true)

    // Only bookmarks appear, and typo matching works inside @bookmarks.
    const bmOptions = await listbox.getByRole('option').allTextContents()
    assert.equal(bmOptions.length, 2)
    assert.ok(bmOptions.every((text) => text.includes('Bookmark')))

    await input.type('reaxt')
    assert.equal(await listbox.getByRole('option').count(), 1)
    assert.ok((await listbox.getByRole('option').first().textContent()).includes('React Hooks'))

    // Pressing Enter chooses the top scoped bookmark (Ctrl+Enter opens new tab).
    await input.press('Control+Enter')
    let events = await page.evaluate(() => window.events)
    assert.deepEqual(events.at(-1), {
      type: 'choose',
      id: 'bm-react',
      url: 'https://react.dev/reference/react/hooks',
      newTab: true,
    })

    // 2. Typing "@history " directly with Space activates the chip smoothly and keeps focus.
    await page.evaluate(() => window.setAddress(''))
    await input.click()
    await input.type('@history ')
    await page.locator('[data-address-scope="history"]').waitFor()
    await input.type('gihub')
    const histOptions = await listbox.getByRole('option').allTextContents()
    assert.ok(histOptions.length >= 1)
    assert.ok(
      histOptions[0].includes('https://github.com/'),
      'Exact host typo ranks ahead of blog path mention',
    )

    // 3. Unmatched scoped terms NEVER submit to public search on Enter, Ctrl+Enter, Escape+Enter, or form submit button!
    await page.evaluate(() => {
      window.events = []
      window.setAddress('@history super-secret-internal-term')
    })
    await input.click()
    await listbox.getByRole('status').waitFor()
    assert.equal(await listbox.getByText('Search with Google').count(), 0)
    await input.press('Enter')
    await input.press('Control+Enter')
    await input.press('Escape') // close dropdown
    await input.press('Enter') // Enter while dropdown closed must STILL block form submit!
    await page.getByRole('button', { name: 'Go' }).click() // external submit button must ALSO be blocked!
    events = await page.evaluate(() => window.events)
    assert.deepEqual(
      events,
      [],
      'Scoped unmatched terms must never trigger form submit or public search',
    )

    // 4. Bare "@tabs" or "@hist" on Enter activates scope instead of searching Google.
    await page.evaluate(() => {
      window.events = []
      window.setAddress('')
    })
    await input.click()
    await input.type('@tabs')
    await input.press('Enter')
    await page.locator('[data-address-scope="tabs"]').waitFor()
    assert.deepEqual(await page.evaluate(() => window.events), [])
    // Backspace at cursor 0 exits the scope chip cleanly.
    await input.press('Backspace')
    assert.equal(await page.locator('[data-address-scope]').count(), 0)

    // Dismiss button exits scope while preserving the typed query, and second Escape exits scope.
    await page.evaluate(() => window.setAddress('@tabs dev'))
    await input.click()
    await page.locator('[data-address-scope="tabs"]').waitFor()
    await page.getByRole('button', { name: 'Exit Tabs search' }).click()
    assert.equal(await page.locator('[data-address-scope]').count(), 0)
    assert.equal(await input.inputValue(), 'dev')

    await page.evaluate(() => window.setAddress('@bookmarks hooks'))
    await input.click()
    await page.locator('[data-address-scope="bookmarks"]').waitFor()
    await input.press('Escape') // close listbox
    assert.equal(await page.locator('[data-address-scope="bookmarks"]').count(), 1)
    await input.press('Escape') // exit scope
    assert.equal(await page.locator('[data-address-scope]').count(), 0)
    assert.equal(await input.inputValue(), 'hooks')

    // Replacing input with another scope prefix switches cleanly without nesting scopes.
    await page.evaluate(() => window.setAddress('@tabs dev'))
    await input.fill('@history vite')
    await page.locator('[data-address-scope="history"]').waitFor()
    assert.equal(await page.evaluate(() => window.getAddress()), '@history vite')

    // 5. Private browsing: only @tabs offered, only same private profile's tabs returned,
    //    and @history / @bookmarks cannot leak data OR submit to public search.
    await page.evaluate(() => {
      window.events = []
      window.setProfile('private-00000000-0000-4000-8000-000000000001')
    })
    await input.click()
    await input.type('@')
    await listbox.waitFor()
    assert.equal(await listbox.getByRole('option').count(), 1)
    assert.ok((await listbox.getByRole('option').first().textContent()).includes('@tabs'))

    await input.press('Enter')
    await page.locator('[data-address-scope="tabs"]').waitFor()
    const privateTabOptions = await listbox.getByRole('option').allTextContents()
    assert.equal(privateTabOptions.length, 1)
    assert.ok(privateTabOptions[0].includes('Private Alpha Notes'))

    // Manually entering @history secret or @bookmarks secret in private profile
    await page.evaluate(() => {
      window.events = []
      window.setAddress('@history private-term')
    })
    await input.click()
    assert.equal(await listbox.getByRole('option').count(), 0)
    assert.ok((await listbox.getByRole('status').textContent()).includes('private browsing'))
    await input.press('Enter')
    await page.getByRole('button', { name: 'Go' }).click()
    assert.deepEqual(await page.evaluate(() => window.events), [])

    await page.evaluate(() => {
      window.events = []
      window.setAddress('@bookmarks private-term')
    })
    await input.click()
    assert.equal(await listbox.getByRole('option').count(), 0)
    assert.ok((await listbox.getByRole('status').textContent()).includes('private browsing'))
    await input.press('Enter')
    assert.deepEqual(await page.evaluate(() => window.events), [])

    // 6. Unscoped queries still submit normally and rank exact host + typo suggestions properly.
    await page.evaluate(() => {
      window.events = []
      window.setProfile('default')
    })
    await input.click()
    await input.type('loclahost:3000')
    const unscopedOptions = await listbox.getByRole('option').allTextContents()
    assert.ok(unscopedOptions.some((text) => text.includes('http://localhost:3000/settings')))
    // Pressing ArrowDown selects first ranked suggestion and Enter chooses it.
    await input.press('ArrowDown')
    await input.press('Enter')
    events = await page.evaluate(() => window.events)
    assert.deepEqual(events.at(-1), {
      type: 'choose',
      id: 'tab-local',
      url: 'http://localhost:3000/settings',
      newTab: false,
    })

    // Normal unscoped query still triggers form submit on Enter.
    await page.evaluate(() => {
      window.events = []
      window.setAddress('')
    })
    await input.click()
    await input.type('what is rust')
    await input.press('Enter')
    events = await page.evaluate(() => window.events)
    assert.deepEqual(events, [{ type: 'form-submit', value: 'what is rust' }])

    // 7. Inline completion: visited hosts complete with preserved casing, never bookmark-only,
    //    suppressed on Backspace and Paste, and re-enabled on next typed character.
    await page.evaluate(() => {
      window.events = []
      window.setAddress('')
    })
    await input.click()
    await input.type('GI')
    assert.equal(await input.inputValue(), 'GIthub.com')
    assert.deepEqual(await input.evaluate((el) => [el.selectionStart, el.selectionEnd]), [2, 10])

    // Backspace deletes highlighted completion suffix and does NOT re-complete immediately.
    await input.press('Backspace')
    assert.equal(await input.inputValue(), 'GI')
    await input.press('Backspace')
    assert.equal(await input.inputValue(), 'G')

    // Typing again re-enables inline completion.
    await input.type('i')
    assert.equal(await input.inputValue(), 'Github.com')

    // ArrowRight accepts the completion cleanly.
    await input.press('ArrowRight')
    assert.deepEqual(await input.evaluate((el) => [el.selectionStart, el.selectionEnd]), [10, 10])

    // Bookmark-only host ("react.dev") is never inline-completed.
    await page.evaluate(() => window.setAddress(''))
    await input.click()
    await input.type('rea')
    assert.equal(await input.inputValue(), 'rea')

    // Pasting does not inline-complete.
    await page.evaluate(() => window.setAddress(''))
    await input.click()
    await input.evaluate((el) => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      el.dispatchEvent(paste)
    })
    await input.fill('git')
    assert.equal(await input.inputValue(), 'git')
  } finally {
    await browser.close()
  }
})

await test('a wrapped URL pastes on one line, and Escape restores the address', async () => {
  const script = await buildAddressFixture()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: script })
    const input = page.getByRole('combobox')
    const listbox = page.getByRole('listbox', { name: 'Address suggestions' })
    const focused = () => input.evaluate((el) => el === document.activeElement)
    const paste = (text) =>
      input.evaluate((el, text) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', text)
        return el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        )
      }, text)

    // The pasted address replaces the selection, reaches onChange, and can be undone.
    const wrapped = 'http://192.168.1.20:3000/reports\r\n  /weekly?page=2\n'
    const joined = 'http://192.168.1.20:3000/reports/weekly?page=2'
    const opened = 'http://localhost:3000/settings'
    await page.evaluate((url) => window.setAddress(url), opened)
    await input.focus()
    await input.selectText()
    assert.equal(await paste(wrapped), false)
    assert.equal(await input.inputValue(), joined)
    assert.equal(await page.evaluate(() => window.getAddress()), joined)
    await input.press('ControlOrMeta+z')
    assert.equal(await input.inputValue(), opened)

    // Words keep their spaces, because the browser handles that paste itself.
    assert.equal(await paste('how to centre\na div'), true)

    // The first Escape only closes the suggestions. The next one restores the address and leaves.
    await input.fill('git')
    await listbox.waitFor()
    await input.press('Escape')
    await listbox.waitFor({ state: 'hidden' })
    assert.equal(await focused(), true)
    await input.press('Escape')
    assert.equal(await input.inputValue(), opened)
    assert.equal(await page.evaluate(() => window.getAddress()), opened)
    assert.equal(await focused(), false)

    // Escape that cancels an input method's composition keeps the draft and the focus.
    await input.fill('http://localhost:3000/draft')
    await input.press('Escape')
    await input.focus()
    await input.fill('zzzz')
    await input.dispatchEvent('compositionstart')
    await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
    assert.equal(await input.inputValue(), 'zzzz')
    assert.equal(await focused(), true)
  } finally {
    await browser.close()
  }
})

await test('DuckDuckGo-style search bangs autocomplete, preview, open target site, and allow literal search fallback', async () => {
  const script = await buildAddressFixture()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: script })
    const input = page.getByRole('combobox')
    const listbox = page.getByRole('listbox', { name: 'Address suggestions' })

    // 1. Typing "!" shows built-in search bangs; Tab inserts "!g " and keeps focus.
    await input.click()
    await input.type('!')
    await listbox.waitFor()
    assert.ok((await listbox.textContent()).includes('Search bangs'))
    assert.ok((await listbox.textContent()).includes('!gh'))
    await input.press('Tab')
    assert.equal(await input.inputValue(), '!g ')
    assert.equal(await input.evaluate((el) => el === document.activeElement), true)

    // 2. Typing "!gh" previews Open GitHub and offers !gh, !ghc, !ghi, !ghp, !ghr; ArrowDown + Enter inserts !ghc.
    await page.evaluate(() => {
      window.events = []
      window.setAddress('')
    })
    await input.click()
    await input.type('!gh')
    await listbox.waitFor()
    assert.ok((await listbox.textContent()).includes('Open GitHub'))
    await input.press('ArrowDown') // !gh
    await input.press('ArrowDown') // !ghc
    await input.press('Enter')
    assert.equal(await input.inputValue(), '!ghc ')
    assert.deepEqual(await page.evaluate(() => window.events), [])

    // Typing query after !ghc previews GitHub Code and Ctrl+Enter navigates to new tab.
    await input.type('dovo')
    assert.ok((await listbox.textContent()).includes('Search GitHub Code'))
    await input.press('Control+Enter')
    let events = await page.evaluate(() => window.events)
    assert.deepEqual(events.at(-1), {
      type: 'navigate',
      url: 'https://github.com/search?type=code&q=dovo',
      newTab: true,
    })

    // 3. Alternative row allows searching the default search engine literally for "!gh react".
    await page.evaluate(() => {
      window.events = []
      window.setAddress('')
    })
    await input.click()
    await input.type('!gh react')
    await listbox.waitFor()
    assert.ok((await listbox.textContent()).includes('Search GitHub'))
    const fallbackRow = listbox.getByRole('option', { name: /Search Google for “!gh react”/ })
    await fallbackRow.click()
    events = await page.evaluate(() => window.events)
    assert.deepEqual(events.at(-1), {
      type: 'navigate',
      url: 'https://www.google.com/search?q=!gh%20react',
      newTab: false,
    })

    // 4. Trailing bang completion: "react !md" + Tab -> "react !mdn" and previews MDN Web Docs.
    await page.evaluate(() => {
      window.events = []
      window.setAddress('')
    })
    await input.click()
    await input.type('react !md')
    await listbox.waitFor()
    await input.press('Tab')
    assert.equal(await input.inputValue(), 'react !mdn')
    assert.ok((await listbox.textContent()).includes('Search MDN Web Docs'))

    // 5. Custom bangs prioritize at the top of "!" and override built-in triggers.
    await page.evaluate(() => {
      window.events = []
      window.setCustomBangs([
        { trigger: 'docs', name: 'LAN Docs', url: 'http://docs.lan/search?q=%s' },
      ])
      window.setAddress('')
    })
    await input.click()
    await input.type('!')
    await listbox.waitFor()
    const firstOptionText = await listbox.getByRole('option').first().textContent()
    assert.ok(firstOptionText.includes('!docs'))
    assert.ok(firstOptionText.includes('LAN Docs'))
    await input.press('Tab')
    assert.equal(await input.inputValue(), '!docs ')
    await input.type('sync')
    await listbox.getByRole('option').first().click()
    events = await page.evaluate(() => window.events)
    assert.deepEqual(events.at(-1), {
      type: 'navigate',
      url: 'http://docs.lan/search?q=sync',
      newTab: false,
    })
  } finally {
    await browser.close()
  }
})
