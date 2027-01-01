import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { chromium } from './browser/harness.mjs'

// The real composer editor in rich text mode, with its Markdown source toggle.
const built = await build({
  stdin: {
    contents: `
import { createRoot } from 'react-dom/client';
import { useRef, useState, useMemo, useSyncExternalStore } from 'react';
import { ComposerEditor } from './src/chat/composer/composer-editor.tsx';
import { ComposerModeToggle } from './src/chat/composer/composer-mode.tsx';
import { createComposerDraft } from './src/chat/composer/composer-draft.ts';
import { selectComposerInput, composerSelection } from './src/chat/composer/composer-input.ts';
const controller = createComposerDraft('', () => {}, console.error);
window.editorRenders = 0; window.controller = controller; window.submits = []; window.alternatives = 0; window.commands = [];
const messages = [{ role: 'user', text: 'First message' }, { role: 'user', text: 'Second **message**' }];
const resources = { skills: [{ name: 'review', enabled: true }], mcpServers: [{ name: 'docs', enabled: true }], agents: [{ id: 'work', provider: 'claude' }, { id: 'custom-reviewer', provider: 'codex' }], studioItems: [{ reference: 'runtime:fb0156f2-5369-4f49-ba26-d23fd7277896', label: 'mac-studio-van-dominic', runtimeIcon: 'desktop' }] };
const history = () => messages;
const command = id => window.commands.push(id);
const alternative = () => window.alternatives++;
const dismissSuggestion = () => window.setSuggestion('');
function Composer() {
  const [agents,setAgents] = useState(resources.agents); window.setReferenceAgents = setAgents;
  const chipResources = useMemo(() => ({...resources,agents}), [agents]);
  const [suggestion,setSuggestion] = useState(''); window.setSuggestion = setSuggestion;
  const [provider,setProvider] = useState('codex'); window.setGoalProvider = setProvider;
  const [antigravity,setAntigravity] = useState(false); window.setAntigravity = setAntigravity;
  const [menu, setMenu] = useState(false); window.setMenuMode = setMenu;
  const [tick, setTick] = useState(0); window.runtimeTick = () => setTick(value => value + 1);
  const input = useRef(null);
  window.selectSource = (start, end = start) => { input.current.focus(); selectComposerInput(input.current, start, end) };
  window.sourceSelection = () => composerSelection(input.current, 0);
  const hasText = useSyncExternalStore(controller.subscribe, () => !!controller.text.trim());
  return <form data-suggestion={suggestion} data-has-text={hasText} data-runtime-tick={tick} onSubmit={event => { event.preventDefault(); window.submits.push(controller.text) }}>
    <ComposerModeToggle input={input} menu={menu} />
    <ComposerEditor provider={provider} antigravity={antigravity} controller={controller} taskId="task" input={input} resources={chipResources}
      suggestion={suggestion} onDismissSuggestion={dismissSuggestion}
      messages={history} onCommand={command} onAlternativeSubmit={alternative}
      autoFocus={false} hidden={false} disabled={false} submitBusy={false} submittedText={null} placeholder="Message" />
    <button type="submit" disabled={!hasText}>Send</button>
  </form>;
}
createRoot(document.getElementById('app')).render(<Composer />);
`,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'rich-composer-environment',
      setup(builder) {
        builder.onLoad({ filter: /composer-editor\.tsx$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8')).replace(
            '  const draft = useSyncExternalStore(',
            '  window.editorRenders++;\n  const draft = useSyncExternalStore(',
          ),
          loader: 'tsx',
        }))
        builder.onResolve({ filter: /^@dovo\/(studio-core|studio-ui)$/ }, ({ path }) => ({
          path,
          namespace: 'rich-composer-environment',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'rich-composer-environment' }, ({ path }) => ({
          contents: path.endsWith('studio-core')
            ? `export { composerCaretRecoveryKey } from '../studio-core/src/workspace/composer-recovery';
export const useConfirmation = () => async () => true;
import { useSyncExternalStore } from 'react';
import { Effect } from 'effect';
import { matchingModelMentions } from '@dovo/protocol';
const listeners = new Set(); let preferences = { sendWith: 'enter', richTextComposer: true, showSkillsInSlashMenu: true };
export const readAppPreferences = () => preferences;
import { updateAppPreferences as realUpdate } from '../studio-core/src/preferences';
export const updateAppPreferences = changes => { if (typeof changes === 'function') return realUpdate(changes); preferences = { ...preferences, ...changes }; listeners.forEach(listener => listener()) };
export const useAppPreferences = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, () => preferences);
const catalogModels = [
  {
    name: 'GPT Exact',
    provider: 'Codex',
    model: 'gpt/exact',
    reference: 'model:harness%3Acodex/gpt%2Fexact',
    reasoningLevels: [
      { id: 'low', name: 'Low' },
      { id: 'high', name: 'High' },
      { id: 'xhigh', name: 'Extra High' },
    ],
    defaultReasoning: 'high',
  },
  {
    name: 'Claude Opus',
    provider: 'Claude',
    model: 'opus',
    reference: 'model:harness%3Aclaude/opus',
  },
];
const workspace = { workspace: {tasks:[{id:'review-bot',title:'Release helper',bot:{role:'review',state:'active'}},{id:'ordinary',title:'Release helper'}], agents:[{id:'custom-reviewer',name:'Release helper',provider:'codex'}], repositories:[]}, connected: false, snapshot: { modelMentionsSupported: true }, request: async (path, input) => { if(path === '/api/tasks/files'){window.fileQueries=(window.fileQueries??0)+1;return window.filesTruncated?{files:[],truncated:true}:{files:['docs/Review Notes.md']};} if(path === '/api/agents/model-mentions'){ if(window.failCatalog)throw Error('Catalog temporarily unavailable'); return {models: matchingModelMentions(catalogModels, input?.query ?? ''), unavailable:[]}; } throw Error('Unexpected request') } }; workspace.requestEffect = path => path === '/api/tasks/native-skills' ? Effect.succeed([{name:'plugin-review',description:'Review from Antigravity'}]) : Effect.fail(Error('Unexpected skill request')); window.workspace = workspace;
export const useWorkspace = () => workspace;
export const useWorkspaceSelector = select => select(workspace);
export const sameWorkspaceFields = (a, b) => Object.keys(b).every(key => Object.is(a[key], b[key]));
export const useResolvedTheme = () => 'dark';`
            : `export {BotAvatar} from '../studio-ui/src/bot-avatar'; export { cn } from '../studio-ui/src/lib/utils'; export { ComposerTextarea } from '../studio-ui/src/composer-surface';
export { Input } from '../studio-ui/src/components/ui/input'; export { Textarea } from '../studio-ui/src/components/ui/textarea'; export { SearchField } from '../studio-ui/src/search-field'; export * from '../studio-ui/src/components/ui/dialog'; export * from '../studio-ui/src/components/ui/select';
export const Button = ({ children, variant, ...props }) => <button {...props}>{children}</button>;
export const IconButton = ({ label, children, ...props }) => <button aria-label={label} {...props}>{children}</button>;`,
          resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
          loader: 'tsx',
        }))
      },
    },
  ],
  bundle: true,
  format: 'iife',
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const editorCSS = await readFile(
    new URL('../packages/extension-tasks/src/styles.css', import.meta.url),
    'utf8',
  )
  await page.setContent('<div id="app"></div>')
  await page.addStyleTag({ content: editorCSS.replace(/^@import.*$/gm, '') })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const text = () => page.evaluate(() => window.controller.text)
  const setDraft = (value) => page.evaluate((value) => window.controller.update(value), value)
  const editor = page.locator('[contenteditable="true"][aria-label="Message thread"]')
  const source = page.locator('textarea[aria-label="Message thread"]')
  await editor.waitFor()
  assert.equal(
    await editor.evaluate((el) => getComputedStyle(el, '::before').content),
    '"Message"',
    'An empty rich editor shows its writing prompt',
  )
  assert.equal(
    await editor.evaluate((el) => getComputedStyle(el, '::before').whiteSpace),
    'nowrap',
    'The empty writing prompt cannot wrap into a clipped second line',
  )
  const initialRenders = await page.evaluate(() => window.editorRenders)
  assert(initialRenders > 0)
  for (let index = 0; index < 10; index++)
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          window.runtimeTick()
          requestAnimationFrame(resolve)
        }),
    )
  assert.equal(await page.locator('form').getAttribute('data-runtime-tick'), '10')
  assert.equal(
    await page.evaluate(() => window.editorRenders),
    initialRenders,
    'Unrelated runtime updates rerendered the editor',
  )

  // Formatting shortcuts produce Markdown; literal Markdown characters stay literal.
  await editor.click()
  await page.keyboard.type('Hello ')
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.type('bold')
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('- not a list and 2 * 3')
  assert.match(await text(), /^Hello  ?\*\*bold\*\*\n\\- not a list and 2 \* 3$/)
  // Chrome may move the typed space into the bold run; the Markdown still expels it.
  assert.equal((await editor.locator('strong').textContent()).trim(), 'bold')

  // Typed Markdown block and inline shortcuts.
  await setDraft('')
  await editor.click()
  await page.keyboard.type('## Plan')
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.submits), ['## Plan'])
  assert.equal(await editor.locator('h2').textContent(), 'Plan')
  await setDraft('')
  await page.keyboard.type('- first')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('use `npm test` now')
  assert.equal(await text(), '- first\n- use `npm test` now')

  // Moving an ordered list item changes the numbering at both levels.
  const numbered = '7. parent\n8. child\n9. next'
  await setDraft(numbered)
  const listItem = editor.locator('li > p', { hasText: 'child' })
  await listItem.evaluate(async (paragraph) => {
    paragraph.closest('[contenteditable]').focus()
    const value = paragraph.firstChild
    getSelection().setBaseAndExtent(value, value.length, value, value.length)
    await new Promise(requestAnimationFrame)
  })
  await page.keyboard.press('Tab')
  assert.equal(await editor.locator('ol ol > li').textContent(), 'child')
  assert.equal(await text(), '7. parent\n   1. child\n8. next')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await text(), numbered)
  await page.keyboard.type('!')
  assert.equal(await text(), numbered.replace('child', 'child!'))
  await page.keyboard.press('Shift+Tab')
  assert.equal(
    await text(),
    numbered.replace('child', 'child!'),
    'Top-level items stay in the list',
  )

  const code = editor.locator('pre code')
  const selectCode = (anchor, head = anchor) =>
    code.evaluate(
      async (element, offsets) => {
        element.closest('[contenteditable]').focus()
        getSelection().setBaseAndExtent(
          element.firstChild,
          offsets.anchor,
          element.firstChild,
          offsets.head,
        )
        await new Promise(requestAnimationFrame)
      },
      { anchor, head },
    )
  const codeSelection = () =>
    code.evaluate(() => {
      const selection = getSelection()
      return [selection.anchorOffset, selection.focusOffset]
    })
  await setDraft('```js\n  a\n  b\n```')
  await code.waitFor()
  await selectCode(5, 2)
  await page.keyboard.press('Shift+Tab')
  assert.equal(await code.textContent(), 'a\nb')
  assert.deepEqual(await codeSelection(), [2, 0])
  await selectCode(3, 0)
  await page.keyboard.press('Tab')
  assert.equal(await code.textContent(), '  a\n  b')
  assert.deepEqual(await codeSelection(), [7, 2])

  await setDraft('```js\na\n\n\n```')
  await code.waitFor()
  await selectCode(3)
  await page.keyboard.press('Shift+Enter')
  assert.equal(await code.textContent(), 'a')
  await editor.locator('pre + p').waitFor()
  await page.keyboard.press('ControlOrMeta+z')
  assert.equal(await code.textContent(), 'a\n\n')
  assert.deepEqual(await codeSelection(), [3, 3])

  // Untouched blocks keep their exact source when another block is edited.
  const original = '# Title\n\n\n* keep_this  *exact*  \n\nedit me'
  await setDraft(original)
  await editor.locator('p', { hasText: 'edit me' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  assert.equal(await text(), original + '!')

  // Enter sends, Alt+Enter uses the alternative action, and Shift+Enter adds a line.
  await setDraft('Ship it')
  await editor.click()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Alt+Enter')
  assert.deepEqual((await page.evaluate(() => window.submits)).at(-1), 'Ship it')
  assert.equal(await page.evaluate(() => window.alternatives), 1)
  assert.equal(await text(), 'Ship it')

  // The toggle shows the exact source and keeps focus and the caret; the shortcut switches back.
  await setDraft('# Title\n\nSome **bold** words')
  await editor.locator('strong').click()
  await page.keyboard.press('End')
  await page.getByRole('button', { name: /Markdown source/ }).click()
  await source.waitFor()
  assert.equal(await source.inputValue(), '# Title\n\nSome **bold** words')
  assert.equal(await source.evaluate((element) => element === document.activeElement), true)
  assert.equal(await source.evaluate((element) => element.selectionStart), 28)
  await source.evaluate((element) => element.setSelectionRange(4, 4))
  await page.keyboard.press('ControlOrMeta+Shift+m')
  await editor.waitFor()
  await page.keyboard.type('X')
  assert.equal(await text(), '# TiXtle\n\nSome **bold** words')

  // The + menu action preserves the draft and supports switching back with the shortcut.
  await page.evaluate(() => window.setMenuMode(true))
  await editor.focus()
  const beforeMenu = await text()
  const menuToggle = page.getByRole('button', { name: 'Markdown source', exact: true })
  await menuToggle.click()
  await source.waitFor()
  assert.equal(await source.inputValue(), beforeMenu)
  assert.equal(await menuToggle.getAttribute('aria-pressed'), 'true')
  await source.press('ControlOrMeta+Shift+m')
  await editor.waitFor()
  assert.equal(await text(), beforeMenu)
  await page.evaluate(() => window.setMenuMode(false))

  // History recall works from the start of the rich editor.
  await setDraft('')
  await editor.click()
  await page.keyboard.press('ArrowUp')
  assert.equal(await text(), 'Second **message**')
  assert.equal(await editor.locator('strong').textContent(), 'message')
  await page.keyboard.press('ArrowUp')
  assert.equal(await text(), 'First message')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await text(), '')

  // Slash commands open from the rich editor and remove their text when chosen.
  await page.keyboard.type('Before')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('/comp')
  await page.getByRole('listbox', { name: 'Commands and skills' }).waitFor()
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.commands), ['compact'])
  assert.equal(await text(), 'Before')
  // Choosing with Enter does not also send.
  assert.equal(await page.evaluate(() => window.submits.length), 2)

  for (const provider of ['codex', 'claude']) {
    await page.evaluate((value) => window.setGoalProvider(value), provider)
    await setDraft('/go')
    await editor.click()
    await page.keyboard.press('End')
    await page.getByRole('listbox', { name: 'Commands and skills' }).waitFor()
    await page.keyboard.press('Enter')
    assert.equal(await text(), '/goal ')
    assert.deepEqual(await page.evaluate(() => window.commands), ['compact'])
    assert.equal(await page.evaluate(() => window.submits.length), 2)
  }

  // Plain-text paste stays literal, with single newlines kept as line breaks.
  await setDraft('')
  await editor.click()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', 'trace:\nsrc/__tests__/a_b.ts:3')
    document
      .querySelector('[contenteditable="true"]')
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      )
  })
  const pasted = await text()
  assert.equal(await editor.innerText(), 'trace:\nsrc/__tests__/a_b.ts:3')
  assert.match(pasted, /^trace:\nsrc\/.*a_b\.ts:3$/)

  // Markdown the rich editor cannot preserve stays in source mode until the draft is cleared.
  const table = '| a | b |\n| - | - |\n| 1 | 2 |'
  await setDraft(table)
  await source.waitFor()
  await page.getByRole('status').filter({ hasText: 'Editing Markdown source' }).waitFor()
  assert.equal(await source.inputValue(), table)
  await source.fill('plain now')
  assert.equal(await source.count(), 1)
  await setDraft('')
  await editor.waitFor()
  // Suggestions require an empty draft and support both editor modes.
  for (const mode of ['rich', 'source']) {
    if (mode === 'source') {
      await editor.press('ControlOrMeta+Shift+m')
      await source.waitFor()
    }
    const active = mode === 'rich' ? editor : source
    await page.evaluate(() => window.setSuggestion('Add a settings page'))
    await page.waitForFunction(
      () =>
        document.querySelector('form').dataset.suggestion === 'Add a settings page' &&
        document.querySelector('form').dataset.hasText === 'false',
    )
    await active.press('Tab')
    assert.equal(await text(), 'Add a settings page')
    await setDraft('')
    await page.evaluate(() => window.setSuggestion('Dismiss this suggestion'))
    await page.waitForFunction(
      () =>
        document.querySelector('form').dataset.suggestion === 'Dismiss this suggestion' &&
        document.querySelector('form').dataset.hasText === 'false',
    )
    await active.press('Escape')
    await page.waitForFunction(() => document.querySelector('form').dataset.suggestion === '')
    await active.press('Tab')
    assert.equal(await text(), '', 'Dismissed suggestions must not fill the draft')
    await setDraft('My own draft')
    await page.evaluate(() => window.setSuggestion('Do not replace my draft'))
    await active.press('Tab')
    assert.equal(await text(), 'My own draft')
    await setDraft('')
    await page.evaluate(() => window.setSuggestion(''))
  }
  // Exact model references use the real desktop mention picker without changing the provider.
  await page.evaluate(() => {
    window.workspace.connected = true
  })
  await source.fill('@gpt')
  await source.press('End')
  const modelOption = page.getByRole('option').filter({ hasText: 'Codex + GPT Exact' })
  await modelOption.waitFor()
  assert.equal(
    await page.getByRole('option', { name: 'Codex + GPT Exact · Extra' }).count(),
    0,
    'Older runtimes without modelMentionReasoningSupported must hide reasoning levels',
  )
  await modelOption.click()
  assert.equal(await text(), '`model:harness%3Acodex/gpt%2Fexact` ')
  await source.fill('@release')
  await source.press('End')
  const agentOption = page.getByRole('option').filter({ hasText: 'Agent · codex' })
  await agentOption.locator('svg[data-harness="codex"]').waitFor({ timeout: 3000 })
  await agentOption.click()
  assert.equal(await text(), '@Release helper (`agent:local//custom-reviewer`) ')
  assert.equal(await page.evaluate(() => window.fileQueries ?? 0), 0)
  await source.fill('@file')
  await source.press('End')
  await page.getByRole('listbox', { name: 'Files', exact: true }).getByRole('option').click()
  assert.equal(await text(), '@file:"docs/Review Notes.md" ')
  // A partial file listing says so, even when nothing matched.
  await page.evaluate(() => {
    window.filesTruncated = true
  })
  await source.fill('@file:huge')
  await source.press('End')
  await page.getByRole('status').filter({ hasText: 'more files than file search covers' }).waitFor()
  await page.evaluate(() => {
    window.filesTruncated = false
    window.failCatalog = true
  })
  await source.fill('@other')
  await source.press('End')
  await page.getByRole('status').filter({ hasText: 'Catalog temporarily unavailable' }).waitFor()
  assert.equal(await text(), '@other')
  // Chips retain source through selection, copy, atomic deletion, undo, and editor swaps.
  await source.press('ControlOrMeta+Shift+m')
  await editor.waitFor()
  await setDraft('')
  await editor.pressSequentially('@release')
  await page.getByRole('option').filter({ hasText: 'Agent · codex' }).click()
  const agentChip = editor.locator('[data-reference-kind="agent"]')
  await agentChip.locator('svg[data-harness="codex"]').waitFor()
  assert.equal(await text(), '@Release helper (`agent:local//custom-reviewer`) ')
  await page.evaluate(() => window.setReferenceAgents([]))
  await agentChip.locator('[data-reference-icon="model"]').waitFor()
  await page.evaluate(() =>
    window.setReferenceAgents([{ id: 'custom-reviewer', provider: 'claude' }]),
  )
  await agentChip.locator('svg[data-harness="claude"]').waitFor()
  assert.equal(await text(), '@Release helper (`agent:local//custom-reviewer`) ')
  await page.evaluate(() => window.setReferenceAgents([{ id: 'work', provider: 'claude' }]))
  await setDraft('')
  await editor.pressSequentially('@release')
  assert.equal(await page.getByRole('option').filter({ hasText: 'Thread ·' }).count(), 0)
  await page.getByRole('option').filter({ hasText: 'Bot ·' }).click()
  await editor.locator('[data-reference-kind="bot"]').waitFor()
  assert.equal(await text(), '@Release helper (`studio:local:thread:review-bot`) ')
  await setDraft('')
  await editor.pressSequentially('@file')
  await page.getByRole('listbox', { name: 'Files', exact: true }).getByRole('option').click()
  await editor.locator('[data-reference-kind="file"]').waitFor()
  assert.equal(await editor.locator('[data-reference-kind="file"]').innerText(), 'Review Notes.md')
  const chipDraft =
    '🚀 Review @src/file.ts $review @docs and `model:harness%3Acodex/gpt%2Fexact` please'
  await setDraft(chipDraft)
  await editor.locator('[data-reference-kind="model"]').waitFor()
  assert.equal(await editor.locator('.dovo-composer-reference').count(), 4)
  assert.equal(
    await editor.locator('[data-reference-kind="file"]').getAttribute('title'),
    '@src/file.ts',
  )
  assert.match(await editor.locator('[data-reference-kind="model"]').innerText(), /gpt\/exact/)
  assert.equal(
    await editor.locator('[data-reference-kind="model"]').innerText(),
    'Codex + gpt/exact',
  )
  assert.equal(await editor.locator('[data-reference-kind="file"]').innerText(), 'file.ts')
  assert.equal(await editor.locator('[data-reference-kind="skill"]').innerText(), 'review')
  assert.equal(await editor.locator('[data-reference-kind="mcp"]').innerText(), 'docs')
  assert.equal(await editor.locator('[data-reference-icon="file-code"]').count(), 1)
  assert.equal(await editor.locator('[data-reference-icon="skill"]').count(), 1)
  assert.equal(await editor.locator('[data-reference-icon="mcp"]').count(), 1)
  const modelIcon = editor.locator('[data-reference-kind="model"] svg[data-harness="codex"]')
  await modelIcon.waitFor()
  assert.equal(await modelIcon.getAttribute('aria-hidden'), 'true')
  const iconBounds = await modelIcon.boundingBox()
  assert.ok(iconBounds && iconBounds.width > 0 && iconBounds.height > 0)
  assert.equal(await text(), chipDraft, 'Chips must not rewrite saved Markdown')
  await editor.press('ControlOrMeta+a')
  const copied = await editor.evaluate((element) => {
    const clipboardData = new DataTransfer()
    element.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
    )
    return clipboardData.getData('text/plain')
  })
  assert.equal(
    copied,
    chipDraft.trimEnd(),
    'Copy includes the full paths and exact model reference',
  )
  const fileStart = chipDraft.indexOf('@src')
  const fileEnd = fileStart + '@src/file.ts'.length
  await page.evaluate((end) => window.selectSource(end), fileEnd)
  assert.deepEqual(await page.evaluate(() => window.sourceSelection()), {
    start: fileEnd,
    end: fileEnd,
  })
  await editor.press('Backspace')
  assert.equal(await editor.locator('[data-reference-kind="file"]').count(), 0)
  assert.equal(await text(), chipDraft.slice(0, fileStart) + chipDraft.slice(fileEnd))
  await editor.press('ControlOrMeta+z')
  assert.equal(await text(), chipDraft)
  await page.getByRole('button', { name: /Markdown source/ }).click()
  await source.waitFor()
  assert.equal(await source.inputValue(), chipDraft)
  await source.press('ControlOrMeta+Shift+m')
  await editor.locator('[data-reference-kind="file"]').waitFor()
  assert.equal(await text(), chipDraft)
  const botDraft =
    'Ask @Dory van 🌷 (`studio:host-a:thread:dory`) and @Dory (`studio:host-b:thread:dory`) please'
  await setDraft(botDraft)
  await editor.locator('[data-reference-kind="bot"]').nth(1).waitFor()
  const runtimeDraft =
    'Push the zip to @mac-studio-van-dominic (`runtime:fb0156f2-5369-4f49-ba26-d23fd7277896`) '
  await setDraft(runtimeDraft)
  await editor.locator('[data-reference-kind="runtime"]').waitFor()
  assert.equal(
    await editor.locator('[data-reference-kind="runtime"]').innerText(),
    'mac-studio-van-dominic',
  )
  assert.equal(
    await editor
      .locator('[data-reference-kind="runtime"] .dovo-composer-reference-icon')
      .getAttribute('data-reference-icon'),
    'runtime-desktop',
  )
  assert.equal(await text(), runtimeDraft)
  await editor.screenshot({ path: '/tmp/dovo-runtime-composer-chip.png' })
  await setDraft(botDraft)
  await editor.locator('[data-reference-kind="bot"]').nth(1).waitFor()
  assert.deepEqual(await editor.locator('[data-reference-kind="bot"]').allTextContents(), [
    '@Dory van 🌷',
    '@Dory',
  ])
  assert.equal(await text(), botDraft)
  await editor.press('ControlOrMeta+a')
  assert.equal(
    await editor.evaluate((element) => {
      const clipboardData = new DataTransfer()
      element.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
      )
      return clipboardData.getData('text/plain')
    }),
    botDraft,
  )
  const botStart = botDraft.indexOf('@Dory')
  const botEnd = botDraft.indexOf(')') + 1
  await page.evaluate((end) => window.selectSource(end), botEnd)
  await editor.press('Backspace')
  assert.equal(await text(), botDraft.slice(0, botStart) + botDraft.slice(botEnd))
  await editor.press('ControlOrMeta+z')
  assert.equal(await text(), botDraft)
  await page.getByRole('button', { name: /Markdown source/ }).click()
  await source.waitFor()
  assert.equal(await source.inputValue(), botDraft)
  await source.press('ControlOrMeta+Shift+m')
  await editor.locator('[data-reference-kind="bot"]').nth(1).waitFor()
  await setDraft('``example @Dory (`studio:host:thread:dory`)``')
  assert.equal(await editor.locator('[data-reference-kind="bot"]').count(), 0)
  const punctuatedPath = 'Read @src/__tests__/my_file.ts please'
  await setDraft(punctuatedPath)
  await editor.locator('[data-reference-kind="file"]').waitFor()
  assert.equal(await editor.locator('.dovo-composer-reference').count(), 1)
  assert.equal(await text(), punctuatedPath)
  await editor.press('ControlOrMeta+a')
  const copiedPath = await editor.evaluate((element) => {
    const clipboardData = new DataTransfer()
    element.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
    )
    return clipboardData.getData('text/plain')
  })
  assert.equal(copiedPath, punctuatedPath)
  await page.evaluate((end) => window.selectSource(end), punctuatedPath.length)
  await editor.pressSequentially(' again')
  assert.equal(await text(), punctuatedPath + ' again')
  await setDraft(
    '# Heading @src/file.ts here\n\nCode `@src/file.ts `\n\n[`model:codex/gpt`](https://example.com)',
  )
  assert.equal(await editor.locator('.dovo-composer-reference').count(), 0)
  assert.equal(
    await text(),
    '# Heading @src/file.ts here\n\nCode `@src/file.ts `\n\n[`model:codex/gpt`](https://example.com)',
  )
  const harnessDraft =
    '`model:agent%3Awork/same-model` `model:acp%3Amy-install/same-model` `model:agent%3Amissing/same-model`'
  await setDraft(harnessDraft)
  await editor.locator('svg[data-harness="claude"]').waitFor()
  assert.equal(await editor.locator('svg[data-harness="claude"]').getAttribute('fill'), '#d97757')
  assert.equal(await editor.locator('svg[data-harness="acp"]').count(), 1)
  assert.equal(await editor.locator('[data-reference-kind="model"]').count(), 3)
  assert.equal(await editor.locator('[data-reference-kind="model"] svg').count(), 2)
  assert.equal(await text(), harnessDraft)
  // Existing chips must resolve again when scoped settings arrive, with no draft edit.
  await page.evaluate(() => window.setReferenceAgents([]))
  await editor.locator('svg[data-harness="claude"]').waitFor({ state: 'detached' })
  await page.evaluate(() => window.setReferenceAgents([{ id: 'work', provider: 'opencode' }]))
  await editor.locator('svg[data-harness="opencode"]').waitFor()
  assert.equal(await editor.locator('[data-reference-kind="model"]').count(), 3)
  assert.equal(await text(), harnessDraft)
  await page.evaluate(() => {
    window.failCatalog = false
  })
  await setDraft('')
  await editor.pressSequentially('@opus')
  await page.getByRole('option').filter({ hasText: 'Claude Code + Claude Opus' }).click()
  const opus = editor.locator('[data-reference-kind="model"]')
  const opusSource = '`model:harness%3Aclaude/opus` '
  assert.equal(await text(), opusSource)
  await opus.locator('svg[data-harness="claude"]').waitFor({ timeout: 3000 })
  assert.equal(await opus.innerText(), 'Claude Code + opus')
  await editor.pressSequentially('compare this')
  assert.equal(await text(), opusSource + 'compare this')
  assert.equal(await opus.innerText(), 'Claude Code + opus')
  const savedOpus = '`model:harness%3Aclaude/opus `'
  await setDraft(savedOpus)
  await opus.locator('svg[data-harness="claude"]').waitFor()
  assert.equal(await opus.innerText(), 'Claude Code + opus')

  // Supported runtimes expose inline reasoning options via click, ArrowRight/ArrowLeft, and direct queries.
  await page.evaluate(() => {
    window.workspace.snapshot = {
      modelMentionsSupported: true,
      modelMentionReasoningSupported: true,
    }
  })
  await setDraft('')
  await editor.pressSequentially('@gpt')

  const efforts = page.getByRole('radiogroup', { name: 'Reasoning effort for Codex + GPT Exact' })
  const extra = efforts.getByRole('radio', { name: /^Extra/ })
  await extra.waitFor()
  assert.equal(
    await page.locator('[role="listbox"] [role="radio"], [role="listbox"] [role="group"]').count(),
    0,
  )
  assert.equal(await page.locator('[role="option"] [role="option"]').count(), 0)
  await extra.click()
  const reasoningSource = '`model:harness%3Acodex/gpt%2Fexact?reasoning=xhigh` '
  assert.equal(await text(), reasoningSource)
  const reasoningChip = editor.locator('[data-reference-kind="model"]')
  await reasoningChip.locator('svg[data-harness="codex"]').waitFor()
  assert.equal(await reasoningChip.innerText(), 'Codex + gpt/exact · Extra')
  // One undo removes the mention, and redo restores it.
  await page.keyboard.press('ControlOrMeta+z')
  assert.equal(await text(), '@gpt')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  assert.equal(await text(), reasoningSource)
  await editor.press('ControlOrMeta+a')
  const copiedReasoning = await editor.evaluate((element) => {
    const clipboardData = new DataTransfer()
    element.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
    )
    return clipboardData.getData('text/plain')
  })
  assert.equal(copiedReasoning, reasoningSource)

  // The remembered level is selected and Enter inserts it.
  const active = () =>
    editor.evaluate(
      (el) => document.getElementById(el.getAttribute('aria-activedescendant'))?.textContent,
    )
  await setDraft('')
  await editor.pressSequentially('@gpt')
  await extra.waitFor()
  assert.equal(await extra.getAttribute('aria-checked'), 'true')
  await page.getByText('Last used', { exact: true }).waitFor()
  await page.keyboard.press('Enter')
  assert.equal(await text(), reasoningSource)

  // Provider default clears the remembered level. ArrowRight then starts on the model default.
  await setDraft('')
  await editor.pressSequentially('@gpt')
  await efforts.getByRole('radio', { name: 'Default' }).click()
  assert.equal(await text(), '`model:harness%3Acodex/gpt%2Fexact` ')
  await setDraft('')
  await editor.pressSequentially('@gpt')
  await extra.waitFor()
  assert.equal(await extra.getAttribute('aria-checked'), 'false')
  await page.keyboard.press('ArrowRight')
  assert.equal(await active(), 'High')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await active(), 'Low')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await active(), 'Default')
  await page.keyboard.press('Alt+3')
  assert.equal(await active(), 'Extra')
  await page.keyboard.press('Alt+2')
  await page.keyboard.press('Enter')
  assert.equal(await text(), '`model:harness%3Acodex/gpt%2Fexact?reasoning=high` ')

  // The chip changes effort in place; undo restores it.
  await editor.pressSequentially('compare')
  await reasoningChip.click()
  const dialog = page.getByRole('dialog', { name: 'Change reasoning effort' })
  await dialog.getByRole('radio', { name: /^Extra/ }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await text(), reasoningSource + 'compare')
  await page.keyboard.press('ControlOrMeta+z')
  assert.equal(await text(), '`model:harness%3Acodex/gpt%2Fexact?reasoning=high` compare')
  await reasoningChip.click()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await editor.evaluate((el) => el === document.activeElement), true)

  // Direct reasoning queries still work, with a space or a separator.
  for (const query of ['@gpt-extra', '@gpt extra']) {
    await setDraft('')
    await editor.pressSequentially(query)
    await page.getByRole('option').filter({ hasText: 'Codex + GPT Exact · Extra' }).waitFor()
    await page.keyboard.press('Enter')
    assert.equal(await text(), reasoningSource)
  }
  await setDraft('')
  await editor.pressSequentially('@gpt:')
  await page.getByRole('option').filter({ hasText: 'Codex + GPT Exact · Low' }).click()
  assert.equal(await text(), '`model:harness%3Acodex/gpt%2Fexact?reasoning=low` ')

  // Lists continue with Enter, then leave and send.
  const sent = await page.evaluate(() => window.submits.length)
  await setDraft('')
  await editor.pressSequentially('- first')
  await page.keyboard.press('Enter')
  await editor.pressSequentially('second')
  assert.equal(await text(), '- first\n- second')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  assert.equal(await editor.locator('ul + p').count(), 1)
  assert.equal(await page.evaluate(() => window.submits.length), sent)
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.submits.length), sent + 1)
  await setDraft('- one')
  await editor.locator('li').click()
  await page.keyboard.press('ControlOrMeta+Enter')
  assert.equal(await page.evaluate(() => window.submits.length), sent + 2)

  // A trailing code block can be left with ArrowDown or Cmd/Ctrl+Enter.
  for (const key of ['ArrowDown', 'ControlOrMeta+Enter']) {
    await setDraft('```ts\nconst a = 1\n```')
    await editor.locator('pre code').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('const b = 2')
    await page.keyboard.press(key)
    await page.keyboard.type('below')
    assert.equal(await text(), '```ts\nconst a = 1\nconst b = 2\n```\n\nbelow')
  }

  // Math previews away from the caret, and the exact source stays in the draft.
  await setDraft('')
  await editor.pressSequentially('It is $O(n \\log n)$ fast')
  await editor.locator('.dovo-math-preview math').waitFor()
  assert.equal(await editor.locator('.dovo-math-source').first().isVisible(), false)
  assert.equal(await text(), 'It is $O(n \\log n)$ fast')
  await editor.locator('.dovo-math-preview').click()
  await editor.locator('.dovo-math-preview').waitFor({ state: 'detached' })
  await page.keyboard.type('!')
  assert.equal(await text(), 'It is $O(n \\log n)!$ fast')

  // A pasted patch keeps its one-space context line even when the clipboard also has HTML.
  const patch = '@@ -1,3 +1,3 @@\n-old\n+new\n \n keep'
  await setDraft('')
  await editor.click()
  await editor.evaluate((element, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    clipboardData.setData('text/html', '<pre>' + value + '</pre>')
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
  }, patch)
  assert.equal(await text(), '```diff\n' + patch + '\n```')
  await page.keyboard.press('ControlOrMeta+z')
  assert.equal(await text(), '')
  // The popup keeps one line per model on a narrow pane.
  await page.setViewportSize({ width: 420, height: 700 })
  await setDraft('')
  await editor.pressSequentially('@gpt')
  await extra.waitFor()
  await setDraft(savedOpus)
  await opus.locator('svg[data-harness="claude"]').waitFor()
  await editor.press('ControlOrMeta+Shift+m')
  assert.equal(await source.inputValue(), savedOpus)
  await page.evaluate(() => {
    window.workspace.connected = true
    window.workspace.connection = { address: 'http://localhost:5235', token: 'fixture-token' }
    window.workspace.snapshot = { antigravitySkillMentionsSupported: true }
    window.setGoalProvider('acp')
    window.setAntigravity(true)
  })
  await source.fill('$plugin')
  await page.getByRole('option').filter({ hasText: 'plugin-review' }).click()
  assert.equal(await text(), '$plugin-review ')
  assert.deepEqual(errors, [])
  console.log('Rich composer browser checks passed')
} finally {
  await browser.close()
}
