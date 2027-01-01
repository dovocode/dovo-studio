import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from '../../ui/content/text'
import { touchTarget } from '../../ui/touch-target'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
export type WorkMenuAction = {
  label: string
  onPress: () => void
  disabled?: boolean
  destructive?: boolean
}
export function WorkMenu({
  actions,
  label: labelOverride,
}: {
  actions: WorkMenuAction[]
  label?: string
}) {
  const uiText = useInterfaceText()
  const label = labelOverride ?? uiText('Work actions')

  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const sheet = useRef<SheetHandle>(null)

  // An Android alert shows three buttons at most and drops the others.
  return (
    <>
      <Pressable
        testID={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={({ pressed }) => ({
          width: touchTarget,
          height: touchTarget,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 22,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
        onPress={() => setOpen(true)}
      >
        <Text style={{ color: colors.text, fontSize: 22 }}>···</Text>
      </Pressable>
      {open && (
        <Sheet ref={sheet} presentation="dialog" title={label} onClose={() => setOpen(false)}>
          <View>
            {actions.map((action) => (
              <Pressable
                key={action.label}
                testID={action.label}
                accessibilityRole="button"
                accessibilityState={{ disabled: !!action.disabled }}
                disabled={action.disabled}
                onPress={() => sheet.current?.dismiss(action.onPress)}
                style={({ pressed }) => ({
                  minHeight: touchTarget,
                  justifyContent: 'center',
                  paddingHorizontal: 8,
                  borderRadius: 12,
                  opacity: action.disabled ? 0.4 : 1,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <Text
                  style={{ color: action.destructive ? colors.error : colors.text, fontSize: 16 }}
                >
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </Sheet>
      )}
    </>
  )
}
