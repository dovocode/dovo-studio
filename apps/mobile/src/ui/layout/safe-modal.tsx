import type { ReactNode } from 'react'
import {
  Modal,
  Platform,
  View,
  type ModalProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
  type EdgeInsets,
} from 'react-native-safe-area-context'
import { useTheme } from '../theme'

/** Equal insets on opposite sides, so a cutout or system bar on one side cannot move the center. */
export function centeredInsets({ top, right, bottom, left }: EdgeInsets) {
  return {
    paddingVertical: Math.max(top, bottom),
    paddingHorizontal: Math.max(left, right),
  }
}

function CenteredSafeArea({
  style,
  children,
}: {
  style: StyleProp<ViewStyle>
  children: ReactNode
}) {
  return <View style={[style, centeredInsets(useSafeAreaInsets())]}>{children}</View>
}

/** A modal is a separate native surface and must measure its own safe area. */
export function SafeModal({
  children,
  contentStyle,
  ...props
}: ModalProps & { contentStyle?: StyleProp<ViewStyle> }) {
  const { styles } = useTheme()
  // A transparent modal is a dialog over the screen. The others fill the screen.
  const SafeArea = Platform.OS === 'android' && props.transparent ? CenteredSafeArea : SafeAreaView

  return (
    <Modal statusBarTranslucent navigationBarTranslucent {...props}>
      <SafeAreaProvider>
        <SafeArea style={[styles.screen, contentStyle]}>{children}</SafeArea>
      </SafeAreaProvider>
    </Modal>
  )
}
