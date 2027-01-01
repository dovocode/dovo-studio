import test from 'node:test'
import assert from 'node:assert/strict'
import { auditAccessibilitySnapshot, assertDialogFocusTrap } from './a11y-smoke.mjs'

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
  })
  assert.deepEqual(violations, [])
})

void test('auditAccessibilitySnapshot catches unlabeled controls, native title-only controls, positive tabindex, unnamed dialogs, and duplicate IDs', () => {
  const violations = auditAccessibilitySnapshot({
    controls: [
      { tag: 'button', accessibleName: '', hasTitleOnly: true, selector: 'button.icon-only' },
      { tag: 'a', accessibleName: 'Docs', hasTitleOnly: false, tabIndex: 3, selector: 'a.docs' },
    ],
    dialogs: [
      { selector: 'div[role="dialog"]', accessibleName: '', ariaModal: null, isNativeModal: false },
    ],
    duplicateIds: ['composer-input'],
  })
  const rules = violations.map((v) => v.rule).sort()
  assert.deepEqual(rules, [
    'dialog-accessible-name',
    'dialog-modal-semantics',
    'interactive-accessible-name',
    'no-native-title-only-control',
    'no-positive-tabindex',
    'unique-dom-ids',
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
