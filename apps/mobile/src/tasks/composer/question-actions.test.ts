import { expect, it, vi } from 'vite-plus/test'
import { decode, pendingQuestionSchema, type PendingQuestion } from '@dovo/protocol'
import { elements, hooks } from '../test-hooks'
import { TaskQuestions } from '../detail/task-questions'
import { QuestionForm } from './question-form'
import { useAttachmentPicker } from './attachment-picker'

const questions = [false, true].map((blocking, index) =>
  decode(pendingQuestionSchema, {
    id: String(index),
    taskId: 'task',
    createdAt: '',
    prompt: {
      title: 'Question',
      blocking,
      questions: [{ id: 'q', header: '', question: 'Answer?' }],
    },
  }),
)
const runtime = {
  connected: true,
  snapshot: { questions, workspace: { tasks: [{ id: 'task' }], repositories: [] } },
}
const alert = vi.fn()
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const { hooks } = await import('../test-hooks')
  return { ...react, ...hooks, useContext: () => null }
})
vi.mock('react-native', () => ({
  View: 'View',
  ScrollView: 'ScrollView',
  Keyboard: { dismiss() {}, addListener: () => ({ remove() {} }) },
  Alert: { alert: (...args: unknown[]) => alert(...args) },
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}))
vi.mock('expo-router', () => ({}))
vi.mock('expo-crypto', () => ({}))
vi.mock('expo-file-system', () => ({}))
vi.mock('./draft-attachment-files', () => ({
  draftAttachments: { restore: async () => [], hold: () => () => {} },
}))
vi.mock('expo-image-picker', () => ({}))
vi.mock('expo-document-picker', () => ({}))
vi.mock('expo-clipboard', () => ({}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  InterfaceText: 'I18n',
  useInterfaceText: () => (text: string) => 'localized ' + text,
}))
vi.mock('../../runtime/connection/provider', () => ({}))
vi.mock('../../runtime/connection/selector', () => ({
  useRuntimeLiveRef: () => ({ current: runtime }),
  useSelectedRuntime: (_: unknown, select: (value: typeof runtime) => unknown) => select(runtime),
}))
vi.mock('../../runtime/state/application-state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('../../notifications/answers', () => ({}))
vi.mock('../../notifications/target', () => ({}))
vi.mock('../../notifications/viewport-view', () => ({ NotificationInputView: 'Input' }))
vi.mock('../../agents/secret-reference-fields', () => ({}))
vi.mock('../../shell/task-route', () => ({}))
vi.mock('../../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../../ui/content/copied-message-images', () => ({}))
vi.mock('../../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../../ui/controls/use-action', () => ({ useAction: () => ({}) }))
vi.mock('../../ui/theme', () => ({ useTheme: () => ({ styles: {}, colors: {} }) }))
vi.mock('../detail/inline-thread-input', () => ({ InlineThreadInputContext: {} }))
vi.mock('../draft/runtime-drafts', () => ({}))
vi.mock('../conversation/state/provider', () => ({ useConversationSelector: () => true }))
vi.mock('../round3-4-mobile-ui', () => ({}))
vi.mock('./question-attachments', () => ({}))
vi.mock('./question-field', () => ({ QuestionField: 'Field' }))
vi.mock('./question-recovery', () => ({}))
vi.mock('./image-editor', () => ({ useImageEditor: () => ({}) }))
vi.mock('./clipboard-image', () => ({}))
vi.mock('./optimize-attachment-image', () => ({}))

it('renders blocking first, keeps the extra answer on failure and shows the error', async () => {
  const cards = elements(hooks.render(() => TaskQuestions({ taskId: 'task' }))).flatMap((node) =>
    node.pending ? [node.pending as PendingQuestion] : [],
  )
  expect(cards).toEqual([questions[1], questions[0]])
  hooks.reset()
  const onAnswer = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('offline'))
  const onAnswered = vi.fn()
  const form = () =>
    elements(
      hooks.render(() =>
        QuestionForm({
          request: cards[1],
          connected: true,
          notificationAccessible: true,
          onAnswer,
          onAnswered,
        }),
      ),
    )
  const draft = { text: 'Keep my answer', selected: [] }
  const input = form().find((node) => node.draft)!
  ;(input.onChange as (value: typeof draft) => void)(draft)
  const send = form().find((node) => node.label === 'localized Send answers')!
  ;(send.onPress as () => void)()
  await vi.waitFor(() =>
    expect(form().find((node) => node.accessibilityRole === 'alert')?.children).toContain(
      'offline',
    ),
  )
  expect(onAnswer).toHaveBeenCalledOnce()
  expect(onAnswered).not.toHaveBeenCalled()
  expect(form().find((node) => node.draft)?.draft).toEqual(draft)
})

it('localizes all attachment actions including cancel', async () => {
  hooks.reset()
  hooks.render(() => useAttachmentPicker('task')).pick()
  expect(alert.mock.calls[0][2].map((button: { text: string }) => button.text)).toEqual([
    'localized Camera',
    'localized Photos',
    'localized Files',
    'localized Cancel',
  ])
})
