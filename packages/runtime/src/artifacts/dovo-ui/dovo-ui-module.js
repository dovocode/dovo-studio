import React, { useId, useMemo, useState, useSyncExternalStore } from 'react'
import { render as renderPele } from 'pele'

const TONE_COLOR = {
  neutral: 'var(--preview-foreground)',
  info: 'var(--preview-accent)',
  note: 'var(--preview-accent)',
  success: '#16a34a',
  warning: '#d97706',
  danger: '#dc2626',
  error: '#dc2626',
  done: '#16a34a',
  active: 'var(--preview-accent)',
  pending: 'var(--preview-border)',
}

const GAP_PX = { sm: '8px', md: '12px', lg: '18px' }
const toneStyle = (tone) => ({ '--dovo-tone': TONE_COLOR[tone] || TONE_COLOR.info })

export function Grid({ cols = 2, children, style, ...rest }) {
  const safeCols = Math.max(1, Math.min(4, Number(cols) || 2))
  return React.createElement(
    'div',
    { className: 'dovo-ui-grid', style: { '--dovo-cols': safeCols, ...style }, ...rest },
    children,
  )
}

export function Stack({ gap = 'md', children, style, ...rest }) {
  return React.createElement(
    'div',
    {
      className: 'dovo-ui-stack',
      style: { '--dovo-gap': GAP_PX[gap] || GAP_PX.md, ...style },
      ...rest,
    },
    children,
  )
}

export function Row({ gap = 'md', children, style, ...rest }) {
  return React.createElement(
    'div',
    {
      className: 'dovo-ui-row',
      style: { '--dovo-gap': GAP_PX[gap] || GAP_PX.md, ...style },
      ...rest,
    },
    children,
  )
}

export function Badge({ label, tone = 'info', children, ...rest }) {
  return React.createElement(
    'span',
    { className: 'dovo-ui-badge', style: toneStyle(tone), ...rest },
    label ?? children,
  )
}

export function Card({ title, subtitle, badge, tone = 'neutral', href, children, ...rest }) {
  const head =
    title || subtitle || badge
      ? React.createElement(
          'div',
          { className: 'dovo-ui-card-head' },
          React.createElement(
            'div',
            null,
            title
              ? href
                ? React.createElement(
                    'a',
                    {
                      href,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      className: 'dovo-ui-card-title',
                    },
                    title,
                  )
                : React.createElement('div', { className: 'dovo-ui-card-title' }, title)
              : null,
            subtitle
              ? React.createElement('div', { className: 'dovo-ui-card-sub' }, subtitle)
              : null,
          ),
          badge
            ? React.createElement(Badge, { label: badge, tone: tone === 'neutral' ? 'info' : tone })
            : null,
        )
      : null
  return React.createElement('section', { className: 'dovo-ui-card', ...rest }, head, children)
}

export function Callout({ variant = 'info', tone, title, children, ...rest }) {
  const effective = variant || tone || 'info'
  return React.createElement(
    'aside',
    { className: 'dovo-ui-callout', style: toneStyle(effective), ...rest },
    title ? React.createElement('div', { className: 'dovo-ui-callout-title' }, title) : null,
    React.createElement('div', null, children),
  )
}

export function Metric({ label, value, delta, caption, tone = 'info', children, ...rest }) {
  return React.createElement(
    'div',
    { className: 'dovo-ui-metric', style: toneStyle(tone), ...rest },
    label ? React.createElement('div', { className: 'dovo-ui-metric-label' }, label) : null,
    React.createElement(
      'div',
      { className: 'dovo-ui-metric-value' },
      React.createElement('span', null, value ?? children),
      delta ? React.createElement('span', { className: 'dovo-ui-metric-delta' }, delta) : null,
    ),
    caption ? React.createElement('div', { className: 'dovo-ui-metric-cap' }, caption) : null,
  )
}

export function MetricGrid({ cols = 3, children, ...rest }) {
  return React.createElement(Grid, { cols, ...rest }, children)
}

export function Progress({ label, value = 0, max = 100, caption, tone = 'info', ...rest }) {
  const safeMax = Number(max) > 0 ? Number(max) : 100
  const safeVal = Math.max(0, Math.min(safeMax, Number(value) || 0))
  const pct = Math.round((safeVal / safeMax) * 100)
  return React.createElement(
    'div',
    { className: 'dovo-ui-progress', style: toneStyle(tone), ...rest },
    React.createElement(
      'div',
      { className: 'dovo-ui-progress-head' },
      React.createElement('span', null, label || 'Progress'),
      React.createElement('span', null, pct + '%'),
    ),
    React.createElement(
      'div',
      {
        className: 'dovo-ui-progress-track',
        role: 'progressbar',
        'aria-valuenow': safeVal,
        'aria-valuemin': 0,
        'aria-valuemax': safeMax,
      },
      React.createElement('div', {
        className: 'dovo-ui-progress-fill',
        style: { width: pct + '%' },
      }),
    ),
    caption ? React.createElement('div', { className: 'dovo-ui-metric-cap' }, caption) : null,
  )
}

export function Tab({ children }) {
  return React.createElement(React.Fragment, null, children)
}

export function Tabs({ defaultIndex = 0, children }) {
  const items = React.Children.toArray(children).filter((child) => React.isValidElement(child))
  const [active, setActive] = useState(Math.max(0, Math.min(items.length - 1, defaultIndex)))
  if (items.length === 0) return null
  const current = items[active] || items[0]
  return React.createElement(
    'div',
    { className: 'dovo-ui-tabs' },
    React.createElement(
      'div',
      { className: 'dovo-ui-tablist', role: 'tablist' },
      items.map((item, idx) =>
        React.createElement(
          'button',
          {
            key: idx,
            type: 'button',
            role: 'tab',
            className: 'dovo-ui-tab',
            'aria-selected': idx === active,
            onClick: () => setActive(idx),
          },
          item.props.label || item.props.title || 'Tab ' + (idx + 1),
          item.props.badge ? React.createElement(Badge, { label: item.props.badge }) : null,
        ),
      ),
    ),
    React.createElement(
      'div',
      { className: 'dovo-ui-tabpanel', role: 'tabpanel' },
      current.props.children,
    ),
  )
}

export function Details({ summary, title, open = false, children }) {
  return React.createElement(
    'details',
    { className: 'dovo-ui-details', open },
    React.createElement('summary', null, summary || title || 'Details'),
    React.createElement('div', { className: 'dovo-ui-details-body' }, children),
  )
}

export function Step({ title, status = 'done', children }) {
  const glyph = status === 'done' ? '✓' : status === 'error' ? '!' : status === 'active' ? '•' : '○'
  return React.createElement(
    'li',
    { className: 'dovo-ui-step', style: toneStyle(status) },
    React.createElement('span', { className: 'dovo-ui-step-dot', 'aria-hidden': 'true' }, glyph),
    React.createElement(
      'div',
      null,
      title ? React.createElement('div', { style: { fontWeight: 600 } }, title) : null,
      children ? React.createElement('div', { style: { opacity: 0.85 } }, children) : null,
    ),
  )
}

export function Steps({ children }) {
  return React.createElement('ol', { className: 'dovo-ui-steps' }, children)
}

export function Item({ label, keyName, value, children }) {
  return React.createElement(
    'div',
    { className: 'dovo-ui-kv-row' },
    React.createElement('span', { className: 'dovo-ui-kv-label' }, label ?? keyName ?? ''),
    React.createElement('span', { className: 'dovo-ui-kv-value' }, value ?? children ?? ''),
  )
}

export function KeyValue({ children }) {
  return React.createElement('div', { className: 'dovo-ui-kv' }, children)
}

export function Bar() {
  return null
}

export function BarChart({ title, unit = '', data, children }) {
  const items = data
    ? data.map((d) => ({
        label: String(d.label),
        value: Number(d.value) || 0,
        caption: d.caption,
        tone: d.tone || 'info',
      }))
    : React.Children.toArray(children)
        .filter((child) => React.isValidElement(child))
        .map((child) => ({
          label: String(child.props.label || ''),
          value: Number(child.props.value) || 0,
          caption: child.props.caption,
          tone: child.props.tone || 'info',
        }))
  const max = items.reduce((m, item) => Math.max(m, item.value), 0) || 1
  return React.createElement(
    'section',
    { className: 'dovo-ui-chart' },
    title ? React.createElement('div', { className: 'dovo-ui-chart-title' }, title) : null,
    items.map((item, idx) =>
      React.createElement(
        'div',
        { key: idx, className: 'dovo-ui-bar-row', style: toneStyle(item.tone) },
        React.createElement(
          'div',
          { className: 'dovo-ui-bar-head' },
          React.createElement('span', null, item.label),
          React.createElement('strong', null, String(item.value) + (unit ? ' ' + unit : '')),
        ),
        React.createElement(
          'div',
          { className: 'dovo-ui-bar-track' },
          React.createElement('div', {
            className: 'dovo-ui-bar-fill',
            style: { width: Math.max(0, Math.min(100, (item.value / max) * 100)) + '%' },
          }),
        ),
        item.caption
          ? React.createElement('div', { className: 'dovo-ui-metric-cap' }, item.caption)
          : null,
      ),
    ),
  )
}

export function DataTable({ columns = [], rows = [], searchable = false }) {
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState(null)
  const [desc, setDesc] = useState(false)
  const normalizedCols = columns.map((col) =>
    typeof col === 'string' ? { key: col, label: col } : col,
  )
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q
      ? rows.filter((row) =>
          normalizedCols.some((col) =>
            String(row[col.key] ?? '')
              .toLowerCase()
              .includes(q),
          ),
        )
      : rows
    if (!sortKey) return filtered
    return [...filtered].sort((a, b) => {
      const av = a[sortKey]
      const bv = b[sortKey]
      const numA = Number(av)
      const numB = Number(bv)
      const cmp =
        Number.isFinite(numA) && Number.isFinite(numB)
          ? numA - numB
          : String(av ?? '').localeCompare(String(bv ?? ''))
      return desc ? -cmp : cmp
    })
  }, [rows, query, sortKey, desc])
  const toggleSort = (key) => {
    if (sortKey === key) setDesc((v) => !v)
    else {
      setSortKey(key)
      setDesc(false)
    }
  }
  return React.createElement(
    'div',
    { className: 'dovo-ui-card' },
    searchable
      ? React.createElement('input', {
          type: 'search',
          placeholder: 'Filter rows…',
          value: query,
          onChange: (e) => setQuery(e.target.value),
          style: { width: '100%', marginBottom: 10 },
        })
      : null,
    React.createElement(
      'div',
      { style: { overflowX: 'auto' } },
      React.createElement(
        'table',
        null,
        React.createElement(
          'thead',
          null,
          React.createElement(
            'tr',
            null,
            normalizedCols.map((col) =>
              React.createElement(
                'th',
                { key: col.key },
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    onClick: () => toggleSort(col.key),
                    style: {
                      border: 0,
                      background: 'transparent',
                      padding: 0,
                      fontWeight: 600,
                      cursor: 'pointer',
                    },
                  },
                  col.label + (sortKey === col.key ? (desc ? ' ↓' : ' ↑') : ''),
                ),
              ),
            ),
          ),
        ),
        React.createElement(
          'tbody',
          null,
          visible.map((row, idx) =>
            React.createElement(
              'tr',
              { key: idx },
              normalizedCols.map((col) =>
                React.createElement('td', { key: col.key }, String(row[col.key] ?? '')),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

export function Divider({ label, tone = 'neutral', children }) {
  const text = label || textFromChildren(children)
  if (!text) return React.createElement('hr')
  return React.createElement(
    'div',
    {
      role: 'separator',
      style: { display: 'flex', alignItems: 'center', gap: 10, margin: '14px 0' },
    },
    React.createElement('span', {
      style: { flex: 1, height: 1, background: 'var(--preview-border)' },
    }),
    React.createElement(
      'span',
      {
        style: {
          fontSize: 11,
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
          color:
            tone === 'neutral'
              ? 'var(--preview-muted,var(--preview-foreground))'
              : TONE_COLOR[tone] || TONE_COLOR.info,
          opacity: tone === 'neutral' ? 0.7 : 1,
        },
      },
      text,
    ),
    React.createElement('span', {
      style: { flex: 1, height: 1, background: 'var(--preview-border)' },
    }),
  )
}

export function Button({ variant = 'secondary', children, className = '', ...rest }) {
  return React.createElement(
    'button',
    {
      type: 'button',
      className: 'dovo-ui-btn ' + (variant === 'primary' ? 'dovo-ui-btn-primary ' : '') + className,
      ...rest,
    },
    children,
  )
}

function textFromChildren(children) {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(textFromChildren).join('')
  if (React.isValidElement(children)) return textFromChildren(children.props.children)
  return ''
}

export function Mermaid({ title, caption, chart, children }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [showSource, setShowSource] = useState(false)
  const source = (typeof chart === 'string' ? chart : textFromChildren(children)).trim()
  const rendered = useMemo(() => {
    if (!source) return { svg: '', error: 'Empty Mermaid diagram' }
    try {
      const result = renderPele(source, {
        idPrefix: 'mdx-' + id,
        limit: 50000,
        maxEdges: 500,
        links: false,
        images: false,
      })
      return { svg: result.svg, error: null }
    } catch (err) {
      return { svg: '', error: err && err.message ? err.message : String(err) }
    }
  }, [source, id])
  return React.createElement(
    'figure',
    { className: 'dovo-ui-panel', style: { margin: '12px 0' } },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head' },
      React.createElement('span', null, title || 'Diagram'),
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'dovo-ui-btn',
          style: { padding: '3px 8px', fontSize: 11 },
          onClick: () => setShowSource((v) => !v),
        },
        showSource ? 'Diagram' : 'Source',
      ),
    ),
    showSource || rendered.error
      ? React.createElement(
          'div',
          null,
          rendered.error
            ? React.createElement(
                'div',
                { style: { padding: '8px 12px', fontSize: 12, color: '#dc2626' } },
                'Could not render diagram: ' + rendered.error,
              )
            : null,
          React.createElement(
            'pre',
            { className: 'dovo-ui-code' },
            React.createElement('code', null, source),
          ),
        )
      : React.createElement('div', {
          className: 'dovo-ui-mermaid',
          dangerouslySetInnerHTML: { __html: rendered.svg },
        }),
    caption
      ? React.createElement(
          'figcaption',
          {
            style: {
              padding: '8px 12px',
              borderTop: '1px solid var(--preview-border)',
              fontSize: 12,
              opacity: 0.72,
            },
          },
          caption,
        )
      : null,
  )
}

function simpleLineDiff(beforeText, afterText) {
  const a = String(beforeText).split('\n')
  const b = String(afterText).split('\n')
  const lines = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'context', text: a[i], oldLine: i + 1, newLine: j + 1 })
      i++
      j++
    } else if (i < a.length && (j >= b.length || b.indexOf(a[i], j) === -1)) {
      lines.push({ kind: 'remove', text: a[i], oldLine: i + 1 })
      i++
    } else if (j < b.length) {
      lines.push({ kind: 'add', text: b[j], newLine: j + 1 })
      j++
    }
  }
  return lines
}

export function Diff({ title, lang, before, after, children }) {
  const lines = useMemo(() => {
    if (before !== undefined && after !== undefined) return simpleLineDiff(before, after)
    const raw = textFromChildren(children).replace(/^\n+|\n+$/g, '')
    return raw.split(/\r?\n/).map((line) => {
      if (line.startsWith('@@') || line.startsWith('+++ ') || line.startsWith('--- '))
        return { kind: 'hunk', text: line }
      if (line.startsWith('+')) return { kind: 'add', text: line.slice(1) }
      if (line.startsWith('-')) return { kind: 'remove', text: line.slice(1) }
      return { kind: 'context', text: line.startsWith(' ') ? line.slice(1) : line }
    })
  }, [before, after, children])
  const added = lines.filter((l) => l.kind === 'add').length
  const removed = lines.filter((l) => l.kind === 'remove').length
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head' },
      React.createElement('span', null, title || (lang ? 'Diff (' + lang + ')' : 'Diff')),
      React.createElement(
        'span',
        { className: 'dovo-ui-panel-actions' },
        React.createElement('span', { style: { color: '#16a34a' } }, '+' + added),
        React.createElement('span', { style: { color: '#dc2626' } }, '-' + removed),
      ),
    ),
    React.createElement(
      'div',
      { className: 'dovo-ui-diff' },
      lines.map((line, idx) =>
        React.createElement(
          'div',
          {
            key: idx,
            className:
              'dovo-ui-diff-line ' +
              (line.kind === 'add'
                ? 'dovo-ui-diff-add'
                : line.kind === 'remove'
                  ? 'dovo-ui-diff-remove'
                  : line.kind === 'hunk'
                    ? 'dovo-ui-diff-hunk'
                    : ''),
          },
          React.createElement(
            'span',
            { className: 'dovo-ui-diff-gutter' },
            line.kind === 'add'
              ? '+'
              : line.kind === 'remove'
                ? '-'
                : line.kind === 'hunk'
                  ? '@@'
                  : ' ',
          ),
          React.createElement('span', null, line.text),
        ),
      ),
    ),
  )
}

export function CodeBlock({ title, lang, showLineNumbers = false, code, children }) {
  const [copied, setCopied] = useState(false)
  const text = (typeof code === 'string' ? code : textFromChildren(children)).replace(
    /^\n+|\n+$/g,
    '',
  )
  const lines = text.split(/\r?\n/)
  const copy = () => {
    if (navigator.clipboard) {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
        .catch(() => {})
    }
  }
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head' },
      React.createElement('span', null, title || lang || 'Code'),
      React.createElement(
        'span',
        { className: 'dovo-ui-panel-actions' },
        lang ? React.createElement(Badge, { label: lang, tone: 'neutral' }) : null,
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dovo-ui-btn',
            style: { padding: '2px 8px', fontSize: 11 },
            onClick: copy,
          },
          copied ? 'Copied' : 'Copy',
        ),
      ),
    ),
    React.createElement(
      'pre',
      { className: 'dovo-ui-code' },
      showLineNumbers
        ? lines.map((line, i) =>
            React.createElement(
              'div',
              { key: i, style: { display: 'flex', gap: 12 } },
              React.createElement(
                'span',
                {
                  style: { opacity: 0.45, userSelect: 'none', minWidth: '2em', textAlign: 'right' },
                },
                String(i + 1),
              ),
              React.createElement('span', null, line),
            ),
          )
        : React.createElement('code', null, text),
    ),
  )
}

export function Terminal({ title, command, exitCode, output, children }) {
  const body = (typeof output === 'string' ? output : textFromChildren(children)).replace(
    /^\n+|\n+$/g,
    '',
  )
  const hasExit = typeof exitCode === 'number' && Number.isFinite(exitCode)
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head' },
      React.createElement(
        'span',
        { style: { fontFamily: 'ui-monospace,monospace' } },
        command ? '$ ' + command : title || 'Terminal',
      ),
      hasExit
        ? React.createElement(Badge, {
            label: 'exit ' + exitCode,
            tone: exitCode === 0 ? 'success' : 'danger',
          })
        : null,
    ),
    React.createElement('pre', { className: 'dovo-ui-term' }, body || '(no output)'),
  )
}

