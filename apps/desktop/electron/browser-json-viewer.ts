import { highlightFilteredBrowserJson } from '@dovo/studio-core/browser-json-format'
import { createBrowserJsonFilter } from './browser-json-filter'

export function formatJsonByteSize(text: string): string {
  const byteLength =
    typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length
  if (byteLength < 1024) return `${byteLength} B`
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`
  return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`
}

function formatJsonPathSegment(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
    ? `.${key}`
    : `['${key.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}']`
}

/** Return the exact RFC-9535 JSONPath for the N-th object property token in valid JSON text. */
export function buildJsonPathFromPropertyIndex(
  jsonText: string,
  targetPropertyIndex: number,
): string | null {
  if (targetPropertyIndex < 0) return null
  type Frame =
    | { kind: 'object'; pendingKey: string | null }
    | { kind: 'array'; index: number; expectElement: boolean }
  const stack: Frame[] = []
  let propertyCount = 0
  let i = 0
  const len = jsonText.length

  const skipWs = () => {
    while (i < len && /\s/.test(jsonText[i]!)) i++
  }

  const readString = (): string => {
    const start = i
    i++ // opening quote
    while (i < len) {
      const ch = jsonText[i]!
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === '"') {
        i++
        break
      }
      i++
    }
    try {
      return JSON.parse(jsonText.slice(start, i)) as string
    } catch {
      return jsonText.slice(start + 1, Math.max(start + 1, i - 1))
    }
  }

  const currentPathWithKey = (key: string): string => {
    let path = '$'
    for (const frame of stack) {
      if (frame.kind === 'object' && frame.pendingKey !== null) {
        path += formatJsonPathSegment(frame.pendingKey)
      } else if (frame.kind === 'array') {
        path += `[${frame.index}]`
      }
    }
    return path + formatJsonPathSegment(key)
  }

  while (i < len) {
    skipWs()
    if (i >= len) break
    const ch = jsonText[i]!
    const top = stack[stack.length - 1]
    if (ch === '{') {
      if (top?.kind === 'array' && top.expectElement) top.expectElement = false
      stack.push({ kind: 'object', pendingKey: null })
      i++
    } else if (ch === '}') {
      stack.pop()
      const parent = stack[stack.length - 1]
      if (parent?.kind === 'object') parent.pendingKey = null
      i++
    } else if (ch === '[') {
      if (top?.kind === 'array' && top.expectElement) top.expectElement = false
      stack.push({ kind: 'array', index: 0, expectElement: true })
      i++
    } else if (ch === ']') {
      stack.pop()
      const parent = stack[stack.length - 1]
      if (parent?.kind === 'object') parent.pendingKey = null
      i++
    } else if (ch === ',') {
      if (top?.kind === 'array') {
        top.index += 1
        top.expectElement = true
      } else if (top?.kind === 'object') {
        top.pendingKey = null
      }
      i++
    } else if (ch === ':') {
      i++
    } else if (ch === '"') {
      const value = readString()
      skipWs()
      const isPropertyKey = top?.kind === 'object' && jsonText[i] === ':'
      if (isPropertyKey) {
        if (propertyCount === targetPropertyIndex) {
          return currentPathWithKey(value)
        }
        propertyCount++
        top.pendingKey = value
      } else {
        if (top?.kind === 'array' && top.expectElement) top.expectElement = false
        if (top?.kind === 'object') top.pendingKey = null
      }
    } else {
      if (top?.kind === 'array' && top.expectElement) top.expectElement = false
      while (i < len && !/[\s,\]}]/.test(jsonText[i]!)) i++
      if (top?.kind === 'object') top.pendingKey = null
    }
  }
  return null
}

/** Produce a compact depth-limited JSON preview by folding nested objects/arrays beyond maxDepth. */
export function collapseJsonAtDepth(jsonText: string, maxDepth = 2): string {
  const parsed: unknown = JSON.parse(jsonText)
  const indent = (level: number) => '  '.repeat(level)
  const renderNode = (value: unknown, depth: number): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value)
    if (Array.isArray(value)) {
      if (value.length === 0) return '[]'
      if (depth >= maxDepth) {
        return `[ /* ${value.length} ${value.length === 1 ? 'item' : 'items'} */ ]`
      }
      const items = value.map((entry) => `${indent(depth + 1)}${renderNode(entry, depth + 1)}`)
      return `[\n${items.join(',\n')}\n${indent(depth)}]`
    }
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    if (depth >= maxDepth) {
      return `{ /* ${entries.length} ${entries.length === 1 ? 'key' : 'keys'} */ }`
    }
    const fields = entries.map(
      ([key, entry]) =>
        `${indent(depth + 1)}${JSON.stringify(key)}: ${renderNode(entry, depth + 1)}`,
    )
    return `{\n${fields.join(',\n')}\n${indent(depth)}}`
  }
  return renderNode(parsed, 0)
}

