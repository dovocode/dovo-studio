'use client'

import * as React from 'react'
import * as Primitive from '@ui-sdk/react/select'
import { Check, ChevronDown } from 'lucide-react'

import { popupContainer } from './as-child.js'
import { cn } from './utils.js'

type PartProps<Part extends (props: never) => unknown> = Omit<
  Parameters<Part>[0],
  'className' | 'render' | 'children'
> & { className?: string; children?: React.ReactNode }

/** An empty string means that nothing is selected, as in a native select. */
function Select({
  value,
  defaultValue,
  onValueChange,
  ...props
}: Omit<Primitive.SelectProps, 'value' | 'defaultValue' | 'onValueChange' | 'multiple'> & {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}) {
  return (
    <Primitive.Select
      container={popupContainer()}
      value={value === undefined ? undefined : value || null}
      defaultValue={defaultValue || null}
      onValueChange={(next) => next !== null && onValueChange?.(next)}
      {...props}
    />
  )
}

const SelectGroup = Primitive.SelectGroup
const SelectValue = Primitive.SelectValue

const SelectTrigger = ({
  className,
  children,
  ...props
}: PartProps<typeof Primitive.SelectTrigger>) => (
  <Primitive.SelectTrigger
    data-slot="select-trigger"
    className={cn(
      'flex w-full min-w-0 pointer-coarse:min-h-[var(--touch-target)] items-center justify-between gap-2 whitespace-nowrap text-[length:var(--type-label-control-size)] data-[placeholder]:text-ink-tertiary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus [&>span]:line-clamp-1',
      className,
    )}
    {...props}
  >
    {children}
    <ChevronDown className="h-4 w-4 shrink-0 text-ink-secondary" aria-hidden="true" />
  </Primitive.SelectTrigger>
)

const SelectContent = ({ className, ...props }: PartProps<typeof Primitive.SelectContent>) => (
  <Primitive.SelectContent
    className={cn(
      'studio-menu-surface z-[var(--z-popover)] max-h-[var(--available-height)] min-w-[max(8rem,var(--anchor-width))] max-w-[var(--available-width)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-[var(--radius-overlay)] [--radius-outer:var(--radius-overlay)] [--pad-container:var(--space-1)] border border-border-default bg-[var(--surface-overlay-effective)] p-1 text-ink-primary data-[open]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[open]:fade-in-0 data-[closed]:zoom-out-95 data-[open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 origin-[var(--transform-origin)]',
      className,
    )}
    {...props}
  />
)

const SelectLabel = ({ className, ...props }: PartProps<typeof Primitive.SelectGroupLabel>) => (
  <Primitive.SelectGroupLabel
    className={cn(
      'px-2.5 py-1.5 text-[length:var(--type-caption-meta-size)] font-semibold text-ink-secondary',
      className,
    )}
    {...props}
  />
)

const SelectItem = ({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'onSelect'> & Primitive.SelectItemProps) => (
  <Primitive.SelectItem
    className={cn(
      'relative flex w-full cursor-default select-none items-center rounded-[var(--radius-inner)] py-1.5 pl-2.5 pr-8 text-[length:var(--type-label-control-size)] text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] focus:bg-control-hover focus:text-ink-primary data-[selected]:bg-surface-selection data-[disabled]:pointer-events-none data-[disabled]:text-ink-disabled',
      className,
    )}
    {...props}
  >
    <Primitive.SelectItemIndicator className="absolute right-2.5 flex h-3.5 w-3.5 items-center justify-center text-ink-accent">
      <Check className="h-3.5 w-3.5" />
    </Primitive.SelectItemIndicator>
    {children}
  </Primitive.SelectItem>
)

const SelectSeparator = ({ className, ...props }: PartProps<typeof Primitive.SelectSeparator>) => (
  <Primitive.SelectSeparator
    className={cn('-mx-1 my-1 h-px bg-border-hairline', className)}
    {...props}
  />
)

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
}
