import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { addDesktopStyles, bundleBrowser, chromium } from '../../../scripts/browser/harness.mjs'

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'tsx',
      contents: `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceContext } from '../../studio-core/src/workspace/context'
import { StudioConfirmationProvider } from './confirmation-provider'
import { SkillEditor } from './resources/skill-editor'
import { SharingPeopleManager } from './sharing-people'

const skill = { name: 'Example', description: 'Example skill', content: 'Original', enabled: true }
window.actions = []
const workspace = {
  activeRuntimeId: 'one',
  connection: { address: 'http://computer.lan', token: 'test' },
  request: async (path, body) => {
    window.actions.push([path, body.path])
    return { ...skill, content: 'Imported' }
  },
}
const people = {
  directory: {
    friends: Array.from({ length: 60 }, (_, i) => ({
      id: String(i), name: 'Friend ' + i, status: 'accepted',
    })),
    organizations: [],
  },
  run: async action => { window.actions.push(action); return true },
}
function App() {
  const [editing, setEditing] = useState(false)
  return <WorkspaceContext.Provider value={workspace}>
    <StudioConfirmationProvider>
      <button onClick={() => setEditing(true)}>Open editor</button>
      {editing && <SkillEditor scope="Project" initial={skill} onClose={() => setEditing(false)}
        onSave={async value => { window.actions.push(value.content); setEditing(false) }} />}
      <SharingPeopleManager people={people} userId="me" />
    </StudioConfirmationProvider>
  </WorkspaceContext.Provider>
}
createRoot(document.body).render(<App />)
`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `
export { useWorkspace } from '../../studio-core/src/workspace/context'
export { sameWorkspaceFields, useWorkspaceSelector } from '../../studio-core/src/workspace/selector'
export { ConfirmationContext, useConfirmation } from '../../studio-core/src/confirmation'
export { managedSkillSchema } from '@dovo/protocol'
export const useSharingPeople = () => {}
`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
export * from './components/ui/dialog'
export { Button } from './components/ui/button'
export { Input } from './components/ui/input'
export { Textarea } from './components/ui/textarea'
export { FormField } from './components/form-field'
`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    reducedMotion: 'reduce',
    viewport: { width: 900, height: 750 },
  })
  page.setDefaultTimeout(4000)
  await page.setContent('<!doctype html><body></body>')
  await addDesktopStyles(page)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const actions = () => page.evaluate(() => window.actions)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const editor = page.getByRole('dialog', { name: 'Edit skill' })
  const prompt = page.getByRole('dialog', { name: 'Discard unsaved edits?' })
  const instructions = editor.getByLabel('Instructions')
  await button('Open editor').click()
  await instructions.fill('Unsaved')
  await editor.getByLabel('SKILL.md path').fill('example/SKILL.md')
  for (const action of ['Escape', 'Cancel', 'Close', 'Import']) {
    if (action === 'Escape') await page.keyboard.press('Escape')
    else await button(action, editor).click()
    await button('Cancel', prompt).click()
    assert.equal(await instructions.inputValue(), 'Unsaved')
    assert.deepEqual(await actions(), [])
  }
  await button('Import', editor).click()
  await button('Import', prompt).click()
  await page.waitForFunction((el) => el.value === 'Imported', await instructions.elementHandle())
  assert.deepEqual(await actions(), [['/api/agents/skills/import', 'example/SKILL.md']])
  await button('Close', editor).click()
  await button('Discard', prompt).click()
  await editor.waitFor({ state: 'hidden' })
  await button('Open editor').click()
  await instructions.fill('Temporary')
  await instructions.fill('Original')
  await button('Cancel', editor).click()
  await editor.waitFor({ state: 'hidden' })
  await button('Open editor').click()
  await instructions.fill('Saved')
  await button('Save skill', editor).click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal((await actions()).at(-1), 'Saved')

  const remove = button('Remove friend').first()
  const confirm = page.getByRole('dialog', { name: 'Remove friend' })
  await remove.click()
  await confirm.getByText(/Friend 0/).waitFor()
  assert.ok(await button('Cancel', confirm).evaluate((el) => el === document.activeElement))
  await page.keyboard.press('Escape')
  await confirm.waitFor({ state: 'hidden' })
  assert.equal((await actions()).length, 2)
  await remove.click()
  await button('Confirm', confirm).click()
  assert.deepEqual((await actions()).at(-1), { action: 'removeFriend', userId: '0' })
} finally {
  await browser.close()
}
