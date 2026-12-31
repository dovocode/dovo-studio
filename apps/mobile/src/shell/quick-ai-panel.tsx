import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import {
  quickAiTextLimit,
  type QuickAiModel,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import { randomUUID } from 'expo-crypto'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, Pressable, useWindowDimensions, View } from 'react-native'
import { AppScrollView as ScrollView, type AppScrollViewRef } from '../ui/layout/scroll'
import { copyText, readClipboardText } from '../ui/content/clipboard'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Icon } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { useTheme } from '../ui/theme'
import { companionCopy } from './companion-copy'
import { fetchQuickAiOptions, requestQuickAiAnswer } from './quick-ai-client'
import {
  QUICK_AI_COMMANDS,
  applyQuickAiAnswer,
  applyQuickAiCommand,
  buildQuickAiRequest,
  createQuickAiChat,
  formatQuickAiThreadDraft,
  isQuickAiTextTooLong,
  isQuickAiTurnLimitReached,
  quickAiRuntimeAvailability,
  resolveQuickAiRuntime,
  switchQuickAiReply,
  validateClipboardAttachment,
  type QuickAiChat,
  type QuickAiSeed,
} from './quick-ai-session'

export function QuickAiPanel({
  overviews,
  profiles,
  activeId,
  seed,
  chat,
  recent,
  onChangeChat,
  onRememberChat,
  onClearRecent,
  onContinueInThread,
  onOpenSettings,
  onBusyChange,
  delegating = false,
  delegationError = '',
}: {
  overviews: readonly RuntimeOverview[]
  profiles: readonly RuntimeProfile[]
  activeId: string | null
  seed?: QuickAiSeed
  chat: QuickAiChat | null
  recent: readonly QuickAiChat[]
  onChangeChat: (next: QuickAiChat | null) => void
  onRememberChat: (chat: QuickAiChat) => void
  onClearRecent: () => void
  onContinueInThread: (draft: string, runtimeId?: string) => void
  onOpenSettings: () => void
  onBusyChange?: (busy: boolean) => void
  delegating?: boolean
  delegationError?: string
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { height: windowHeight } = useWindowDimensions()
  const contextMaxHeight = Math.max(72, Math.min(120, Math.round(windowHeight * 0.18)))
  const questionMaxHeight = Math.max(68, Math.min(112, Math.round(windowHeight * 0.16)))

  const defaultOverview = resolveQuickAiRuntime(overviews, activeId, seed?.runtimeId)
  const resolvedChat =
    chat && overviews.some((entry) => entry.profile.id === chat.runtimeId)
      ? chat
      : defaultOverview
        ? createQuickAiChat(defaultOverview.profile, randomUUID(), seed)
        : null

  const currentOverview = resolvedChat
    ? overviews.find((entry) => entry.profile.id === resolvedChat.runtimeId)
    : undefined
  const profile = currentOverview?.profile
  const availability = quickAiRuntimeAvailability(currentOverview)

  const [models, setModels] = useState<QuickAiModel[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [problem, setProblem] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [readingClipboard, setReadingClipboard] = useState(false)
  const [copiedTurnIndex, setCopiedTurnIndex] = useState<number | null>(null)
  const [showContextField, setShowContextField] = useState(() => !!resolvedChat?.context)
  const [expandedTurns, setExpandedTurns] = useState<Readonly<Record<number, boolean>>>({})

  const scrollRef = useRef<AppScrollViewRef>(null)
  const requestRef = useRef<AbortController | null>(null)
  const clipboardGen = useRef(0)
  const latestProfilesRef = useRef(profiles)
  latestProfilesRef.current = profiles
  const currentChatRef = useRef(resolvedChat)
  currentChatRef.current = resolvedChat

  useEffect(() => {
    if (!chat && resolvedChat) onChangeChat(resolvedChat)
  }, [chat, resolvedChat, onChangeChat])

  useEffect(() => {
    if (resolvedChat?.context && !showContextField) setShowContextField(true)
  }, [resolvedChat?.context, showContextField])

  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])

  useEffect(() => {
    return () => {
      clipboardGen.current++
      requestRef.current?.abort()
      requestRef.current = null
      onBusyChange?.(false)
    }
  }, [onBusyChange])

  const cachedQuickAiFlag = currentOverview?.snapshot?.quickAiSupported
  const isConnected = currentOverview?.connected ?? false
  const cachedSnapshotRef = useRef(currentOverview?.snapshot ?? null)
  cachedSnapshotRef.current = currentOverview?.snapshot ?? null

  useEffect(() => {
    if (!profile) {
      setModels([])
      setProblem('')
      setLoadingModels(false)
      return
    }
    if (availability.status === 'unsupported' && refreshTick === 0) {
      setModels([])
      setProblem(companionCopy.olderRuntimeFallback)
      setLoadingModels(false)
      return
    }
    if (availability.status === 'offline' && refreshTick === 0) {
      setModels([])
      setProblem(companionCopy.computerOfflineFallback)
      setLoadingModels(false)
      return
    }
    const controller = new AbortController()
    setLoadingModels(true)
    setProblem('')
    void fetchQuickAiOptions(profile, {
      cachedSnapshot: cachedSnapshotRef.current,
      verifySnapshot: refreshTick > 0 || !cachedSnapshotRef.current,
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return
        if (result.status === 'ready') {
          setModels(result.models)
          setProblem('')
        } else {
          setModels([])
          setProblem(result.message)
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setModels([])
        setProblem(cause instanceof Error ? cause.message : companionCopy.couldNotConnect)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingModels(false)
      })
    return () => controller.abort()
  }, [profile?.id, isConnected, cachedQuickAiFlag, availability.status, refreshTick])

  const activeModel =
    models.find((entry) => entry.id === resolvedChat?.model) ??
    (!resolvedChat?.model ? models[0] : undefined)
  const lastTurn = resolvedChat?.turns.at(-1)
  const turnCount = resolvedChat?.turns.length ?? 0
  const tooLong = !!resolvedChat && isQuickAiTextTooLong(resolvedChat)
  const turnLimitReached = !!resolvedChat && isQuickAiTurnLimitReached(resolvedChat)

  useEffect(() => {
    if (turnCount > 0 || busy) {
      scrollRef.current?.scrollToEnd({ animated: true })
    }
  }, [turnCount, busy])

  const commitChat = (next: QuickAiChat) => {
    onChangeChat(next)
    if (next.turns.length && !isQuickAiTextTooLong(next)) onRememberChat(next)
    setCopiedTurnIndex(null)
  }

  const selectChat = (next: QuickAiChat) => {
    if (requestRef.current) return
    clipboardGen.current++
    setReadingClipboard(false)
    if (next.runtimeId !== resolvedChat?.runtimeId) {
      setModels([])
      setProblem('')
      setRefreshTick(0)
    }
    setShowContextField(!!next.context)
    setExpandedTurns({})
    setError('')
    setCopiedTurnIndex(null)
    onChangeChat(next)
  }

  const stopRequest = () => {
    requestRef.current?.abort()
    requestRef.current = null
    setBusy(false)
  }

  const submitQuestion = async (retry = false) => {
    const activeChat = currentChatRef.current
    if (!activeChat || !profile || !activeModel || readingClipboard || requestRef.current) return
    const built = buildQuickAiRequest(activeChat, activeModel.id, retry)
    if (!built.ok) {
      if (built.error) setError(built.error)
      return
    }
    const controller = new AbortController()
    requestRef.current = controller
    setBusy(true)
    setError('')
    setCopiedTurnIndex(null)
    try {
      const answer = await requestQuickAiAnswer(
        profile,
        latestProfilesRef.current,
        built.request,
        controller.signal,
      )
      if (controller.signal.aborted) return
      const updated = applyQuickAiAnswer(activeChat, activeModel, answer, retry)
      commitChat(updated)
      if (!retry) setShowContextField(false)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : companionCopy.couldNotAnswer)
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null
        setBusy(false)
      }
    }
  }

  const attachFromClipboard = async () => {
    const activeChat = currentChatRef.current
    if (!activeChat || readingClipboard || requestRef.current) return
    const gen = ++clipboardGen.current
    setReadingClipboard(true)
    setError('')
    try {
      const raw = await readClipboardText()
      if (clipboardGen.current !== gen) return
      const validated = validateClipboardAttachment(raw)
      if (!validated.ok) {
        setError(validated.error)
        return
      }
      // Explicitly place clipboard text into the editable context box; never auto-submit.
      commitChat({ ...activeChat, context: validated.text })
      setShowContextField(true)
    } catch (cause) {
      if (clipboardGen.current === gen) {
        setError(cause instanceof Error ? cause.message : companionCopy.clipboardEmpty)
      }
    } finally {
      if (clipboardGen.current === gen) setReadingClipboard(false)
    }
  }

  const copyAnswer = async (text: string, index: number) => {
    setError('')
    try {
      const outcome = await copyText(text)
      if (outcome === 'copied') setCopiedTurnIndex(index)
    } catch {
      setError(companionCopy.copyFailed)
    }
  }

  if (!resolvedChat || !profile) {
    const fallbackDraft = formatQuickAiThreadDraft({
      turns: [],
      question: seed?.question ?? '',
      context: seed?.context ?? '',
    })
    return (
      <View style={{ flex: 1, justifyContent: 'center', gap: 12, paddingVertical: 20 }}>
        <Text style={styles.title}>{uiText('Connect a computer')}</Text>
        <Text style={styles.muted}>{companionCopy.noComputerFallback}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action label={uiText('Open computer settings')} onPress={onOpenSettings} />
          {!!delegationError && (
            <Text accessibilityRole="alert" style={styles.error}>
              {delegationError}
            </Text>
          )}
          {!!fallbackDraft && (
            <Action
              label={companionCopy.continueInThread}
              variant="outline"
              onPress={() => onContinueInThread(fallbackDraft, seed?.runtimeId)}
            />
          )}
        </View>
      </View>
    )
  }

  const computerItems = overviews.map((entry) => {
    const status = quickAiRuntimeAvailability(entry)
    const suffix =
      status.status === 'offline'
        ? ` · ${uiText('Offline')}`
        : status.status === 'unsupported'
          ? ` · ${uiText('Unavailable')}`
          : ''
    return {
      id: entry.profile.id,
      name: `${entry.profile.name}${suffix}`,
      icon: runtimeIconName(entry.snapshot?.runtimeIcon),
    }
  })

  const modelPlaceholder = loadingModels
    ? uiText('Connecting…')
    : models.length
      ? uiText('Choose a model')
      : uiText('Unavailable')

  const canDelegate =
    !busy &&
    !delegating &&
    !readingClipboard &&
    (!!lastTurn || !!resolvedChat.question.trim() || !!resolvedChat.context.trim())

  const canAsk =
    !busy &&
    !delegating &&
    !readingClipboard &&
    !!activeModel &&
    !turnLimitReached &&
    !tooLong &&
    !!resolvedChat.question.trim()

  const bannerMessage = problem || error || delegationError

  return (
    <View style={{ flex: 1, gap: 10 }}>
      {/* Computer & Model pickers + New chat */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Choice
            label={uiText('Computer')}
            hideLabel
            pill
            value={profile.id}
            selectedLabel={profile.name}
            items={computerItems}
            disabled={busy || readingClipboard}
            onChange={(nextRuntimeId) => {
              const nextProfile = profiles.find((entry) => entry.id === nextRuntimeId)
              if (!nextProfile) return
              selectChat(
                createQuickAiChat(nextProfile, randomUUID(), {
                  question: resolvedChat.question,
                  context: resolvedChat.context,
                }),
              )
            }}
          />
        </View>
        <View style={{ flex: 1.3, minWidth: 0 }}>
          <Choice
            label={uiText('Model')}
            hideLabel
            pill
            value={activeModel?.id ?? ''}
            selectedLabel={activeModel?.name ?? modelPlaceholder}
            items={models.map((entry) => ({ id: entry.id, name: entry.name }))}
            disabled={busy || readingClipboard || !models.length}
            onChange={(modelId) => commitChat({ ...resolvedChat, model: modelId })}
          />
        </View>
        <IconButton
          icon="newChat"
          label={companionCopy.newChat}
          variant="bordered"
          size={44}
          disabled={busy}
          onPress={() => selectChat(createQuickAiChat(profile, randomUUID()))}
        />
      </View>

      {/* Scrollable intro / commands / turns */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 12, paddingBottom: 8 }}
      >
        {!resolvedChat.turns.length && (
          <View style={{ gap: 12 }}>
            <Text style={[styles.muted, { lineHeight: 20 }]}>
              {companionCopy.quickAiIntro(profile.name)}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {QUICK_AI_COMMANDS.map(([name, instruction]) => (
                <Pressable
                  key={name}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  disabled={busy || readingClipboard}
                  onPress={() => {
                    const next = applyQuickAiCommand(resolvedChat, instruction)
                    commitChat(next)
                    if (next.context) setShowContextField(true)
                  }}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    justifyContent: 'center',
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                    opacity: busy || readingClipboard ? 0.45 : 1,
                  })}
                >
                  <Text style={{ fontSize: 14, fontWeight: '500', color: colors.text }}>
                    {name}
                  </Text>
                </Pressable>
              ))}
            </View>
            {recent.length > 0 && (
              <View
                style={{
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                  paddingTop: 10,
                  gap: 6,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Text style={[styles.muted, { fontSize: 13 }]}>
                    {companionCopy.recentSession}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={companionCopy.clearChats}
                    disabled={busy || readingClipboard}
                    onPress={() => {
                      onClearRecent()
                      selectChat(createQuickAiChat(profile, randomUUID()))
                    }}
                    hitSlop={6}
                    style={{ minHeight: 32, justifyContent: 'center', paddingHorizontal: 6 }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                      {uiText('Clear')}
                    </Text>
                  </Pressable>
                </View>
                {recent.map((item) => {
                  const preview =
                    item.turns[0]?.question || item.question || companionCopy.attachedText
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${preview}, ${item.runtimeName}`}
                      disabled={busy || readingClipboard}
                      onPress={() => selectChat(item)}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        minHeight: 44,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: pressed ? colors.selection : colors.surface,
                      })}
                    >
                      <Icon name="history" size={15} color={colors.muted} />
                      <Text numberOfLines={1} style={[styles.text, { flex: 1, fontSize: 14 }]}>
                        {preview}
                      </Text>
                      <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                        {item.runtimeName}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            )}
          </View>
        )}

        {resolvedChat.turns.map((turn, index) => {
          const isLast = index === resolvedChat.turns.length - 1
          const hasVariants = (turn.previous?.length ?? 0) > 0 || (turn.next?.length ?? 0) > 0
          const variantIndex = (turn.previous?.length ?? 0) + 1
          const variantTotal = variantIndex + (turn.next?.length ?? 0)
          const contextExpanded = !!expandedTurns[index]
          return (
            <View key={`${resolvedChat.id}:${index}`} style={{ gap: 8 }}>
              <View
                style={{
                  alignSelf: 'flex-end',
                  maxWidth: '90%',
                  backgroundColor: colors.surface,
                  borderRadius: 14,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <Text selectable style={[styles.text, { fontSize: 15, lineHeight: 21 }]}>
                  {turn.question}
                </Text>
              </View>
              {!!turn.context && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: contextExpanded }}
                  hitSlop={{ top: 7, bottom: 7 }}
                  onPress={() =>
                    setExpandedTurns((current) => ({ ...current, [index]: !current[index] }))
                  }
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: colors.surface,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Icon name={contextExpanded ? 'down' : 'next'} size={12} color={colors.muted} />
                    <Text style={[styles.muted, { fontSize: 13, fontWeight: '500' }]}>
                      {companionCopy.attachedText}
                    </Text>
                  </View>
                  {contextExpanded && (
                    <Text selectable style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                      {turn.context}
                    </Text>
                  )}
                </Pressable>
              )}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="magic" size={14} color={colors.accent} />
                <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 13 }]}>
                  {turn.modelName}
                </Text>
                {isLast && hasVariants && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <IconButton
                      icon="back"
                      label={companionCopy.previousAnswer}
                      size={44}
                      disabled={busy || readingClipboard || !turn.previous?.length}
                      onPress={() =>
                        commitChat({
                          ...resolvedChat,
                          turns: [
                            ...resolvedChat.turns.slice(0, -1),
                            switchQuickAiReply(turn, 'previous'),
                          ],
                        })
                      }
                    />
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {`${variantIndex} / ${variantTotal}`}
                    </Text>
                    <IconButton
                      icon="next"
                      label={companionCopy.nextAnswer}
                      size={44}
                      disabled={busy || readingClipboard || !turn.next?.length}
                      onPress={() =>
                        commitChat({
                          ...resolvedChat,
                          turns: [
                            ...resolvedChat.turns.slice(0, -1),
                            switchQuickAiReply(turn, 'next'),
                          ],
                        })
                      }
                    />
                  </View>
                )}
                {!isLast && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Copy')}
                    hitSlop={6}
                    onPress={() => void copyAnswer(turn.answer, index)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                      minHeight: 32,
                      paddingHorizontal: 6,
                    }}
                  >
                    <Icon
                      name={copiedTurnIndex === index ? 'check' : 'copy'}
                      size={14}
                      color={copiedTurnIndex === index ? colors.success : colors.muted}
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        color: copiedTurnIndex === index ? colors.success : colors.muted,
                      }}
                    >
                      {copiedTurnIndex === index ? uiText('Copied') : uiText('Copy')}
                    </Text>
                  </Pressable>
                )}
              </View>
              <Text selectable style={[styles.text, { fontSize: 15, lineHeight: 22 }]}>
                {turn.answer}
              </Text>
            </View>
          )
        })}

        {lastTurn && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 2 }}>
            <Action
              compact
              variant="outline"
              label={
                copiedTurnIndex === resolvedChat.turns.length - 1
                  ? uiText('Copied')
                  : companionCopy.copyAnswer
              }
              onPress={() => void copyAnswer(lastTurn.answer, resolvedChat.turns.length - 1)}
            />
            <Action
              compact
              variant="outline"
              label={companionCopy.regenerate}
              disabled={busy || readingClipboard || !activeModel}
              onPress={() => void submitQuestion(true)}
            />
            <Action
              compact
              variant="ghost"
              label={companionCopy.useAsInput}
              disabled={busy || readingClipboard}
              onPress={() =>
                selectChat(
                  createQuickAiChat(profile, randomUUID(), {
                    question: '',
                    context: lastTurn.answer,
                  }),
                )
              }
            />
          </View>
        )}

        {busy && activeModel && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={[styles.muted, { fontSize: 13 }]}>
              {companionCopy.waitingForModel(activeModel.name)}
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Bottom composer dock */}
      <View
        style={{
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingTop: 10,
          gap: 8,
        }}
      >
        {!!bannerMessage && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Text
              accessibilityRole="alert"
              style={[styles.error, { flex: 1, fontSize: 13, lineHeight: 18 }]}
            >
              {bannerMessage}
            </Text>
            {(!!problem || !!error) && (
              <Action
                compact
                variant="outline"
                label={uiText('Refresh')}
                disabled={busy || loadingModels}
                onPress={() => {
                  setProblem('')
                  setError('')
                  setModels([])
                  setRefreshTick((tick) => tick + 1)
                }}
              />
            )}
          </View>
        )}

        {showContextField && (
          <View style={{ gap: 4 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={[styles.muted, { fontSize: 13 }]}>{companionCopy.attachedText}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={companionCopy.removeContext}
                disabled={busy || readingClipboard}
                onPress={() => {
                  setShowContextField(false)
                  commitChat({ ...resolvedChat, context: '' })
                }}
                hitSlop={8}
                style={{ minHeight: 28, justifyContent: 'center', paddingHorizontal: 4 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                  {uiText('Remove')}
                </Text>
              </Pressable>
            </View>
            <Field
              label={companionCopy.attachedText}
              hideLabel
              multiline
              editable={!busy && !readingClipboard}
              placeholder={companionCopy.attachedTextPlaceholder}
              value={resolvedChat.context}
              onChangeText={(value) => commitChat({ ...resolvedChat, context: value })}
              autoCapitalize="sentences"
              style={{ minHeight: 64, maxHeight: contextMaxHeight, fontSize: 14 }}
            />
          </View>
        )}

        <Field
          label={companionCopy.askLabel}
          hideLabel
          multiline
          editable={!busy && !readingClipboard}
          placeholder={lastTurn ? companionCopy.followUpPlaceholder : companionCopy.askPlaceholder}
          value={resolvedChat.question}
          onChangeText={(value) => commitChat({ ...resolvedChat, question: value })}
          autoCapitalize="sentences"
          style={{ minHeight: 54, maxHeight: questionMaxHeight, fontSize: 15 }}
        />

        {turnLimitReached && (
          <Text style={[styles.muted, { fontSize: 13 }]}>{companionCopy.turnLimitReached}</Text>
        )}
        {tooLong && (
          <Text accessibilityRole="alert" style={[styles.error, { fontSize: 13 }]}>
            {`${companionCopy.textLimitExceeded} (${Math.max(resolvedChat.question.length, resolvedChat.context.length).toLocaleString()} / ${quickAiTextLimit.toLocaleString()})`}
          </Text>
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {!showContextField && (
            <Action
              compact
              variant="ghost"
              label={companionCopy.addText}
              disabled={busy || readingClipboard}
              onPress={() => setShowContextField(true)}
            />
          )}
          <Action
            compact
            variant="ghost"
            label={companionCopy.attachClipboard}
            disabled={busy || readingClipboard || !!resolvedChat.context}
            onPress={() => void attachFromClipboard()}
          />
          <View style={{ flex: 1 }} />
          <Action
            compact
            variant="outline"
            label={companionCopy.continueInThread}
            disabled={!canDelegate}
            onPress={() => onContinueInThread(formatQuickAiThreadDraft(resolvedChat), profile.id)}
          />
          {busy ? (
            <Action compact variant="outline" label={uiText('Stop')} onPress={stopRequest} />
          ) : (
            <Action
              compact
              label={uiText('Ask')}
              disabled={!canAsk}
              onPress={() => void submitQuestion(false)}
            />
          )}
        </View>
      </View>
    </View>
  )
}
