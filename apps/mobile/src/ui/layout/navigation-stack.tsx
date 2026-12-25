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
  const liquidGlass = floating && iosMajor >= 26

  return (
    <Stack
      screenOptions={{
        title,
        headerShown,
        headerBackButtonDisplayMode: 'minimal',
        headerTintColor: colors.text,
        statusBarStyle: mode === 'dark' ? 'light' : 'dark',
        // Leave headerTransparent unset on iOS 26+ so expo-router keeps the system
        // Liquid Glass bar (transparent scrollEdgeAppearance) instead of a default backdrop.
        headerTransparent: liquidGlass ? undefined : floating,
        headerStyle: floating ? undefined : { backgroundColor: colors.background },
        // iOS 26 draws its own scroll edge effect. A blur on top of it would overlap.
        headerBlurEffect:
          floating && iosMajor < 26
            ? mode === 'dark'
              ? 'systemChromeMaterialDark'
              : 'systemChromeMaterialLight'
            : undefined,
        // Avoid iOS 26/27 automatic edge effects resolving to a hard cutoff line
        // on headers with a custom titleView such as the Threads search bar.
        scrollEdgeEffects: liquidGlass ? { top: 'soft', bottom: 'soft' } : undefined,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
        gestureEnabled: true,
        // Keep UIKit's default content-pop gesture on iOS 26+, including edge swipes.
        keyboardHandlingEnabled: true,
      }}
    />
  )
}
