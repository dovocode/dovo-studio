import { expect, it, vi } from 'vite-plus/test'
import { briefCommentResponseSchema, briefCommentSaveRequestSchema, decode } from '@dovo/protocol'
import { elements, hooks } from '../tasks/test-hooks'
import BriefsScreen from './briefs'

const read = vi.fn<(path: string, input: { id?: string }, schema: unknown) => Promise<unknown>>()
const uiText = (text: string) => text
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const { hooks } = await import('../tasks/test-hooks')
  return { ...react, ...hooks }
})
vi.mock('react-native', () => ({
  View: 'View',
  ScrollView: 'ScrollView',
  ActivityIndicator: 'Spinner',
}))
vi.mock('expo-router', () => ({ router: {} }))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => uiText }))
vi.mock('../runtime/connection/provider', () => ({
  useRuntime: () => ({ connected: true, snapshot: { briefsSupported: true }, read }),
}))
vi.mock('../shell/task-route', () => ({}))
vi.mock('../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../ui/controls/choice', () => ({ Choice: 'Choice' }))
vi.mock('../ui/controls/field', () => ({ Field: 'Field' }))
vi.mock('../ui/content/empty-state', () => ({ EmptyState: 'Empty' }))
vi.mock('../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../ui/layout/screen-header', () => ({ ScreenHeader: 'Header' }))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ styles: {}, colors: {} }) }))

it.each([
  ['decisions', 'decision', 'D1'],
  ['pages', 'page', 'page-1'],
  ['prototypes', 'prototype', 'proto-1'],
])(
  'ignores late replies and posts %s comments on the selected brief',
  async (tab, targetKind, targetId) => {
    hooks.reset()
    read.mockReset()
    const detail = (id: string) => ({
      brief: { id, title: id },
      counts: {},
      decisions: [{ decisionKey: 'D1', id: 'local-id' }],
      pages: [{ id: 'page-1', slug: 'intro' }],
      prototypes: [{ id: 'proto-1', byteSize: 0 }],
      workItems: [],
      comments: [],
    })
    let finish!: (value: unknown) => void
    const slow = new Promise((resolve) => {
      finish = resolve
    })
    read
      .mockResolvedValueOnce({ briefs: [detail('a'), detail('b')] })
      .mockResolvedValueOnce(detail('a'))
      .mockReturnValueOnce(slow)
      .mockResolvedValue(detail('b'))
    const screen = () => elements(hooks.render(BriefsScreen))
    const field = (label: string) => screen().find((node) => node.label === label)!
    screen()
    await Promise.resolve()
    screen()
    await Promise.resolve()
    ;(field('Section').onChange as (id: string) => void)(tab)
    ;(field('Comment').onPress as () => void)()
    ;(field('Comment').onChangeText as (body: string) => void)('private to A')
    const buttons = screen().find((node) => node.title === 'a')!.buttons as { onPress(): void }[]
    buttons[0].onPress()
    ;(field('Brief').onChange as (id: string) => void)('b')
    expect(screen().some((node) => node.label === 'Send')).toBe(false)
    await Promise.resolve()
    finish(detail('a'))
    await slow
    ;(field('Comment').onPress as () => void)()
    expect(field('Comment').value).toBe('')
    ;(field('Comment').onChangeText as (body: string) => void)(' hello ')
    ;(field('Send').onPress as () => void)()
    const input = { briefId: 'b', targetKind, targetId, body: 'hello' }
    expect(read).toHaveBeenCalledWith(
      '/api/briefs/comment/save',
      decode(briefCommentSaveRequestSchema, input),
      briefCommentResponseSchema,
    )
    await Promise.resolve()
    await Promise.resolve()
  },
)
