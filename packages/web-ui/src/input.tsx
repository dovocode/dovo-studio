'use client'

import * as React from 'react'
import { Input as UiInput } from '@ui-sdk/react/input'
import { Button as UiButton } from '@ui-sdk/react/button'
import { Minus, Plus } from 'lucide-react'

import { cn } from './utils.js'

export interface InputProps extends Omit<React.ComponentProps<'input'>, 'size'> {
  controlSize?: 'xs' | 'sm' | 'md' | 'lg'
}

const inputSizeClass: Record<NonNullable<InputProps['controlSize']>, string> = {
  xs: 'text-xs',
  sm: 'text-xs',
  md: 'text-base md:text-[length:var(--type-label-control-size)]',
  lg: 'text-sm',
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, value, defaultValue, controlSize = 'md', ...props }, ref) => {
    return (
      <UiInput
        type={type}
        value={value?.toString()}
        defaultValue={defaultValue?.toString()}
        data-slot="input"
        data-size={controlSize}
        className={cn(
          'flex w-full min-w-0 pointer-coarse:min-h-[var(--touch-target)] file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-ink-primary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus',
          inputSizeClass[controlSize],
          className,
        )}
        ref={ref}
        {...props}
      />
    )
  },
)
Input.displayName = 'Input'

export interface NumberInputProps {
  value: number
  onValueChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  label?: string
  decreaseLabel?: string
  increaseLabel?: string
  className?: string
  id?: string
}

const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      value,
      onValueChange,
      min = -Infinity,
      max = Infinity,
      step = 1,
      disabled = false,
      label,
      decreaseLabel = 'Decrease',
      increaseLabel = 'Increase',
      className,
      id,
    },
    ref,
  ) => {
    const clamp = (n: number) => Math.min(max, Math.max(min, n))
    const canDecrease = !disabled && value > min
    const canIncrease = !disabled && value < max

    return (
      <div
        data-slot="number-input"
        className={cn(
          'inline-flex h-[var(--control-h-md)] items-stretch overflow-hidden rounded-[var(--radius-control)] border border-border-interactive bg-surface-inset focus-within:outline-[length:var(--focus-ring-width)] focus-within:outline-offset-2 focus-within:outline-border-focus',
          disabled && 'bg-control-disabled border-border-hairline text-ink-disabled',
          className,
        )}
      >
        <UiButton
          type="button"
          aria-label={decreaseLabel}
          disabled={!canDecrease}
          onClick={() => onValueChange(clamp(value - step))}
          className="inline-flex w-[var(--control-h-md)] shrink-0 items-center justify-center border-r border-border-hairline text-ink-secondary transition-colors hover:bg-control-hover hover:text-ink-primary active:bg-control-active disabled:pointer-events-none disabled:text-ink-disabled"
        >
          <Minus className="size-3.5" aria-hidden="true" />
        </UiButton>
        <UiInput
          ref={ref}
          id={id}
          type="number"
          role="spinbutton"
          aria-label={label}
          aria-valuemin={Number.isFinite(min) ? min : undefined}
          aria-valuemax={Number.isFinite(max) ? max : undefined}
          aria-valuenow={value}
          disabled={disabled}
          value={String(value)}
          min={Number.isFinite(min) ? min : undefined}
          max={Number.isFinite(max) ? max : undefined}
          step={step}
          onChange={(e) => {
            const parsed = Number(e.target.value)
            if (Number.isFinite(parsed)) onValueChange(clamp(parsed))
          }}
          className="min-w-0 flex-1 bg-transparent px-2 text-center font-mono text-xs tabular-nums text-ink-primary outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none disabled:text-ink-disabled"
        />
        <UiButton
          type="button"
          aria-label={increaseLabel}
          disabled={!canIncrease}
          onClick={() => onValueChange(clamp(value + step))}
          className="inline-flex w-[var(--control-h-md)] shrink-0 items-center justify-center border-l border-border-hairline text-ink-secondary transition-colors hover:bg-control-hover hover:text-ink-primary active:bg-control-active disabled:pointer-events-none disabled:text-ink-disabled"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </UiButton>
      </div>
    )
  },
)
NumberInput.displayName = 'NumberInput'

export { Input, NumberInput }
