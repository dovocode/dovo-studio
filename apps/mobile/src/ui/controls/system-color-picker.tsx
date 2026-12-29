export type SystemColorPickerProps = {
  label: string
  color: string | undefined
  onChange: (color: string) => void
}

/** Android has no system color picker. The palette and the hex field cover it there. */
export function SystemColorPicker(_props: SystemColorPickerProps) {
  return null
}
