import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@dovo/studio-ui'

/** Finite preference choices, with validation before forwarding a typed value. */
export function SettingsSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const option = options.find(([id]) => id === next)
        if (option) onChange(option[0])
      }}
    >
      <SelectTrigger aria-label={label} className={className ? `w-full ${className}` : 'w-full'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-[min(18rem,var(--radix-select-content-available-height))]">
        {options.map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
