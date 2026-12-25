import { posix } from 'node:path'
import { HttpError } from '../errors.js'

const GLOB_SYNTAX = /[*?[\]{}]/
const MAX_STATES = 4096

/** Matching follows every possible state at once, so time grows with pattern size times path length.
 * A state without `accepts` moves on without reading a character. */
type State = { accepts?: (char: string) => boolean; next: State[] }
type Fragment = (next: State) => State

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

function compile(pattern: string) {
  let count = 0
  const state = (next: State[], accepts?: State['accepts']) => {
    if (++count > MAX_STATES) throw new HttpError(400, 'This glob is too complex')
    return { next, accepts }
  }
  const one =
    (accepts: (char: string) => boolean): Fragment =>
    (next) =>
      state([next], accepts)
  const many =
    (accepts: (char: string) => boolean): Fragment =>
    (next) => {
      const loop = state([next])
      loop.next.push(state([loop], accepts))
      return loop
    }
  const sequence =
    (parts: Fragment[]): Fragment =>
    (next) =>
      parts.reduceRight((following, part) => part(following), next)
  const text = (value: string) =>
    sequence(Array.from(value, (char) => one((other) => other === char)))
  const either =
    (options: Fragment[]): Fragment =>
    (next) =>
      state(options.map((option) => option(next)))
  /** Any number of whole folders, including none. */
  const folders: Fragment = (next) => {
    const loop = state([next])
    loop.next.push(sequence([many(notSlash), text('/')])(loop))
    return loop
  }

  const parse = (source: string): Fragment => {
    const parts: Fragment[] = []
    let at = 0
    while (at < source.length) {
      const char = String.fromCodePoint(source.codePointAt(at)!)
      const segmentStart = at === 0 || source[at - 1] === '/'
      if (char === '\\' && at + 1 < source.length) {
        const escaped = String.fromCodePoint(source.codePointAt(at + 1)!)
        parts.push(text(escaped))
        at += 1 + escaped.length
      } else if (segmentStart && source.startsWith('**/', at)) {
        parts.push(folders)
        at += 3
      } else if (segmentStart && source.slice(at) === '**') {
        parts.push(many(() => true))
        at += 2
      } else if (char === '*') {
        parts.push(many(notSlash))
        while (source[at] === '*') at++
      } else if (char === '?') {
        parts.push(one(notSlash))
        at++
      } else {
        const group =
          char === '[' ? characterClass(source, at) : char === '{' ? braces(source, at) : undefined
        if (!group) parts.push(text(char))
        else if ('accepts' in group) parts.push(one(group.accepts))
        else parts.push(either(group.options.map(parse)))
        at = group?.end ?? at + char.length
      }
    }
    return sequence(parts)
  }

  const end = state([])
  const start = parse(pattern)(end)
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
  if (length > MAX_STATES) throw new HttpError(400, 'This glob is too complex')
  const width = /^-?0\d/.test(from) || /^-?0\d/.test(to) ? Math.max(from.length, to.length) : 0
  return Array.from({ length }, (_, index) => {
    const item = first + Math.sign(last - first) * index
    if (!numbers) return String.fromCharCode(item)
    const digits = String(Math.abs(item)).padStart(item < 0 ? width - 1 : width, '0')
    return item < 0 ? `-${digits}` : digits
  })
}
