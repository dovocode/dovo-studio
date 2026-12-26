import { Text, View } from 'react-native'
import {
  promptCancelReasonLabel,
  resolveElicitationRequester,
  type PromptCancelReason,
  type VerifiedElicitationRequester,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

/** #4 & #22: Verified elicitation requester badge + explicit cancellation reason. */
export function MobileVerifiedElicitationBadge({
  supported,
  requester,
  fallbackInput,
  cancelReason,
  colors,
}: {
  supported: boolean
  requester?: VerifiedElicitationRequester
  fallbackInput?: Parameters<typeof resolveElicitationRequester>[0]
  cancelReason?: PromptCancelReason
  colors: { text: string; muted: string; border: string; surface: string }
}) {
  const uiText = useInterfaceText()
  if (!supported) return null
  const resolved = requester ?? resolveElicitationRequester(fallbackInput ?? {})

  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: resolved.verified ? colors.text : colors.muted, fontSize: 12 }}>
        {resolved.verified
          ? uiText('Requested by {value0}', { value0: resolved.displayName })
          : uiText('Unverified requester: {value0}', { value0: resolved.displayName })}
      </Text>
      {cancelReason && (
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          {promptCancelReasonLabel(cancelReason)}
        </Text>
      )}
    </View>
  )
}