export function Event({ time, title, status = 'done', children }) {
  return React.createElement(
    'li',
    { className: 'dovo-ui-event', style: toneStyle(status) },
    React.createElement('span', { className: 'dovo-ui-event-dot', 'aria-hidden': 'true' }),
    React.createElement(
      'div',
      { style: { flex: 1, minWidth: 0 } },
      React.createElement(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
        React.createElement('strong', null, title),
        time
          ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.65 } }, time)
          : null,
      ),
      children
        ? React.createElement('div', { style: { opacity: 0.85, marginTop: 2 } }, children)
        : null,
    ),
  )
}

export function Timeline({ title, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    title
      ? React.createElement(
          'div',
          { className: 'dovo-ui-panel-head' },
          React.createElement('span', null, title),
        )
      : null,
    React.createElement('ol', { className: 'dovo-ui-timeline' }, children),
  )
}

export function File({ name, badge, tone = 'neutral' }) {
  return React.createElement(
    'li',
    null,
    React.createElement(
      'div',
      { className: 'dovo-ui-tree-row' },
      React.createElement('span', { style: { opacity: 0.6 } }, '📄'),
      React.createElement('span', null, name),
      badge ? React.createElement(Badge, { label: badge, tone }) : null,
    ),
  )
}

export function Folder({ name, open = true, badge, tone = 'neutral', children }) {
  const [expanded, setExpanded] = useState(Boolean(open))
  return React.createElement(
    'li',
    null,
    React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => setExpanded((v) => !v),
        className: 'dovo-ui-tree-row',
        style: {
          border: 0,
          background: 'transparent',
          padding: '3px 0',
          cursor: 'pointer',
          fontWeight: 600,
        },
      },
      React.createElement('span', { style: { opacity: 0.6 } }, expanded ? '▾ 📁' : '▸ 📁'),
      React.createElement('span', null, name),
      badge ? React.createElement(Badge, { label: badge, tone }) : null,
    ),
    expanded && children ? React.createElement('ul', null, children) : null,
  )
}

export function FileTree({ title, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    title
      ? React.createElement(
          'div',
          { className: 'dovo-ui-panel-head' },
          React.createElement('span', null, title),
        )
      : null,
    React.createElement('ul', { className: 'dovo-ui-tree' }, children),
  )
}

export function Option({ title, subtitle, badge, tone = 'neutral', children }) {
  return React.createElement(Card, { title, subtitle, badge, tone }, children)
}

export function Compare({ title, children }) {
  return React.createElement(
    'section',
    { style: { margin: '12px 0' } },
    title
      ? React.createElement(
          'div',
          { style: { fontWeight: 600, fontSize: 13.5, marginBottom: 8 } },
          title,
        )
      : null,
    React.createElement('div', { className: 'dovo-ui-compare' }, children),
  )
}

export function TableRow({ values, cells }) {
  const src = values ?? cells
  const cols = Array.isArray(src)
    ? src.map((s) => String(s))
    : typeof src === 'string'
      ? src.split(src.includes('|') ? '|' : ',').map((s) => s.trim())
      : []
  return React.createElement(
    'tr',
    null,
    cols.map((c, idx) => React.createElement('td', { key: idx }, c)),
  )
}

export function Table({ title, headers, columns, children }) {
  const src = headers ?? columns
  const headCols = Array.isArray(src)
    ? src.map((s) => String(s))
    : typeof src === 'string'
      ? src
          .split(src.includes('|') ? '|' : ',')
          .map((s) => s.trim())
          .filter(Boolean)
      : []
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    title
      ? React.createElement(
          'div',
          { className: 'dovo-ui-panel-head' },
          React.createElement('span', null, title),
        )
      : null,
    React.createElement(
      'div',
      { style: { overflowX: 'auto' } },
      React.createElement(
        'table',
        { style: { margin: 0 } },
        headCols.length > 0
          ? React.createElement(
              'thead',
              null,
              React.createElement(
                'tr',
                null,
                headCols.map((h, i) => React.createElement('th', { key: i }, h)),
              ),
            )
          : null,
        React.createElement('tbody', null, children),
      ),
    ),
  )
}

const SEVERITY_TONE = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'info',
  info: 'neutral',
}

export function FileRef({ path, file, line, endLine, label }) {
  const target = path || file || ''
  const loc = line !== undefined ? (endLine ? ':' + line + '-' + endLine : ':' + line) : ''
  return React.createElement(
    'span',
    { className: 'dovo-ui-file-ref', title: target + loc },
    label ? label + ' (' + target + loc + ')' : target + loc,
  )
}

export function Finding({
  severity = 'info',
  title,
  file,
  path,
  line,
  endLine,
  rule,
  fix,
  children,
}) {
  const sev = String(severity).toLowerCase()
  const tone = SEVERITY_TONE[sev] || 'info'
  const filePath = file || path
  return React.createElement(
    'article',
    { className: 'dovo-ui-finding', style: toneStyle(tone) },
    React.createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
      React.createElement(Badge, { label: sev.toUpperCase(), tone }),
      title ? React.createElement('strong', { style: { fontSize: 13.5 } }, title) : null,
      rule ? React.createElement('code', { style: { fontSize: 11, opacity: 0.7 } }, rule) : null,
    ),
    filePath
      ? React.createElement(
          'div',
          { style: { marginTop: 8 } },
          React.createElement(FileRef, { path: filePath, line, endLine }),
        )
      : null,
    children
      ? React.createElement(
          'div',
          { style: { marginTop: 8, fontSize: 13, opacity: 0.88 } },
          children,
        )
      : null,
    fix
      ? React.createElement(
          'div',
          {
            style: {
              marginTop: 8,
              padding: '6px 10px',
              borderRadius: 8,
              background: 'color-mix(in srgb, #16a34a 12%, transparent)',
              fontSize: 12,
            },
          },
          React.createElement('strong', { style: { color: '#16a34a', marginRight: 6 } }, 'Fix:'),
          React.createElement('code', null, fix),
        )
      : null,
  )
}

export function ReviewList({ title, children }) {
  const count = React.Children.count(children)
  return React.createElement(
    'section',
    { style: { margin: '12px 0' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 8,
            },
          },
          React.createElement('strong', { style: { fontSize: 13.5 } }, title),
          React.createElement(Badge, {
            label: count + (count === 1 ? ' finding' : ' findings'),
            tone: 'neutral',
          }),
        )
      : null,
    children,
  )
}

export function CheckItem({ label, title, status, checked, note, children }) {
  const effective = status || (checked === true ? 'pass' : 'pending')
  const glyph =
    effective === 'pass' ? '✓' : effective === 'fail' ? '✕' : effective === 'skip' ? '−' : '○'
  const color =
    effective === 'pass'
      ? '#16a34a'
      : effective === 'fail'
        ? '#dc2626'
        : 'var(--preview-foreground)'
  return React.createElement(
    'li',
    null,
    React.createElement(
      'span',
      { style: { color, fontWeight: 700, width: 16, flexShrink: 0 } },
      glyph,
    ),
    React.createElement(
      'div',
      { style: { minWidth: 0, flex: 1 } },
      React.createElement(
        'div',
        {
          style: {
            fontWeight: 500,
            textDecoration: effective === 'skip' ? 'line-through' : 'none',
            opacity: effective === 'skip' ? 0.6 : 1,
          },
        },
        label || title || children,
      ),
      note || ((label || title) && children)
        ? React.createElement(
            'div',
            { style: { fontSize: 12, opacity: 0.72, marginTop: 2 } },
            note || children,
          )
        : null,
    ),
  )
}

export function Checklist({ title, children }) {
  const items = React.Children.toArray(children).filter((c) => React.isValidElement(c))
  const passed = items.filter((c) => c.props.status === 'pass' || c.props.checked === true).length
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head' },
      React.createElement('span', null, title || 'Checklist'),
      React.createElement(
        'span',
        {
          style: {
            fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
            fontSize: 11,
            opacity: 0.72,
          },
        },
        passed + '/' + items.length,
      ),
    ),
    React.createElement('ul', { className: 'dovo-ui-checklist' }, children),
  )
}

export function Request() {
  return null
}
export function Response() {
  return null
}

export function Http({ method = 'GET', path, url, status, duration, request, response, children }) {
  const upper = String(method).toUpperCase()
  let reqBody = request
  let resBody = response
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === Request) reqBody = textFromChildren(child.props.children)
    else if (child.type === Response) resBody = textFromChildren(child.props.children)
  })
  if (!resBody && !reqBody && typeof children === 'string') resBody = children.trim()
  const [tab, setTab] = useState(resBody ? 'response' : 'request')
  const active = tab === 'request' ? reqBody : resBody
  const methodTone =
    upper === 'POST'
      ? 'success'
      : upper === 'DELETE'
        ? 'danger'
        : upper === 'PUT' || upper === 'PATCH'
          ? 'warning'
          : 'info'
  const statusTone =
    status === undefined
      ? 'neutral'
      : Number(status) < 300
        ? 'success'
        : Number(status) < 400
          ? 'info'
          : Number(status) < 500
            ? 'warning'
            : 'danger'
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head', style: { flexWrap: 'wrap' } },
      React.createElement(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 } },
        React.createElement(Badge, { label: upper, tone: methodTone }),
        React.createElement(
          'code',
          { style: { fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' } },
          path || url || '/',
        ),
      ),
      React.createElement(
        'div',
        { className: 'dovo-ui-panel-actions' },
        status !== undefined
          ? React.createElement(Badge, { label: String(status), tone: statusTone })
          : null,
        duration
          ? React.createElement(
              'span',
              {
                style: {
                  fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                  fontSize: 11,
                  opacity: 0.7,
                },
              },
              duration,
            )
          : null,
      ),
    ),
    reqBody || resBody
      ? React.createElement(
          'div',
          null,
          reqBody && resBody
            ? React.createElement(
                'div',
                { className: 'dovo-ui-tablist', role: 'tablist' },
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': tab === 'request',
                    className: 'dovo-ui-tab',
                    onClick: () => setTab('request'),
                  },
                  'Request',
                ),
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': tab === 'response',
                    className: 'dovo-ui-tab',
                    onClick: () => setTab('response'),
                  },
                  'Response',
                ),
              )
            : null,
          active
            ? React.createElement(
                'pre',
                { className: 'dovo-ui-code' },
                React.createElement('code', null, active),
              )
            : null,
        )
      : null,
  )
}
export const Endpoint = Http

export function LogLine() {
  return null
}

export function Log({ title, entries, children }) {
  const [levelFilter, setLevelFilter] = useState('all')
  const [query, setQuery] = useState('')
  const allEntries = useMemo(() => {
    if (Array.isArray(entries)) return entries
    const out = []
    React.Children.forEach(children, (child) => {
      if (typeof child === 'string') {
        for (const line of child.split(/\r?\n/)) {
          const t = line.trim()
          if (t)
            out.push({
              level: /\bERR/i.test(t)
                ? 'error'
                : /\bWARN/i.test(t)
                  ? 'warn'
                  : /\bDEBUG/i.test(t)
                    ? 'debug'
                    : 'info',
              message: t,
            })
        }
      } else if (React.isValidElement(child)) {
        out.push({
          level: String(child.props.level || 'info').toLowerCase(),
          time: child.props.time || child.props.timestamp,
          source: child.props.source || child.props.tag,
          message: child.props.message || textFromChildren(child.props.children),
        })
      }
    })
    return out
  }, [entries, children])
  const visible = allEntries.filter((e) => {
    if (levelFilter !== 'all' && e.level !== levelFilter) return false
    if (query.trim()) {
      const q = query.trim().toLowerCase()
      return (
        String(e.message || '')
          .toLowerCase()
          .includes(q) ||
        String(e.source || '')
          .toLowerCase()
          .includes(q)
      )
    }
    return true
  })
  const levelColor = {
    error: '#dc2626',
    warn: '#d97706',
    info: 'var(--preview-accent)',
    debug: 'var(--preview-foreground)',
  }
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head', style: { flexWrap: 'wrap' } },
      React.createElement('span', null, title || 'Logs'),
      React.createElement(
        'div',
        { className: 'dovo-ui-panel-actions no-print', 'data-no-print': 'true' },
        ['all', 'error', 'warn', 'info', 'debug'].map((lvl) =>
          React.createElement(
            'button',
            {
              key: lvl,
              type: 'button',
              className: 'dovo-ui-btn',
              style: {
                padding: '2px 7px',
                fontSize: 11,
                fontWeight: levelFilter === lvl ? 700 : 500,
                borderColor: levelFilter === lvl ? 'var(--preview-accent)' : undefined,
              },
              onClick: () => setLevelFilter(lvl),
            },
            lvl.toUpperCase(),
          ),
        ),
        React.createElement('input', {
          type: 'search',
          value: query,
          onChange: (ev) => setQuery(ev.target.value),
          placeholder: 'Filter…',
          'aria-label': 'Filter log entries',
          style: { padding: '2px 8px', fontSize: 11, width: 120 },
        }),
      ),
    ),
    React.createElement(
      'div',
      {
        style: { maxHeight: 'min(320px, 50dvh)', overflow: 'auto', overscrollBehavior: 'contain' },
      },
      visible.map((e, idx) =>
        React.createElement(
          'div',
          { key: idx, className: 'dovo-ui-log-row' },
          e.time
            ? React.createElement('span', { style: { opacity: 0.6, flexShrink: 0 } }, e.time)
            : null,
          React.createElement(
            'span',
            {
              style: {
                color: levelColor[e.level] || levelColor.info,
                fontWeight: 700,
                textTransform: 'uppercase',
                fontSize: 10.5,
                flexShrink: 0,
              },
            },
            e.level,
          ),
          e.source
            ? React.createElement('span', { style: { opacity: 0.72, flexShrink: 0 } }, e.source)
            : null,
          React.createElement(
            'span',
            { style: { minWidth: 0, flex: 1, wordBreak: 'break-word' } },
            e.message,
          ),
        ),
      ),
    ),
  )
}

export function Sparkline({ label, value, delta, unit = '', tone = 'info', values, data }) {
  const raw = values ?? data
  const nums = Array.isArray(raw)
    ? raw.map(Number).filter(Number.isFinite)
    : typeof raw === 'string'
      ? raw
          .split(/[\s,|]+/)
          .map(Number)
          .filter(Number.isFinite)
      : []
  if (nums.length < 2) return null
  const w = 180
  const h = 44
  const pad = 4
  const min = Math.min(...nums)
  const max = Math.max(...nums)
  const span = max - min || 1
  const pts = nums.map((n, i) => ({
    x: pad + (i / (nums.length - 1)) * (w - pad * 2),
    y: h - pad - ((n - min) / span) * (h - pad * 2),
  }))
  const line = pts.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')
  const area = pad + ',' + (h - pad) + ' ' + line + ' ' + (w - pad) + ',' + (h - pad)
  const stroke = TONE_COLOR[tone] || TONE_COLOR.info
  const last = pts[pts.length - 1]
  const latest =
    value !== undefined ? value : String(nums[nums.length - 1]) + (unit ? ' ' + unit : '')
  return React.createElement(
    'div',
    {
      className: 'dovo-ui-metric',
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        ...toneStyle(tone),
      },
    },
    React.createElement(
      'div',
      null,
      label ? React.createElement('div', { className: 'dovo-ui-metric-label' }, label) : null,
      React.createElement(
        'div',
        { className: 'dovo-ui-metric-row' },
        React.createElement('span', { className: 'dovo-ui-metric-val' }, latest),
        delta ? React.createElement('span', { className: 'dovo-ui-metric-delta' }, delta) : null,
      ),
    ),
    React.createElement(
      'svg',
      {
        width: w,
        height: h,
        viewBox: '0 0 ' + w + ' ' + h,
        role: 'img',
        'aria-label': label || 'Sparkline',
      },
      React.createElement('polygon', { points: area, fill: stroke, fillOpacity: 0.14 }),
      React.createElement('polyline', {
        points: line,
        fill: 'none',
        stroke,
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      React.createElement('circle', { cx: last.x, cy: last.y, r: 3, fill: stroke }),
    ),
  )
}

export function Slice() {
  return null
}

export function DonutChart({ title, centerLabel, centerValue, unit = '', data, children }) {
  const slices = Array.isArray(data)
    ? data.map((s) => ({
        label: String(s.label),
        value: Number(s.value) || 0,
        tone: s.tone || 'info',
      }))
    : React.Children.toArray(children)
        .filter((c) => React.isValidElement(c))
        .map((c) => ({
          label: String(c.props.label || ''),
          value: Number(c.props.value) || 0,
          tone: c.props.tone || 'info',
        }))
  const total = slices.reduce((sum, s) => sum + s.value, 0) || 1
  const size = 112
  const r = 40
  const circ = 2 * Math.PI * r
  let cum = 0
  return React.createElement(
    'section',
    { className: 'dovo-ui-chart' },
    title ? React.createElement('div', { className: 'dovo-ui-chart-title' }, title) : null,
    React.createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18 } },
      React.createElement(
        'div',
        { style: { position: 'relative', width: size, height: size, flexShrink: 0 } },
        React.createElement(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 ' + size + ' ' + size,
            style: { transform: 'rotate(-90deg)' },
            role: 'img',
            'aria-label': title || 'Donut chart',
          },
          React.createElement('circle', {
            cx: size / 2,
            cy: size / 2,
            r,
            fill: 'none',
            stroke: 'var(--preview-border)',
            strokeWidth: 12,
          }),
          slices.map((s, idx) => {
            const frac = s.value / total
            const dash = frac * circ
            const offset = -cum * circ
            cum += frac
            return React.createElement('circle', {
              key: idx,
              cx: size / 2,
              cy: size / 2,
              r,
              fill: 'none',
              stroke: TONE_COLOR[s.tone] || TONE_COLOR.info,
              strokeWidth: 12,
              strokeDasharray: dash + ' ' + (circ - dash),
              strokeDashoffset: offset,
            })
          }),
        ),
        centerValue || centerLabel
          ? React.createElement(
              'div',
              {
                style: {
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  pointerEvents: 'none',
                },
              },
              centerValue
                ? React.createElement(
                    'strong',
                    { style: { fontSize: 16, lineHeight: 1.1 } },
                    centerValue,
                  )
                : null,
              centerLabel
                ? React.createElement(
                    'span',
                    { style: { fontSize: 10.5, opacity: 0.7 } },
                    centerLabel,
                  )
                : null,
            )
          : null,
      ),
      React.createElement(
        'div',
        { style: { flex: 1, minWidth: 160, display: 'flex', flexDirection: 'column', gap: 6 } },
        slices.map((s, idx) =>
          React.createElement(
            'div',
            {
              key: idx,
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                fontSize: 12.5,
              },
            },
            React.createElement(
              'span',
              { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              React.createElement('span', {
                style: {
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  background: TONE_COLOR[s.tone] || TONE_COLOR.info,
                },
              }),
              s.label,
            ),
            React.createElement(
              'strong',
              null,
              s.value +
                (unit ? ' ' + unit : '') +
                ' (' +
                Math.round((s.value / total) * 100) +
                '%)',
            ),
          ),
        ),
      ),
    ),
  )
}

