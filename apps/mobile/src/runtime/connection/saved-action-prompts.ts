import type { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Alert } from 'react-native'

type UiText = ReturnType<typeof useInterfaceText>

/** Asks first only when the action may already have run on the computer. */
export function retrySavedAction(
  uiText: UiText,
  { reviewRequired, retry }: { reviewRequired?: boolean; retry: () => unknown },
) {
  if (!reviewRequired) return void retry()
  Alert.alert(
    uiText('Retry this action?'),
    uiText(
      'Computer access changed. This action may already have run; retrying could repeat it. Check the computer before continuing.',
    ),
    [
      { text: uiText('Cancel'), style: 'cancel' },
      { text: uiText('Retry action'), onPress: () => void retry() },
    ],
  )
}

/** Asks first only when some of the actions may already have run on the computer. */
export function retryAllSavedActions(
  uiText: UiText,
  {
    computerName,
    reviewRequired,
    retry,
  }: { computerName: string; reviewRequired?: boolean; retry: () => unknown },
) {
  if (!reviewRequired) return void retry()
  Alert.alert(
    uiText('Retry saved actions on {value0}?', { value0: computerName }),
    uiText(
      'Access to this computer was renewed. Some saved actions may already have run and retrying could repeat them. Check the computer before continuing. Messages keep their original delivery identity.',
    ),
    [
      { text: uiText('Cancel'), style: 'cancel' },
      { text: uiText('Retry actions'), onPress: () => void retry() },
    ],
  )
}

export function confirmDiscardSavedAction(uiText: UiText, discard: () => unknown) {
  Alert.alert(
    uiText('Discard this action?'),
    uiText(
      'Unsent work will be removed from this phone. Actions already applied on the computer remain applied.',
    ),
    [
      { text: uiText('Cancel'), style: 'cancel' },
      {
        text: uiText('Discard action'),
        style: 'destructive',
        onPress: () => void discard(),
      },
    ],
  )
}

export function confirmDiscardAllSavedActions(uiText: UiText, discard: () => unknown) {
  Alert.alert(
    uiText('Discard saved actions?'),
    uiText(
      'Actions already applied on the computer will remain applied. Unsent actions will be removed from this phone.',
    ),
    [
      { text: uiText('Cancel'), style: 'cancel' },
      { text: uiText('Discard'), style: 'destructive', onPress: () => void discard() },
    ],
  )
}
