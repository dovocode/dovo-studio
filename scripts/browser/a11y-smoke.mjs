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

  return violations
}

/**
 * Inspect the live page DOM under `rootSelector` and return a normalized accessibility snapshot.
 * @param {import('playwright').Page} page
 * @param {string} [rootSelector]
 */
export async function collectAccessibilitySnapshot(page, rootSelector = '#storybook-root, body') {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector) ?? document.body
    const isVisible = (el) => {
      if (!(el instanceof HTMLElement)) return false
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

    const computeName = (el) => {
      const ariaLabel = el.getAttribute('aria-label')?.trim()
      if (ariaLabel) return ariaLabel
      const labelledBy = labelTextFromIds(el.getAttribute('aria-labelledby'))
      if (labelledBy) return labelledBy
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      ) {
        if (el.id) {
          const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
          if (forLabel?.textContent?.trim()) return forLabel.textContent.trim()
        }
        const wrapping = el.closest('label')
        if (wrapping?.textContent?.trim()) return wrapping.textContent.trim()
        if (el instanceof HTMLInputElement && el.placeholder?.trim()) return el.placeholder.trim()
      }
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) return text
      const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt')?.trim()
      if (imgAlt) return imgAlt
      return ''
    }

    const describeEl = (el) => {
      const tag = el.tagName.toLowerCase()
      const testId = el.getAttribute('data-testid')
      if (testId) return `${tag}[data-testid="${testId}"]`
      if (el.id) return `${tag}#${el.id}`
      const role = el.getAttribute('role')
      return role ? `${tag}[role="${role}"]` : tag
    }

    const interactiveSelector =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [tabindex]'
    const controls = []
    for (const el of root.querySelectorAll(interactiveSelector)) {
      if (!isVisible(el)) continue
      if (el instanceof HTMLButtonElement && el.disabled) continue
      if (el.getAttribute('aria-disabled') === 'true') continue
      const tabAttr = el.getAttribute('tabindex')
      const tabIndex = tabAttr !== null ? Number(tabAttr) : undefined
      if (tabIndex === -1 && el.tagName !== 'BUTTON' && el.tagName !== 'A') continue
      const accessibleName = computeName(el)
      const title = el.getAttribute('title')?.trim() ?? ''
      controls.push({
        tag: el.tagName.toLowerCase(),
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
        accessibleName: computeName(el),
        ariaModal: el.getAttribute('aria-modal'),
        isNativeModal: el.tagName === 'DIALOG' && el.matches(':modal'),
      })
    }

    const seenIds = new Set()
    const dupIds = new Set()
    for (const el of root.querySelectorAll('[id]')) {
      const id = el.id.trim()
      if (!id) continue
      if (seenIds.has(id)) dupIds.add(id)
      else seenIds.add(id)
    }

    return { controls, dialogs, duplicateIds: [...dupIds] }
  }, rootSelector)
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
