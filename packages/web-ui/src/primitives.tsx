'use client'

import * as React from 'react'
import { AlertTriangle } from 'lucide-react'

import { cn } from './utils.js'

/** Keycap primitive adhering to tactile elevation and monospace precision. */
export const Kbd = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(
  ({ className, ...props }, ref) => (
    <kbd ref={ref} data-slot="kbd" className={cn('dovo-kbd', className)} {...props} />
  ),
)
Kbd.displayName = 'Kbd'

/** Framed avatar / media surface with a 1px inset hairline contrast ring to prevent chromatic bleed. */
export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
  src?: string | null
  alt?: string
  fallback?: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
}

const avatarSizeClasses = {
  xs: 'size-5 text-[10px]',
  sm: 'size-6 text-[11px]',
  md: 'size-8 text-xs',
  lg: 'size-10 text-sm',
} as const

export const Avatar = React.forwardRef<HTMLSpanElement, AvatarProps>(
  ({ src, alt = '', fallback, size = 'md', className, ...props }, ref) => {
    const [failed, setFailed] = React.useState(false)
    React.useEffect(() => {
      setFailed(false)
    }, [src])

    return (
      <span
        ref={ref}
        data-slot="avatar"
        className={cn(
          'dovo-framed-media inline-flex shrink-0 select-none items-center justify-center rounded-full bg-surface-l3 font-medium text-ink-secondary',
          avatarSizeClasses[size],
          className,
        )}
        {...props}
      >
        {src && !failed ? (
          <img
            src={src}
            alt={alt}
            onError={() => setFailed(true)}
            className="size-full object-cover"
          />
        ) : (
          <span aria-hidden={!alt}>{fallback ?? alt.slice(0, 2).toUpperCase()}</span>
        )}
      </span>
    )
  },
)
Avatar.displayName = 'Avatar'

/** Compositor-only GPU loading placeholder (honors prefers-reduced-motion automatically). */
export const Skeleton = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('dovo-skeleton', className)}
      {...props}
    />
  ),
)
Skeleton.displayName = 'Skeleton'

/** Canonical inline or full-pane error feedback module paired with semantic danger tokens. */
export interface ErrorStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string
  description?: string
  action?: React.ReactNode
}

export const ErrorState = React.forwardRef<HTMLDivElement, ErrorStateProps>(
  ({ title, description, action, className, ...props }, ref) => (
    <div
      ref={ref}
      role="alert"
      data-slot="error-state"
      className={cn(
        'dovo-module flex flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-status-danger-border bg-status-danger-soft p-[var(--module-pad)] text-center',
        className,
      )}
      {...props}
    >
      <div className="flex size-9 items-center justify-center rounded-full border border-status-danger-border bg-surface-l2 text-status-danger">
        <AlertTriangle className="size-4" aria-hidden="true" />
      </div>
      <h3 className="text-[length:var(--type-title-section-size)] font-semibold text-ink-primary">
        {title}
      </h3>
      {description && (
        <p className="max-w-md text-xs leading-5 text-ink-secondary">{description}</p>
      )}
      {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  ),
)
ErrorState.displayName = 'ErrorState'

/** Canonical density-locked SegmentedControl with raised L3 active pill and zero layout jitter. */
export interface SegmentedOption<T extends string> {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  disabled?: boolean
}

export interface SegmentedControlProps<T extends string> {
  label: string
  value: T
  options: readonly SegmentedOption<T>[]
  onValueChange: (value: T) => void
  size?: 'sm' | 'md'
  fullWidth?: boolean
  className?: string
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onValueChange,
  size = 'md',
  fullWidth = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-slot="segmented-control"
      className={cn(
        'inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-default bg-surface-inset p-0.5',
        size === 'sm' ? 'h-[var(--control-h-sm)]' : 'h-[var(--control-h-md)]',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              'inline-flex h-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-inner)] px-2.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:text-ink-disabled',
              fullWidth && 'flex-1 min-w-0',
              active
                ? 'bg-surface-l3 text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                : 'text-ink-secondary hover:text-ink-primary hover:bg-control-hover',
            )}
          >
            {opt.icon}
            <span className="truncate">{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Accessible RadioGroup & RadioGroupItem primitives styled strictly via Tier 2 tokens. */
interface RadioGroupContextValue {
  name: string
  value?: string
  onValueChange?: (value: string) => void
  disabled?: boolean
}

const RadioGroupContext = React.createContext<RadioGroupContextValue>({ name: '' })

export interface RadioGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string
  onValueChange?: (value: string) => void
  name?: string
  disabled?: boolean
}

export const RadioGroup = React.forwardRef<HTMLDivElement, RadioGroupProps>(
  ({ value, onValueChange, name, disabled, className, ...props }, ref) => {
    const generated = React.useId()
    return (
      <RadioGroupContext.Provider
        value={{ name: name ?? generated, value, onValueChange, disabled }}
      >
        <div
          ref={ref}
          role="radiogroup"
          data-slot="radio-group"
          className={cn('grid gap-[var(--gap-sm)]', className)}
          {...props}
        />
      </RadioGroupContext.Provider>
    )
  },
)
RadioGroup.displayName = 'RadioGroup'

export interface RadioGroupItemProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'value'
> {
  value: string
}

export const RadioGroupItem = React.forwardRef<HTMLButtonElement, RadioGroupItemProps>(
  ({ value, disabled, className, ...props }, ref) => {
    const ctx = React.useContext(RadioGroupContext)
    const checked = ctx.value === value
    const isDisabled = Boolean(disabled || ctx.disabled)
    return (
      <button
        ref={ref}
        type="button"
        role="radio"
        aria-checked={checked}
        data-slot="radio-item"
        data-state={checked ? 'checked' : 'unchecked'}
        disabled={isDisabled}
        onClick={() => ctx.onValueChange?.(value)}
        className={cn(
          'inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed disabled:bg-control-disabled disabled:border-border-hairline',
          checked
            ? 'border-action bg-action text-action-foreground'
            : 'border-border-interactive bg-surface-inset hover:border-border-strong',
          className,
        )}
        {...props}
      >
        {checked && <span className="size-1.5 rounded-full bg-current" />}
      </button>
    )
  },
)
RadioGroupItem.displayName = 'RadioGroupItem'

/** Precision range slider bound to Tier 2 semantic track and thumb tokens. */
export interface SliderProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onValueChange?: (value: number) => void
}

export const Slider = React.forwardRef<HTMLInputElement, SliderProps>(
  ({ className, onChange, onValueChange, ...props }, ref) => (
    <input
      ref={ref}
      type="range"
      data-slot="slider"
      onChange={(e) => {
        onChange?.(e)
        onValueChange?.(Number(e.target.value))
      }}
      className={cn(
        'h-2 w-full cursor-pointer appearance-none rounded-full bg-surface-inset border border-border-hairline accent-[var(--action-solid)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed disabled:bg-control-disabled',
        className,
      )}
      {...props}
    />
  ),
)
Slider.displayName = 'Slider'
