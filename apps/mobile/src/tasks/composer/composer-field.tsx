import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  type ComponentRef,
  type Ref,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useEffect,
  useImperativeHandle,
} from 'react'
import { Platform, useWindowDimensions, type TextInput, type TextInputProps } from 'react-native'
import Animated, { Easing, LinearTransition, ReduceMotion } from 'react-native-reanimated'
import { Field } from '../../ui/controls/field'
import { useTheme } from '../../ui/theme'
import type { DraftSelection } from './dictation-draft'
import type { ComposerReferenceResources } from '@dovo/protocol'
import { NativeComposerInput, nativeComposerAvailable } from './native-composer-input'
import type { ComposerInputHandle } from './native-composer-input.types'
import { NavigationContext } from '../../shell/navigation'
import { useAppActive } from '../../runtime/state/app-active'
import { markMobileResume } from '../../runtime/state/resume-timing'
import {
  carZoom,
  useCarMode,
  useMobilePreferences,
} from '../../runtime/preferences/app-preferences'
import {
  handleComposerSubmitEvent,
  resolveComposerSubmitProps,
  type ComposerSubmitPreference,
} from './composer-submit'

const emptyResources: ComposerReferenceResources = { skills: [], mcpServers: [] }

/** Streaming updates and caret notifications must not update the native text view's props. */
export const ComposerField = memo(function ComposerField({
  focusKey,
  showOptions,
  trailingControlCount,
  onSelectionChange,
  onPasteCopiedImages,
  onRichContentImage,
  value = '',
  revision,
  onChangeText,
  onSubmitMessage,
  submitPreference,
  resources = emptyResources,
  inputRef,
  ...props
}: Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'onFocus' | 'onBlur' | 'editable' | 'placeholder'
> & {
  focusKey?: string
  showOptions: boolean
  trailingControlCount: number
  revision: string
  onSelectionChange: (selection: DraftSelection) => void
  onSubmitMessage?: () => void
  submitPreference?: ComposerSubmitPreference
  onPasteCopiedImages?: (marker: string) => void
  onRichContentImage?: (image: { uri: string; name: string; mimeType: string }) => void
  resources?: ComposerReferenceResources
  inputRef?: Ref<ComposerInputHandle>
}) {
  const uiText = useInterfaceText()
  const { fontScale } = useWindowDimensions()
  const car = useCarMode()
  const composerHeightScale = Math.max(1, Math.min(2.5, fontScale * (car ? carZoom : 1)))
  const { composerEnterToSend } = useMobilePreferences()
  const effectiveSubmitPreference: ComposerSubmitPreference =
    submitPreference ?? (composerEnterToSend ? 'send' : 'newline')
  const submitTextProps = resolveComposerSubmitProps(effectiveSubmitPreference)

  const { styles, reduceMotion } = useTheme()
  const appActive = useAppActive()
  const focused = useContext(NavigationContext)?.focused ?? true
  useEffect(() => {
    if (Platform.OS !== 'web' && appActive && focused && props.editable !== false)
      markMobileResume('composer-ready')
  }, [appActive, focused, props.editable])

  const input = useRef<ComponentRef<typeof TextInput>>(null)
  useEffect(() => {
    if (focusKey) input.current?.focus()
  }, [focusKey])
  const initial = useRef(value)
  const nativeText = useRef(value)
  const latestSelection = useRef<DraftSelection>({ start: value.length, end: value.length })
  const lastSubmitAt = useRef(0)
  const richInput = useRef<ComposerInputHandle>(null)
  useImperativeHandle(
    inputRef,
    () => ({
      readText: () => {
        if (!nativeComposerAvailable) return Promise.resolve(nativeText.current)
        if (!richInput.current)
          return Promise.reject(new Error('The message input is not ready. Try Send again.'))
        return richInput.current.readText()
      },
    }),
    [],
  )
  const appliedRevision = useRef(revision)
  useLayoutEffect(() => {
    if (appliedRevision.current === revision) return
    appliedRevision.current = revision
    if (nativeText.current === value) return
    nativeText.current = value
    if (Platform.OS === 'web') return
    // A fresh uncontrolled input already has an empty text prop. Writing that prop again can
    // be ignored by Fabric even after native typing; clear() uses the native text command.
    if (!value) {
      input.current?.clear()
    } else input.current?.setNativeProps({ text: value })
  }, [value, revision])
  const type = useCallback(
    (text: string) => {
      nativeText.current = text
      onChangeText?.(text)
    },
    [onChangeText],
  )
  const select = useCallback<NonNullable<TextInputProps['onSelectionChange']>>(
    ({ nativeEvent }) => {
      latestSelection.current = nativeEvent.selection
      onSelectionChange(nativeEvent.selection)
    },
    [onSelectionChange],
  )
  const handleSubmitEditing = useCallback(() => {
    const now = Date.now()
    if (now - lastSubmitAt.current < 80) return
    lastSubmitAt.current = now
    const outcome = handleComposerSubmitEvent({
      preference: effectiveSubmitPreference,
      text: nativeText.current,
      selection: latestSelection.current,
      canSend: Boolean(onSubmitMessage && props.editable !== false),
    })
    if (outcome.kind === 'send') {
      onSubmitMessage?.()
    } else if (outcome.kind === 'newline') {
      nativeText.current = outcome.text
      latestSelection.current = outcome.selection
      if (Platform.OS !== 'web') input.current?.setNativeProps({ text: outcome.text })
      onChangeText?.(outcome.text)
      onSelectionChange(outcome.selection)
    }
    if (outcome.retainFocus && props.editable !== false) {
      queueMicrotask(() => input.current?.focus())
    }
  }, [effectiveSubmitPreference, onChangeText, onSelectionChange, onSubmitMessage, props.editable])
  return (
    <Animated.View
      layout={LinearTransition.duration(280)
        .easing(Easing.bezier(0.22, 1, 0.36, 1))
        .reduceMotion(reduceMotion ? ReduceMotion.Always : ReduceMotion.System)}
      style={{
        marginLeft: showOptions ? 0 : 32,
        marginRight: showOptions ? 0 : trailingControlCount * 44 - 12,
      }}
    >
      {nativeComposerAvailable ? (
        <NativeComposerInput
          {...props}
          value={value}
          revision={revision}
          resources={resources}
          focusKey={focusKey}
          expanded={showOptions}
          inputRef={richInput}
          onChangeText={type}
          onSelectionChange={onSelectionChange}
          onPasteCopiedImages={onPasteCopiedImages}
          onRichContentImage={onRichContentImage}
        />
      ) : (
        <Field
          key={Platform.OS === 'web' ? revision : undefined}
          {...props}
          inputRef={input}
          defaultValue={Platform.OS === 'web' ? value : initial.current}
          onChangeText={type}
          label={uiText('Message')}
          hideLabel
          // iOS can still revise text/selection through spellcheck and smart spacing
          // with autocorrect off. Keep this command composer free of keyboard rewrites.
          autoCorrect={false}
          spellCheck={false}
          smartInsertDelete={false}
          autoComplete="off"
          textContentType="none"
          multiline
          disableFullscreenUI={Platform.OS === 'android'}
          submitBehavior={submitTextProps.submitBehavior}
          blurOnSubmit={submitTextProps.blurOnSubmit}
          returnKeyType={submitTextProps.returnKeyType}
          onSubmitEditing={handleSubmitEditing}
          // Fabric measures native text as it changes. A fixed height prevents that layout
          // from growing and can leave iOS content-size notifications stuck at one line.
          scrollEnabled
          textAlignVertical="top"
          autoCapitalize="sentences"
          onSelectionChange={select}
          style={[
            styles.chatText,
            {
              maxHeight: Math.round((showOptions ? 220 : 144) * composerHeightScale),
              minHeight: Math.round((showOptions ? 64 : 44) * composerHeightScale),
              borderWidth: 0,
              paddingLeft: 12,
              paddingRight: 12,
              lineHeight: 22,
              paddingTop: 11,
              paddingBottom: 11,
              backgroundColor: 'transparent',
            },
          ]}
        />
      )}
    </Animated.View>
  )
})
