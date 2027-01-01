import { I18nManager, Platform } from 'react-native'

/** Native headers, tab bars and modals sit outside the React root, so its `direction` style does
 * not reach them. They read this setting at launch: a changed language applies there after the next
 * start. Left and right styles stay as written, so the app's own layout does not mirror twice. */
export function syncNativeDirection(direction: 'ltr' | 'rtl') {
  if (Platform.OS === 'web') return
  const rtl = direction === 'rtl'
  I18nManager.allowRTL(rtl)
  I18nManager.forceRTL(rtl)
  I18nManager.swapLeftAndRightInRTL(false)
}
