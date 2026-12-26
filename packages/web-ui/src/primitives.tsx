'use client'

import * as React from 'react'
import { Avatar as UiAvatar, AvatarFallback, AvatarImage } from '@ui-sdk/react/avatar'
import { Radio, RadioGroup as UiRadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import { Input as UiInput } from '@ui-sdk/react/input'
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
  xs: 'size-5 text-micro',
  sm: 'size-6 text-micro',
  md: 'size-8 text-xs',
  lg: 'size-10 text-sm',
} as const

export const Avatar = React.forwardRef<HTMLSpanElement, AvatarProps>(
  ({ src, alt = '', fallback, size = 'md', className, ...props }, ref) => {
    return (
      <UiAvatar
        ref={ref}
        data-slot="avatar"
        className={cn(
          'dovo-framed-media inline-flex shrink-0 select-none items-center justify-center rounded-full bg-surface-l3 font-medium text-ink-secondary',
          avatarSizeClasses[size],
          className,
        )}
        {...props}
      >
        {src && <AvatarImage src={src} alt={alt} className="size-full object-cover" />}
        <AvatarFallback aria-hidden={!alt}>
          {fallback ?? alt.slice(0, 2).toUpperCase()}
        </AvatarFallback>
      </UiAvatar>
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
    <UiRadioGroup
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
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
          <Radio
            key={opt.value}
            value={opt.value}
            disabled={opt.disabled}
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
          </Radio>
        )
      })}
    </UiRadioGroup>
  )
}

export interface RadioGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string
  onValueChange?: (value: string) => void
  name?: string
  disabled?: boolean
}

export const RadioGroup = React.forwardRef<HTMLDivElement, RadioGroupProps>(
  ({ className, defaultValue, onValueChange, ...props }, ref) => (
    <UiRadioGroup
      ref={ref}
      data-slot="radio-group"
      defaultValue={defaultValue?.toString()}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next)
      }}
      className={cn('grid gap-[var(--gap-sm)]', className)}
      {...props}
    />
  ),
)
RadioGroup.displayName = 'RadioGroup'

export interface RadioGroupItemProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'value'
> {
  value: string
}

export const RadioGroupItem = React.forwardRef<HTMLButtonElement, RadioGroupItemProps>(
  ({ className, ...props }, ref) => (
    <Radio
      ref={ref}
      data-slot="radio-item"
      render={(attributes, state) => (
        <button {...attributes} data-state={state.checked ? 'checked' : 'unchecked'} />
      )}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border-interactive bg-surface-inset transition-colors duration-[var(--motion-instant)] hover:border-ink-tertiary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed disabled:bg-control-disabled disabled:border-border-hairline aria-checked:border-action aria-checked:bg-action aria-checked:text-action-foreground',
        className,
      )}
      {...props}
    >
      <RadioIndicator className="size-1.5 rounded-full bg-current" />
    </Radio>
  ),
)
RadioGroupItem.displayName = 'RadioGroupItem'

/** Precision range slider bound to Tier 2 semantic track and thumb tokens. */
export interface SliderProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onValueChange?: (value: number) => void
}

export const Slider = React.forwardRef<HTMLInputElement, SliderProps>(
  ({ className, value, defaultValue, onChange, onValueChange, ...props }, ref) => (
    <UiInput
      value={value?.toString()}
      defaultValue={defaultValue?.toString()}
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