export function Command({ title, cwd, command, cmd, children }) {
  const variants = useMemo(() => {
    const out = []
    if (command || cmd) out.push({ label: null, command: command || cmd })
    React.Children.forEach(children, (child) => {
      if (typeof child === 'string' && child.trim() && out.length === 0) {
        out.push({ label: null, command: child.trim() })
      } else if (React.isValidElement(child)) {
        out.push({
          label: child.props.label || child.props.title,
          command: child.props.command || textFromChildren(child.props.children).trim(),
        })
      }
    })
    return out
  }, [command, cmd, children])
  const [active, setActive] = useState(0)
  const [copied, setCopied] = useState(false)
  if (variants.length === 0) return null
  const current = variants[Math.min(active, variants.length - 1)]
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    title || cwd || variants.length > 1
      ? React.createElement(
          'div',
          { className: 'dovo-ui-panel-head', style: { flexWrap: 'wrap' } },
          React.createElement('span', null, (title || 'Command') + (cwd ? ' · ' + cwd : '')),
          variants.length > 1
            ? React.createElement(
                'div',
                { className: 'dovo-ui-panel-actions', role: 'tablist' },
                variants.map((v, i) =>
                  React.createElement(
                    'button',
                    {
                      key: i,
                      type: 'button',
                      role: 'tab',
                      'aria-selected': i === active,
                      className: 'dovo-ui-btn',
                      style: {
                        padding: '2px 8px',
                        fontSize: 11,
                        borderColor: i === active ? 'var(--preview-accent)' : undefined,
                      },
                      onClick: () => setActive(i),
                    },
                    v.label || 'Option ' + (i + 1),
                  ),
                ),
              )
            : null,
        )
      : null,
    React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px' } },
      React.createElement(
        'span',
        { style: { opacity: 0.55, fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
        '$',
      ),
      React.createElement(
        'code',
        { style: { flex: 1, overflowX: 'auto', fontSize: 12.5 } },
        current.command,
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'dovo-ui-btn no-print',
          'data-no-print': 'true',
          style: { padding: '3px 8px', fontSize: 11 },
          onClick: () => {
            if (navigator.clipboard) navigator.clipboard.writeText(current.command)
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          },
        },
        copied ? 'Copied' : 'Copy',
      ),
    ),
  )
}

function JsonNode({ name, value, path, depth, defaultDepth, filter }) {
  const isObj = value !== null && typeof value === 'object'
  const [open, setOpen] = useState(depth < defaultDepth || Boolean(filter))
  if (!isObj) {
    const color =
      typeof value === 'string'
        ? '#16a34a'
        : typeof value === 'number'
          ? 'var(--preview-accent)'
          : typeof value === 'boolean'
            ? '#d97706'
            : 'var(--preview-foreground)'
    return React.createElement(
      'div',
      { style: { paddingLeft: depth * 14 } },
      name !== null
        ? React.createElement('span', { style: { opacity: 0.72 } }, JSON.stringify(name) + ': ')
        : null,
      React.createElement('span', { style: { color } }, JSON.stringify(value)),
    )
  }
  const isArr = Array.isArray(value)
  const entries = isArr ? value.map((v, i) => [String(i), v]) : Object.entries(value)
  const matchesFilter =
    !filter ||
    JSON.stringify(value).toLowerCase().includes(filter) ||
    (name && name.toLowerCase().includes(filter))
  if (!matchesFilter) return null
  return React.createElement(
    'div',
    { style: { paddingLeft: depth * 14 } },
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dovo-ui-json-btn',
        'aria-expanded': open,
        onClick: () => setOpen((v) => !v),
      },
      (open ? '▾ ' : '▸ ') +
        (name !== null ? JSON.stringify(name) + ': ' : '') +
        (isArr ? '[' + entries.length + ']' : '{' + entries.length + '}'),
    ),
    open
      ? entries.map(([k, v]) =>
          React.createElement(JsonNode, {
            key: k,
            name: isArr ? null : k,
            value: v,
            path: path ? path + '.' + k : k,
            depth: depth + 1,
            defaultDepth,
            filter,
          }),
        )
      : null,
  )
}

export function JsonViewer({ title = 'JSON', data, defaultExpandDepth = 2 }) {
  const [query, setQuery] = useState('')
  const [copied, setCopied] = useState(false)
  const parsed = useMemo(() => {
    if (typeof data !== 'string') return data
    try {
      return JSON.parse(data)
    } catch {
      return data
    }
  }, [data])
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head', style: { flexWrap: 'wrap' } },
      React.createElement('span', null, title),
      React.createElement(
        'div',
        { className: 'dovo-ui-panel-actions no-print', 'data-no-print': 'true' },
        React.createElement('input', {
          type: 'search',
          value: query,
          onChange: (ev) => setQuery(ev.target.value),
          placeholder: 'Search JSON…',
          'aria-label': 'Search JSON',
          style: { padding: '2px 8px', fontSize: 11, width: 140 },
        }),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dovo-ui-btn',
            style: { padding: '2px 8px', fontSize: 11 },
            onClick: () => {
              if (navigator.clipboard)
                navigator.clipboard.writeText(JSON.stringify(parsed, null, 2))
              setCopied(true)
              setTimeout(() => setCopied(false), 1400)
            },
          },
          copied ? 'Copied' : 'Copy',
        ),
      ),
    ),
    React.createElement(
      'div',
      { className: 'dovo-ui-json' },
      React.createElement(JsonNode, {
        name: null,
        value: parsed,
        path: '',
        depth: 0,
        defaultDepth: defaultExpandDepth,
        filter: query.trim().toLowerCase(),
      }),
    ),
  )
}

export function BeforeAfter({
  title,
  before,
  after,
  beforeLabel = 'Before',
  afterLabel = 'After',
  alt = 'Visual comparison',
}) {
  const [pos, setPos] = useState(50)
  const [mode, setMode] = useState('slider')
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head', style: { flexWrap: 'wrap' } },
      React.createElement('span', null, title || beforeLabel + ' vs ' + afterLabel),
      React.createElement(
        'div',
        { className: 'dovo-ui-panel-actions no-print', 'data-no-print': 'true' },
        ['slider', 'side-by-side'].map((m) =>
          React.createElement(
            'button',
            {
              key: m,
              type: 'button',
              className: 'dovo-ui-btn',
              style: {
                padding: '2px 8px',
                fontSize: 11,
                borderColor: mode === m ? 'var(--preview-accent)' : undefined,
              },
              onClick: () => setMode(m),
            },
            m === 'slider' ? 'Slider' : 'Side by side',
          ),
        ),
      ),
    ),
    mode === 'side-by-side'
      ? React.createElement(
          'div',
          { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, padding: 10 } },
          React.createElement(
            'figure',
            { style: { margin: 0 } },
            React.createElement(
              'figcaption',
              { style: { fontSize: 11, opacity: 0.72, marginBottom: 4 } },
              beforeLabel,
            ),
            React.createElement('img', {
              src: before,
              alt: beforeLabel + ' — ' + alt,
              style: { width: '100%', borderRadius: 8, border: '1px solid var(--preview-border)' },
            }),
          ),
          React.createElement(
            'figure',
            { style: { margin: 0 } },
            React.createElement(
              'figcaption',
              { style: { fontSize: 11, opacity: 0.72, marginBottom: 4 } },
              afterLabel,
            ),
            React.createElement('img', {
              src: after,
              alt: afterLabel + ' — ' + alt,
              style: { width: '100%', borderRadius: 8, border: '1px solid var(--preview-border)' },
            }),
          ),
        )
      : React.createElement(
          'div',
          null,
          React.createElement(
            'div',
            { className: 'dovo-ui-ba-stage' },
            React.createElement('img', { src: after, alt: afterLabel + ' — ' + alt }),
            React.createElement(
              'div',
              {
                className: 'dovo-ui-ba-overlay',
                style: { clipPath: 'inset(0 ' + (100 - pos) + '% 0 0)' },
              },
              React.createElement('img', { src: before, alt: beforeLabel + ' — ' + alt }),
            ),
            React.createElement('div', {
              className: 'dovo-ui-ba-handle',
              style: { left: pos + '%' },
            }),
          ),
          React.createElement(
            'div',
            {
              className: 'no-print',
              'data-no-print': 'true',
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 12px',
                borderTop: '1px solid var(--preview-border)',
              },
            },
            React.createElement('span', { style: { fontSize: 11, opacity: 0.75 } }, beforeLabel),
            React.createElement('input', {
              type: 'range',
              min: 0,
              max: 100,
              value: pos,
              'aria-label': 'Comparison split position',
              onChange: (ev) => setPos(Number(ev.target.value)),
              style: { flex: 1 },
            }),
            React.createElement('span', { style: { fontSize: 11, opacity: 0.75 } }, afterLabel),
          ),
        ),
  )
}

export function SplitDiff({
  title = 'Diff',
  before = '',
  after = '',
  beforeLabel = 'Before',
  afterLabel = 'After',
}) {
  const [mode, setMode] = useState('split')
  const [hideContext, setHideContext] = useState(false)
  const lines = useMemo(() => simpleLineDiff(before, after), [before, after])
  const visible = hideContext ? lines.filter((l) => l.kind !== 'context') : lines
  const added = lines.filter((l) => l.kind === 'add').length
  const removed = lines.filter((l) => l.kind === 'remove').length
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head', style: { flexWrap: 'wrap' } },
      React.createElement('span', null, title),
      React.createElement(
        'div',
        { className: 'dovo-ui-panel-actions' },
        React.createElement('span', { style: { color: '#16a34a', fontSize: 11 } }, '+' + added),
        React.createElement('span', { style: { color: '#dc2626', fontSize: 11 } }, '-' + removed),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dovo-ui-btn no-print',
            'data-no-print': 'true',
            style: { padding: '2px 8px', fontSize: 11 },
            onClick: () => setHideContext((v) => !v),
          },
          hideContext ? 'Show context' : 'Changes only',
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dovo-ui-btn no-print',
            'data-no-print': 'true',
            style: { padding: '2px 8px', fontSize: 11 },
            onClick: () => setMode((m) => (m === 'split' ? 'unified' : 'split')),
          },
          mode === 'split' ? 'Unified' : 'Split',
        ),
      ),
    ),
    mode === 'unified'
      ? React.createElement(
          'div',
          { className: 'dovo-ui-diff' },
          visible.map((l, idx) =>
            React.createElement(
              'div',
              {
                key: idx,
                className:
                  'dovo-ui-diff-line ' +
                  (l.kind === 'add'
                    ? 'dovo-ui-diff-add'
                    : l.kind === 'remove'
                      ? 'dovo-ui-diff-remove'
                      : ''),
              },
              React.createElement(
                'span',
                { className: 'dovo-ui-diff-gutter' },
                l.kind === 'add' ? '+' : l.kind === 'remove' ? '-' : ' ',
              ),
              React.createElement('span', null, l.text),
            ),
          ),
        )
      : React.createElement(
          'div',
          { className: 'dovo-ui-split-diff' },
          React.createElement(
            'div',
            { className: 'dovo-ui-split-col' },
            React.createElement(
              'div',
              {
                style: {
                  padding: '4px 10px',
                  fontSize: 11,
                  opacity: 0.7,
                  borderBottom: '1px solid var(--preview-border)',
                },
              },
              beforeLabel,
            ),
            visible
              .filter((l) => l.kind !== 'add')
              .map((l, idx) =>
                React.createElement(
                  'div',
                  {
                    key: idx,
                    className:
                      'dovo-ui-diff-line ' + (l.kind === 'remove' ? 'dovo-ui-diff-remove' : ''),
                  },
                  React.createElement(
                    'span',
                    { className: 'dovo-ui-diff-gutter' },
                    l.oldLine || '',
                  ),
                  React.createElement('span', null, l.text),
                ),
              ),
          ),
          React.createElement(
            'div',
            { className: 'dovo-ui-split-col' },
            React.createElement(
              'div',
              {
                style: {
                  padding: '4px 10px',
                  fontSize: 11,
                  opacity: 0.7,
                  borderBottom: '1px solid var(--preview-border)',
                },
              },
              afterLabel,
            ),
            visible
              .filter((l) => l.kind !== 'remove')
              .map((l, idx) =>
                React.createElement(
                  'div',
                  {
                    key: idx,
                    className: 'dovo-ui-diff-line ' + (l.kind === 'add' ? 'dovo-ui-diff-add' : ''),
                  },
                  React.createElement(
                    'span',
                    { className: 'dovo-ui-diff-gutter' },
                    l.newLine || '',
                  ),
                  React.createElement('span', null, l.text),
                ),
              ),
          ),
        ),
  )
}

export function Slide() {
  return null
}

export function Walkthrough({ title, children }) {
  const slides = React.Children.toArray(children).filter((c) => React.isValidElement(c))
  const [index, setIndex] = useState(0)
  if (slides.length === 0) return null
  const clamped = Math.min(index, slides.length - 1)
  const current = slides[clamped]
  return React.createElement(
    'section',
    { className: 'dovo-ui-panel' },
    React.createElement(
      'div',
      { className: 'dovo-ui-panel-head' },
      React.createElement(
        'span',
        null,
        (title ? title + ' · ' : '') + (current.props.title || 'Step ' + (clamped + 1)),
      ),
      React.createElement(
        'span',
        {
          style: {
            fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
            fontSize: 11,
            opacity: 0.72,
          },
        },
        clamped + 1 + ' / ' + slides.length,
      ),
    ),
    React.createElement('div', { style: { padding: '14px 16px' } }, current.props.children),
    React.createElement(
      'div',
      {
        className: 'no-print',
        'data-no-print': 'true',
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '8px 12px',
          borderTop: '1px solid var(--preview-border)',
        },
      },
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'dovo-ui-btn',
          disabled: clamped === 0,
          onClick: () => setIndex((i) => Math.max(0, i - 1)),
        },
        'Previous',
      ),
      React.createElement(
        'div',
        { style: { display: 'flex', gap: 6 } },
        slides.map((_, i) =>
          React.createElement('button', {
            key: i,
            type: 'button',
            'aria-label': 'Go to step ' + (i + 1),
            onClick: () => setIndex(i),
            style: {
              width: 8,
              height: 8,
              padding: 0,
              borderRadius: 999,
              border: 0,
              cursor: 'pointer',
              background: i === clamped ? 'var(--preview-accent)' : 'var(--preview-border)',
            },
          }),
        ),
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'dovo-ui-btn dovo-ui-btn-primary',
          disabled: clamped >= slides.length - 1,
          onClick: () => setIndex((i) => Math.min(slides.length - 1, i + 1)),
        },
        'Next',
      ),
    ),
  )
}

export function Input({ label, help, value, onChange, ...rest }) {
  return React.createElement(
    'label',
    { className: 'dovo-ui-field' },
    label ? React.createElement('span', { className: 'dovo-ui-field-label' }, label) : null,
    React.createElement('input', {
      className: 'dovo-ui-input',
      value,
      onChange: (ev) => onChange && onChange(ev.target.value, ev),
      ...rest,
    }),
    help ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.68 } }, help) : null,
  )
}

export function Select({ label, options = [], value, onChange, children, ...rest }) {
  return React.createElement(
    'label',
    { className: 'dovo-ui-field' },
    label ? React.createElement('span', { className: 'dovo-ui-field-label' }, label) : null,
    React.createElement(
      'select',
      {
        className: 'dovo-ui-select',
        value,
        onChange: (ev) => onChange && onChange(ev.target.value, ev),
        ...rest,
      },
      options.length > 0
        ? options.map((opt) => {
            const v = typeof opt === 'string' ? opt : opt.value
            const l = typeof opt === 'string' ? opt : (opt.label ?? opt.value)
            return React.createElement('option', { key: v, value: v }, l)
          })
        : children,
    ),
  )
}

export function Slider({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = '',
  onChange,
  ...rest
}) {
  return React.createElement(
    'label',
    { className: 'dovo-ui-field' },
    React.createElement(
      'span',
      { className: 'dovo-ui-field-label' },
      React.createElement('span', null, label || 'Value'),
      React.createElement(
        'span',
        { style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
        String(value) + (unit ? ' ' + unit : ''),
      ),
    ),
    React.createElement('input', {
      type: 'range',
      min,
      max,
      step,
      value,
      onChange: (ev) => onChange && onChange(Number(ev.target.value), ev),
      ...rest,
    }),
  )
}

export function Toggle({ label, checked = false, onChange, ...rest }) {
  return React.createElement(
    'button',
    {
      type: 'button',
      role: 'switch',
      'aria-checked': Boolean(checked),
      className: 'dovo-ui-toggle',
      style: { border: 0, background: 'transparent', padding: '4px 0' },
      onClick: () => onChange && onChange(!checked),
      ...rest,
    },
    React.createElement(
      'span',
      { className: 'dovo-ui-toggle-track', 'data-on': String(Boolean(checked)) },
      React.createElement('span', { className: 'dovo-ui-toggle-knob' }),
    ),
    label ? React.createElement('span', null, label) : null,
  )
}

export function PageBreak() {
  return React.createElement(
    'div',
    { className: 'dovo-ui-page-break', role: 'separator', 'aria-label': 'Page break' },
    'Page break',
  )
}

export function NoPrint({ children, ...rest }) {
  return React.createElement(
    'div',
    { className: 'no-print', 'data-no-print': 'true', ...rest },
    children,
  )
}

export function Kbd({ keys, shortcut, key: keyProp, label, children }) {
  const list = Array.isArray(keys)
    ? keys.map(String)
    : String(keys || shortcut || keyProp || textFromChildren(children) || '')
        .split(/\s*\+\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
  return React.createElement(
    'span',
    {
      style: {
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 4,
        verticalAlign: 'middle',
      },
    },
    list.map((k, idx) =>
      React.createElement(
        React.Fragment,
        { key: idx },
        idx > 0
          ? React.createElement('span', { style: { fontSize: 10, opacity: 0.6 } }, '+')
          : null,
        React.createElement(
          'kbd',
          {
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 20,
              padding: '1px 6px',
              borderRadius: 5,
              border: '1px solid var(--preview-border)',
              background: 'var(--preview-surface)',
              fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
              fontSize: 11,
              fontWeight: 600,
            },
          },
          k,
        ),
      ),
    ),
    label
      ? React.createElement(
          'span',
          { style: { fontSize: 12, opacity: 0.75, marginLeft: 4 } },
          label,
        )
      : null,
  )
}

export function StatusDot({ status = 'online', label, children }) {
  const colorMap = {
    online: '#16a34a',
    active: 'var(--preview-accent)',
    idle: '#9ca3af',
    warning: '#d97706',
    error: '#dc2626',
    offline: '#9ca3af',
  }
  const color = colorMap[status] || '#16a34a'
  return React.createElement(
    'span',
    {
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 12.5,
        fontWeight: 600,
        verticalAlign: 'middle',
      },
    },
    React.createElement('span', {
      style: { width: 8, height: 8, borderRadius: 999, background: color, display: 'inline-block' },
    }),
    React.createElement('span', null, label || textFromChildren(children) || status),
  )
}

export function Tag({ label, tone = 'neutral', children }) {
  return React.createElement(Badge, { label: label || textFromChildren(children), tone })
}

export function TagList({ title, items, tags, tone = 'neutral', children }) {
  const direct = Array.isArray(items || tags)
    ? (items || tags).map((item) => (typeof item === 'string' ? { label: item, tone } : item))
    : []
  const childTags = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child)) {
      const p = child.props || {}
      childTags.push({ label: p.label || textFromChildren(p.children), tone: p.tone || tone })
    }
  })
  const all = direct.concat(childTags).filter((t) => t && t.label)
  return React.createElement(
    'div',
    {
      style: {
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        margin: '6px 0',
      },
    },
    title
      ? React.createElement(
          'span',
          { style: { fontSize: 12, fontWeight: 600, opacity: 0.7 } },
          title + ':',
        )
      : null,
    all.map((t, idx) => React.createElement(Badge, { key: idx, label: t.label, tone: t.tone })),
  )
}

