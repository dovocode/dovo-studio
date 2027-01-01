import assert from 'node:assert/strict'

/**
 * Automated accessibility & keyboard focus-trap smoke checks for Playwright verification scripts.
 * Splits pure rule evaluation (`auditAccessibilitySnapshot`) from Playwright DOM inspection
 * (`assertAccessibilitySmoke`, `assertDialogFocusTrap`) so rules are unit-testable without a browser.
 */

/**
 * Evaluate a serialized DOM accessibility snapshot and return structured violations.
 * @param {{
 *   controls?: Array<{
 *     tag: string
 *     role?: string | null
 *     accessibleName: string
 *     hasTitleOnly?: boolean
 *     tabIndex?: number
 *     selector: string
 *   }>
 *   dialogs?: Array<{
 *     selector: string
 *     accessibleName: string
 *     ariaModal?: string | null
 *     isNativeModal?: boolean
 *   }>
 *   duplicateIds?: string[]
 *   brokenIdRefs?: Array<{
 *     selector: string
 *     attribute: string
 *     missingIds: string[]
 *   }>
 * }} snapshot
 * @param {{ allowTitleOnly?: boolean }} [options]
 */
export function auditAccessibilitySnapshot(snapshot, options = {}) {
  const violations = []
  const allowTitleOnly = options.allowTitleOnly === true

  for (const control of snapshot.controls ?? []) {
    if (!control.accessibleName.trim()) {
      violations.push({
        rule: 'interactive-accessible-name',
        selector: control.selector,
        detail: `Interactive <${control.tag}>${control.role ? ` (role="${control.role}")` : ''} has no accessible name.`,
      })
    }
    if (!allowTitleOnly && control.hasTitleOnly) {
      violations.push({
        rule: 'no-native-title-only-control',
        selector: control.selector,
        detail: `Interactive <${control.tag}> relies on a native title attribute instead of an accessible label or tooltip.`,
      })
    }
    if (typeof control.tabIndex === 'number' && control.tabIndex > 0) {
      violations.push({
        rule: 'no-positive-tabindex',
        selector: control.selector,
        detail: `Interactive <${control.tag}> sets tabindex=${control.tabIndex}, disrupting natural keyboard order.`,
      })
    }
  }

  for (const dialog of snapshot.dialogs ?? []) {
    if (!dialog.accessibleName.trim()) {
      violations.push({
        rule: 'dialog-accessible-name',
        selector: dialog.selector,
        detail: 'Visible dialog is missing aria-label or aria-labelledby.',
      })
    }
    if (dialog.ariaModal !== 'true' && !dialog.isNativeModal) {
      violations.push({
        rule: 'dialog-modal-semantics',
        selector: dialog.selector,
        detail: 'Visible dialog should declare aria-modal="true" or use native modal semantics.',
      })
    }
  }

  for (const dupId of snapshot.duplicateIds ?? []) {
    violations.push({
      rule: 'unique-dom-ids',
      selector: `#${dupId}`,
      detail: `Duplicate DOM id "${dupId}" breaks label and ARIA references.`,
    })
  }

  for (const ref of snapshot.brokenIdRefs ?? []) {
    violations.push({
      rule: 'valid-aria-idrefs',
      selector: ref.selector,
      detail: `Attribute ${ref.attribute} references missing DOM id(s): ${ref.missingIds.join(', ')}.`,
    })
  }

  return violations
}

/**
 * Browser-context DOM extractor for `collectAccessibilitySnapshot`.
 * Exported so unit tests can exercise DOM name/dialog/IDREF collection directly without Playwright.
 * @param {string} selector
 */
