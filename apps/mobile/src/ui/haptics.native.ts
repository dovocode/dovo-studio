import * as Haptics from 'expo-haptics'

/** Subtle selection tap (switches, segmented controls, filter chips). */
export function triggerSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => {})
}

/** Light impact feedback (sending a message, quick-triage button, copy). */
export function triggerImpactHaptic(style: 'light' | 'medium' = 'light') {
  const feedback =
    style === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light
  void Haptics.impactAsync(feedback).catch(() => {})
}

/** Outcome notification feedback (approval granted, save succeeded, error). */
export function triggerNotificationHaptic(type: 'success' | 'warning' | 'error' = 'success') {
  const feedback =
    type === 'error'
      ? Haptics.NotificationFeedbackType.Error
      : type === 'warning'
        ? Haptics.NotificationFeedbackType.Warning
        : Haptics.NotificationFeedbackType.Success
  void Haptics.notificationAsync(feedback).catch(() => {})
}