export function Rating({ value = 0, max = 5, label, caption, tone = 'warning' }) {
  const safeMax = Math.max(1, Math.min(10, Math.round(Number(max) || 5)))
  const full = Math.max(0, Math.min(safeMax, Math.round(Number(value) || 0)))
  const color = TONE_COLOR[tone] || TONE_COLOR.warning
  return React.createElement(
    'span',
    {
      style: {
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        fontSize: 12.5,
        verticalAlign: 'middle',
      },
    },
    label ? React.createElement('span', { style: { fontWeight: 600 } }, label) : null,
    React.createElement(
      'span',
      { style: { color, letterSpacing: 1 } },
      '★'.repeat(full) + '☆'.repeat(safeMax - full),
    ),
    React.createElement(
      'span',
      {
        style: {
          fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
          fontSize: 11.5,
          opacity: 0.7,
        },
      },
      String(value) + '/' + String(safeMax),
    ),
    caption
      ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.7 } }, caption)
      : null,
  )
}

export function Avatar({ name, role, subtitle, initials, src, tone = 'info', children }) {
  const resolvedName = name || textFromChildren(children) || '?'
  const resolvedInitials =
    (
      initials ||
      resolvedName
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => (p[0] || '').toUpperCase())
        .join('')
    ).slice(0, 3) || '?'
  const color = TONE_COLOR[tone] || TONE_COLOR.info
  return React.createElement(
    'span',
    {
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '3px 10px 3px 4px',
        borderRadius: 999,
        border: '1px solid var(--preview-border)',
        background: 'var(--preview-surface)',
        verticalAlign: 'middle',
      },
    },
    React.createElement(
      'span',
      {
        style: {
          width: 24,
          height: 24,
          borderRadius: 999,
          border: '1px solid ' + color,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 10.5,
          fontWeight: 700,
          color,
          overflow: 'hidden',
        },
      },
      src
        ? React.createElement('img', {
            src,
            alt: resolvedName,
            style: { width: '100%', height: '100%', objectFit: 'cover' },
          })
        : resolvedInitials,
    ),
    React.createElement(
      'span',
      { style: { display: 'inline-flex', flexDirection: 'column', lineHeight: 1.2 } },
      React.createElement('span', { style: { fontSize: 12.5, fontWeight: 600 } }, resolvedName),
      role || subtitle
        ? React.createElement('span', { style: { fontSize: 11, opacity: 0.68 } }, role || subtitle)
        : null,
    ),
  )
}

export function LinkCard({
  title,
  href,
  url,
  description,
  domain,
  badge,
  tone = 'neutral',
  children,
}) {
  const target = href || url || '#'
  const desc = description || textFromChildren(children)
  return React.createElement(
    'a',
    {
      href: target,
      target: '_blank',
      rel: 'noopener noreferrer',
      className: 'dovo-ui-card',
      style: { display: 'block', textDecoration: 'none', color: 'inherit' },
    },
    React.createElement(
      'div',
      { className: 'dovo-ui-card-head' },
      React.createElement(
        'div',
        { className: 'dovo-ui-card-title', style: { color: 'var(--preview-accent)' } },
        (title || target) + ' ↗',
      ),
      badge ? React.createElement(Badge, { label: badge, tone }) : null,
    ),
    desc
      ? React.createElement(
          'p',
          { style: { margin: '4px 0 0', fontSize: 12.5, opacity: 0.78 } },
          desc,
        )
      : null,
    domain
      ? React.createElement(
          'div',
          {
            style: {
              marginTop: 6,
              fontSize: 11,
              fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
              opacity: 0.65,
            },
          },
          domain,
        )
      : null,
  )
}

export function Banner({ title, badge, tone = 'info', variant, href, children }) {
  const effective = tone || variant || 'info'
  const color = TONE_COLOR[effective] || TONE_COLOR.info
  const inner = React.createElement(
    'div',
    {
      className: 'dovo-ui-card',
      style: {
        borderColor: color,
        background: 'color-mix(in srgb,' + color + ' 10%, var(--preview-surface))',
      },
    },
    React.createElement(
      'div',
      { className: 'dovo-ui-card-head' },
      React.createElement(
        'div',
        { className: 'dovo-ui-card-title', style: { color } },
        title || 'Notice',
      ),
      badge ? React.createElement(Badge, { label: badge, tone: effective }) : null,
    ),
    children,
  )
  return href
    ? React.createElement(
        'a',
        {
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { textDecoration: 'none', color: 'inherit', display: 'block' },
        },
        inner,
      )
    : inner
}

export function AccordionItem({ title, badge, open, children }) {
  return React.createElement(Details, { summary: title, open }, children)
}

export function Accordion({ title, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              fontSize: 12.5,
              fontWeight: 600,
              borderBottom: '1px solid var(--preview-border)',
            },
          },
          title,
        )
      : null,
    React.createElement('div', { style: { padding: '6px 12px' } }, children),
  )
}

export function Quote({ author, cite, source, href, tone = 'neutral', children }) {
  const color = tone === 'neutral' ? 'var(--preview-border)' : TONE_COLOR[tone] || TONE_COLOR.info
  const by = author || cite
  return React.createElement(
    'blockquote',
    { className: 'dovo-ui-callout', style: { borderLeftColor: color, fontStyle: 'italic' } },
    React.createElement('div', null, children),
    by || source
      ? React.createElement(
          'footer',
          { style: { marginTop: 8, fontSize: 12, fontStyle: 'normal', opacity: 0.78 } },
          by ? '— ' + by : '',
          by && source ? ' · ' : '',
          source
            ? href
              ? React.createElement(
                  'a',
                  { href, target: '_blank', rel: 'noopener noreferrer' },
                  source,
                )
              : source
            : null,
        )
      : null,
  )
}

export function Pro({ children }) {
  return React.createElement('li', null, '✓ ', children)
}
export function Con({ children }) {
  return React.createElement('li', null, '✕ ', children)
}

export function ProsCons({ title, pros = [], cons = [], children }) {
  const proList = Array.isArray(pros) ? [...pros] : []
  const conList = Array.isArray(cons) ? [...cons] : []
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    const p = child.props || {}
    const txt = p.label || p.text || textFromChildren(p.children)
    if (child.type === Pro && txt) proList.push(txt)
    if (child.type === Con && txt) conList.push(txt)
  })
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              fontSize: 12.5,
              fontWeight: 600,
              borderBottom: '1px solid var(--preview-border)',
            },
          },
          title,
        )
      : null,
    React.createElement(
      'div',
      { className: 'dovo-ui-grid', style: { margin: 0, padding: 14, '--dovo-cols': 2 } },
      React.createElement(
        'div',
        null,
        React.createElement(
          'div',
          { style: { fontSize: 12, fontWeight: 700, color: '#16a34a', marginBottom: 6 } },
          '+ Pros (' + proList.length + ')',
        ),
        React.createElement(
          'ul',
          { style: { margin: 0, paddingLeft: 16, fontSize: 13 } },
          proList.map((t, i) => React.createElement('li', { key: i }, t)),
        ),
      ),
      React.createElement(
        'div',
        null,
        React.createElement(
          'div',
          { style: { fontSize: 12, fontWeight: 700, color: '#dc2626', marginBottom: 6 } },
          '− Cons (' + conList.length + ')',
        ),
        React.createElement(
          'ul',
          { style: { margin: 0, paddingLeft: 16, fontSize: 13 } },
          conList.map((t, i) => React.createElement('li', { key: i }, t)),
        ),
      ),
    ),
  )
}

export function Def({ term, badge, description, children }) {
  return React.createElement(
    'div',
    { style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)' } },
    React.createElement(
      'dt',
      { style: { fontWeight: 600, fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' } },
      term,
      badge ? React.createElement(Badge, { label: badge, tone: 'neutral' }) : null,
    ),
    React.createElement(
      'dd',
      { style: { margin: '4px 0 0', fontSize: 12.5, opacity: 0.8 } },
      children || description,
    ),
  )
}

export function DefinitionList({ title, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
          title,
        )
      : null,
    React.createElement('dl', { style: { margin: 0 } }, children),
  )
}

export function TestCase({ name, status = 'pass', duration, error, children }) {
  const sym = status === 'pass' ? '✓' : status === 'fail' ? '✕' : '–'
  const color = status === 'pass' ? '#16a34a' : status === 'fail' ? '#dc2626' : '#9ca3af'
  const err = error || textFromChildren(children)
  return React.createElement(
    'div',
    {
      style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)', fontSize: 12.5 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8 } },
      React.createElement(
        'span',
        { style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
        React.createElement('strong', { style: { color, marginRight: 6 } }, sym),
        name,
      ),
      duration
        ? React.createElement(
            'span',
            {
              style: {
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                opacity: 0.65,
                fontSize: 11.5,
              },
            },
            duration,
          )
        : null,
    ),
    err
      ? React.createElement(
          'pre',
          {
            style: {
              margin: '6px 0 0',
              padding: 8,
              borderRadius: 6,
              background: 'rgba(220,38,38,0.1)',
              color: '#dc2626',
              fontSize: 11.5,
            },
          },
          err,
        )
      : null,
  )
}

export function TestResults({
  title = 'Test results',
  passed = 0,
  failed = 0,
  skipped = 0,
  duration,
  children,
}) {
  const total = Math.max(1, Number(passed) + Number(failed) + Number(skipped))
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          borderBottom: '1px solid var(--preview-border)',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement(
        'span',
        { style: { display: 'flex', gap: 8, fontSize: 11.5 } },
        React.createElement('span', { style: { color: '#16a34a' } }, passed + ' passed'),
        failed > 0
          ? React.createElement('span', { style: { color: '#dc2626' } }, failed + ' failed')
          : null,
        skipped > 0
          ? React.createElement('span', { style: { opacity: 0.65 } }, skipped + ' skipped')
          : null,
        duration
          ? React.createElement(
              'span',
              {
                style: {
                  opacity: 0.65,
                  fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                },
              },
              duration,
            )
          : null,
      ),
    ),
    React.createElement(
      'div',
      { style: { padding: '10px 14px' } },
      React.createElement(
        'div',
        { className: 'dovo-ui-progress-track', style: { display: 'flex' } },
        passed > 0
          ? React.createElement('div', {
              style: { width: (passed / total) * 100 + '%', background: '#16a34a' },
            })
          : null,
        failed > 0
          ? React.createElement('div', {
              style: { width: (failed / total) * 100 + '%', background: '#dc2626' },
            })
          : null,
        skipped > 0
          ? React.createElement('div', {
              style: { width: (skipped / total) * 100 + '%', background: '#9ca3af' },
            })
          : null,
      ),
    ),
    children,
  )
}

export function Env({ name, value, required, secret, description, children }) {
  return React.createElement(
    'div',
    {
      style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)', fontSize: 12.5 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        React.createElement('code', { style: { fontWeight: 700 } }, name),
        required ? React.createElement(Badge, { label: 'required', tone: 'warning' }) : null,
        secret ? React.createElement(Badge, { label: 'secret', tone: 'neutral' }) : null,
      ),
      value !== undefined
        ? React.createElement('code', null, secret ? '••••••••' : String(value))
        : null,
    ),
    description || children
      ? React.createElement(
          'div',
          { style: { marginTop: 4, fontSize: 12, opacity: 0.75 } },
          description || children,
        )
      : null,
  )
}

export function EnvVars({ title = 'Environment variables', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function Field({
  name,
  type,
  required,
  default: defaultVal,
  defaultValue,
  description,
  children,
}) {
  const def = defaultValue ?? defaultVal
  return React.createElement(
    'div',
    {
      style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)', fontSize: 12.5 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        React.createElement('code', { style: { fontWeight: 700 } }, name + (required ? '' : '?')),
        React.createElement(Badge, { label: type, tone: 'info' }),
      ),
      def !== undefined
        ? React.createElement('code', { style: { opacity: 0.7 } }, '= ' + String(def))
        : null,
    ),
    description || children
      ? React.createElement(
          'div',
          { style: { marginTop: 4, fontSize: 12, opacity: 0.75 } },
          description || children,
        )
      : null,
  )
}

export function Schema({ title = 'Schema', kind, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('code', null, title),
      kind ? React.createElement(Badge, { label: kind, tone: 'neutral' }) : null,
    ),
    children,
  )
}

export function Change({ type = 'changed', scope, text, children }) {
  const toneMap = {
    added: 'success',
    changed: 'info',
    fixed: 'warning',
    removed: 'danger',
    security: 'danger',
  }
  return React.createElement(
    'li',
    {
      style: {
        padding: '8px 14px',
        borderTop: '1px solid var(--preview-border)',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        fontSize: 13,
      },
    },
    React.createElement(Badge, {
      label: String(type).toUpperCase(),
      tone: toneMap[type] || 'info',
    }),
    React.createElement(
      'span',
      null,
      scope ? React.createElement('strong', { style: { marginRight: 6 } }, scope + ':') : null,
      text || children,
    ),
  )
}

export function Changelog({ title = 'Changelog', date, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      date
        ? React.createElement(
            'span',
            {
              style: {
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                opacity: 0.65,
              },
            },
            date,
          )
        : null,
    ),
    React.createElement('ul', { style: { listStyle: 'none', margin: 0, padding: 0 } }, children),
  )
}

export function GitCommit({
  hash,
  sha,
  message,
  title,
  author,
  date,
  branch,
  files,
  additions,
  deletions,
  children,
}) {
  const commitHash = String(hash || sha || '').slice(0, 9)
  return React.createElement(
    'div',
    { className: 'dovo-ui-card' },
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          alignItems: 'center',
        },
      },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        React.createElement('code', { style: { fontWeight: 700 } }, commitHash),
        branch ? React.createElement(Badge, { label: branch, tone: 'info' }) : null,
      ),
      React.createElement(
        'span',
        {
          style: {
            display: 'inline-flex',
            gap: 8,
            fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
            fontSize: 11.5,
          },
        },
        files !== undefined
          ? React.createElement('span', { style: { opacity: 0.7 } }, files + ' files')
          : null,
        additions !== undefined
          ? React.createElement('span', { style: { color: '#16a34a' } }, '+' + additions)
          : null,
        deletions !== undefined
          ? React.createElement('span', { style: { color: '#dc2626' } }, '-' + deletions)
          : null,
      ),
    ),
    React.createElement(
      'div',
      { style: { marginTop: 8, fontWeight: 600, fontSize: 13.5 } },
      message || title || children,
    ),
    author || date
      ? React.createElement(
          'div',
          { style: { marginTop: 4, fontSize: 11.5, opacity: 0.7 } },
          [author, date].filter(Boolean).join(' · '),
        )
      : null,
  )
}

export function Gauge({ label, value = 0, min = 0, max = 100, unit = '', caption, tone = 'info' }) {
  const pct = Math.max(
    0,
    Math.min(1, (Number(value) - Number(min)) / Math.max(1e-9, Number(max) - Number(min))),
  )
  const radius = 36
  const circ = Math.PI * radius
  const color = TONE_COLOR[tone] || TONE_COLOR.info
  return React.createElement(
    'div',
    { className: 'dovo-ui-card', style: { display: 'flex', alignItems: 'center', gap: 14 } },
    React.createElement(
      'svg',
      { viewBox: '0 0 92 54', width: 92, height: 54 },
      React.createElement('path', {
        d: 'M 10 46 A 36 36 0 0 1 82 46',
        fill: 'none',
        stroke: 'var(--preview-border)',
        strokeWidth: 8,
        strokeLinecap: 'round',
      }),
      React.createElement('path', {
        d: 'M 10 46 A 36 36 0 0 1 82 46',
        fill: 'none',
        stroke: color,
        strokeWidth: 8,
        strokeLinecap: 'round',
        strokeDasharray: circ,
        strokeDashoffset: circ * (1 - pct),
      }),
      React.createElement(
        'text',
        { x: 46, y: 44, textAnchor: 'middle', fill: 'currentColor', fontSize: 13, fontWeight: 700 },
        String(value) + unit,
      ),
    ),
    React.createElement(
      'div',
      null,
      React.createElement('div', { style: { fontWeight: 600, fontSize: 13.5 } }, label),
      React.createElement(
        'div',
        { style: { fontSize: 11.5, opacity: 0.68 } },
        'Range ' + min + '–' + max + unit,
      ),
      caption
        ? React.createElement(
            'div',
            { style: { fontSize: 12, opacity: 0.78, marginTop: 2 } },
            caption,
          )
        : null,
    ),
  )
}

export function HeatRow({ label, values = [] }) {
  return null
}

export function Heatmap({ title, columns = [], tone = 'success', children }) {
  const rows = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child)) {
      const p = child.props || {}
      const vals = Array.isArray(p.values) ? p.values.map(Number) : []
      if (vals.length > 0) rows.push({ label: p.label || '', values: vals })
    }
  })
  const maxVal = Math.max(1, ...rows.flatMap((r) => r.values))
  const color = TONE_COLOR[tone] || TONE_COLOR.success
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              fontSize: 12.5,
              fontWeight: 600,
              borderBottom: '1px solid var(--preview-border)',
            },
          },
          title,
        )
      : null,
    React.createElement(
      'div',
      { style: { padding: 14, overflowX: 'auto' } },
      columns.length > 0
        ? React.createElement(
            'div',
            { style: { display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' } },
            React.createElement('span', { style: { width: 56 } }),
            columns.map((c, i) =>
              React.createElement(
                'span',
                {
                  key: i,
                  style: {
                    width: 28,
                    textAlign: 'center',
                    fontSize: 11,
                    opacity: 0.65,
                    fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                  },
                },
                c,
              ),
            ),
          )
        : null,
      rows.map((r, rIdx) =>
        React.createElement(
          'div',
          { key: rIdx, style: { display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' } },
          React.createElement(
            'span',
            {
              style: {
                width: 56,
                textAlign: 'right',
                fontSize: 11,
                opacity: 0.75,
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
              },
            },
            r.label,
          ),
          r.values.map((v, cIdx) =>
            React.createElement(
              'span',
              {
                key: cIdx,
                style: {
                  width: 28,
                  height: 24,
                  borderRadius: 5,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 10.5,
                  background: color,
                  opacity: v <= 0 ? 0.1 : 0.22 + 0.78 * Math.min(1, v / maxVal),
                },
              },
              v,
            ),
          ),
        ),
      ),
    ),
  )
}

export function Milestone({ title, date, status = 'planned', progress, children }) {
  const toneMap = { done: 'success', active: 'info', planned: 'neutral', blocked: 'danger' }
  return React.createElement(
    'div',
    { style: { padding: '10px 14px', borderTop: '1px solid var(--preview-border)' } },
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          alignItems: 'center',
          flexWrap: 'wrap',
        },
      },
      React.createElement(
        'span',
        {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontWeight: 600,
            fontSize: 13.5,
          },
        },
        title,
        React.createElement(Badge, { label: status, tone: toneMap[status] || 'neutral' }),
      ),
      date
        ? React.createElement(
            'span',
            {
              style: {
                fontSize: 11.5,
                opacity: 0.68,
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
              },
            },
            date,
          )
        : null,
    ),
    progress !== undefined
      ? React.createElement(
          'div',
          { className: 'dovo-ui-progress-track', style: { marginTop: 8 } },
          React.createElement('div', {
            className: 'dovo-ui-progress-fill',
            style: {
              width: Math.max(0, Math.min(100, Number(progress))) + '%',
              ...toneStyle(toneMap[status] || 'info'),
            },
          }),
        )
      : null,
    children
      ? React.createElement(
          'div',
          { style: { marginTop: 6, fontSize: 12.5, opacity: 0.8 } },
          children,
        )
      : null,
  )
}

