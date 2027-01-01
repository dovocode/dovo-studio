import { useMemo } from 'react'
import { useInterfaceText, type InterfaceValues } from '@dovo/studio-core/interface-language'

export type CompanionTranslate = (text: string, values?: InterfaceValues) => string

const fallbackTranslate: CompanionTranslate = (text, values) =>
  values
    ? text.replace(/\{(\w+)\}/g, (match, key: string) =>
        Object.hasOwn(values, key) ? String(values[key] ?? '') : match,
      )
    : text

/**
 * Companion launcher copy backed by `@dovo/studio-core` interface catalogs.
 * React components should call `useCompanionCopy()` for reactive language updates.
 */
export function createCompanionCopy(uiText: CompanionTranslate) {
  return {
    launcher: uiText('Launcher'),
    quickAi: uiText('Quick AI'),
    quickAiSubtitle: uiText('Ask a question, transform text, or reopen recent chats'),
    askQuickAi: uiText('Ask Quick AI'),
    startThreadWithText: uiText('Start a thread with this text'),
    newChat: uiText('New chat'),
    clearChats: uiText('Clear chats'),
    recentSession: uiText('Recent · this app session'),
    addText: uiText('Add text'),
    attachClipboard: uiText('Attach clipboard'),
    attachedText: uiText('Attached text'),
    attachedTextPlaceholder: uiText('Paste or type text to work on…'),
    removeContext: uiText('Remove attached text'),
    askPlaceholder: uiText('Ask anything…'),
    followUpPlaceholder: uiText('Ask a follow-up…'),
    askLabel: uiText('Ask Quick AI'),
    copyAnswer: uiText('Copy answer'),
    regenerate: uiText('Regenerate'),
    useAsInput: uiText('Use as input'),
    continueInThread: uiText('Continue in thread'),
    previousAnswer: uiText('Previous answer'),
    nextAnswer: uiText('Next answer'),
    quickAiIntro: (computerName: string) =>
      uiText(
        'Ask {value0} without starting a thread. Your question, attached text, and recent turns go to the selected model. Tools are off.',
        { value0: computerName },
      ),
    waitingForModel: (modelName: string) => uiText('Waiting for {value0}…', { value0: modelName }),
    turnLimitReached: uiText('20 questions reached. Continue in a thread or start a new chat.'),
    textLimitExceeded: uiText('Use up to 16,000 characters in each field.'),
    olderRuntimeFallback: uiText('Update this computer to use Quick AI, or continue in a thread.'),
    noModelsConfigured: uiText('Choose a model in Settings → Titles & dictation on this computer.'),
    computerOfflineFallback: uiText(
      'This computer is offline. Switch computers, retry, or continue in a thread.',
    ),
    noComputerFallback: uiText('Connect a computer in Dovo to use Quick AI.'),
    connectionChanged: uiText('This computer connection changed. Reopen Quick AI.'),
    couldNotConnect: uiText('Could not connect to this computer.'),
    couldNotAnswer: uiText('Could not get an answer.'),
    copyFailed: uiText('Copy failed. Select the answer text to copy it.'),
    delegationSaveFailed: (detail?: string) =>
      detail
        ? uiText('Could not save the thread draft. Your text is still here. {value0}', {
            value0: detail,
          })
        : uiText('Could not save the thread draft. Your text is still here. Try again or copy it.'),
    clipboardEmpty: uiText(
      'No text in clipboard, or paste permission was denied. Paste into the field instead.',
    ),
    clipboardTooLong: uiText('Attach up to 16,000 characters of text.'),
    searchPlaceholder: uiText('Search threads, status, terminals, or ask Quick AI…'),
    aiCommandHint: uiText('Quick AI · Review before asking'),
    statusAll: uiText('All'),
    computersOnline: (online: number, total: number) =>
      total === 0
        ? uiText('No computers')
        : uiText('{value0}/{value1} online', { value0: online, value1: total }),
    shortcutsQuickAiIos: uiText(
      'Say “Ask Dovo Quick AI” or “Search Dovo” to Siri, assign Dovo App Shortcuts to the Action button, or add the Dovo Quick AI & Search widget. Optional question, context, and query fields always open for review before sending.',
    ),
    shortcutsQuickAiAndroid: uiText(
      'Long-press Dovo’s app icon to open Quick AI, Search, or Start a task, or pin any shortcut to your Home Screen. Links open for review before sending.',
    ),
    shortcutsQuickAiUrl: 'dovo://quick-ai',
    shortcutsSearchUrl: 'dovo://search',
  } as const
}

/** Reactive localized copy hook for Companion Launcher & Quick AI screens. */
export function useCompanionCopy() {
  const uiText = useInterfaceText()
  return useMemo(() => createCompanionCopy(uiText), [uiText])
}

/** Default English fallback copy for non-React helpers and tests. */
export const companionCopy = createCompanionCopy(fallbackTranslate)
