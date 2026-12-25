import { posix } from 'node:path'
import { HttpError } from '../errors.js'

const GLOB_SYNTAX = /[*?[\]{}]/
const MAX_STATES = 4096

/** A parsed pattern. Braces fork the graph and rejoin it, so its size stays linear. */
type Token =
  | { kind: 'char'; accepts: (char: string) => boolean; slash: boolean; next: Token[] }
  | { kind: 'star' | 'choice' | 'end'; next: Token[] }
type Fragment = (next: Token) => Token

/** Matching follows every possible state at once, so time grows with pattern size times path length.
 * A state without `accepts` moves on without reading a character. */
type State = { accepts?: (char: string) => boolean; next: State[] }

const notSlash = (char: string) => char !== '/'

/** Case-insensitive filter for repository paths. Text without glob syntax matches any part of a path.
 * A pattern without a slash matches file names in every directory. A leading `!` excludes. */
export function pathGlob(glob: string): (path: string) => boolean {
  if (glob.startsWith('!')) {
    const excluded = pathGlob(glob.slice(1))
    return (path) => !excluded(path)
  }
  const pattern = glob.replace(/^\.?\//, '').toLowerCase()
  if (!GLOB_SYNTAX.test(pattern)) return (path) => path.toLowerCase().includes(pattern)
  const byName = !pattern.includes('/')
  const matches = compile(pattern)
  return (path) => matches(byName ? posix.basename(path.toLowerCase()) : path.toLowerCase())
}

function tooComplex(): never {
  throw new HttpError(400, 'This glob is too complex')
}

function parse(source: string): Fragment {
  const parts: Fragment[] = []
  const text = (char: string) =>
    parts.push((next) => ({
      kind: 'char',
      accepts: (other) => other === char,
      slash: char === '/',
      next: [next],
    }))
  let at = 0
  while (at < source.length) {
    const char = String.fromCodePoint(source.codePointAt(at)!)
    const group =
      char === '[' ? characterClass(source, at) : char === '{' ? braces(source, at) : undefined
    if (group && 'accepts' in group) {
      const { accepts } = group
      parts.push((next) => ({ kind: 'char', accepts, slash: false, next: [next] }))
    } else if (group) {
      const options = group.options.map(parse)
      parts.push((next) => ({ kind: 'choice', next: options.map((option) => option(next)) }))
    } else if (char === '*') parts.push((next) => ({ kind: 'star', next: [next] }))
    else if (char === '?')
      parts.push((next) => ({ kind: 'char', accepts: notSlash, slash: false, next: [next] }))
    else if (char === '\\' && at + 1 < source.length) {
      const escaped = String.fromCodePoint(source.codePointAt(at + 1)!)
      text(escaped)
      at += escaped.length
    } else text(char)
    at = group?.end ?? at + char.length
  }
  return (next) => parts.reduceRight((following, part) => part(following), next)
}

function compile(pattern: string) {
  let count = 0
  const state = (next: State[], accepts?: State['accepts']) => {
    if (++count > MAX_STATES) tooComplex()
    return { next, accepts }
  }
  const many = (accepts: (char: string) => boolean, next: State[]) => {
    const loop = state(next)
    loop.next.push(state([loop], accepts))
    return loop
  }
  const end = state([])
  /** Only a star behaves differently at the start of a path segment, where it can begin `**`. */
  const entered = { segmentStart: new Map<Token, State>(), inside: new Map<Token, State>() }
  const enter = (token: Token, segmentStart: boolean): State => {
    const known = segmentStart ? entered.segmentStart : entered.inside
    const existing = known.get(token)
    if (existing) return existing
    const created = create(token, segmentStart)
    known.set(token, created)
    return created
  }
  const create = (token: Token, segmentStart: boolean): State => {
    if (token.kind === 'end') return end
    if (token.kind === 'choice') return state(token.next.map((next) => enter(next, segmentStart)))
    if (token.kind === 'char')
      return state(
        token.next.map((next) => enter(next, token.slash)),
        token.accepts,
      )
    const star = many(
      notSlash,
      token.next.map((next) => enter(next, false)),
    )
    return segmentStart ? state([star, ...globstar(token)]) : star
  }
  /** `**` is a whole path segment even when braces supply its second star or its closing slash. */
  const globstar = (first: Token) => {
    const following = upcoming(
      upcoming(first.next).flatMap((token) => (token.kind === 'star' ? token.next : [])),
    )
    const states: State[] = []
    if (following.some((token) => token.kind === 'end')) states.push(many(() => true, [end]))
    const afterSlash = following.flatMap((token) =>
      token.kind === 'char' && token.slash ? token.next.map((next) => enter(next, true)) : [],
    )
    if (afterSlash.length) {
      // Any number of whole folders, including none.
      const folders = state(afterSlash)
      folders.next.push(many(notSlash, [state([folders], (char) => char === '/')]))
      states.push(folders)
    }
    return states
  }
  const start = enter(parse(pattern)({ kind: 'end', next: [] }), true)
  return (path: string) => {
    let current = reachable([start])
    for (const char of path) {
      const following: State[] = []
      for (const { accepts, next } of current) if (accepts?.(char)) following.push(...next)
      if (!following.length) return false
      current = reachable(following)
    }
    return current.has(end)
  }
}

/** The tokens that can come next once every choice is taken. */
function upcoming(tokens: Token[]) {
  const found = new Set(tokens)
  for (const token of found)
    if (token.kind === 'choice') for (const next of token.next) found.add(next)
  return [...found].filter((token) => token.kind !== 'choice')
}

function reachable(states: State[]) {
  const found = new Set(states)
  for (const { accepts, next } of found) if (!accepts) for (const state of next) found.add(state)
  return found
}

/** `[a-z]` and `[!a-z]`. An unclosed bracket is plain text. */
function characterClass(source: string, start: number) {
  const negated = source[start + 1] === '!' || source[start + 1] === '^'
  const first = start + (negated ? 2 : 1)
  // A closing bracket in first position belongs to the class.
  const close = source.indexOf(']', first + 1)
  if (close < 0) return undefined
  const chars = Array.from(source.slice(first, close))
  const ranges: { from: string; to: string }[] = []
  for (let at = 0; at < chars.length; at++) {
    const from = chars[at]!
    const to = chars[at + 1] === '-' ? chars[at + 2] : undefined
    ranges.push({ from, to: to ?? from })
    if (to) at += 2
  }
  return {
    end: close + 1,
    accepts: (char: string) =>
      char !== '/' && ranges.some(({ from, to }) => from <= char && char <= to) !== negated,
  }
}

/** `{a,b}` and `{1..3}`. Braces without a list or range are plain text. */
function braces(source: string, start: number) {
  const options: string[] = []
  let depth = 0
  let optionStart = start + 1
  for (let at = start; at < source.length; at++) {
    const char = source[at]
    if (char === '\\') at++
    else if (char === '{') depth++
    else if (char === ',' && depth === 1) {
      options.push(source.slice(optionStart, at))
      optionStart = at + 1
    } else if (char === '}' && --depth === 0) {
      const last = source.slice(optionStart, at)
      const values = options.length ? [...options, last] : range(last)
      return values && { end: at + 1, options: values }
    }
  }
  return undefined
}

function range(value: string) {
  const numbers = /^(-?\d+)\.\.(-?\d+)$/.exec(value)
  const letters = /^([a-z])\.\.([a-z])$/.exec(value)
  const [, from, to] = numbers ?? letters ?? []
  if (!from || !to) return undefined
  const first = numbers ? Number(from) : from.charCodeAt(0)
  const last = numbers ? Number(to) : to.charCodeAt(0)
  const length = Math.abs(last - first) + 1
  // Larger numbers would round to a different file name.
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || length > MAX_STATES)
    tooComplex()
  const width = /^-?0\d/.test(from) || /^-?0\d/.test(to) ? Math.max(from.length, to.length) : 0
  return Array.from({ length }, (_, index) => {
    const item = first + Math.sign(last - first) * index
    if (!numbers) return String.fromCharCode(item)
    const digits = String(Math.abs(item)).padStart(item < 0 ? width - 1 : width, '0')
    return item < 0 ? `-${digits}` : digits
  })
}