export function Roadmap({ title = 'Roadmap', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function Pill({ label, value, tone = 'neutral', children }) {
  return React.createElement(
    'span',
    {
      className: 'dovo-ui-badge',
      style: { display: 'inline-flex', alignItems: 'center', gap: 6, ...toneStyle(tone) },
    },
    label || children,
    value
      ? React.createElement(
          'span',
          { style: { opacity: 0.8, fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
          value,
        )
      : null,
  )
}

export function CopyText({
  value,
  text,
  label,
  masked = false,
  secret = false,
  monospace = true,
  children,
}) {
  const [copied, setCopied] = React.useState(false)
  const raw = value ?? text ?? (typeof children === 'string' ? children : '')
  const isMasked = masked || secret
  return React.createElement(
    'span',
    {
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 10px',
        borderRadius: 8,
        border: '1px solid var(--preview-border)',
        background: 'var(--preview-surface)',
        fontSize: 12,
      },
    },
    label
      ? React.createElement('span', { style: { opacity: 0.72, fontWeight: 600 } }, label)
      : null,
    React.createElement(
      'span',
      {
        style: monospace
          ? { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' }
          : undefined,
      },
      isMasked ? '••••••••' : raw,
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          navigator.clipboard?.writeText(String(raw)).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          })
        },
        style: {
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer',
          fontSize: 11,
          opacity: 0.8,
        },
      },
      copied ? 'Copied' : 'Copy',
    ),
  )
}

export function Timestamp({
  value,
  time,
  date,
  label,
  relative,
  timezone,
  tz,
  tone = 'neutral',
  children,
}) {
  const val = value ?? time ?? date ?? children
  const zone = timezone ?? tz
  return React.createElement(
    'span',
    {
      className: 'dovo-ui-badge',
      style: { display: 'inline-flex', alignItems: 'center', gap: 6, ...toneStyle(tone) },
    },
    label ? React.createElement('span', { style: { fontWeight: 600 } }, label) : null,
    React.createElement(
      'time',
      { style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
      val,
    ),
    zone ? React.createElement('span', { style: { opacity: 0.7, fontSize: 11 } }, zone) : null,
    relative
      ? React.createElement(
          'span',
          { style: { opacity: 0.75, fontSize: 11 } },
          '(' + relative + ')',
        )
      : null,
  )
}

export function Crumb({ label, href, children }) {
  const text = label || children
  return href
    ? React.createElement(
        'a',
        {
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { color: 'inherit', textDecoration: 'none' },
        },
        text,
      )
    : React.createElement('span', null, text)
}

export function Breadcrumb({ items, children }) {
  const list =
    Array.isArray(items) && items.length > 0
      ? items.map((label, idx) => React.createElement('span', { key: idx }, label))
      : React.Children.toArray(children)
  return React.createElement(
    'nav',
    {
      'aria-label': 'Breadcrumb',
      style: {
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        fontSize: 12.5,
      },
    },
    list.map((child, idx) =>
      React.createElement(
        React.Fragment,
        { key: idx },
        idx > 0 ? React.createElement('span', { style: { opacity: 0.45 } }, '/') : null,
        child,
      ),
    ),
  )
}

export function ColorSwatch({ hex, color, value, name, label, token, usage, contrast }) {
  const code = hex || color || value || '#000000'
  return React.createElement(
    'span',
    {
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '6px 10px',
        borderRadius: 10,
        border: '1px solid var(--preview-border)',
        background: 'var(--preview-surface)',
        fontSize: 12,
      },
    },
    React.createElement('span', {
      style: {
        width: 18,
        height: 18,
        borderRadius: 5,
        background: code,
        border: '1px solid var(--preview-border)',
      },
    }),
    name || label ? React.createElement('strong', null, name || label) : null,
    React.createElement(
      'code',
      { style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
      code,
    ),
    token
      ? React.createElement(
          'span',
          {
            style: {
              opacity: 0.7,
              fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
              fontSize: 11,
            },
          },
          token,
        )
      : null,
    contrast
      ? React.createElement('span', { style: { opacity: 0.7, fontSize: 11 } }, contrast)
      : null,
    usage ? React.createElement('span', { style: { opacity: 0.8 } }, usage) : null,
  )
}

export function Stage({ name, label, status = 'pending', duration, detail, children }) {
  const toneMap = {
    pass: 'success',
    fail: 'danger',
    running: 'info',
    pending: 'neutral',
    skipped: 'neutral',
  }
  return React.createElement(
    'div',
    {
      style: {
        padding: '8px 12px',
        borderRadius: 8,
        border: '1px solid var(--preview-border)',
        background: 'var(--preview-bg)',
        minWidth: 110,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement('strong', { style: { fontSize: 12.5 } }, name || label),
      React.createElement(Badge, { label: status, tone: toneMap[status] || 'neutral' }),
    ),
    duration || detail || children
      ? React.createElement(
          'div',
          { style: { marginTop: 4, fontSize: 11.5, opacity: 0.75 } },
          duration || detail || children,
        )
      : null,
  )
}

export function Pipeline({ title = 'Pipeline', status, duration, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      status || duration
        ? React.createElement(
            'span',
            {
              style: {
                opacity: 0.75,
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                fontSize: 11.5,
              },
            },
            [status, duration].filter(Boolean).join(' · '),
          )
        : null,
    ),
    React.createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: 8, padding: 12 } },
      children,
    ),
  )
}

export function Service({ name, label, status = 'operational', latency, uptime, region }) {
  const toneMap = {
    operational: 'success',
    degraded: 'warning',
    outage: 'danger',
    maintenance: 'info',
  }
  return React.createElement(
    'div',
    {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: '8px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
      },
    },
    React.createElement(
      'span',
      null,
      React.createElement('strong', null, name || label),
      region ? ' · ' + region : '',
    ),
    React.createElement(
      'span',
      { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
      latency
        ? React.createElement(
            'span',
            {
              style: {
                opacity: 0.72,
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                fontSize: 11.5,
              },
            },
            latency,
          )
        : null,
      uptime
        ? React.createElement(
            'span',
            {
              style: {
                opacity: 0.72,
                fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
                fontSize: 11.5,
              },
            },
            uptime,
          )
        : null,
      React.createElement(Badge, { label: status, tone: toneMap[status] || 'neutral' }),
    ),
  )
}

export function ServiceStatus({ title = 'Service Status', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function AlertRule({
  name,
  title,
  severity = 'medium',
  condition,
  expr,
  threshold,
  window: win,
  status = 'active',
  runbookHref,
  href,
  children,
}) {
  const sevTone =
    severity === 'critical' || severity === 'high'
      ? 'danger'
      : severity === 'medium'
        ? 'warning'
        : 'info'
  const link = runbookHref || href
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement('strong', { style: { fontSize: 13.5 } }, name || title),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6 } },
        React.createElement(Badge, { label: severity, tone: sevTone }),
        React.createElement(Badge, {
          label: status,
          tone: status === 'firing' ? 'danger' : status === 'ok' ? 'success' : 'info',
        }),
      ),
    ),
    React.createElement(
      'pre',
      {
        style: {
          margin: 0,
          padding: '8px 10px',
          borderRadius: 8,
          background: 'var(--preview-bg)',
          fontSize: 12,
          overflowX: 'auto',
        },
      },
      condition || expr || children,
    ),
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 12,
          opacity: 0.78,
        },
      },
      React.createElement(
        'span',
        null,
        [threshold && 'Threshold: ' + threshold, win && 'Window: ' + win]
          .filter(Boolean)
          .join(' · '),
      ),
      link
        ? React.createElement(
            'a',
            { href: link, target: '_blank', rel: 'noopener noreferrer' },
            'Runbook ↗',
          )
        : null,
    ),
  )
}

export function Dep({ name, version, latest, license, kind = 'prod', status = 'ok' }) {
  const toneMap = { ok: 'success', outdated: 'warning', vulnerable: 'danger' }
  return React.createElement(
    'div',
    {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: '8px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
      },
    },
    React.createElement(
      'span',
      null,
      React.createElement('code', { style: { fontWeight: 600 } }, name),
      ' ',
      React.createElement(
        'span',
        { style: { opacity: 0.65, fontSize: 11 } },
        kind + (license ? ' · ' + license : ''),
      ),
    ),
    React.createElement(
      'span',
      { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
      React.createElement(
        'code',
        { style: { fontSize: 11.5 } },
        version + (latest && latest !== version ? ' → ' + latest : ''),
      ),
      React.createElement(Badge, { label: status, tone: toneMap[status] || 'neutral' }),
    ),
  )
}

export function DependencyList({ title = 'Dependencies', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function PermRow() {
  return null
}

export function PermissionMatrix({ title = 'Permissions', columns = [], cols, children }) {
  const colList =
    Array.isArray(columns) && columns.length ? columns : Array.isArray(cols) ? cols : []
  const rows = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      rows.push({
        role: child.props.role || child.props.label || child.props.name || '',
        permissions: child.props.permissions || child.props.values || [],
      })
    }
  })
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    React.createElement(
      'table',
      { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
      React.createElement(
        'thead',
        null,
        React.createElement(
          'tr',
          { style: { borderTop: '1px solid var(--preview-border)' } },
          React.createElement('th', { style: { textAlign: 'left', padding: '6px 12px' } }, 'Role'),
          colList.map((c, idx) =>
            React.createElement(
              'th',
              { key: idx, style: { textAlign: 'center', padding: '6px 10px' } },
              c,
            ),
          ),
        ),
      ),
      React.createElement(
        'tbody',
        null,
        rows.map((r, rIdx) =>
          React.createElement(
            'tr',
            { key: rIdx, style: { borderTop: '1px solid var(--preview-border)' } },
            React.createElement('td', { style: { padding: '6px 12px', fontWeight: 600 } }, r.role),
            colList.map((_, cIdx) =>
              React.createElement(
                'td',
                { key: cIdx, style: { textAlign: 'center', padding: '6px 10px' } },
                r.permissions[cIdx] ?? '—',
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

export function BenchRow() {
  return null
}

export function Benchmark({ title = 'Benchmark', unit = '', lowerIsBetter = true, children }) {
  const rows = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      rows.push({
        name: child.props.name || child.props.label || '',
        value: Number(child.props.value || 0),
        baseline: child.props.baseline !== undefined ? Number(child.props.baseline) : undefined,
        unit: child.props.unit || unit,
        tone: child.props.tone || 'info',
      })
    }
  })
  const maxVal = Math.max(...rows.map((r) => Math.max(r.value, r.baseline || 0)), 1)
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement(
        'span',
        { style: { opacity: 0.65, fontSize: 11 } },
        lowerIsBetter ? 'Lower is better' : 'Higher is better',
      ),
    ),
    rows.map((r, idx) =>
      React.createElement(
        'div',
        { key: idx, style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)' } },
        React.createElement(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12.5,
              marginBottom: 4,
            },
          },
          React.createElement('strong', null, r.name),
          React.createElement('code', null, r.value + (r.unit ? ' ' + r.unit : '')),
        ),
        React.createElement(
          'div',
          { className: 'dovo-ui-progress-track' },
          React.createElement('div', {
            className: 'dovo-ui-progress-fill',
            style: {
              width: Math.max(4, Math.round((r.value / maxVal) * 100)) + '%',
              ...toneStyle(r.tone),
            },
          }),
        ),
      ),
    ),
  )
}

export function Span() {
  return null
}

export function Trace({ title = 'Trace', totalMs, children }) {
  const spans = []
  let maxEnd = 0
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      const start = Number(child.props.start ?? child.props.startMs ?? 0)
      const dur = Number(child.props.duration ?? child.props.durationMs ?? 0)
      maxEnd = Math.max(maxEnd, start + dur)
      spans.push({
        name: child.props.name || child.props.label || '',
        start,
        dur,
        service: child.props.service,
        status: child.props.status || 'ok',
        depth: Number(child.props.depth || 0),
      })
    }
  })
  const total = Math.max(Number(totalMs || maxEnd), maxEnd, 1)
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement('code', { style: { fontSize: 11.5, opacity: 0.72 } }, total + ' ms'),
    ),
    spans.map((s, idx) =>
      React.createElement(
        'div',
        {
          key: idx,
          style: {
            display: 'grid',
            gridTemplateColumns: '1fr 1.4fr 60px',
            gap: 8,
            alignItems: 'center',
            padding: '6px 14px',
            borderTop: '1px solid var(--preview-border)',
            fontSize: 12,
          },
        },
        React.createElement(
          'span',
          { style: { paddingLeft: s.depth * 10 } },
          s.name,
          s.service ? ' · ' + s.service : '',
        ),
        React.createElement(
          'div',
          {
            style: {
              position: 'relative',
              height: 8,
              borderRadius: 4,
              background: 'var(--preview-bg)',
              overflow: 'hidden',
            },
          },
          React.createElement('div', {
            style: {
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: (s.start / total) * 100 + '%',
              width: Math.max(3, (s.dur / total) * 100) + '%',
              borderRadius: 4,
              background:
                s.status === 'error'
                  ? 'var(--preview-danger)'
                  : s.status === 'slow'
                    ? 'var(--preview-warning)'
                    : 'var(--preview-accent)',
            },
          }),
        ),
        React.createElement('code', { style: { textAlign: 'right', fontSize: 11 } }, s.dur + 'ms'),
      ),
    ),
  )
}

export function SqlQuery({ title = 'SQL Query', dialect, duration, rows, query, plan, children }) {
  const sql = query || (typeof children === 'string' ? children : '')
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title, dialect ? ' (' + dialect + ')' : ''),
      React.createElement(
        'span',
        {
          style: {
            opacity: 0.7,
            fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
            fontSize: 11.5,
          },
        },
        [duration, rows !== undefined ? rows + ' rows' : null].filter(Boolean).join(' · '),
      ),
    ),
    React.createElement(
      'pre',
      { style: { margin: 0, padding: 14, overflowX: 'auto', fontSize: 12 } },
      React.createElement('code', null, sql),
    ),
    plan
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderTop: '1px solid var(--preview-border)',
              fontSize: 11.5,
              opacity: 0.78,
            },
          },
          'Plan: ' + plan,
        )
      : null,
  )
}

export function Vulnerability({
  id,
  cve,
  title,
  severity = 'high',
  cvss,
  package: pkgName,
  pkg,
  fixedIn,
  href,
  children,
}) {
  const sevTone =
    severity === 'critical' || severity === 'high'
      ? 'danger'
      : severity === 'medium'
        ? 'warning'
        : 'info'
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 6 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
        React.createElement(Badge, { label: severity, tone: sevTone }),
        React.createElement('code', { style: { fontWeight: 700 } }, id || cve),
        cvss !== undefined
          ? React.createElement(
              'span',
              { style: { fontSize: 11.5, opacity: 0.75 } },
              'CVSS ' + Number(cvss).toFixed(1),
            )
          : null,
      ),
      href
        ? React.createElement(
            'a',
            { href, target: '_blank', rel: 'noopener noreferrer', style: { fontSize: 12 } },
            'Advisory ↗',
          )
        : null,
    ),
    React.createElement('strong', { style: { fontSize: 14 } }, title),
    pkgName || pkg || fixedIn
      ? React.createElement(
          'div',
          { style: { fontSize: 12, opacity: 0.78 } },
          [pkgName || pkg, fixedIn ? 'Fixed in ' + fixedIn : null].filter(Boolean).join(' · '),
        )
      : null,
    children
      ? React.createElement('div', { style: { fontSize: 12.5, opacity: 0.85 } }, children)
      : null,
  )
}

export function MigStep({ order, title, reversible = true, status = 'pending', children }) {
  const toneMap = {
    applied: 'success',
    pending: 'info',
    'rolled-back': 'warning',
    failed: 'danger',
  }
  return React.createElement(
    'div',
    { style: { padding: '10px 14px', borderTop: '1px solid var(--preview-border)' } },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement(
        'span',
        { style: { fontWeight: 600, fontSize: 13 } },
        (order ? order + ' · ' : '') + title,
        !reversible ? ' (irreversible)' : '',
      ),
      React.createElement(Badge, { label: status, tone: toneMap[status] || 'neutral' }),
    ),
    children
      ? React.createElement(
          'div',
          { style: { marginTop: 4, fontSize: 12, opacity: 0.8 } },
          children,
        )
      : null,
  )
}

export function Migration({ title = 'Migration Plan', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function StatItem({ label, value, delta, tone = 'neutral', children }) {
  return React.createElement(
    'div',
    { style: { padding: '10px 14px', flex: '1 1 120px' } },
    React.createElement('div', { style: { fontSize: 11.5, opacity: 0.7 } }, label),
    React.createElement(
      'div',
      { style: { fontSize: 18, fontWeight: 700, color: toneStyle(tone).color } },
      value ?? children,
    ),
    delta ? React.createElement('div', { style: { fontSize: 11.5, opacity: 0.75 } }, delta) : null,
  )
}

export function StatRow({ title, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderBottom: '1px solid var(--preview-border)',
              fontSize: 12.5,
              fontWeight: 600,
            },
          },
          title,
        )
      : null,
    React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap' } }, children),
  )
}

export function Segment() {
  return null
}

export function StackedBar({ title, unit = '', children }) {
  const segs = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      segs.push({
        label: child.props.label || '',
        value: Number(child.props.value || 0),
        tone: child.props.tone || 'info',
      })
    }
  })
  const total = segs.reduce((s, x) => s + x.value, 0) || 1
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 },
    },
    title
      ? React.createElement('div', { style: { fontSize: 12.5, fontWeight: 600 } }, title)
      : null,
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          height: 12,
          borderRadius: 999,
          overflow: 'hidden',
          background: 'var(--preview-bg)',
        },
      },
      segs.map((s, idx) =>
        React.createElement('div', {
          key: idx,
          style: {
            width: (s.value / total) * 100 + '%',
            background: toneStyle(s.tone).color || 'var(--preview-accent)',
          },
        }),
      ),
    ),
    React.createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12 } },
      segs.map((s, idx) =>
        React.createElement(
          'span',
          { key: idx },
          s.label +
            ': ' +
            s.value +
            (unit ? ' ' + unit : '') +
            ' (' +
            Math.round((s.value / total) * 100) +
            '%)',
        ),
      ),
    ),
  )
}

export function FunnelStep() {
  return null
}

export function Funnel({ title = 'Funnel', unit = '', children }) {
  const steps = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      steps.push({
        label: child.props.label || child.props.title || '',
        value: Number(child.props.value || 0),
        note: child.props.note,
        tone: child.props.tone || 'info',
      })
    }
  })
  const top = Math.max(steps[0]?.value || 1, ...steps.map((s) => s.value), 1)
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 },
    },
    React.createElement('div', { style: { fontSize: 12.5, fontWeight: 600 } }, title),
    steps.map((s, idx) =>
      React.createElement(
        'div',
        { key: idx },
        React.createElement(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              marginBottom: 4,
            },
          },
          React.createElement('strong', null, s.label),
          React.createElement(
            'span',
            null,
            s.value + (unit ? ' ' + unit : '') + ' (' + Math.round((s.value / top) * 100) + '%)',
          ),
        ),
        React.createElement(
          'div',
          { className: 'dovo-ui-progress-track' },
          React.createElement('div', {
            className: 'dovo-ui-progress-fill',
            style: {
              width: Math.max(6, Math.round((s.value / top) * 100)) + '%',
              margin: '0 auto',
              ...toneStyle(s.tone),
            },
          }),
        ),
      ),
    ),
  )
}

export function ScoreRow() {
  return null
}

