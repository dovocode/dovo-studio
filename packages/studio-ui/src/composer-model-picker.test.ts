import { Children, isValidElement, type ReactNode } from 'react'
import { defaultTaskHarness, type TaskHarness, type ModelCatalog } from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  ComposerModelPicker,
  formatModelOptionDetails,
  hasCollidingModelNames,
} from './composer-model-picker'

describe('ComposerModelPicker long model names and accessibility (#32)', () => {
  it('detects two long model names differing only in the last word', () => {
    const colliding = [
      'Claude Opus 4.6 Extended Thinking Preview',
      'Claude Opus 4.6 Extended Thinking Stable',
    ]
    expect(hasCollidingModelNames(colliding)).toBe(true)
    expect(hasCollidingModelNames(['Sonnet 4.5', 'Opus 4.6', 'Gemini 2.5 Pro'])).toBe(false)
  })

  it('combines provider, default status, selected effort, and fast mode in accessible details', () => {
    expect(
      formatModelOptionDetails({
        provider: 'Claude',
        isDefault: true,
        selected: true,
        effort: 'xhigh',
        fast: true,
      }),
    ).toBe('Claude, Default, Effort: xhigh, Fast')

    // Unselected options still report provider without claiming selected effort
    expect(
      formatModelOptionDetails({
        provider: 'Claude',
        isDefault: false,
        selected: false,
        effort: 'xhigh',
        fast: true,
      }),
    ).toBe('Claude')
  })
})

const state: unknown[] = []
let index = 0
let catalog: ModelCatalog
vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useId: () => 'picker',
  useEffect: () => {},
  useRef: <T>(current: T) => ({ current }),
}))
vi.mock('@dovo/studio-core/state', () => ({
  useApplicationState: <T>(initial: T) => {
    const slot = index++
    if (!(slot in state)) state[slot] = typeof initial === 'function' ? initial() : initial
    return [
      state[slot],
      (value: T) => {
        state[slot] = value
      },
    ]
  },
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./workspace-selector', () => ({ useSelectedWorkspace: () => ({}) }))
vi.mock('./harness-catalog', () => ({ useHarnessCatalog: () => ({ catalog, loading: false }) }))
vi.mock('./use-harness-availability', () => ({
  useHarnessAvailability: () => ({
    available: new Set(['agent:work']),
    sandboxNotes: [],
    loading: false,
    loaded: true,
  }),
}))

it('lists and applies discovered, custom and provider-default models with only the configured agent available', () => {
  const agent = {
    ...defaultTaskHarness('codex'),
    id: 'work',
    name: 'Work',
    executablePath: '/work/codex',
    model: '',
  }
  const onChange = vi.fn<(harness: TaskHarness) => Promise<boolean>>(async () => true)
  const onUseHarness = vi.fn<(harness: TaskHarness) => Promise<boolean>>(async () => true)
  state.length = 0
  catalog = { models: [{ id: 'work-model', name: 'Work model' }], reasoning: [] }
  const render = () => {
    index = 0
    return ComposerModelPicker({
      agents: [agent],
      selectedAgent: agent,
      value: agent,
      disabled: false,
      onChange,
      onUseHarness,
      onSelectAgent: async () => true,
      onConfigure: () => {},
    })
  }
  render().props.onOpenChange(true)
  function find(role: string, value?: string) {
    type Control = {
      role?: string
      'data-value'?: string
      children?: ReactNode
      onClick: () => void
      onChange: (event: { target: { value: string } }) => void
    }
    let found: Control | undefined
    const visit = (tree: ReactNode) =>
      Children.forEach(tree, (child) => {
        if (!isValidElement<Control>(child)) return
        if (child.props.role === role && child.props['data-value'] === value) found = child.props
        visit(child.props.children)
      })
    visit(render())
    expect(found).toBeDefined()
    return found!
  }
  find('option', 'work-model').onClick()
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({ executablePath: '/work/codex', model: 'work-model' }),
  )
  expect(onUseHarness).not.toHaveBeenCalled()
  find('combobox').onChange({ target: { value: 'custom-id' } })
  expect(find('option', 'custom-id')).toBeDefined()
  find('combobox').onChange({ target: { value: '' } })
  catalog = { models: [], reasoning: [] }
  expect(find('option', '')).toBeDefined()
})
