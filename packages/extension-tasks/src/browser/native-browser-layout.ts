import type { BrowserPreviewInputBridge } from '@dovo/protocol'

const floatingOverlays =
  'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], .studio-tooltip, [data-preview-dragging="true"], [data-inline-artifact] [data-preview-overlay="true"], [data-browser-viewport] > [data-preview-overlay="true"]'
const overlays = `details[open], ${floatingOverlays}`

/** A transparent Studio surface still receives clicks over native sibling views.
 * Keep the backdrop's return action reachable when its DOM is clipped for live painting. */
export function onNativeBrowserBackgroundClick(
  slot: HTMLElement,
  onReturn: () => void,
  previewKey?: string,
  nativeInput?: BrowserPreviewInputBridge,
) {
  let awaitingInput = false
  const blurred = () => {
    awaitingInput = true
  }
  const background = (event: MouseEvent) => {
    if (event.target instanceof Node && slot.contains(event.target)) return true
    if (event.target !== document.body && event.target !== document.documentElement) return false
    const bounds = nativeBrowserBounds(slot)
    return (
      !!bounds &&
      event.clientX >= bounds.left &&
      event.clientX < bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY < bounds.bottom
    )
  }
  const pressed = (event: PointerEvent) => {
    if (!background(event)) awaitingInput = false
  }
  const keyed = (event: KeyboardEvent) => {
    if (!['Alt', 'Meta', 'Shift', 'Control'].includes(event.key)) awaitingInput = false
  }
  const focused = (event: FocusEvent) => {
    if (
      awaitingInput &&
      event.target instanceof Element &&
      previewKey &&
      event.target
        .closest('[data-browser-opener-toolbar]')
        ?.getAttribute('data-browser-opener-toolbar') === previewKey
    )
      event.stopPropagation()
  }
  const clicked = (event: MouseEvent) => {
    if (event.button === 0 && background(event) && (!event.detail || !awaitingInput)) onReturn()
    awaitingInput = false
  }
  const unsubscribe = nativeInput?.((input) => {
    if (input.type === 'window-blur') blurred()
    else if (input.key === previewKey) {
      if (input.type === 'opener-click' && !awaitingInput) onReturn()
      awaitingInput = false
    }
  })
  // A WebContentsView can lose DOM focus to a sibling view inside the same desktop window.
  // Electron reports actual window deactivation. Web clients use their document's focus.
  const webBlur = () => {
    if (!document.hasFocus()) blurred()
  }
  if (!nativeInput) window.addEventListener('blur', webBlur)
  document.addEventListener('pointerdown', pressed, true)
  document.addEventListener('keydown', keyed, true)
  document.addEventListener('focusin', focused, true)
  document.addEventListener('click', clicked)
  return () => {
    unsubscribe?.()
    window.removeEventListener('blur', webBlur)
    document.removeEventListener('pointerdown', pressed, true)
    document.removeEventListener('keydown', keyed, true)
    document.removeEventListener('focusin', focused, true)
    document.removeEventListener('click', clicked)
  }
}

const frameListeners = new Set<() => void>()
const directStyleTargets = new WeakSet<Element>()

/** Run a preview frame layout update synchronously inside the same animation frame. */
export function onNativeBrowserFrameLayout(listener: () => void) {
  frameListeners.add(listener)
  return () => {
    frameListeners.delete(listener)
  }
}

export function notifyNativeBrowserLayout() {
  for (const listener of frameListeners) listener()
}

/** Mutate a dragged preview's inline frame styles without scheduling a trailing MutationObserver frame. */
export function updateNativeBrowserPreviewElement(element: HTMLElement, mutate: () => void) {
  if (frameListeners.size) {
    directStyleTargets.add(element)
    try {
      mutate()
    } finally {
      queueMicrotask(() => directStyleTargets.delete(element))
    }
    notifyNativeBrowserLayout()
    return
  }
  mutate()
}