export function Scorecard({ title = 'Scorecard', grade, children }) {
  const rows = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      rows.push({
        label: child.props.label || child.props.name || '',
        score: Number(child.props.score ?? child.props.value ?? 0),
        max: Number(child.props.max ?? 100),
        weight: child.props.weight,
        tone: child.props.tone || 'info',
      })
    }
  })
  const totalScore = rows.reduce((s, r) => s + r.score, 0)
  const totalMax = rows.reduce((s, r) => s + r.max, 0) || 1
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement(
        'span',
        null,
        Math.round((totalScore / totalMax) * 100) + '%' + (grade ? ' · ' + grade : ''),
      ),
    ),
    rows.map((r, idx) =>
      React.createElement(
        'div',
        { key: idx, style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)' } },
        React.createElement(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              marginBottom: 4,
            },
          },
          React.createElement('strong', null, r.label, r.weight ? ' (' + r.weight + ')' : ''),
          React.createElement('code', null, r.score + '/' + r.max),
        ),
        React.createElement(
          'div',
          { className: 'dovo-ui-progress-track' },
          React.createElement('div', {
            className: 'dovo-ui-progress-fill',
            style: { width: Math.round((r.score / r.max) * 100) + '%', ...toneStyle(r.tone) },
          }),
        ),
      ),
    ),
  )
}

export function MatrixCell() {
  return null
}

export function Matrix({ title = 'Matrix', rows = [], cols = [], columns, children }) {
  const colList = Array.isArray(cols) && cols.length ? cols : Array.isArray(columns) ? columns : []
  const cells = []
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child) && child.props) {
      cells.push({
        row: Number(child.props.row),
        col: Number(child.props.col),
        label: child.props.label || child.props.children || '',
        tone: child.props.tone || 'neutral',
      })
    }
  })
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    React.createElement(
      'table',
      { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
      React.createElement(
        'thead',
        null,
        React.createElement(
          'tr',
          { style: { borderTop: '1px solid var(--preview-border)' } },
          React.createElement('th', { style: { padding: '6px 10px' } }),
          colList.map((c, idx) =>
            React.createElement(
              'th',
              { key: idx, style: { padding: '6px 10px', textAlign: 'center' } },
              c,
            ),
          ),
        ),
      ),
      React.createElement(
        'tbody',
        null,
        rows.map((rLabel, rIdx) =>
          React.createElement(
            'tr',
            { key: rIdx, style: { borderTop: '1px solid var(--preview-border)' } },
            React.createElement('td', { style: { padding: '6px 10px', fontWeight: 600 } }, rLabel),
            colList.map((_, cIdx) => {
              const hit = cells.find((c) => c.row === rIdx && c.col === cIdx)
              return React.createElement(
                'td',
                { key: cIdx, style: { padding: '6px 10px', textAlign: 'center' } },
                hit ? React.createElement(Badge, { label: hit.label, tone: hit.tone }) : '—',
              )
            }),
          ),
        ),
      ),
    ),
  )
}

export function KanbanCard({ title, tag, assignee, priority, children }) {
  return React.createElement(
    'div',
    {
      style: {
        padding: 8,
        borderRadius: 8,
        border: '1px solid var(--preview-border)',
        background: 'var(--preview-surface)',
        fontSize: 12,
      },
    },
    React.createElement('div', { style: { fontWeight: 600 } }, title || children),
    tag || priority || assignee
      ? React.createElement(
          'div',
          { style: { marginTop: 4, fontSize: 11, opacity: 0.7 } },
          [tag, priority, assignee ? '@' + assignee : null].filter(Boolean).join(' · '),
        )
      : null,
  )
}

export function KanbanColumn({ title, children }) {
  return React.createElement(
    'div',
    {
      style: {
        flex: '1 1 180px',
        padding: 10,
        borderRadius: 10,
        border: '1px solid var(--preview-border)',
        background: 'var(--preview-bg)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
    },
    React.createElement('div', { style: { fontSize: 12, fontWeight: 700 } }, title),
    children,
  )
}

export function Kanban({ title = 'Board', children }) {
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 10 },
    },
    React.createElement('div', { style: { fontSize: 12.5, fontWeight: 600 } }, title),
    React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10 } }, children),
  )
}

export function DecisionRecord({
  id,
  title,
  status = 'proposed',
  date,
  owner,
  context,
  decision,
  consequences,
  children,
}) {
  const toneMap = {
    accepted: 'success',
    proposed: 'info',
    deprecated: 'warning',
    superseded: 'neutral',
  }
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement('strong', { style: { fontSize: 14 } }, (id ? id + ': ' : '') + title),
      React.createElement(Badge, { label: status, tone: toneMap[status] || 'info' }),
    ),
    owner || date
      ? React.createElement(
          'div',
          { style: { fontSize: 11.5, opacity: 0.7 } },
          [owner, date].filter(Boolean).join(' · '),
        )
      : null,
    context
      ? React.createElement(
          'div',
          { style: { fontSize: 12.5 } },
          React.createElement('strong', null, 'Context: '),
          context,
        )
      : null,
    decision
      ? React.createElement(
          'div',
          { style: { fontSize: 12.5 } },
          React.createElement('strong', null, 'Decision: '),
          decision,
        )
      : null,
    consequences
      ? React.createElement(
          'div',
          { style: { fontSize: 12.5 } },
          React.createElement('strong', null, 'Consequences: '),
          consequences,
        )
      : null,
    children,
  )
}

export function ReleaseItem({ kind = 'feature', title, pr, children }) {
  const toneMap = {
    feature: 'info',
    fix: 'success',
    breaking: 'danger',
    perf: 'success',
    security: 'warning',
  }
  return React.createElement(
    'div',
    {
      style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)', fontSize: 12.5 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      React.createElement(Badge, { label: kind, tone: toneMap[kind] || 'neutral' }),
      React.createElement('strong', null, title || children),
      pr ? React.createElement('code', { style: { opacity: 0.7 } }, pr) : null,
    ),
    title && children
      ? React.createElement('div', { style: { marginTop: 4, opacity: 0.8 } }, children)
      : null,
  )
}

export function ReleaseNotes({ version, date, channel, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, version, channel ? ' (' + channel + ')' : ''),
      date ? React.createElement('span', { style: { opacity: 0.7 } }, date) : null,
    ),
    children,
  )
}

export function IssueCard({
  key: _k,
  id,
  issueKey,
  title,
  state = 'open',
  priority,
  assignee,
  labels = [],
  href,
  children,
}) {
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 6 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 8, alignItems: 'center' } },
        React.createElement('code', null, issueKey || id || ''),
        React.createElement(Badge, { label: state, tone: state === 'open' ? 'success' : 'info' }),
        priority
          ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.75 } }, priority)
          : null,
      ),
      href
        ? React.createElement(
            'a',
            { href, target: '_blank', rel: 'noopener noreferrer', style: { fontSize: 12 } },
            'Open ↗',
          )
        : null,
    ),
    React.createElement('strong', { style: { fontSize: 14 } }, title),
    children
      ? React.createElement('div', { style: { fontSize: 12.5, opacity: 0.85 } }, children)
      : null,
    assignee || labels.length
      ? React.createElement(
          'div',
          { style: { fontSize: 11.5, opacity: 0.72 } },
          [assignee ? '@' + assignee : null, ...labels].filter(Boolean).join(' · '),
        )
      : null,
  )
}

export function PullRequest({
  number,
  id,
  title,
  state = 'open',
  author,
  sourceBranch,
  targetBranch,
  additions,
  deletions,
  checks,
  href,
  children,
}) {
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 6 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 8, alignItems: 'center' } },
        React.createElement(Badge, {
          label: state,
          tone: state === 'open' ? 'success' : state === 'merged' ? 'info' : 'neutral',
        }),
        React.createElement('code', null, '#' + String(number || id || '').replace(/^#/, '')),
        author
          ? React.createElement('span', { style: { fontSize: 12, opacity: 0.75 } }, 'by ' + author)
          : null,
      ),
      React.createElement(
        'span',
        { style: { fontSize: 11.5, fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace' } },
        additions !== undefined ? '+' + additions + ' ' : '',
        deletions !== undefined ? '-' + deletions + ' ' : '',
        checks || '',
        href
          ? React.createElement(
              'a',
              { href, target: '_blank', rel: 'noopener noreferrer', style: { marginLeft: 8 } },
              'PR ↗',
            )
          : null,
      ),
    ),
    React.createElement('strong', { style: { fontSize: 14 } }, title),
    sourceBranch || targetBranch
      ? React.createElement(
          'code',
          { style: { fontSize: 11.5, opacity: 0.72 } },
          (sourceBranch || 'head') + ' → ' + (targetBranch || 'main'),
        )
      : null,
    children
      ? React.createElement('div', { style: { fontSize: 12.5, opacity: 0.85 } }, children)
      : null,
  )
}

export function EmptyState({
  title,
  description,
  badge,
  tone = 'neutral',
  actionLabel,
  href,
  children,
}) {
  return React.createElement(
    'section',
    {
      className: 'dovo-ui-card',
      style: {
        padding: 24,
        textAlign: 'center',
        borderStyle: 'dashed',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
      },
    },
    badge ? React.createElement(Badge, { label: badge, tone }) : null,
    React.createElement('strong', { style: { fontSize: 14 } }, title),
    description || children
      ? React.createElement(
          'div',
          { style: { fontSize: 12.5, opacity: 0.78, maxWidth: 420 } },
          description || children,
        )
      : null,
    actionLabel && href
      ? React.createElement(
          'a',
          {
            href,
            target: '_blank',
            rel: 'noopener noreferrer',
            style: { marginTop: 4, fontSize: 12.5 },
          },
          actionLabel + ' ↗',
        )
      : null,
  )
}

export function Feature({ title, badge, tone = 'neutral', children }) {
  return React.createElement(
    'div',
    {
      className: 'dovo-ui-card',
      style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 6 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement('strong', { style: { fontSize: 13.5 } }, title),
      badge ? React.createElement(Badge, { label: badge, tone }) : null,
    ),
    children
      ? React.createElement('div', { style: { fontSize: 12.5, opacity: 0.82 } }, children)
      : null,
  )
}

export function FeatureGrid({ title, cols = 2, children }) {
  return React.createElement(
    'section',
    { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    title ? React.createElement('strong', { style: { fontSize: 13 } }, title) : null,
    React.createElement(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(' + (cols === 3 ? 3 : 2) + ', minmax(0, 1fr))',
          gap: 10,
        },
      },
      children,
    ),
  )
}

export function Plan({ name, price, period, badge, highlighted = false, features = [] }) {
  return React.createElement(
    'div',
    {
      className: 'dovo-ui-card',
      style: {
        padding: 16,
        borderColor: highlighted ? 'var(--preview-accent)' : undefined,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
      React.createElement('strong', { style: { fontSize: 14 } }, name),
      badge
        ? React.createElement(Badge, { label: badge, tone: highlighted ? 'info' : 'neutral' })
        : null,
    ),
    React.createElement(
      'div',
      { style: { fontSize: 20, fontWeight: 700 } },
      price,
      period
        ? React.createElement(
            'span',
            { style: { fontSize: 12, fontWeight: 400, opacity: 0.7 } },
            '/' + period,
          )
        : null,
    ),
    React.createElement(
      'ul',
      {
        style: {
          margin: 0,
          padding: 0,
          listStyle: 'none',
          fontSize: 12.5,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        },
      },
      features.map((f, idx) => React.createElement('li', { key: idx }, '✓ ' + f)),
    ),
  )
}

export function PricingTable({ title, children }) {
  return React.createElement(
    'section',
    { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    title ? React.createElement('strong', { style: { fontSize: 13 } }, title) : null,
    React.createElement(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        },
      },
      children,
    ),
  )
}

export function Param({
  name,
  type,
  in: loc,
  location,
  required = false,
  defaultValue,
  description,
  children,
}) {
  const where = loc || location
  return React.createElement(
    'div',
    {
      style: { padding: '8px 14px', borderTop: '1px solid var(--preview-border)', fontSize: 12.5 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      React.createElement('code', { style: { fontWeight: 700 } }, name),
      React.createElement('code', { style: { opacity: 0.78 } }, type),
      where ? React.createElement(Badge, { label: where, tone: 'neutral' }) : null,
      required ? React.createElement(Badge, { label: 'required', tone: 'warning' }) : null,
      defaultValue
        ? React.createElement(
            'code',
            { style: { opacity: 0.68, fontSize: 11 } },
            'default: ' + defaultValue,
          )
        : null,
    ),
    description || children
      ? React.createElement(
          'div',
          { style: { marginTop: 4, opacity: 0.8 } },
          description || children,
        )
      : null,
  )
}

export function ApiParamList({ title = 'Parameters', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function Shortcut({ keys = [], action, scope, children }) {
  return React.createElement(
    'div',
    {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: '8px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
      },
    },
    React.createElement('span', null, action || children, scope ? ' (' + scope + ')' : ''),
    React.createElement(Kbd, { keys }),
  )
}

export function KeyboardShortcuts({ title = 'Keyboard Shortcuts', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function IdeaCard({
  title,
  summary,
  thesis,
  stage = 'exploring',
  impact,
  effort,
  confidence,
  audience,
  nextStep,
  next,
  children,
}) {
  const stageTone = {
    spark: 'info',
    exploring: 'neutral',
    recommended: 'success',
    validated: 'success',
    parked: 'warning',
  }
  const desc = summary || thesis
  const follow = nextStep || next
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8 } },
      React.createElement(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 8,
          },
        },
        React.createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          React.createElement('strong', { style: { fontSize: 14 } }, title),
          desc
            ? React.createElement('div', { style: { fontSize: 12.5, opacity: 0.78 } }, desc)
            : null,
        ),
        React.createElement(Badge, { label: stage, tone: stageTone[stage] || 'neutral' }),
      ),
      impact || effort || confidence || audience
        ? React.createElement(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 11.5 } },
            impact
              ? React.createElement(Badge, {
                  label: 'Impact: ' + impact,
                  tone: impact === 'high' ? 'success' : impact === 'medium' ? 'info' : 'neutral',
                })
              : null,
            effort
              ? React.createElement(Badge, {
                  label: 'Effort: ' + String(effort).toUpperCase(),
                  tone: 'neutral',
                })
              : null,
            confidence
              ? React.createElement(Badge, { label: 'Confidence: ' + confidence, tone: 'neutral' })
              : null,
            audience
              ? React.createElement(Badge, { label: 'For: ' + audience, tone: 'neutral' })
              : null,
          )
        : null,
      children
        ? React.createElement('div', { style: { fontSize: 12.5, opacity: 0.88 } }, children)
        : null,
    ),
    follow
      ? React.createElement(
          'div',
          {
            style: {
              borderTop: '1px solid var(--preview-border)',
              padding: '8px 14px',
              fontSize: 12,
              opacity: 0.85,
            },
          },
          React.createElement('strong', null, 'Next step: '),
          follow,
        )
      : null,
  )
}

export function FeasibilityItem({
  dimension,
  area,
  label,
  verdict = 'feasible',
  effort,
  detail,
  mitigation,
  blocker,
  children,
}) {
  const toneMap = {
    feasible: 'success',
    conditional: 'warning',
    risky: 'danger',
    blocked: 'danger',
  }
  const body = detail || children
  const fix = mitigation || blocker
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
      React.createElement('strong', null, dimension || area || label),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } },
        effort
          ? React.createElement(
              'code',
              { style: { fontSize: 11, opacity: 0.7 } },
              String(effort).toUpperCase(),
            )
          : null,
        React.createElement(Badge, { label: verdict, tone: toneMap[verdict] || 'neutral' }),
      ),
    ),
    body ? React.createElement('div', { style: { opacity: 0.82 } }, body) : null,
    fix
      ? React.createElement(
          'div',
          {
            style: {
              fontSize: 12,
              padding: '5px 8px',
              borderRadius: 6,
              background: 'color-mix(in srgb, var(--preview-accent) 10%, transparent)',
            },
          },
          React.createElement('strong', null, 'Mitigation: '),
          fix,
        )
      : null,
  )
}

export function Feasibility({
  title = 'Feasibility',
  verdict = 'feasible',
  effort,
  summary,
  children,
}) {
  const toneMap = {
    feasible: 'success',
    conditional: 'warning',
    risky: 'danger',
    blocked: 'danger',
  }
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '10px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        },
      },
      React.createElement(
        'div',
        null,
        React.createElement('strong', { style: { fontSize: 13 } }, title),
        summary
          ? React.createElement('div', { style: { fontSize: 11.5, opacity: 0.72 } }, summary)
          : null,
      ),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } },
        effort
          ? React.createElement(Badge, {
              label: 'Effort ' + String(effort).toUpperCase(),
              tone: 'neutral',
            })
          : null,
        React.createElement(Badge, { label: verdict, tone: toneMap[verdict] || 'neutral' }),
      ),
    ),
    children,
  )
}

export function InScope({ children }) {
  return React.createElement('li', null, '+ ', children)
}
export function OutOfScope({ children }) {
  return React.createElement('li', null, '− ', children)
}
export function Later({ children }) {
  return React.createElement('li', null, '→ ', children)
}

export function ScopeFence({ title, inScope = [], outOfScope = [], later = [], children }) {
  const inItems = [...inScope]
  const outItems = [...outOfScope]
  const laterItems = [...later]
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === InScope) inItems.push(child.props.children)
    else if (child.type === OutOfScope) outItems.push(child.props.children)
    else if (child.type === Later) laterItems.push(child.props.children)
  })
  const cols = [
    inItems.length
      ? {
          label: 'In scope (v1)',
          mark: '+',
          color: 'var(--preview-success, #22c55e)',
          items: inItems,
        }
      : null,
    outItems.length
      ? {
          label: 'Out of scope / Non-goals',
          mark: '−',
          color: 'var(--preview-danger, #ef4444)',
          items: outItems,
        }
      : null,
    laterItems.length
      ? {
          label: 'Later / Stretch',
          mark: '→',
          color: 'var(--preview-accent, #0ea5e9)',
          items: laterItems,
        }
      : null,
  ].filter(Boolean)
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderBottom: '1px solid var(--preview-border)',
              fontSize: 12.5,
              fontWeight: 600,
            },
          },
          title,
        )
      : null,
    React.createElement(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 1,
          background: 'var(--preview-border)',
        },
      },
      cols.map((col) =>
        React.createElement(
          'div',
          {
            key: col.label,
            style: { padding: 12, background: 'var(--preview-surface)', fontSize: 12.5 },
          },
          React.createElement(
            'div',
            {
              style: {
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                color: col.color,
                marginBottom: 8,
              },
            },
            col.label,
          ),
          React.createElement(
            'ul',
            {
              style: {
                margin: 0,
                padding: 0,
                listStyle: 'none',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              },
            },
            col.items.map((item, idx) =>
              React.createElement(
                'li',
                { key: idx },
                React.createElement('strong', { style: { color: col.color } }, col.mark + ' '),
                item,
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

export function Assumption({
  statement,
  title,
  status = 'unvalidated',
  risk = 'medium',
  test,
  check,
  validation,
  owner,
  children,
}) {
  const statusTone = {
    unvalidated: 'warning',
    validating: 'info',
    validated: 'success',
    invalidated: 'danger',
  }
  const riskTone = { high: 'danger', medium: 'warning', low: 'neutral' }
  const verify = test || check || validation
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      React.createElement(Badge, { label: status, tone: statusTone[status] || 'warning' }),
      React.createElement(Badge, { label: risk + ' risk', tone: riskTone[risk] || 'neutral' }),
      owner
        ? React.createElement(
            'span',
            { style: { fontSize: 11.5, opacity: 0.7 } },
            'Owner: ' + owner,
          )
        : null,
    ),
    React.createElement('strong', null, statement || title || children),
    verify
      ? React.createElement(
          'div',
          { style: { fontSize: 12, opacity: 0.8 } },
          React.createElement('strong', null, 'Validation test: '),
          verify,
        )
      : null,
  )
}

export function AssumptionList({ title = 'Assumptions', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function Hypothesis({
  title = 'Hypothesis',
  status = 'proposed',
  belief,
  change,
  outcome,
  metric,
  confidence,
  effort,
  killCriteria,
  stopIf,
  children,
}) {
  const statusTone = {
    draft: 'neutral',
    proposed: 'info',
    testing: 'warning',
    proven: 'success',
    disproven: 'danger',
  }
  const rows = [
    belief ? ['We believe', belief] : null,
    change ? ['If we', change] : null,
    outcome ? ['Then', outcome] : null,
    metric ? ['Measured by', metric] : null,
  ].filter(Boolean)
  const stop = killCriteria || stopIf
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        },
      },
      React.createElement('strong', { style: { fontSize: 13 } }, title),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } },
        confidence
          ? React.createElement(Badge, { label: 'Confidence: ' + confidence, tone: 'neutral' })
          : null,
        effort
          ? React.createElement(Badge, {
              label: 'Effort: ' + String(effort).toUpperCase(),
              tone: 'neutral',
            })
          : null,
        React.createElement(Badge, { label: status, tone: statusTone[status] || 'info' }),
      ),
    ),
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
      rows.map(([label, val]) =>
        React.createElement(
          'div',
          { key: label },
          React.createElement('strong', null, label + ': '),
          val,
        ),
      ),
      children,
      stop
        ? React.createElement(
            'div',
            {
              style: {
                marginTop: 4,
                fontSize: 12,
                padding: '6px 8px',
                borderRadius: 6,
                background: 'color-mix(in srgb, var(--preview-warning, #f59e0b) 12%, transparent)',
              },
            },
            React.createElement('strong', null, 'Stop / Kill criteria: '),
            stop,
          )
        : null,
    ),
  )
}

