import { Platform, Switch as NativeSwitch, View, type SwitchProps } from 'react-native'
import { triggerSelectionHaptic } from '../haptics'

/** Browsers paint a transparent border in forced-colors mode, where they drop the track fill. */
const forcedColorsOutline =
  Platform.OS === 'web'
    ? ({ borderWidth: 1, borderColor: 'transparent', borderRadius: 999 } as const)
    : undefined

/** iOS 26+ draws the larger glass switch at the top of the box React Native lays out, so rows
 * using `alignItems: 'center'` showed it above its label. The wrapper fills the row's height and
 * centers the switch inside it. */
export function Switch({ onValueChange, ...props }: SwitchProps) {
  return (
    <View style={{ alignSelf: 'stretch', justifyContent: 'center' }}>
      <View style={forcedColorsOutline}>
        <NativeSwitch
          {...props}
          onValueChange={
            onValueChange
              ? (next) => {
                  triggerSelectionHaptic()
                  onValueChange(next)
                }
              : undefined
          }
        />
      </View>
    </View>
  )
}