/** Runs in an isolated world; only escaped syntax markup enters the document. */
export function installJsonViewer({
  source,
  formatted,
  html,
}: {
  source: string
  formatted: string
  html: string
}) {
  if ((document.querySelector('pre')?.textContent ?? document.body?.textContent) !== source) return
  const filterJson = createBrowserJsonFilter(source)
  document.documentElement.dataset.dovoJson = ''
  const header = document.createElement('header')
  const title = document.createElement('strong')
  title.textContent = 'JSON'
  const sizeBadge = document.createElement('span')
  sizeBadge.className = 'dovo-json-meta'
  sizeBadge.textContent = formatJsonByteSize(source)
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.textContent = 'Raw'
  toggle.setAttribute('aria-label', 'Show raw JSON')
  const foldToggle = document.createElement('button')
  foldToggle.type = 'button'
  foldToggle.textContent = 'Collapse depth 2'
  foldToggle.setAttribute('aria-label', 'Collapse JSON beyond depth 2')
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.textContent = 'Copy'
  copy.setAttribute('aria-label', 'Copy JSON')
  const download = document.createElement('button')
  download.type = 'button'
  download.textContent = 'Download .json'
  download.setAttribute('aria-label', 'Download JSON')
  const form = document.createElement('form')
  const input = document.createElement('input')
  input.type = 'search'
  input.placeholder = 'JSONPath, e.g. $.data.items[*] (click any key to insert)'
  input.setAttribute('aria-label', 'JSONPath filter')
  input.setAttribute('aria-describedby', 'dovo-json-filter-status')
  input.autocomplete = 'off'
  input.spellcheck = false
  const clear = document.createElement('button')
  clear.type = 'button'
  clear.textContent = 'Clear'
  clear.disabled = true
  clear.setAttribute('aria-label', 'Clear JSONPath filter')
  const status = document.createElement('span')
  status.id = 'dovo-json-filter-status'
  status.setAttribute('role', 'status')
  status.textContent = 'Showing full response'
  const code = document.createElement('code')
  code.innerHTML = html
  const pre = document.createElement('pre')
  pre.append(code)
  let raw = false
  let collapsed = false
  let selection = { source, formatted, count: 1 as number | null }
  const render = () => {
    if (raw) {
      code.textContent = selection.source
    } else if (collapsed) {
      try {
        code.textContent = collapseJsonAtDepth(selection.formatted, 2)
      } catch {
        code.innerHTML =
          selection.source === source ? html : highlightFilteredBrowserJson(selection.formatted)
      }
    } else {
      code.innerHTML =
        selection.source === source ? html : highlightFilteredBrowserJson(selection.formatted)
    }
    sizeBadge.textContent = `${formatJsonByteSize(selection.source)}${selection.count !== null && input.value.trim() && input.value.trim() !== '$' ? ` · ${selection.count} match${selection.count === 1 ? '' : 'es'}` : ''}`
    toggle.textContent = raw ? 'Formatted' : 'Raw'
    toggle.setAttribute('aria-label', raw ? 'Show formatted JSON' : 'Show raw JSON')
    foldToggle.disabled = raw
    foldToggle.textContent = collapsed ? 'Expand all' : 'Collapse depth 2'
    foldToggle.setAttribute(
      'aria-label',
      collapsed ? 'Expand all JSON nodes' : 'Collapse JSON beyond depth 2',
    )
    copy.textContent = 'Copy'
  }
  let pending: ReturnType<typeof setTimeout> | undefined
  const apply = () => {
    clearTimeout(pending)
    clear.disabled = !input.value
    try {
      const result = filterJson(input.value)
      selection = result
      input.removeAttribute('aria-invalid')
      status.removeAttribute('data-error')
      status.textContent =
        !input.value.trim() || input.value.trim() === '$'
          ? 'Showing full response'
          : result.count === 0
            ? 'No matches'
            : `${result.count} match${result.count === 1 ? '' : 'es'}`
      render()
    } catch (error) {
      input.setAttribute('aria-invalid', 'true')
      status.dataset.error = ''
      status.textContent = `Invalid JSONPath: ${error instanceof Error ? error.message : 'Check the expression'}. Showing the previous result.`
    }
  }
  code.onclick = (event) => {
    if (raw || collapsed) return
    const target = event.target as HTMLElement | null
    const propEl = target?.closest('.dovo-json-property')
    if (!propEl) return
    const allProps = Array.from(code.querySelectorAll('.dovo-json-property'))
    const propIndex = allProps.indexOf(propEl)
    if (propIndex < 0) return
    const path = buildJsonPathFromPropertyIndex(selection.formatted, propIndex)
    if (!path) return
    const fullPath =
      input.value.trim() && input.value.trim() !== '$' && selection.source !== source ? path : path
    input.value = fullPath
    void navigator.clipboard?.writeText(fullPath).catch(() => undefined)
    apply()
    status.textContent = `${status.textContent} · Copied ${fullPath}`
  }
  input.oninput = () => {
    clear.disabled = !input.value
    clearTimeout(pending)
    pending = setTimeout(apply, 180)
  }
  input.onkeydown = (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    input.value = ''
    apply()
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    apply()
  }
  clear.onclick = () => {
    input.value = ''
    apply()
    input.focus()
  }
  toggle.onclick = () => {
    raw = !raw
    render()
  }
  foldToggle.onclick = () => {
    collapsed = !collapsed
    render()
  }
  copy.onclick = () => {
    void navigator.clipboard.writeText(raw ? selection.source : selection.formatted).then(
      () => {
        copy.textContent = 'Copied'
      },
      () => {
        copy.textContent = 'Could not copy'
      },
    )
  }
  download.onclick = () => {
    const content = raw ? selection.source : selection.formatted
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download =
      input.value.trim() && input.value.trim() !== '$' ? 'filtered.json' : 'response.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  form.append(input, clear)
  header.append(title, sizeBadge, form, foldToggle, toggle, copy, download, status)
  document.body.replaceChildren(header, pre)
}
