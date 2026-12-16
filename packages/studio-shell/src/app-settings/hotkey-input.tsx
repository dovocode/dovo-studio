import { Input } from '@dovo/studio-ui'

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function formatGlobalShortcut(value: string) {
  return value
    .replace('CommandOrControl', mac ? '⌘' : 'Ctrl')
    .replace('Control', mac ? '⌃' : 'Ctrl')
    .replace('Alt', mac ? '⌥' : 'Alt')
    .replace('Shift', mac ? '⇧' : 'Shift')
}

export function GlobalHotkeyInput({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  return (
    <Input
      aria-label={label}
      data-hotkey-input="true"
      className="h-8 w-44 text-center font-mono text-xs"
      readOnly
      disabled={disabled}
      placeholder="Press shortcut"
      value={formatGlobalShortcut(value)}
      onKeyDown={(event) => {
        if (event.key === 'Tab' || event.key === 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Backspace' || event.key === 'Delete') {
          onChange('')
          return
        }
        const key = event.code.replace(/^(Key|Digit)/, '')
        const isFunctionKey = /^F([1-9]|1\d|2[0-4])$/.test(key)
        if (
          (!isFunctionKey && !(event.ctrlKey || event.metaKey || event.altKey)) ||
          (!isFunctionKey && !/^([A-Z0-9]|Space)$/.test(key))
        )
          return
        onChange(
          [
            mac
              ? event.metaKey
                ? 'CommandOrControl'
                : ''
              : event.metaKey || event.ctrlKey
                ? 'CommandOrControl'
                : '',
            mac && event.ctrlKey ? 'Control' : '',
            event.altKey ? 'Alt' : '',
            event.shiftKey ? 'Shift' : '',
            key,
          ]
            .filter(Boolean)
            .join('+'),
        )
      }}
    />
  )
}
