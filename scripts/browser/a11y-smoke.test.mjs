import test from 'node:test'
import assert from 'node:assert/strict'
import {
  auditAccessibilitySnapshot,
  assertDialogFocusTrap,
  extractAccessibilitySnapshotFromDocument,
} from './a11y-smoke.mjs'

void test('auditAccessibilitySnapshot accepts clean controls, named modal dialogs, and unique IDs', () => {
  const violations = auditAccessibilitySnapshot({
    controls: [
      {
        tag: 'button',
        accessibleName: 'Send task',
        hasTitleOnly: false,
        tabIndex: 0,
        selector: 'button[data-testid="send"]',
      },
      {
        tag: 'input',
        accessibleName: 'Search threads',
        hasTitleOnly: false,
        selector: 'input#search',
      },
      {
        tag: 'button',
        role: 'switch',
        accessibleName: 'Enable notifications',
        hasTitleOnly: false,
        selector: 'button[role="switch"]',
      },
    ],
    dialogs: [
      {
        selector: 'div[role="dialog"]',
        accessibleName: 'Settings',
        ariaModal: 'true',
        isNativeModal: false,
      },
    ],
    duplicateIds: [],
    brokenIdRefs: [],
  })
  assert.deepEqual(violations, [])
})

void test('auditAccessibilitySnapshot catches unlabeled controls, native title-only controls, positive tabindex, unnamed dialogs, duplicate IDs, and broken ARIA IDREFs', () => {
  const violations = auditAccessibilitySnapshot({
    controls: [
      { tag: 'button', accessibleName: '', hasTitleOnly: true, selector: 'button.icon-only' },
      { tag: 'input', accessibleName: '', hasTitleOnly: false, selector: 'input#placeholder-only' },
      {
        tag: 'div',
        role: 'textbox',
        accessibleName: '',
        hasTitleOnly: false,
        selector: 'div[role="textbox"]',
      },
      { tag: 'a', accessibleName: 'Docs', hasTitleOnly: false, tabIndex: 3, selector: 'a.docs' },
    ],
    dialogs: [
      { selector: 'div[role="dialog"]', accessibleName: '', ariaModal: null, isNativeModal: false },
    ],
    duplicateIds: ['composer-input'],
    brokenIdRefs: [
      {
        selector: 'button#tooltip-trigger',
        attribute: 'aria-describedby',
        missingIds: ['dovo-tooltip-42'],
      },
    ],
  })
  const rules = violations.map((v) => v.rule).sort()
  assert.deepEqual(rules, [
    'dialog-accessible-name',
    'dialog-modal-semantics',
    'interactive-accessible-name',
    'interactive-accessible-name',
    'interactive-accessible-name',
    'no-native-title-only-control',
    'no-positive-tabindex',
    'unique-dom-ids',
    'valid-aria-idrefs',
  ])
})

void test('assertDialogFocusTrap passes when Tab/Shift+Tab cycle inside dialog and Escape restores trigger focus', async () => {
  const focusOrder = ['button#close', 'input#name', 'button#save']
  let idx = 0
  let open = true
  let onTrigger = false

  const mockPage = {
    keyboard: {
      async press(key) {
        if (key === 'Tab') idx = (idx + 1) % focusOrder.length
        else if (key === 'Shift+Tab') idx = (idx - 1 + focusOrder.length) % focusOrder.length
        else if (key === 'Escape') {
          open = false
          onTrigger = true
        }
      },
    },
    async evaluate() {
      return {
        dialogVisible: open,
        focusInsideDialog: open,
        focusOnTrigger: onTrigger,
        activeDescriptor: open ? focusOrder[idx] : 'button#open-dialog',
      }
    },
  }

  await assertDialogFocusTrap(mockPage, {
    dialogSelector: '[role="dialog"]',
    triggerSelector: 'button#open-dialog',
  })
})

void test('assertDialogFocusTrap rejects a modal dialog whose Tab key leaks focus outside', async () => {
  let step = 0
  const leakyPage = {
    keyboard: {
      async press() {
        step += 1
      },
    },
    async evaluate() {
      return {
        dialogVisible: true,
        focusInsideDialog: step === 0,
        focusOnTrigger: false,
        activeDescriptor: step === 0 ? 'button#inside' : 'a#outside-background',
      }
    },
  }

  await assert.rejects(
    () =>
      assertDialogFocusTrap(leakyPage, {
        dialogSelector: '[role="dialog"]',
      }),
    /escaped dialog/i,
  )
})

void test('extractAccessibilitySnapshotFromDocument honors name-from-content for button[role=radio], rejects placeholder-only input, and rejects unnamed dialogs with body text', () => {
  const makeEl = ({ tag, attrs = {}, textContent = '', id = '', type = '', value = '' }) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id,
    type,
    value,
    hidden: false,
    disabled: false,
    isContentEditable: false,
    textContent,
    getAttribute(name) {
      if (name === 'id') return id || null
      return Object.hasOwn(attrs, name) ? attrs[name] : null
    },
    getBoundingClientRect() {
      return { width: 100, height: 32 }
    },
    closest() {
      return null
    },
    querySelector() {
      return null
    },
    matches() {
      return false
    },
  })

  const radioBtn = makeEl({
    tag: 'button',
    attrs: { role: 'radio' },
    textContent: 'Compact',
  })
  const placeholderInput = makeEl({
    tag: 'input',
    type: 'text',
    attrs: { placeholder: 'Filter items' },
  })
  const unnamedDialog = makeEl({
    tag: 'div',
    attrs: { role: 'dialog', 'aria-modal': 'true' },
    textContent: 'Cancel Save',
  })
  const namedDialog = makeEl({
    tag: 'div',
    attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dlg-title' },
    textContent: 'Settings Cancel Save',
  })
  const titleEl = makeEl({ tag: 'h2', id: 'dlg-title', textContent: 'Settings' })

  const root = {
    querySelectorAll(sel) {
      if (sel.includes('button')) return [radioBtn, placeholderInput]
      if (sel.includes('dialog')) return [unnamedDialog, namedDialog]
      if (sel === '[id]') return [titleEl]
      return []
    },
  }
  const prevDoc = globalThis.document
  const prevStyle = globalThis.getComputedStyle
  globalThis.document = {
    body: root,
    querySelector() {
      return root
    },
    getElementById(id) {
      return id === 'dlg-title' ? titleEl : null
    },
  }
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible' })
  try {
    const snapshot = extractAccessibilitySnapshotFromDocument('#storybook-root')
    assert.equal(snapshot.controls[0].accessibleName, 'Compact')
    assert.equal(snapshot.controls[1].accessibleName, '')
    assert.equal(snapshot.dialogs[0].accessibleName, '')
    assert.equal(snapshot.dialogs[1].accessibleName, 'Settings')
    const violations = auditAccessibilitySnapshot(snapshot)
    assert.deepEqual(
      violations.map((v) => v.rule),
      ['interactive-accessible-name', 'dialog-accessible-name'],
    )
  } finally {
    globalThis.document = prevDoc
    globalThis.getComputedStyle = prevStyle
  }
})
