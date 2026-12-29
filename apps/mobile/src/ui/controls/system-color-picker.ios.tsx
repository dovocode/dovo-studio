import { ColorPicker, Host } from '@expo/ui/swift-ui'
import type { SystemColorPickerProps } from './system-color-picker'

export function SystemColorPicker({ label, color, onChange }: SystemColorPickerProps) {
  return (
    <Host matchContents={{ vertical: true }} style={{ minHeight: 44 }}>
      <ColorPicker
        label={label}
        selection={color ?? null}
        supportsOpacity={false}
        onSelectionChange={onChange}
      />
    </Host>
  )
}