/** Streaming in another pane cannot move this browser. Portalled overlays can. */
export function observeNativeBrowserLayout(
  slot: HTMLElement,
  schedule: () => void,
  options?: { observeMutations?: boolean },
) {
  const root = slot.closest('[data-native-browser-layout]') ?? slot
  const resize = new ResizeObserver(schedule)
  resize.observe(slot)
  if (options?.observeMutations === false) {
    return () => {
      resize.disconnect()
    }
  }
  if (root !== slot) resize.observe(root)
  const beforeStyle = document.createElement('div').style
  const afterStyle = document.createElement('div').style
  const relevant = (records: MutationRecord[]) =>
    records.some((record) => {
      const target = record.target
      if (!(target instanceof Element)) return false
      if (record.attributeName === 'style' && directStyleTargets.has(target)) return false
      if (record.attributeName === 'style' && target.contains(root)) {
        beforeStyle.cssText = record.oldValue ?? ''
        afterStyle.cssText = target.getAttribute('style') ?? ''
        beforeStyle.removeProperty('clip-path')
        afterStyle.removeProperty('clip-path')
        if (beforeStyle.cssText === afterStyle.cssText) return false
      }
      if (root.contains(target) || target.contains(root) || target.closest(floatingOverlays))
        return true
      if (record.type === 'attributes')
        return (
          target.matches('details, dialog') ||
          !!target.querySelector(floatingOverlays) ||
          ['role', 'aria-modal', 'data-preview-dragging', 'data-preview-overlay'].includes(
            record.attributeName ?? '',
          ) ||
          (record.attributeName === 'class' &&
            !!record.oldValue?.split(/\s+/).includes('studio-tooltip'))
        )
      return [...record.addedNodes, ...record.removedNodes].some(
        (node) =>
          node instanceof Element &&
          (node.contains(root) || node.matches(overlays) || !!node.querySelector(overlays)),
      )
    })
  const mutations = new MutationObserver((records) => {
    if (relevant(records)) schedule()
  })
  mutations.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: [
      'open',
      'hidden',
      'style',
      'class',
      'role',
      'aria-modal',
      'data-state',
      'data-preview-dragging',
      'data-preview-overlay',
    ],
  })
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', schedule, true)
  return () => {
    resize.disconnect()
    mutations.disconnect()
    window.removeEventListener('resize', schedule)
    window.removeEventListener('scroll', schedule, true)
  }
}

/** Native views must fit the visible slot, including its scrolling/clipping containers. */
export function nativeBrowserBounds(slot: HTMLElement) {
  if (!slot.checkVisibility({ visibilityProperty: true })) return
  const box = slot.getBoundingClientRect()
  let left = Math.max(0, box.left)
  let top = Math.max(0, box.top)
  let right = Math.min(innerWidth, box.right)
  let bottom = Math.min(innerHeight, box.bottom)
  for (let parent = slot.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    const clipX = /^(auto|scroll|hidden|clip)$/.test(style.overflowX)
    const clipY = /^(auto|scroll|hidden|clip)$/.test(style.overflowY)
    if (clipX || clipY) {
      const bounds = parent.getBoundingClientRect()
      if (clipX) {
        left = Math.max(left, bounds.left + parent.clientLeft)
        right = Math.min(right, bounds.left + parent.clientLeft + parent.clientWidth)
      }
      if (clipY) {
        top = Math.max(top, bounds.top + parent.clientTop)
        bottom = Math.min(bottom, bounds.top + parent.clientTop + parent.clientHeight)
      }
    }
    // A floating preview escapes the browser pane's scrolling/clipping containers.
    if (parent.matches('[data-preview-overlay="true"]') && style.position === 'fixed') break
  }
  if (right - left < 1 || bottom - top < 1) return
  return new DOMRect(left, top, right - left, bottom - top)
}

function draggingOverlayFor(slot: HTMLElement, rect: DOMRect) {
  const dragged = slot.closest<HTMLElement>('[data-preview-dragging="true"]')
  if (!dragged || !dragged.checkVisibility({ visibilityProperty: true })) return false
  const overlay = dragged.getBoundingClientRect()
  return (
    overlay.width > 0 &&
    overlay.height > 0 &&
    Math.min(rect.right, overlay.right) > Math.max(rect.left, overlay.left) &&
    Math.min(rect.bottom, overlay.bottom) > Math.max(rect.top, overlay.top)
  )
}