export function extractAccessibilitySnapshotFromDocument(selector) {
  const root = document.querySelector(selector) ?? document.body
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const labelTextFromIds = (ids) =>
    (ids ?? '')
      .trim()
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ')

  const textEntryRoles = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton', 'slider'])
  const nameFromContentRoles = new Set([
    'button',
    'link',
    'tab',
    'menuitem',
    'option',
    'radio',
    'checkbox',
    'switch',
    'treeitem',
  ])
  const formControlRoles = new Set([...textEntryRoles, 'switch', 'checkbox', 'radio'])
  const tagOf = (el) => el.tagName.toLowerCase()

  const isNativeInput = (el) => tagOf(el) === 'input'
  const isNativeFormField = (el) => {
    const tag = tagOf(el)
    return (
      tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(el.isContentEditable)
    )
  }

  const isFormControl = (el) =>
    isNativeFormField(el) || formControlRoles.has(el.getAttribute('role') ?? '')

  const supportsNameFromContent = (el) => {
    const role = el.getAttribute('role') ?? ''
    if (role) return nameFromContentRoles.has(role)
    const tag = tagOf(el)
    return tag === 'button' || tag === 'a'
  }

  const computeLabelAssociation = (el) => {
    if (el.id) {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(el.id) : el.id
      const forLabel = document.querySelector(`label[for="${escaped}"]`)
      if (forLabel?.textContent?.trim()) return forLabel.textContent.trim()
    }
    const wrapping = el.closest?.('label')
    if (wrapping?.textContent?.trim()) return wrapping.textContent.trim()
    return ''
  }

  const computeControlName = (el) => {
    const ariaLabel = el.getAttribute('aria-label')?.trim()
    if (ariaLabel) return ariaLabel
    const labelledBy = labelTextFromIds(el.getAttribute('aria-labelledby'))
    if (labelledBy) return labelledBy
    if (isFormControl(el)) {
      const associated = computeLabelAssociation(el)
      if (associated) return associated
      if (
        isNativeInput(el) &&
        (el.type === 'button' || el.type === 'submit' || el.type === 'reset') &&
        (el.value ?? '').trim()
      ) {
        return el.value.trim()
      }
      // Roles such as button[role="radio"|"checkbox"|"switch"] support W3C AccName from content.
      // Text inputs, textareas, selects, and textbox/combobox roles never fall back to placeholder or content.
      if (!supportsNameFromContent(el)) return ''
    }
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (text) return text
    const imgAlt = el.querySelector?.('img[alt]')?.getAttribute('alt')?.trim()
    if (imgAlt) return imgAlt
    return ''
  }

  const computeDialogName = (el) => {
    // Per W3C AccName, dialogs do not compute names from descendant body text.
    const ariaLabel = el.getAttribute('aria-label')?.trim()
    if (ariaLabel) return ariaLabel
    const labelledBy = labelTextFromIds(el.getAttribute('aria-labelledby'))
    if (labelledBy) return labelledBy
    const title = el.getAttribute('title')?.trim()
    if (title) return title
    return ''
  }

  const describeEl = (el) => {
    const tag = tagOf(el)
    const testId = el.getAttribute('data-testid')
    if (testId) return `${tag}[data-testid="${testId}"]`
    if (el.id) return `${tag}#${el.id}`
    const role = el.getAttribute('role')
    return role ? `${tag}[role="${role}"]` : tag
  }

  const interactiveSelector = [
    'button',
    'a[href]',
    'input:not([type="hidden"])',
    'select',
    'textarea',
    '[contenteditable="true"]',
    '[contenteditable=""]',
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="textbox"]',
    '[role="searchbox"]',
    '[role="combobox"]',
    '[role="switch"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[tabindex]',
  ].join(', ')

  const controls = []
  for (const el of root.querySelectorAll(interactiveSelector)) {
    if (!isVisible(el)) continue
    if (el.disabled) continue
    if (el.getAttribute('aria-disabled') === 'true') continue
    const tabAttr = el.getAttribute('tabindex')
    const tabIndex = tabAttr !== null ? Number(tabAttr) : undefined
    const tag = tagOf(el)
    if (tabIndex === -1 && tag !== 'button' && tag !== 'a' && !isFormControl(el)) {
      continue
    }
    const accessibleName = computeControlName(el)
    const title = el.getAttribute('title')?.trim() ?? ''
    controls.push({
      tag,
      role: el.getAttribute('role'),
      accessibleName,
      hasTitleOnly: Boolean(title) && !accessibleName,
      tabIndex: Number.isFinite(tabIndex) ? tabIndex : undefined,
      selector: describeEl(el),
    })
  }

  const dialogs = []
  for (const el of root.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')) {
    if (!isVisible(el)) continue
    dialogs.push({
      selector: describeEl(el),
      accessibleName: computeDialogName(el),
      ariaModal: el.getAttribute('aria-modal'),
      isNativeModal: tagOf(el) === 'dialog' && Boolean(el.matches?.(':modal')),
    })
  }

  const seenIds = new Set()
  const dupIds = new Set()
  for (const el of root.querySelectorAll('[id]')) {
    const id = (el.id ?? '').trim()
    if (!id) continue
    if (seenIds.has(id)) dupIds.add(id)
    else seenIds.add(id)
  }

  const brokenIdRefs = []
  for (const el of root.querySelectorAll('[aria-describedby], [aria-labelledby], label[for]')) {
    if (!isVisible(el)) continue
    for (const attribute of ['aria-describedby', 'aria-labelledby', 'for']) {
      const raw = el.getAttribute(attribute)?.trim()
      if (!raw) continue
      const missingIds = raw.split(/\s+/).filter((id) => id && !document.getElementById(id))
      if (missingIds.length > 0) {
        brokenIdRefs.push({
          selector: describeEl(el),
          attribute,
          missingIds,
        })
      }
    }
  }

  return { controls, dialogs, duplicateIds: [...dupIds], brokenIdRefs }
}