export function Question({
  question,
  title,
  blocking = false,
  status = 'open',
  owner,
  defaultOption,
  options = [],
  children,
}) {
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      blocking ? React.createElement(Badge, { label: 'Blocking', tone: 'danger' }) : null,
      React.createElement(Badge, {
        label: status,
        tone: status === 'answered' ? 'success' : 'info',
      }),
      owner
        ? React.createElement(
            'span',
            { style: { fontSize: 11.5, opacity: 0.7 } },
            'Owner: ' + owner,
          )
        : null,
    ),
    React.createElement('strong', null, question || title || children),
    (question || title) && children
      ? React.createElement('div', { style: { opacity: 0.8 } }, children)
      : null,
    options.length
      ? React.createElement(
          'div',
          { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          options.map((opt, idx) =>
            React.createElement(Badge, {
              key: idx,
              label: defaultOption === opt ? opt + ' (default)' : opt,
              tone: defaultOption === opt ? 'info' : 'neutral',
            }),
          ),
        )
      : null,
    defaultOption && !options.includes(defaultOption)
      ? React.createElement(
          'div',
          { style: { fontSize: 11.5, opacity: 0.75 } },
          'Default: ' + defaultOption,
        )
      : null,
  )
}

export function OpenQuestions({ title = 'Open questions', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function TradeoffRow() {
  return null
}

export function TradeoffMatrix({ title, options = [], recommended, rows: rowsProp, children }) {
  const rows = []
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    if (child.props && (child.props.criterion || child.props.label || child.props.name)) {
      rows.push({
        criterion: child.props.criterion || child.props.label || child.props.name,
        weight: child.props.weight,
        values: child.props.values || child.props.cells || [],
        winner: child.props.winner,
      })
    }
  })
  if (rows.length === 0 && Array.isArray(rowsProp)) {
    for (const entry of rowsProp) {
      if (!entry || typeof entry !== 'object') continue
      const criterion = entry.criterion || entry.label || entry.name
      const values = entry.values || entry.cells || []
      if (!criterion || !Array.isArray(values) || values.length === 0) continue
      rows.push({
        criterion,
        weight: entry.weight,
        values,
        winner: entry.winner,
      })
    }
  }
  const hasWeights = rows.some((r) => Boolean(r.weight))
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title || recommended
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderBottom: '1px solid var(--preview-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            },
          },
          React.createElement('strong', { style: { fontSize: 12.5 } }, title || 'Trade-offs'),
          recommended
            ? React.createElement(Badge, { label: 'Recommended: ' + recommended, tone: 'success' })
            : null,
        )
      : null,
    React.createElement(
      'div',
      { style: { overflowX: 'auto' } },
      React.createElement(
        'table',
        { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 } },
        React.createElement(
          'thead',
          null,
          React.createElement(
            'tr',
            { style: { borderBottom: '1px solid var(--preview-border)', textAlign: 'left' } },
            React.createElement('th', { style: { padding: '8px 12px' } }, 'Criterion'),
            hasWeights
              ? React.createElement('th', { style: { padding: '8px 12px' } }, 'Weight')
              : null,
            options.map((opt) =>
              React.createElement(
                'th',
                {
                  key: opt,
                  style: {
                    padding: '8px 12px',
                    color: recommended === opt ? 'var(--preview-success, #22c55e)' : undefined,
                  },
                },
                recommended === opt ? opt + ' ★' : opt,
              ),
            ),
          ),
        ),
        React.createElement(
          'tbody',
          null,
          rows.map((row, idx) =>
            React.createElement(
              'tr',
              {
                key: idx,
                style: { borderTop: idx > 0 ? '1px solid var(--preview-border)' : undefined },
              },
              React.createElement(
                'td',
                { style: { padding: '8px 12px', fontWeight: 600 } },
                row.criterion,
              ),
              hasWeights
                ? React.createElement(
                    'td',
                    { style: { padding: '8px 12px', opacity: 0.7 } },
                    row.weight || '—',
                  )
                : null,
              options.map((opt, colIdx) =>
                React.createElement(
                  'td',
                  {
                    key: opt,
                    style: { padding: '8px 12px', fontWeight: row.winner === opt ? 700 : 400 },
                  },
                  row.values[colIdx] || '—',
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

export function JourneyStage({
  stage,
  title,
  actor,
  touchpoint,
  pain,
  opportunity,
  outcome,
  tone = 'neutral',
  children,
}) {
  return React.createElement(
    'div',
    {
      className: 'dovo-ui-card',
      style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 } },
      React.createElement('strong', null, stage || title),
      touchpoint ? React.createElement(Badge, { label: touchpoint, tone }) : null,
    ),
    actor
      ? React.createElement('div', { style: { fontSize: 11.5, opacity: 0.7 } }, 'Actor: ' + actor)
      : null,
    pain
      ? React.createElement(
          'div',
          { style: { fontSize: 12 } },
          React.createElement('strong', null, 'Pain: '),
          pain,
        )
      : null,
    opportunity
      ? React.createElement(
          'div',
          { style: { fontSize: 12 } },
          React.createElement('strong', null, 'Idea: '),
          opportunity,
        )
      : null,
    outcome || children
      ? React.createElement(
          'div',
          { style: { fontSize: 12, opacity: 0.85 } },
          React.createElement('strong', null, 'Outcome: '),
          outcome || children,
        )
      : null,
  )
}

export function UserJourney({ title = 'User journey', persona, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        },
      },
      React.createElement('strong', { style: { fontSize: 12.5 } }, title),
      persona ? React.createElement(Badge, { label: persona, tone: 'neutral' }) : null,
    ),
    React.createElement(
      'div',
      {
        style: {
          padding: 12,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 10,
        },
      },
      children,
    ),
  )
}

export function PriorityItem() {
  return null
}

export function PriorityMap({ title, children }) {
  const items = []
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    const p = child.props || {}
    const t = p.title || p.label || (typeof p.children === 'string' ? p.children : '')
    if (!t) return
    let quad = p.quadrant || p.bucket
    if (!quad) {
      const highImpact = p.impact !== 'low'
      const highEffort = p.effort === 'high' || p.effort === 'l' || p.effort === 'xl'
      quad = highImpact
        ? highEffort
          ? 'big-bets'
          : 'quick-wins'
        : highEffort
          ? 'defer'
          : 'fill-ins'
    }
    items.push({
      title: t,
      quadrant: quad,
      tag: p.tag || p.badge,
      note: p.note,
      recommended: Boolean(p.recommended),
    })
  })
  const quads = [
    ['quick-wins', 'Quick wins', 'High impact · Low effort', 'success'],
    ['big-bets', 'Big bets', 'High impact · High effort', 'info'],
    ['fill-ins', 'Fill-ins', 'Low impact · Low effort', 'neutral'],
    ['defer', 'Defer / Avoid', 'Low impact · High effort', 'warning'],
  ]
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderBottom: '1px solid var(--preview-border)',
              fontSize: 12.5,
              fontWeight: 600,
            },
          },
          title,
        )
      : null,
    React.createElement(
      'div',
      {
        style: {
          padding: 12,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 10,
        },
      },
      quads.map(([key, label, sub, tone]) => {
        const qItems = items.filter((i) => i.quadrant === key)
        return React.createElement(
          'div',
          {
            key,
            className: 'dovo-ui-card',
            style: { padding: 10, display: 'flex', flexDirection: 'column', gap: 6 },
          },
          React.createElement(
            'div',
            {
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: 6,
              },
            },
            React.createElement(Badge, { label, tone }),
            React.createElement('span', { style: { fontSize: 10.5, opacity: 0.65 } }, sub),
          ),
          qItems.length === 0
            ? React.createElement('div', { style: { fontSize: 11.5, opacity: 0.55 } }, 'None')
            : qItems.map((it, idx) =>
                React.createElement(
                  'div',
                  { key: idx, style: { fontSize: 12.5 } },
                  React.createElement('strong', null, (it.recommended ? '★ ' : '') + it.title),
                  it.tag ? ' · ' + it.tag : '',
                  it.note
                    ? React.createElement(
                        'div',
                        { style: { fontSize: 11.5, opacity: 0.75 } },
                        it.note,
                      )
                    : null,
                ),
              ),
        )
      }),
    ),
  )
}

export function ShiftItem({
  area,
  before,
  after,
  impact,
  beforeLabel = 'Today',
  afterLabel = 'Proposed',
  children,
}) {
  return React.createElement(
    'div',
    {
      style: {
        padding: 12,
        borderTop: '1px solid var(--preview-border)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        fontSize: 12.5,
      },
    },
    area ? React.createElement('strong', null, area) : null,
    React.createElement(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 8,
        },
      },
      React.createElement(
        'div',
        {
          style: {
            padding: 8,
            borderRadius: 6,
            border: '1px solid var(--preview-border)',
            borderLeft: '3px solid var(--preview-warning, #f59e0b)',
          },
        },
        React.createElement(
          'div',
          {
            style: {
              fontSize: 10.5,
              fontWeight: 700,
              textTransform: 'uppercase',
              opacity: 0.7,
              marginBottom: 3,
            },
          },
          beforeLabel,
        ),
        before,
      ),
      React.createElement(
        'div',
        {
          style: {
            padding: 8,
            borderRadius: 6,
            border: '1px solid var(--preview-border)',
            borderLeft: '3px solid var(--preview-success, #22c55e)',
          },
        },
        React.createElement(
          'div',
          {
            style: {
              fontSize: 10.5,
              fontWeight: 700,
              textTransform: 'uppercase',
              color: 'var(--preview-success, #22c55e)',
              marginBottom: 3,
            },
          },
          afterLabel,
        ),
        after,
      ),
    ),
    impact || children
      ? React.createElement(
          'div',
          { style: { fontSize: 12, opacity: 0.8 } },
          React.createElement('strong', null, 'Why it matters: '),
          impact || children,
        )
      : null,
  )
}

export function ConceptShift({ title, beforeLabel = 'Today', afterLabel = 'Proposed', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
          title,
        )
      : null,
    React.Children.map(children, (child) =>
      React.isValidElement(child) ? React.cloneElement(child, { beforeLabel, afterLabel }) : child,
    ),
  )
}

export function WireRegion({ label, title, area = 'main', badge, note, items = [], children }) {
  return React.createElement(
    'div',
    {
      style: {
        border: '1px dashed var(--preview-border)',
        borderRadius: 8,
        padding: 10,
        fontSize: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 } },
      React.createElement('code', { style: { fontWeight: 700 } }, label || title),
      React.createElement(
        'span',
        { style: { fontSize: 10, opacity: 0.65, textTransform: 'uppercase' } },
        [badge, area].filter(Boolean).join(' · '),
      ),
    ),
    note || children
      ? React.createElement('div', { style: { opacity: 0.78 } }, note || children)
      : null,
    items.length
      ? React.createElement(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 5 } },
          items.map((it, idx) =>
            React.createElement(Badge, { key: idx, label: it, tone: 'neutral' }),
          ),
        )
      : null,
  )
}

export const Region = WireRegion

export function Wireframe({ title = 'Wireframe', device = 'desktop', caption, children }) {
  return React.createElement(
    'figure',
    {
      className: 'dovo-ui-card',
      style: {
        margin: 0,
        padding: 0,
        overflow: 'hidden',
        maxWidth: device === 'mobile' ? 320 : undefined,
      },
    },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 12px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement(
        'code',
        { style: { fontSize: 10.5, opacity: 0.7, textTransform: 'uppercase' } },
        device,
      ),
    ),
    React.createElement(
      'div',
      { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
      children,
    ),
    caption
      ? React.createElement(
          'figcaption',
          {
            style: {
              padding: '6px 12px',
              borderTop: '1px solid var(--preview-border)',
              fontSize: 11.5,
              opacity: 0.72,
            },
          },
          caption,
        )
      : null,
  )
}

export function ProblemFrame({
  title,
  who,
  problem,
  rootCause,
  costOfInaction,
  evidence,
  urgency = 'medium',
  children,
}) {
  const uTone = urgency === 'high' ? 'danger' : urgency === 'medium' ? 'warning' : 'neutral'
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        },
      },
      React.createElement('strong', { style: { fontSize: 13 } }, title),
      React.createElement(Badge, { label: urgency + ' urgency', tone: uTone }),
    ),
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      who
        ? React.createElement('div', null, React.createElement('strong', null, 'Affected: '), who)
        : null,
      problem
        ? React.createElement(
            'div',
            null,
            React.createElement('strong', null, 'Problem: '),
            problem,
          )
        : null,
      rootCause
        ? React.createElement(
            'div',
            null,
            React.createElement('strong', null, 'Root cause: '),
            rootCause,
          )
        : null,
      costOfInaction
        ? React.createElement(
            'div',
            null,
            React.createElement('strong', null, 'Cost of inaction: '),
            costOfInaction,
          )
        : null,
      evidence
        ? React.createElement(
            'div',
            { style: { opacity: 0.8 } },
            React.createElement('strong', null, 'Evidence: '),
            evidence,
          )
        : null,
      children,
    ),
  )
}

export function Persona({ name, role, goal, pain, context, quote, needs = [], tone = 'info' }) {
  const list = Array.isArray(needs) ? needs : []
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        },
      },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
        React.createElement(Badge, {
          label: String(name || '?')
            .slice(0, 2)
            .toUpperCase(),
          tone,
        }),
        React.createElement('strong', { style: { fontSize: 13 } }, name),
        role
          ? React.createElement('span', { style: { opacity: 0.7, fontSize: 12 } }, '· ' + role)
          : null,
      ),
      context ? React.createElement(Badge, { label: context, tone: 'neutral' }) : null,
    ),
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      quote
        ? React.createElement(
            'blockquote',
            {
              style: {
                margin: 0,
                paddingLeft: 10,
                borderLeft: '2px solid var(--preview-border)',
                fontStyle: 'italic',
                opacity: 0.82,
              },
            },
            '“' + quote + '”',
          )
        : null,
      goal
        ? React.createElement('div', null, React.createElement('strong', null, 'Goal: '), goal)
        : null,
      pain
        ? React.createElement('div', null, React.createElement('strong', null, 'Friction: '), pain)
        : null,
      list.length
        ? React.createElement(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
            React.createElement('strong', { style: { fontSize: 11.5 } }, 'Needs:'),
            list.map((n, idx) =>
              React.createElement(Badge, { key: idx, label: n, tone: 'neutral' }),
            ),
          )
        : null,
    ),
  )
}

export function Scenario({
  title,
  actor,
  given,
  when,
  then,
  edgeCase,
  outcome,
  tone = 'info',
  children,
}) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        },
      },
      React.createElement('strong', { style: { fontSize: 13 } }, title),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6 } },
        actor ? React.createElement(Badge, { label: actor, tone: 'neutral' }) : null,
        outcome ? React.createElement(Badge, { label: outcome, tone }) : null,
      ),
    ),
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
      given
        ? React.createElement('div', null, React.createElement('strong', null, 'GIVEN '), given)
        : null,
      when
        ? React.createElement('div', null, React.createElement('strong', null, 'WHEN '), when)
        : null,
      then
        ? React.createElement('div', null, React.createElement('strong', null, 'THEN '), then)
        : null,
      edgeCase
        ? React.createElement(
            'div',
            { style: { opacity: 0.85 } },
            React.createElement('strong', null, 'Edge case: '),
            edgeCase,
          )
        : null,
      children,
    ),
  )
}

export function Branch({ condition, outcome, action, recommended = false, tone = 'neutral' }) {
  return React.createElement(
    'div',
    {
      style: {
        padding: '8px 12px',
        borderRadius: 8,
        border: '1px solid var(--preview-border)',
        borderLeftWidth: 3,
        borderLeftColor: recommended ? '#16a34a' : TONE_COLOR[tone] || 'var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        },
      },
      React.createElement('strong', null, 'If ' + condition),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6 } },
        recommended ? React.createElement(Badge, { label: 'Recommended', tone: 'success' }) : null,
        React.createElement(Badge, { label: '→ ' + outcome, tone }),
      ),
    ),
    action
      ? React.createElement('div', { style: { fontSize: 12, opacity: 0.8 } }, 'Next: ' + action)
      : null,
  )
}

export function DecisionTree({ title, root, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    title
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderBottom: '1px solid var(--preview-border)',
              fontSize: 12.5,
              fontWeight: 600,
            },
          },
          title,
        )
      : null,
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
      React.createElement(
        'div',
        {
          style: {
            padding: '8px 12px',
            borderRadius: 8,
            border: '1px solid var(--preview-border)',
            fontWeight: 600,
            fontSize: 13,
          },
        },
        root,
      ),
      React.createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            paddingLeft: 12,
            borderLeft: '2px solid var(--preview-border)',
          },
        },
        children,
      ),
    ),
  )
}

export function NonGoal({ item, reason, revisitWhen, children }) {
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement('strong', null, '✕ ' + (item || children)),
    reason ? React.createElement('div', { style: { opacity: 0.8 } }, reason) : null,
    revisitWhen
      ? React.createElement(
          'div',
          { style: { fontSize: 11.5, opacity: 0.72 } },
          'Revisit when: ' + revisitWhen,
        )
      : null,
  )
}

