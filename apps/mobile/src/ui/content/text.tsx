import { createContext, useContext, type ComponentPropsWithRef } from 'react'
import { useTheme } from '../theme'
import {
  Platform,
  StyleSheet,
  Text as NativeText,
  type StyleProp,
  type TextStyle,
} from 'react-native'
import { carZoom, useCarMode } from '../../runtime/preferences/app-preferences'

const InsideText = createContext(false)

function scaled(style: StyleProp<TextStyle>, factor: number, fontFamily?: string) {
  if (factor === 1 && !fontFamily) return style
  const flat = StyleSheet.flatten(style)
  const applyFont = fontFamily && !flat?.fontFamily
  const applyScale = factor !== 1 && !!flat?.fontSize
  if (!applyFont && !applyScale) return style
  return {
    ...flat,
    ...(applyFont ? { fontFamily } : {}),
    ...(applyScale && flat?.fontSize
      ? {
          fontSize: Math.round(flat.fontSize * factor * 10) / 10,
          ...(flat.lineHeight
            ? { lineHeight: Math.round(flat.lineHeight * factor * 10) / 10 }
            : {}),
        }
      : {}),
  }
}

export function Text(props: ComponentPropsWithRef<typeof NativeText>) {
  const car = useCarMode()
  const { colors, textColor, typography, fontScale } = useTheme()
  const nested = useContext(InsideText)
  const textScale = (typography?.textScale ?? 1) * (car ? carZoom : 1)
  const fontFamily = !nested ? typography?.fontFamily : undefined
  const resolvedStyle = scaled(props.style, textScale, fontFamily)
  // RN 0.86 Fabric keeps stale paragraph measurements after a live Dynamic Type change.
  // Renew only the native paragraph, preserving the screen, input and draft state.
  // Remove when https://github.com/react/react-native/issues/57512 is fixed upstream.
  return (
    <InsideText.Provider value>
      <NativeText
        {...props}
        style={nested ? resolvedStyle : [textColor ?? { color: colors.text }, resolvedStyle]}
        key={
          Platform.OS === 'ios' && props.allowFontScaling !== false
            ? `${fontScale || 1}:${textScale}:${fontFamily ?? ''}`
            : undefined
        }
      />
    </InsideText.Provider>
  )
}
