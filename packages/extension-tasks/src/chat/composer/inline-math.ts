/** A `$...$` span inside one line of text. Offsets include both delimiters. */
export type InlineMathSpan = { start: number; end: number; source: string }

const maximumSource = 400
const maximumDepth = 16

/**
 * Finds `$...$` math without treating prices as math. An opening dollar sign touches its content
 * on the right, and a closing one touches its content on the left and is not followed by a digit.
 */
export function inlineMathSpans(text: string): InlineMathSpan[] {
  const spans: InlineMathSpan[] = []
  let index = 0
  while (index < text.length) {
    const span = inlineMathAt(text, index)
    if (span) {
      spans.push(span)
      index = span.end
    } else index += text[index] === '\\' ? 2 : 1
  }
  return spans
}

/** The math span that opens exactly at `start`, if there is one. */
export function inlineMathAt(text: string, start: number): InlineMathSpan | undefined {
  if (text[start] !== '$' || text[start - 1] === '$' || text[start + 1] === '$') return undefined
  if (!text[start + 1] || /\s/.test(text[start + 1])) return undefined
  for (let index = start + 1; index < text.length; index++) {
    const character = text[index]
    if (character === '\n' || character === '`' || index - start > maximumSource) return undefined
    if (character === '\\') {
      index++
      continue
    }
    if (character !== '$') continue
    if (/\s/.test(text[index - 1]) || /[\d$]/.test(text[index + 1] ?? '')) return undefined
    return { start, end: index + 1, source: text.slice(start + 1, index) }
  }
  return undefined
}

export type MathNode =
  | { kind: 'identifier' | 'number' | 'operator' | 'text'; text: string; upright?: boolean }
  | { kind: 'row'; children: MathNode[] }
  | { kind: 'fraction'; top: MathNode; bottom: MathNode }
  | { kind: 'root'; body: MathNode; degree?: MathNode }
  | { kind: 'accent'; body: MathNode; mark: string }
  | { kind: 'script'; base: MathNode; below?: MathNode; above?: MathNode }

const letters: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ϵ',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  phi: 'ϕ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  infty: '∞',
  partial: '∂',
  nabla: '∇',
  ell: 'ℓ',
  emptyset: '∅',
  dots: '…',
  ldots: '…',
  cdots: '⋯',
}
const operators: Record<string, string> = {
  sum: '∑',
  prod: '∏',
  int: '∫',
  cdot: '⋅',
  times: '×',
  div: '÷',
  pm: '±',
  mp: '∓',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  neq: '≠',
  ne: '≠',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  propto: '∝',
  ll: '≪',
  gg: '≫',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  cup: '∪',
  cap: '∩',
  setminus: '∖',
  forall: '∀',
  exists: '∃',
  neg: '¬',
  land: '∧',
  lor: '∨',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  Rightarrow: '⇒',
  Leftrightarrow: '⇔',
  implies: '⟹',
  mapsto: '↦',
  mid: '∣',
  langle: '⟨',
  rangle: '⟩',
  lfloor: '⌊',
  rfloor: '⌋',
  lceil: '⌈',
  rceil: '⌉',
  '{': '{',
  '}': '}',
  '|': '‖',
  '%': '%',
  $: '$',
  '&': '&',
  '#': '#',
  _: '_',
}
const functions = new Set(
  'log ln lg exp sin cos tan sec csc cot arcsin arccos arctan sinh cosh tanh lim max min sup inf det dim gcd arg deg ker Pr'.split(
    ' ',
  ),
)
const accents: Record<string, string> = { hat: '^', bar: '¯', vec: '→', dot: '˙', tilde: '~' }
const blackboard: Record<string, string> = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ' }
const spaces = new Set([',', ';', ':', '!', ' ', 'quad', 'qquad'])

class UnsupportedMath extends Error {}