export function NonGoals({ title = 'Non-goals', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function RiskItem({
  risk,
  likelihood = 'medium',
  impact = 'medium',
  mitigation,
  fallback,
  owner,
}) {
  const lvlTone = (l) => (l === 'high' ? 'danger' : l === 'medium' ? 'warning' : 'neutral')
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      },
    },
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        },
      },
      React.createElement('strong', null, risk),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } },
        React.createElement(Badge, { label: 'L:' + likelihood, tone: lvlTone(likelihood) }),
        React.createElement(Badge, { label: 'I:' + impact, tone: lvlTone(impact) }),
        owner
          ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.7 } }, owner)
          : null,
      ),
    ),
    mitigation
      ? React.createElement(
          'div',
          { style: { opacity: 0.82 } },
          React.createElement('strong', null, 'Mitigation: '),
          mitigation,
        )
      : null,
    fallback
      ? React.createElement(
          'div',
          { style: { opacity: 0.82 } },
          React.createElement('strong', null, 'Fallback: '),
          fallback,
        )
      : null,
  )
}

export function RiskRegister({ title = 'Risk register', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function TracerBullet({
  title,
  goal,
  effort,
  proves,
  cuts = [],
  layers = [],
  demo,
  exitCriteria,
  children,
}) {
  const cutList = Array.isArray(cuts) ? cuts : []
  const layerList = Array.isArray(layers) ? layers : []
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        },
      },
      React.createElement('strong', { style: { fontSize: 13 } }, title),
      effort
        ? React.createElement(Badge, {
            label: 'Effort ' + String(effort).toUpperCase(),
            tone: 'neutral',
          })
        : null,
    ),
    React.createElement(
      'div',
      { style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      goal ? React.createElement('div', null, goal) : null,
      layerList.length
        ? React.createElement(
            'div',
            {
              style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace', fontSize: 12 },
            },
            layerList.join(' → '),
          )
        : null,
      proves
        ? React.createElement('div', null, React.createElement('strong', null, 'Proves: '), proves)
        : null,
      demo
        ? React.createElement('div', null, React.createElement('strong', null, 'Demo: '), demo)
        : null,
      cutList.length
        ? React.createElement(
            'div',
            { style: { opacity: 0.8 } },
            React.createElement('strong', null, 'Stubbed / cut: '),
            cutList.join(' · '),
          )
        : null,
      exitCriteria
        ? React.createElement(
            'div',
            { style: { opacity: 0.82 } },
            React.createElement('strong', null, 'Exit criteria: '),
            exitCriteria,
          )
        : null,
      children,
    ),
  )
}

export function SliceItem({ slice, title, value, effort, verification, status = 'next' }) {
  const toneMap = { now: 'success', next: 'info', later: 'warning', optional: 'neutral' }
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        },
      },
      React.createElement('strong', null, (slice ? slice + ' · ' : '') + title),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6 } },
        effort
          ? React.createElement(Badge, { label: String(effort).toUpperCase(), tone: 'neutral' })
          : null,
        React.createElement(Badge, { label: status, tone: toneMap[status] || 'info' }),
      ),
    ),
    value
      ? React.createElement(
          'div',
          { style: { opacity: 0.82 } },
          React.createElement('strong', null, 'Value: '),
          value,
        )
      : null,
    verification
      ? React.createElement(
          'div',
          { style: { opacity: 0.82 } },
          React.createElement('strong', null, 'Verify: '),
          verification,
        )
      : null,
  )
}

export function SlicePlan({ title = 'Slice plan', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function FlowHop({ from, to, label, protocol, data, note, tone = 'info' }) {
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
      React.createElement('code', { style: { fontWeight: 700 } }, from + ' → ' + to),
      protocol ? React.createElement(Badge, { label: protocol, tone }) : null,
      label ? React.createElement('span', { style: { fontWeight: 600 } }, label) : null,
    ),
    data || note
      ? React.createElement(
          'div',
          { style: { fontSize: 12, opacity: 0.78 } },
          [data, note].filter(Boolean).join(' · '),
        )
      : null,
  )
}

export function SystemFlow({ title = 'System flow', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function AffectedSurface({ surface, change, impact = 'medium', compat }) {
  const tone = impact === 'high' ? 'danger' : impact === 'medium' ? 'warning' : 'neutral'
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
      React.createElement('strong', null, surface),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', gap: 6 } },
        compat ? React.createElement(Badge, { label: compat, tone: 'neutral' }) : null,
        React.createElement(Badge, { label: impact, tone }),
      ),
    ),
    change ? React.createElement('div', { style: { opacity: 0.8 } }, change) : null,
  )
}

export function BlastRadius({ title = 'Blast radius', risk = 'medium', rollback, children }) {
  const tone = risk === 'high' ? 'danger' : risk === 'medium' ? 'warning' : 'neutral'
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement(Badge, { label: risk + ' risk', tone }),
    ),
    children,
    rollback
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderTop: '1px solid var(--preview-border)',
              fontSize: 12,
              opacity: 0.8,
            },
          },
          React.createElement('strong', null, 'Rollback: '),
          rollback,
        )
      : null,
  )
}

export function DepLink({ item, kind = 'requires', status = 'pending', owner, note }) {
  const kindTone = { requires: 'info', blocks: 'danger', unlocks: 'success', external: 'warning' }
  const statusTone = { ready: 'success', pending: 'warning', blocked: 'danger', unknown: 'neutral' }
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        },
      },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        React.createElement(Badge, { label: kind, tone: kindTone[kind] || 'info' }),
        React.createElement('strong', null, item),
      ),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        owner
          ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.7 } }, owner)
          : null,
        React.createElement(Badge, { label: status, tone: statusTone[status] || 'neutral' }),
      ),
    ),
    note ? React.createElement('div', { style: { opacity: 0.8 } }, note) : null,
  )
}

export function DependencyMap({ title = 'Dependencies', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function Criterion({ metric, baseline, target, method, mustHave = false }) {
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        React.createElement('strong', null, metric),
        mustHave ? React.createElement(Badge, { label: 'must-have', tone: 'info' }) : null,
      ),
      React.createElement(
        'code',
        { style: { fontWeight: 700 } },
        baseline ? baseline + ' → ' + target : target,
      ),
    ),
    method ? React.createElement('div', { style: { fontSize: 12, opacity: 0.78 } }, method) : null,
  )
}

export function SuccessCriteria({ title = 'Success criteria', children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      { style: { padding: '8px 14px', fontSize: 12.5, fontWeight: 600 } },
      title,
    ),
    children,
  )
}

export function RolloutPhase({ phase, audience, gate, duration, status = 'planned' }) {
  const toneMap = { ready: 'info', active: 'success', planned: 'neutral' }
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
      React.createElement('strong', null, phase + (audience ? ' · ' + audience : '')),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        duration
          ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.7 } }, duration)
          : null,
        React.createElement(Badge, { label: status, tone: toneMap[status] || 'neutral' }),
      ),
    ),
    gate
      ? React.createElement(
          'div',
          { style: { opacity: 0.8 } },
          React.createElement('strong', null, 'Gate: '),
          gate,
        )
      : null,
  )
}

export function RolloutPlan({ title = 'Rollout plan', flag, rollback, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      flag ? React.createElement(Badge, { label: 'flag: ' + flag, tone: 'neutral' }) : null,
    ),
    children,
    rollback
      ? React.createElement(
          'div',
          {
            style: {
              padding: '8px 14px',
              borderTop: '1px solid var(--preview-border)',
              fontSize: 12,
              opacity: 0.8,
            },
          },
          React.createElement('strong', null, 'Rollback: '),
          rollback,
        )
      : null,
  )
}

export function EffortTask({ area, size, estimate, owner, note }) {
  return React.createElement(
    'div',
    {
      style: {
        padding: '10px 14px',
        borderTop: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
      React.createElement('strong', null, area),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        owner
          ? React.createElement('span', { style: { fontSize: 11.5, opacity: 0.7 } }, owner)
          : null,
        size
          ? React.createElement(Badge, { label: String(size).toUpperCase(), tone: 'neutral' })
          : null,
        estimate ? React.createElement('code', { style: { fontWeight: 700 } }, estimate) : null,
      ),
    ),
    note ? React.createElement('div', { style: { opacity: 0.8 } }, note) : null,
  )
}

export function EffortBreakdown({ title = 'Effort breakdown', total, confidence, children }) {
  const cTone = confidence === 'high' ? 'success' : confidence === 'low' ? 'danger' : 'warning'
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      React.createElement(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        total ? React.createElement('code', null, total) : null,
        confidence
          ? React.createElement(Badge, { label: confidence + ' confidence', tone: cTone })
          : null,
      ),
    ),
    children,
  )
}

export function StateNode({
  state,
  description,
  transitions = [],
  terminal = false,
  tone = 'info',
}) {
  const nextList = Array.isArray(transitions) ? transitions : []
  return React.createElement(
    'div',
    {
      style: {
        padding: 10,
        borderRadius: 8,
        border: '1px solid var(--preview-border)',
        fontSize: 12.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 } },
      React.createElement(Badge, { label: state, tone }),
      terminal
        ? React.createElement(
            'span',
            { style: { fontSize: 10.5, opacity: 0.65, textTransform: 'uppercase' } },
            'end',
          )
        : null,
    ),
    description ? React.createElement('div', { style: { opacity: 0.8 } }, description) : null,
    nextList.length
      ? React.createElement(
          'div',
          {
            style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace', fontSize: 11.5 },
          },
          '→ ' + nextList.join(', '),
        )
      : null,
  )
}

export function StateFlow({ title = 'State flow', initial, children }) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    React.createElement(
      'div',
      {
        style: {
          padding: '8px 14px',
          borderBottom: '1px solid var(--preview-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12.5,
          fontWeight: 600,
        },
      },
      React.createElement('span', null, title),
      initial
        ? React.createElement(
            'code',
            { style: { fontSize: 11.5, opacity: 0.72 } },
            'start: ' + initial,
          )
        : null,
    ),
    React.createElement(
      'div',
      {
        style: {
          padding: 12,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 8,
        },
      },
      children,
    ),
  )
}

const FORBIDDEN_SIGNAL_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
let dovoSignalSnapshot = { supported: false, signals: {} }
const dovoSignalListeners = new Set()
const dovoPendingDispatches = new Map()
let dovoDispatchCounter = 0

function notifyDovoSignalListeners() {
  for (const listener of dovoSignalListeners) {
    try {
      listener()
    } catch {}
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return
    const data = event.data
    if (!data || typeof data !== 'object') return
    if (data.type === 'dovo:signals') {
      const nextSignals = {}
      if (Array.isArray(data.signals)) {
        for (const entry of data.signals) {
          if (entry && typeof entry.key === 'string') {
            nextSignals[entry.key] = entry
          }
        }
      }
      dovoSignalSnapshot = {
        supported: Boolean(data.supported),
        signals: nextSignals,
      }
      notifyDovoSignalListeners()
    } else if (data.type === 'dovo:signal-action-result' && typeof data.id === 'string') {
      const pending = dovoPendingDispatches.get(data.id)
      if (pending) {
        dovoPendingDispatches.delete(data.id)
        clearTimeout(pending.timer)
        pending.resolve(data.result || { ok: false, error: 'No result received' })
      }
    }
  })
  try {
    window.parent?.postMessage({ type: 'dovo:signals-ready' }, '*')
  } catch {}
}

function subscribeDovoSignals(listener) {
  dovoSignalListeners.add(listener)
  return () => dovoSignalListeners.delete(listener)
}

function getDovoSignalsSnapshot() {
  return dovoSignalSnapshot
}

function resolveSignalPath(value, pointer) {
  if (!pointer) return value
  const segments = pointer.split('/').filter(Boolean)
  let current = value
  for (const raw of segments) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (FORBIDDEN_SIGNAL_KEYS.has(key) || current === null || current === undefined)
      return undefined
    if (Array.isArray(current)) {
      const idx = Number(key)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined
      current = current[idx]
    } else if (typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, key)) {
      current = current[key]
    } else {
      return undefined
    }
  }
  return current
}

export function useSignals() {
  return useSyncExternalStore(subscribeDovoSignals, getDovoSignalsSnapshot, getDovoSignalsSnapshot)
}

export function useSignal(key, fallback) {
  const { signals } = useSignals()
  if (typeof key !== 'string' || !key) return fallback
  const slash = key.indexOf('/')
  const signalKey = slash >= 0 ? key.slice(0, slash) : key
  const pointer = slash >= 0 ? key.slice(slash + 1) : ''
  const entry = signals[signalKey]
  if (!entry) return fallback
  const resolved = pointer ? resolveSignalPath(entry.value, pointer) : entry.value
  return resolved === undefined ? fallback : resolved
}

export function emitSignal(key, event, payload) {
  if (typeof window === 'undefined' || !window.parent || window.parent === window) {
    return Promise.resolve({ ok: false, error: 'Host signal bridge is unavailable' })
  }
  const id = 'sig-' + ++dovoDispatchCounter + '-' + Date.now()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      dovoPendingDispatches.delete(id)
      resolve({ ok: false, error: 'Signal action timed out' })
    }, 30000)
    dovoPendingDispatches.set(id, { resolve, timer })
    try {
      window.parent.postMessage({ type: 'dovo:signal-action', id, key, event, payload }, '*')
    } catch (err) {
      dovoPendingDispatches.delete(id)
      clearTimeout(timer)
      resolve({ ok: false, error: String(err && err.message ? err.message : err) })
    }
  })
}

export function Slot({ name, fallback, children }) {
  const { signals } = useSignals()
  const entry = name ? signals[name] : undefined
  if (entry) {
    if (typeof children === 'function') {
      return children(entry)
    }
    if (entry.value !== undefined) {
      if (
        typeof entry.value === 'string' ||
        typeof entry.value === 'number' ||
        typeof entry.value === 'boolean'
      ) {
        return React.createElement(
          'div',
          { className: 'dovo-ui-card', 'data-signal-slot': name },
          String(entry.value),
        )
      }
      return React.createElement(
        'pre',
        {
          className: 'dovo-ui-card',
          style: { overflow: 'auto', fontSize: 12 },
          'data-signal-slot': name,
        },
        JSON.stringify(entry.value, null, 2),
      )
    }
    if (entry.mdx) {
      return React.createElement(
        'div',
        { className: 'dovo-ui-card', 'data-signal-slot': name },
        entry.mdx,
      )
    }
  }
  if (children && typeof children !== 'function') {
    return React.createElement(React.Fragment, null, children)
  }
  return React.createElement(
    'div',
    { className: 'dovo-ui-slot-empty', 'data-signal-slot': name || '' },
    fallback || (name ? 'Waiting for signal "' + name + '"' : 'Empty slot'),
  )
}

export function SignalAction({ signal, event, label, tone = 'info', payload, children }) {
  const { supported } = useSignals()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const actionLabel = label || (typeof children === 'string' ? children : event || 'Run action')
  const handleClick = async () => {
    if (!supported || busy || !signal || !event) return
    setBusy(true)
    setFeedback(null)
    const result = await emitSignal(signal, event, payload)
    setBusy(false)
    if (result && result.ok) {
      setFeedback({ ok: true, text: result.summary || result.message || 'Done' })
    } else {
      setFeedback({ ok: false, text: (result && result.error) || 'Action failed' })
    }
  }
  return React.createElement(
    'span',
    { className: 'dovo-ui-signal-action', style: toneStyle(tone) },
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dovo-ui-btn',
        disabled: !supported || busy || !signal || !event,
        onClick: handleClick,
        style: supported
          ? { borderColor: 'var(--dovo-tone, var(--preview-accent))' }
          : { opacity: 0.55, cursor: 'not-allowed' },
      },
      busy ? 'Working…' : actionLabel,
    ),
    !supported
      ? React.createElement('span', { className: 'dovo-ui-signal-feedback' }, 'Signals unavailable')
      : feedback
        ? React.createElement(
            'span',
            {
              className: 'dovo-ui-signal-feedback',
              style: { color: feedback.ok ? '#16a34a' : '#dc2626' },
            },
            feedback.text,
          )
        : null,
  )
}

/* __DOVO_UI_DYNAMIC_MODULE__ */

export const dovoMdxComponents = {
  Grid,
  Stack,
  Row,
  Badge,
  Card,
  Callout,
  Metric,
  MetricGrid,
  Progress,
  Tabs,
  Tab,
  Details,
  Steps,
  Step,
  KeyValue,
  Item,
  BarChart,
  Bar,
  DataTable,
  Divider,
  Button,
  Mermaid,
  Diff,
  CodeBlock,
  Terminal,
  Timeline,
  Event,
  FileTree,
  Folder,
  File,
  Compare,
  Option,
  Table,
  TableRow,
  ReviewList,
  Finding,
  Checklist,
  CheckItem,
  Http,
  Endpoint,
  Request,
  Response,
  Log,
  LogLine,
  Sparkline,
  DonutChart,
  Slice,
  Command,
  FileRef,
  Kbd,
  StatusDot,
  TagList,
  Tag,
  Rating,
  Avatar,
  LinkCard,
  Banner,
  Accordion,
  AccordionItem,
  Quote,
  ProsCons,
  Pro,
  Con,
  DefinitionList,
  Def,
  TestResults,
  TestCase,
  EnvVars,
  Env,
  Schema,
  Field,
  Changelog,
  Change,
  GitCommit,
  Gauge,
  Heatmap,
  HeatRow,
  Roadmap,
  Milestone,
  Pill,
  CopyText,
  Timestamp,
  Breadcrumb,
  Crumb,
  ColorSwatch,
  Pipeline,
  Stage,
  ServiceStatus,
  Service,
  AlertRule,
  DependencyList,
  Dep,
  PermissionMatrix,
  PermRow,
  Benchmark,
  BenchRow,
  Trace,
  Span,
  SqlQuery,
  Vulnerability,
  Migration,
  MigStep,
  StatRow,
  StatItem,
  StackedBar,
  Segment,
  Funnel,
  FunnelStep,
  Scorecard,
  ScoreRow,
  Matrix,
  MatrixCell,
  Kanban,
  KanbanColumn,
  KanbanCard,
  DecisionRecord,
  ReleaseNotes,
  ReleaseItem,
  IssueCard,
  PullRequest,
  EmptyState,
  FeatureGrid,
  Feature,
  PricingTable,
  Plan,
  ApiParamList,
  Param,
  KeyboardShortcuts,
  Shortcut,
  IdeaCard,
  Feasibility,
  FeasibilityItem,
  ScopeFence,
  InScope,
  OutOfScope,
  Later,
  AssumptionList,
  Assumption,
  Hypothesis,
  OpenQuestions,
  Question,
  TradeoffMatrix,
  TradeoffRow,
  UserJourney,
  JourneyStage,
  PriorityMap,
  PriorityItem,
  ConceptShift,
  ShiftItem,
  Wireframe,
  WireRegion,
  Region,
  ProblemFrame,
  Persona,
  Scenario,
  DecisionTree,
  Branch,
  NonGoals,
  NonGoal,
  RiskRegister,
  RiskItem,
  TracerBullet,
  SlicePlan,
  SliceItem,
  SystemFlow,
  FlowHop,
  BlastRadius,
  AffectedSurface,
  DependencyMap,
  DepLink,
  SuccessCriteria,
  Criterion,
  RolloutPlan,
  RolloutPhase,
  EffortBreakdown,
  EffortTask,
  StateFlow,
  StateNode,
  JsonViewer,
  BeforeAfter,
  SplitDiff,
  Walkthrough,
  Slide,
  Input,
  Select,
  Slider,
  Toggle,
  PageBreak,
  NoPrint,
  Slot,
  SignalAction,
  /* __DOVO_UI_DYNAMIC_EXPORTS__ */
}
