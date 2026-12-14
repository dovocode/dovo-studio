import type { BrowserContactField } from '@dovo/protocol'

// Runs in the main frame's isolated world. No values are read back from the page.
export function fillBrowserContact(
  url: string,
  fields: { field: BrowserContactField; value: string }[],
) {
  if (location.href !== url || !isSecureContext || window !== window.top) return -1
  const remaining = new Map(fields.map(({ field, value }) => [field, value]))
  let count = 0
  for (const input of document.querySelectorAll<HTMLInputElement>('input[autocomplete]')) {
    const field = input.autocomplete.toLowerCase().split(/\s+/).at(-1) as BrowserContactField
    const value = remaining.get(field)
    if (
      !value ||
      !['text', 'email', 'tel'].includes(input.type) ||
      input.value ||
      input.readOnly ||
      input.matches(':disabled') ||
      input.closest('[inert],[hidden],[aria-hidden=true]') ||
      input.form?.autocomplete === 'off' ||
      !input.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      !input.isConnected ||
      location.href !== url
    )
      continue
    const bounds = input.getBoundingClientRect()
    if (
      bounds.width < 8 ||
      bounds.height < 8 ||
      bounds.right <= 0 ||
      bounds.bottom <= 0 ||
      bounds.left >= innerWidth ||
      bounds.top >= innerHeight
    )
      continue
    const x = (Math.max(bounds.left, 0) + Math.min(bounds.right, innerWidth)) / 2
    const y = (Math.max(bounds.top, 0) + Math.min(bounds.bottom, innerHeight)) / 2
    if (document.elementFromPoint(x, y) !== input) continue
    input.value = value
    remaining.delete(field)
    count++
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  return count
}
