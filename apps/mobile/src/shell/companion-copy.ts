/**
 * Companion launcher copy not yet present in @dovo/studio-core interface catalogs.
 * Existing localized keys stay on `useInterfaceText()` / `uiText(...)`.
 */
export const companionCopy = {
  launcher: 'Launcher',
  quickAi: 'Quick AI',
  quickAiSubtitle: 'Ask a question, transform text, or reopen recent chats',
  askQuickAi: 'Ask Quick AI',
  startThreadWithText: 'Start a thread with this text',
  newChat: 'New chat',
  clearChats: 'Clear chats',
  recentSession: 'Recent · this app session',
  addText: 'Add text',
  attachClipboard: 'Attach clipboard',
  attachedText: 'Attached text',
  attachedTextPlaceholder: 'Paste or type text to work on…',
  removeContext: 'Remove attached text',
  askPlaceholder: 'Ask anything…',
  followUpPlaceholder: 'Ask a follow-up…',
  askLabel: 'Ask Quick AI',
  copyAnswer: 'Copy answer',
  regenerate: 'Regenerate',
  useAsInput: 'Use as input',
  continueInThread: 'Continue in thread',
  previousAnswer: 'Previous answer',
  nextAnswer: 'Next answer',
  quickAiIntro: (computerName: string) =>
    `Ask ${computerName} without starting a thread. Your question, attached text, and recent turns go to the selected model. Tools are off.`,
  waitingForModel: (modelName: string) => `Waiting for ${modelName}…`,
  turnLimitReached: '20 questions reached. Continue in a thread or start a new chat.',
  textLimitExceeded: 'Use up to 16,000 characters in each field.',
  olderRuntimeFallback: 'Update this computer to use Quick AI, or continue in a thread.',
  noModelsConfigured: 'Choose a model in Settings → Titles & dictation on this computer.',
  computerOfflineFallback:
    'This computer is offline. Switch computers, retry, or continue in a thread.',
  noComputerFallback: 'Connect a computer in Dovo to use Quick AI.',
  connectionChanged: 'This computer connection changed. Reopen Quick AI.',
  couldNotConnect: 'Could not connect to this computer.',
  couldNotAnswer: 'Could not get an answer.',
  copyFailed: 'Copy failed. Select the answer text to copy it.',
  delegationSaveFailed: (detail?: string) =>
    detail
      ? `Could not save the thread draft. Your text is still here. ${detail}`
      : 'Could not save the thread draft. Your text is still here. Try again or copy it.',
  clipboardEmpty:
    'No text in clipboard, or paste permission was denied. Paste into the field instead.',
  clipboardTooLong: 'Attach up to 16,000 characters of text.',
  searchPlaceholder: 'Search threads, status, terminals, or ask Quick AI…',
  aiCommandHint: 'Quick AI · Review before asking',
  statusAll: 'All',
  computersOnline: (online: number, total: number) =>
    total === 0 ? 'No computers' : `${online}/${total} online`,
  shortcutsQuickAiIos:
    'Say “Ask Dovo Quick AI” or “Search Dovo” to Siri, assign Dovo App Shortcuts to the Action button, or add the Dovo Quick AI & Search widget. Optional question, context, and query fields always open for review before sending.',
  shortcutsQuickAiAndroid:
    'Long-press Dovo’s app icon to open Quick AI, Search, or Start a task, or pin any shortcut to your Home Screen. Links open for review before sending.',
  shortcutsQuickAiUrl: 'dovo://quick-ai',
  shortcutsSearchUrl: 'dovo://search',
} as const
