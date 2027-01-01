import * as React from 'react'
import { Fragment, isValidElement, type Context, type ReactElement, type ReactNode } from 'react'

type Cleanup = (() => void) | void
type EffectSlot = { deps?: readonly unknown[]; cleanup?: Cleanup; run?: () => Cleanup }
type Frame = { slots: unknown[]; effects: EffectSlot[]; cursor: number }
type Props = Record<string, unknown> & { children?: ReactNode }
export type RenderedNode = { type: string; props: Props; text: string }

let frame: Frame | undefined
let stateVersion = 0
let nextId = 0
const contexts = new Map<unknown, unknown[]>()

function slot<T>(create: () => T): { value: T } {
  if (!frame) throw new Error('A hook ran outside a mounted component.')
  const index = frame.cursor++
  frame.slots[index] ??= { value: create() }
  return frame.slots[index] as { value: T }
}
const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))

function useReducer<S, A>(reduce: (state: S, action: A) => S, initial: S, init?: (value: S) => S) {
  const state = slot(() => ({
    current: init ? init(initial) : initial,
    reduce,
    dispatch: (_: A) => {},
  })).value
  state.reduce = reduce
  state.dispatch = slot(() => (action: A) => {
    const next = state.reduce(state.current, action)
    if (Object.is(next, state.current)) return
    state.current = next
    stateVersion++
  }).value
  return [state.current, state.dispatch] as const
}
type Update<T> = T | ((current: T) => T)
const applyUpdate = <T>(current: T, update: Update<T>) =>
  typeof update === 'function' ? (update as (current: T) => T)(current) : update
function useState<T>(initial?: T | (() => T)) {
  const first = slot(() =>
    typeof initial === 'function' ? (initial as () => T)() : (initial as T),
  ).value
  return useReducer<T, Update<T>>(applyUpdate, first)
}
function useMemo<T>(create: () => T, deps?: readonly unknown[]) {
  const memo = slot<{ deps?: readonly unknown[]; result?: { value: T } }>(() => ({})).value
  if (!memo.result || !sameDeps(memo.deps, deps)) {
    memo.result = { value: create() }
    memo.deps = deps
  }
  return memo.result.value
}
function useEffect(run: () => Cleanup, deps?: readonly unknown[]) {
  const effect = slot<EffectSlot>(() => {
    const created = {}
    frame!.effects.push(created)
    return created
  }).value
  if (sameDeps(effect.deps, deps)) return
  effect.deps = deps
  effect.run = run
}
function useSyncExternalStore<T>(subscribe: (notify: () => void) => () => void, read: () => T) {
  useEffect(
    () =>
      subscribe(() => {
        stateVersion++
      }),
    [subscribe],
  )
  return read()
}
function useContext<T>(context: Context<T>) {
  const values = contexts.get(context)
  return values?.length
    ? (values.at(-1) as T)
    : (context as unknown as { _currentValue: T })._currentValue
}

const hooks = {
  useReducer,
  useState,
  useMemo,
  useCallback: <F>(callback: F, deps?: readonly unknown[]) => useMemo(() => callback, deps),
  useRef: <V>(initial: V) => slot(() => ({ current: initial })).value,
  useEffect,
  useLayoutEffect: useEffect,
  useInsertionEffect: useEffect,
  useSyncExternalStore,
  useContext,
  use: useContext,
  useId: () => slot(() => `test-id-${nextId++}`).value,
  useDeferredValue: <V>(value: V) => value,
  useTransition: () => [false, (run: () => void) => run()] as const,
  useDebugValue: () => {},
  useImperativeHandle: () => {},
  useEffectEvent: <A extends unknown[], R>(handler: (...args: A) => R) => {
    const latest = slot(() => ({ handler })).value
    latest.handler = handler
    return slot(
      () =>
        (...args: A) =>
          latest.handler(...args),
    ).value
  },
}

// Every React hook reads this slot, so components from any package run on the hooks above.
const dispatcher = (
  React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown }
  }
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE

const typeName = (type: unknown) =>
  typeof type === 'string' ? type : ((type as { name?: string }).name ?? 'component')

/**
 * Runs a component with persistent hook state, so a test can click, wait and read the next render
 * without a DOM. `createNode` supplies the object a host element's ref receives, such as a fake
 * canvas.
 */
