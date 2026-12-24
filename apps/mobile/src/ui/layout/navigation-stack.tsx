import { Stack } from 'expo-router'
import { Platform } from 'react-native'
import { useTheme } from '../theme'
import { iosMajor, useFloatingChrome } from './floating-chrome'

export function NavigationStack({
  title,
  headerShown = Platform.OS === 'ios',
}: {
  title: string
  headerShown?: boolean
}) {
  const { colors, mode } = useTheme()
  const floating = useFloatingChrome()

  return (
    <Stack
      screenOptions={{
        title,
        headerShown,
        headerBackButtonDisplayMode: 'minimal',
        headerTintColor: colors.text,
        statusBarStyle: mode === 'dark' ? 'light' : 'dark',
        headerTransparent: floating,
        headerStyle: floating ? undefined : { backgroundColor: colors.background },
        // iOS 26 draws its own scroll edge effect. A blur on top of it would overlap.
        headerBlurEffect:
          floating && iosMajor < 26
            ? mode === 'dark'
              ? 'systemChromeMaterialDark'
              : 'systemChromeMaterialLight'
            : undefined,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
        gestureEnabled: true,
        // Keep UIKit's default content-pop gesture on iOS 26+, including edge swipes.
        keyboardHandlingEnabled: true,
      }}
    />
  )
}
