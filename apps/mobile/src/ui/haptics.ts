/** Web/test no-op fallback. Native iOS/Android uses `haptics.native.ts` with `expo-haptics`. */
export function triggerSelectionHaptic() {}

export function triggerImpactHaptic(_style: 'light' | 'medium' = 'light') {}

export function triggerNotificationHaptic(_type: 'success' | 'warning' | 'error' = 'success') {}