/** Parses the common inline subset of TeX. Returns null for anything else, so raw text stays visible. */
export function parseInlineMath(source: string): MathNode | null {
  if (!source.trim() || source.length > maximumSource) return null
  let at = 0
  const command = () => {
    const match = /^\\([a-zA-Z]+|[^a-zA-Z])/.exec(source.slice(at))
    if (!match) throw new UnsupportedMath()
    at += match[0].length
    return match[1]
  }
  const skipSpace = () => {
    while (at < source.length && /\s/.test(source[at])) at++
  }
  const rawGroup = () => {
    skipSpace()
    if (source[at] !== '{') throw new UnsupportedMath()
    const end = source.indexOf('}', at)
    const value = source.slice(at + 1, end)
    if (end === -1 || value.includes('{')) throw new UnsupportedMath()
    at = end + 1
    return value
  }
  const argument = (depth: number): MathNode => {
    skipSpace()
    const value = atom(depth + 1)
    if (!value) throw new UnsupportedMath()
    return value
  }
  const atom = (depth: number): MathNode | null => {
    if (depth > maximumDepth) throw new UnsupportedMath()
    const character = source[at]
    if (character === '{') {
      at++
      const group = row(depth + 1, '}')
      if (source[at] !== '}') throw new UnsupportedMath()
      at++
      return group
    }
    if (character === '\\') {
      const name = command()
      if (spaces.has(name)) return { kind: 'text', text: ' ' }
      if (Object.hasOwn(letters, name)) return { kind: 'identifier', text: letters[name] }
      if (Object.hasOwn(operators, name)) return { kind: 'operator', text: operators[name] }
      if (functions.has(name)) return { kind: 'identifier', text: name, upright: true }
      if (name === 'frac' || name === 'tfrac' || name === 'dfrac')
        return { kind: 'fraction', top: argument(depth), bottom: argument(depth) }
      if (name === 'sqrt') {
        skipSpace()
        if (source[at] !== '[') return { kind: 'root', body: argument(depth) }
        at++
        const degree = row(depth + 1, ']')
        if (source[at] !== ']') throw new UnsupportedMath()
        at++
        return { kind: 'root', degree, body: argument(depth) }
      }
      if (Object.hasOwn(accents, name))
        return { kind: 'accent', mark: accents[name], body: argument(depth) }
      if (name === 'text' || name === 'mathrm' || name === 'operatorname')
        return { kind: 'text', text: rawGroup() }
      if (name === 'mathbb') {
        const value = rawGroup()
        if (!Object.hasOwn(blackboard, value)) throw new UnsupportedMath()
        return { kind: 'identifier', text: blackboard[value], upright: true }
      }
      if (name === 'left' || name === 'right') {
        const next = source[at] === '\\' ? operators[command()] : source[at++]
        if (!next || !/^[()[\]{}|.⟨⟩⌊⌋⌈⌉‖/]$/.test(next)) throw new UnsupportedMath()
        return { kind: 'operator', text: next === '.' ? '' : next }
      }
      throw new UnsupportedMath()
    }
    const number = /^\d+(?:\.\d+)?/.exec(source.slice(at))
    if (number) {
      at += number[0].length
      return { kind: 'number', text: number[0] }
    }
    at++
    if (/\p{L}/u.test(character)) return { kind: 'identifier', text: character }
    if (/[+\-*/=<>()[\]|,.;:!?']/.test(character))
      return { kind: 'operator', text: character === '-' ? '−' : character }
    throw new UnsupportedMath()
  }
  const row = (depth: number, close?: string): MathNode => {
    const children: MathNode[] = []
    while (at < source.length) {
      const character = source[at]
      if (/\s/.test(character)) {
        at++
        continue
      }
      if (character === close) break
      if (character === '^' || character === '_') {
        at++
        const base = children.pop()
        if (!base) throw new UnsupportedMath()
        const side = character === '^' ? 'above' : 'below'
        const script =
          base.kind === 'script' && !base[side] ? base : { kind: 'script' as const, base }
        children.push({ ...script, [side]: argument(depth) })
        continue
      }
      const node = atom(depth)
      if (node) children.push(node)
    }
    return children.length === 1 ? children[0] : { kind: 'row', children }
  }
  try {
    const result = row(0)
    return at === source.length ? result : null
  } catch (cause) {
    if (cause instanceof UnsupportedMath) return null
    throw cause
  }
}

type MathElement = {
  tag: string
  text?: string
  attributes?: Record<string, string>
  children?: MathElement[]
}

/** MathML Core elements for a parsed expression. Text never becomes markup. */
export function mathElements(node: MathNode): MathElement {
  switch (node.kind) {
    case 'identifier':
      return {
        tag: 'mi',
        text: node.text,
        ...(node.upright ? { attributes: { mathvariant: 'normal' } } : {}),
      }
    case 'number':
      return { tag: 'mn', text: node.text }
    case 'operator':
      return { tag: 'mo', text: node.text }
    case 'text':
      return { tag: 'mtext', text: node.text.replaceAll(' ', '\u00a0') }
    case 'row':
      return { tag: 'mrow', children: node.children.map(mathElements) }
    case 'fraction':
      return { tag: 'mfrac', children: [mathElements(node.top), mathElements(node.bottom)] }
    case 'root':
      return node.degree
        ? { tag: 'mroot', children: [mathElements(node.body), mathElements(node.degree)] }
        : { tag: 'msqrt', children: [mathElements(node.body)] }
    case 'accent':
      return {
        tag: 'mover',
        attributes: { accent: 'true' },
        children: [mathElements(node.body), { tag: 'mo', text: node.mark }],
      }
    case 'script': {
      const base = mathElements(node.base)
      if (node.below && node.above)
        return {
          tag: 'msubsup',
          children: [base, mathElements(node.below), mathElements(node.above)],
        }
      const script = node.below ?? node.above
      return {
        tag: node.below ? 'msub' : 'msup',
        children: script ? [base, mathElements(script)] : [base],
      }
    }
  }
}

const mathNamespace = 'http://www.w3.org/1998/Math/MathML'

/** Builds the preview with DOM text nodes only, so a draft cannot inject markup or load a resource. */
export function renderInlineMath(source: string): Element | null {
  const parsed = parseInlineMath(source)
  if (!parsed) return null
  const build = (value: MathElement): Element => {
    const element = document.createElementNS(mathNamespace, value.tag)
    for (const [name, attribute] of Object.entries(value.attributes ?? {}))
      element.setAttribute(name, attribute)
    if (value.text !== undefined) element.textContent = value.text
    for (const child of value.children ?? []) element.append(build(child))
    return element
  }
  return build({ tag: 'math', children: [mathElements(parsed)] })
}