export function mount(
  root: ReactElement,
  { createNode }: { createNode?: (type: string, props: Props) => unknown } = {},
) {
  const frames = new Map<string, Frame>()
  const refs = new Map<string, unknown>()
  let element: ReactElement | null = root
  let rendered: RenderedNode[] = []
  let renderedVersion = -1

  const render = () => {
    const seen = new Set<string>()
    const nodes: RenderedNode[] = []
    const visit = (node: ReactNode, path: string): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node))
        return node
          .map((child: ReactNode, index) =>
            visit(child, `${path}.${(isValidElement(child) && child.key) || index}`),
          )
          .join('')
      if (!isValidElement<Props>(node)) return ''
      const { props } = node
      const type = node.type as unknown
      const here = `${path}/${typeName(type)}:${node.key ?? ''}`
      if (type === Fragment) return visit(props.children, here)
      if (typeof type === 'function') {
        seen.add(here)
        const own = frames.get(here) ?? { slots: [], effects: [], cursor: 0 }
        frames.set(here, own)
        own.cursor = 0
        const parent = frame
        const previousHooks = dispatcher.H
        frame = own
        dispatcher.H = hooks
        let output: ReactNode
        try {
          output = (type as (props: Props) => ReactNode)(props)
        } finally {
          frame = parent
          dispatcher.H = previousHooks
        }
        return visit(output, here)
      }
      if (typeof type === 'object' && type !== null) {
        const special = type as { type?: unknown; render?: unknown; _currentValue?: unknown }
        if (special.type || special.render) {
          const inner = (special.type ?? special.render) as (props: Props) => ReactNode
          return visit({ ...node, type: inner } as ReactElement, here)
        }
        if ('_currentValue' in special) {
          const values = contexts.get(type) ?? []
          contexts.set(type, values)
          values.push(props.value)
          const text = visit(props.children, here)
          values.pop()
          return text
        }
        return ''
      }
      const entry: RenderedNode = { type: String(type), props, text: '' }
      nodes.push(entry)
      const ref = props.ref as { current: unknown } | ((value: unknown) => void) | undefined
      if (ref && createNode) {
        seen.add(here)
        const first = !refs.has(here)
        if (first) refs.set(here, createNode(entry.type, props))
        if (typeof ref !== 'function') ref.current = refs.get(here)
        else if (first) ref(refs.get(here))
      }
      entry.text = visit(props.children, here)
      for (const [name, value] of Object.entries(props))
        if (
          name !== 'children' &&
          (isValidElement(value) || (Array.isArray(value) && value.some(isValidElement)))
        )
          visit(value as ReactNode, `${here}@${name}`)
      return entry.text
    }
    visit(element, '')
    rendered = nodes
    for (const [path, own] of frames) {
      if (seen.has(path)) continue
      for (const effect of own.effects) effect.cleanup?.()
      frames.delete(path)
    }
    for (const path of refs.keys()) if (!seen.has(path)) refs.delete(path)
    for (const own of frames.values())
      for (const effect of own.effects) {
        if (!effect.run) continue
        const run = effect.run
        effect.run = undefined
        effect.cleanup?.()
        effect.cleanup = run()
      }
  }
  const settle = () => {
    for (let round = 0; renderedVersion !== stateVersion; round++) {
      if (round > 50) throw new Error('The component keeps updating its own state.')
      renderedVersion = stateVersion
      render()
    }
  }
  const nodes = () => {
    settle()
    return rendered
  }
  settle()

  const matches = (name: string) => (node: RenderedNode) =>
    node.props['aria-label'] === name || node.props.label === name || node.text === name
  return {
    nodes,
    /** The innermost control with this accessible name or exact text, or undefined. */
    find: (name: string) => nodes().filter(matches(name)).at(-1),
    get(name: string) {
      const node = nodes().filter(matches(name)).at(-1)
      if (!node) throw new Error(`No rendered node is named "${name}".`)
      return node
    },
    /** Clicks an enabled control. A disabled control throws, because a person could not click it. */
    click(name: string) {
      const node = nodes()
        .filter((candidate) => candidate.props.onClick || candidate.props.onSelect)
        .filter(matches(name))
        .at(-1)
      if (!node) throw new Error(`Nothing named "${name}" can be clicked.`)
      if (node.props.disabled) throw new Error(`"${name}" is disabled.`)
      const press = (node.props.onClick ?? node.props.onSelect) as (event: object) => void
      press({ preventDefault() {}, stopPropagation() {} })
    },
    type(name: string, value: string) {
      const node = nodes()
        .filter((candidate) => candidate.props.onChange)
        .filter(matches(name))
        .at(-1)
      if (!node) throw new Error(`No field is named "${name}".`)
      ;(node.props.onChange as (event: object) => void)({ target: { value } })
    },
    text: () =>
      nodes()
        .map((node) => node.text)
        .join('\n'),
    /** Renders new props into the same mounted tree. */
    update(next: ReactElement) {
      element = next
      renderedVersion = -1
      settle()
    },
    unmount() {
      element = null
      render()
    },
  }
}