export function nativeBrowserOcclusion(slot: HTMLElement, rect: DOMRect) {
  if (draggingOverlayFor(slot, rect)) return 'overlay'
  let occlusion: 'tooltip' | 'overlay' | undefined
  // Backdrops can cover the browser even when their dialog sits elsewhere.
  const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
  if (hit && hit !== document.body && hit !== document.documentElement && !slot.contains(hit))
    occlusion = hit.closest('[role="tooltip"], .studio-tooltip') ? 'tooltip' : 'overlay'
  if (occlusion === 'overlay') return occlusion
  for (const element of document.querySelectorAll<HTMLElement>(overlays)) {
    if (
      (element.contains(slot) && !element.matches('[data-preview-dragging="true"]')) ||
      !element.checkVisibility({ visibilityProperty: true })
    )
      continue
    const overlay = element.getBoundingClientRect()
    if (!overlay.width || !overlay.height) continue
    if (element.matches('dialog[open], [aria-modal="true"]')) return 'overlay'
    const left = Math.max(rect.left, overlay.left)
    const right = Math.min(rect.right, overlay.right)
    const top = Math.max(rect.top, overlay.top)
    const bottom = Math.min(rect.bottom, overlay.bottom)
    if (right <= left || bottom <= top) continue
    if (element.matches('[data-preview-dragging="true"]') && element.contains(slot))
      return 'overlay'
    // Open disclosures and persistent panels underneath floating previews are not overlays.
    // Text-only tips deliberately ignore pointer events. Hit testing cannot see them,
    // but their painted bounds still cover the native page.
    if (
      element.matches('.studio-tooltip, [role="tooltip"]') &&
      getComputedStyle(element).pointerEvents === 'none'
    ) {
      occlusion = 'tooltip'
      continue
    }
    const above = [
      [(left + right) / 2, (top + bottom) / 2],
      [left + 0.5, top + 0.5],
      [right - 0.5, top + 0.5],
      [left + 0.5, bottom - 0.5],
      [right - 0.5, bottom - 0.5],
    ].some(([x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit !== null && element.contains(hit)
    })
    if (!above) continue
    if (!element.matches('[role="tooltip"], .studio-tooltip')) return 'overlay'
    occlusion = 'tooltip'
  }
  return occlusion
}

function subtractRect(rect: DOMRect, cover: DOMRect): DOMRect[] {
  const left = Math.max(rect.left, cover.left)
  const right = Math.min(rect.right, cover.right)
  const top = Math.max(rect.top, cover.top)
  const bottom = Math.min(rect.bottom, cover.bottom)
  if (left >= right || top >= bottom) return [rect]
  return [
    new DOMRect(rect.left, rect.top, rect.width, top - rect.top),
    new DOMRect(rect.left, bottom, rect.width, rect.bottom - bottom),
    new DOMRect(rect.left, top, left - rect.left, bottom - top),
    new DOMRect(right, top, rect.right - right, bottom - top),
  ].filter((part) => part.width > 0 && part.height > 0)
}

const holes = new WeakMap<
  HTMLElement,
  {
    previous: string
    applied: string
    rects: Map<symbol, DOMRect[]>
  }
>()

type OverlaySnapshot = { element: HTMLElement; rect: DOMRect }
type BatchRootState = {
  overlays?: OverlaySnapshot[]
  unclipped?: { previous: string }
  dirty: boolean
}
type HoleBatch = { roots: Map<HTMLElement, BatchRootState> }

let activeHoleBatch: HoleBatch | undefined

function getBatchRoot(batch: HoleBatch, root: HTMLElement): BatchRootState {
  let entry = batch.roots.get(root)
  if (!entry) {
    entry = { dirty: false }
    batch.roots.set(root, entry)
  }
  return entry
}

function paintHoleRoot(root: HTMLElement) {
  const state = holes.get(root)
  if (!state) return
  // Overlapping panes must cut one hole, not cancel each other under the evenodd rule.
  const rects: DOMRect[] = []
  for (const rect of [...state.rects.values()].flat()) {
    let parts = [rect]
    for (const existing of rects) parts = parts.flatMap((part) => subtractRect(part, existing))
    rects.push(...parts)
  }
  const bounds = root.getBoundingClientRect()
  const paths = rects.map((rect) => {
    const left = rect.left - bounds.left,
      top = rect.top - bounds.top
    const right = rect.right - bounds.left,
      bottom = rect.bottom - bounds.top
    return `${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px, 0px 0px`
  })
  const next = paths.length
    ? `polygon(evenodd, 0px 0px, ${bounds.width}px 0px, ${bounds.width}px ${bounds.height}px, 0px ${bounds.height}px, 0px 0px, ${paths.join(', ')})`
    : state.previous
  if (root.style.clipPath !== next) root.style.clipPath = next
  // CSS serializes fractional coordinates with less precision. Keep the applied
  // value so hit testing and cleanup recognize the clip that we own.
  state.applied = root.style.clipPath
  if (!state.rects.size) holes.delete(root)
}

/** Coalesce multiple native-hole reads and writes on the same root into a single overlay scan and clip-path paint. */
export function batchNativeBrowserHoles<T>(run: () => T): T {
  if (activeHoleBatch) return run()
  const batch: HoleBatch = { roots: new Map() }
  activeHoleBatch = batch
  try {
    return run()
  } finally {
    activeHoleBatch = undefined
    for (const [root, entry] of batch.roots) {
      if (entry.dirty) paintHoleRoot(root)
      else if (entry.unclipped && root.style.clipPath !== entry.unclipped.previous) {
        root.style.clipPath = entry.unclipped.previous
      }
    }
  }
}

function shouldSkipUnknownPanelHitTest(slot?: HTMLElement | null) {
  if (!slot) return false
  if (slot.closest('[data-preview-dragging="true"]')) return true
  return (
    slot.hasAttribute('data-browser-preview-background') &&
    !!slot.closest('[data-browser-viewport]')?.querySelector('[data-preview-dragging="true"]')
  )
}

/** Leave native page slots transparent. Keep inline menus painted, as well as body portals. */
export function nativeBrowserHole(slot?: HTMLElement | null) {
  const appRoot = document.getElementById('root')
  const root =
    slot && !appRoot?.contains(slot)
      ? (slot.closest<HTMLElement>('[data-preview-overlay]') ?? appRoot)
      : appRoot
  const key = Symbol()
  const paint = () => {
    if (!root) return
    paintHoleRoot(root)
  }
  return {
    occlusion(rect: DOMRect) {
      if (!slot) return
      if (draggingOverlayFor(slot, rect)) return 'overlay'
      const state = root ? holes.get(root) : undefined
      const batch = root ? activeHoleBatch : undefined
      const batchEntry = batch && root ? getBatchRoot(batch, root) : undefined
      const current = root?.style.clipPath
      const unclipped = !!(root && state && !batchEntry?.unclipped && current === state.applied)
      // Hit-test the real UI, not the transparent hole we painted last frame. This
      // matters for floating previews: their hole exposes a different pane below.
      if (unclipped && root && state) {
        root.style.clipPath = state.previous
        if (batchEntry && current !== undefined) batchEntry.unclipped = { previous: current }
      }
      try {
        return nativeBrowserOcclusion(slot, rect)
      } finally {
        if (!batchEntry && unclipped && root && current !== undefined) root.style.clipPath = current
      }
    },
    update(rect: DOMRect | undefined) {
      if (!root) return
      let state = holes.get(root)
      if (!state && !rect) return
      if (!state) {
        state = { previous: root.style.clipPath, applied: '', rects: new Map() }
        holes.set(root, state)
      }
      const batch = activeHoleBatch
      const batchEntry = batch ? getBatchRoot(batch, root) : undefined
      if (rect) {
        let visibleOverlays = batchEntry?.overlays
        if (!visibleOverlays) {
          visibleOverlays = []
          for (const element of root.querySelectorAll<HTMLElement>(overlays)) {
            if (!element.checkVisibility({ visibilityProperty: true })) continue
            visibleOverlays.push({ element, rect: element.getBoundingClientRect() })
          }
          if (batchEntry) batchEntry.overlays = visibleOverlays
        }
        let parts = [rect]
        for (const { element, rect: cover } of visibleOverlays) {
          if (slot && element.contains(slot)) continue
          parts = parts.flatMap((part) => subtractRect(part, cover))
        }
        if (slot && !shouldSkipUnknownPanelHitTest(slot)) {
          const previous = root.style.clipPath
          const didUnclip = !batchEntry?.unclipped && previous !== state.previous
          if (didUnclip) {
            root.style.clipPath = state.previous
            if (batchEntry) batchEntry.unclipped = { previous }
          }
          try {
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            // An unknown inline panel must remain visible until it has an explicit overlay role.
            if (hit && root.contains(hit) && !slot.contains(hit) && !hit.closest(overlays))
              parts = []
          } finally {
            if (!batchEntry && didUnclip && root.style.clipPath !== previous)
              root.style.clipPath = previous
          }
        }
        state.rects.set(key, parts)
        if (batchEntry) batchEntry.dirty = true
        else paint()
      } else if (state.rects.delete(key)) {
        if (batchEntry) batchEntry.dirty = true
        else paint()
      }
    },
    dispose() {
      if (!root) return
      const state = holes.get(root)
      if (!state) return
      state.rects.delete(key)
      if (root.style.clipPath === state.applied) paint()
    },
  }
}