/**
 * Inspect the live page DOM under `rootSelector` and return a normalized accessibility snapshot.
 * @param {import('playwright').Page} page
 * @param {string} [rootSelector]
 */
export async function collectAccessibilitySnapshot(page, rootSelector = '#storybook-root, body') {
  return page.evaluate(extractAccessibilitySnapshotFromDocument, rootSelector)
}

/**
 * Run automated accessibility smoke assertions against a rendered Playwright page.
 * @param {import('playwright').Page} page
 * @param {{ rootSelector?: string, label?: string, allowTitleOnly?: boolean }} [options]
 */
export async function assertAccessibilitySmoke(page, options = {}) {
  const snapshot = await collectAccessibilitySnapshot(page, options.rootSelector)
  const violations = auditAccessibilitySnapshot(snapshot, options)
  const prefix = options.label ? `${options.label}: ` : ''
  assert.deepEqual(
    violations,
    [],
    `${prefix}Accessibility smoke violations:\n${JSON.stringify(violations, null, 2)}`,
  )
  return snapshot
}

/**
 * Assert that a visible modal dialog traps keyboard focus on Tab / Shift+Tab
 * and optionally closes & restores focus on Escape.
 * @param {import('playwright').Page} page
 * @param {{
 *   dialogSelector: string
 *   triggerSelector?: string
 *   maxTabs?: number
 *   closeWithEscape?: boolean
 * }} options
 */
export async function assertDialogFocusTrap(page, options) {
  const { dialogSelector, triggerSelector, maxTabs = 30, closeWithEscape = true } = options
  const activeState = () =>
    page.evaluate(
      ({ dialogSel, triggerSel }) => {
        const dialog = document.querySelector(dialogSel)
        const active = document.activeElement
        const trigger = triggerSel ? document.querySelector(triggerSel) : null
        return {
          dialogVisible: Boolean(dialog),
          focusInsideDialog: Boolean(dialog && active && dialog.contains(active)),
          focusOnTrigger: Boolean(
            trigger && active && (active === trigger || trigger.contains(active)),
          ),
          activeDescriptor: active
            ? `${active.tagName.toLowerCase()}#${active.id || active.getAttribute('data-testid') || active.getAttribute('aria-label') || ''}`
            : 'none',
        }
      },
      { dialogSel: dialogSelector, triggerSel: triggerSelector ?? null },
    )

  const initial = await activeState()
  assert.equal(initial.dialogVisible, true, `Expected dialog ${dialogSelector} to be open`)
  assert.equal(
    initial.focusInsideDialog,
    true,
    `Focus must enter dialog ${dialogSelector} when opened (active: ${initial.activeDescriptor})`,
  )

  const visited = new Set([initial.activeDescriptor])
  let wrapped = false
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab')
    const state = await activeState()
    assert.equal(
      state.focusInsideDialog,
      true,
      `Tab #${i + 1} escaped dialog ${dialogSelector} to ${state.activeDescriptor}`,
    )
    if (visited.has(state.activeDescriptor) && visited.size >= 1) {
      wrapped = true
      break
    }
    visited.add(state.activeDescriptor)
  }
  assert.equal(
    wrapped,
    true,
    `Tab cycle did not wrap inside ${dialogSelector} within ${maxTabs} presses`,
  )

  await page.keyboard.press('Shift+Tab')
  const afterShiftTab = await activeState()
  assert.equal(
    afterShiftTab.focusInsideDialog,
    true,
    `Shift+Tab escaped dialog ${dialogSelector} to ${afterShiftTab.activeDescriptor}`,
  )

  if (closeWithEscape) {
    await page.keyboard.press('Escape')
    const afterEscape = await activeState()
    assert.equal(afterEscape.dialogVisible, false, `Escape did not close dialog ${dialogSelector}`)
    if (triggerSelector) {
      assert.equal(
        afterEscape.focusOnTrigger,
        true,
        `Escape did not restore focus to trigger ${triggerSelector} (active: ${afterEscape.activeDescriptor})`,
      )
    }
  }
}
