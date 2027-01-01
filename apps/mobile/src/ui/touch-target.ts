import { designTokens } from '@dovo/design'
import { Platform } from 'react-native'

/** The smallest control a finger can hit: 48dp on Android, 44pt elsewhere. */
export const touchTarget = Platform.OS === 'android' ? 48 : designTokens.touchTarget
