'use client'

import * as React from 'react'
import { Checkbox as UiCheckbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Check, Minus } from 'lucide-react'

import { cn } from '../../lib/utils'

const Checkbox = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentPropsWithoutRef<typeof UiCheckbox>, 'className' | 'render'> & {
    className?: string
  }
>(({ className, ...props }, ref) => (
  <UiCheckbox
    data-slot="checkbox"
    render={(props, state) => (
      <button
        {...props}
        data-state={state.indeterminate ? 'indeterminate' : state.checked ? 'checked' : 'unchecked'}
      />
    )}
    ref={ref}
    className={cn(
      'grid place-content-center peer h-4 w-4 shrink-0 rounded-[var(--dovo-radius-xs)] border border-border-interactive bg-surface-inset transition-[background-color,border-color,color] duration-[var(--motion-instant)] hover:border-border-strong focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed disabled:bg-control-disabled disabled:border-border-hairline disabled:text-ink-disabled data-[state=checked]:border-action data-[state=checked]:bg-action data-[state=checked]:text-action-foreground data-[state=indeterminate]:border-action data-[state=indeterminate]:bg-action data-[state=indeterminate]:text-action-foreground',
      className,
    )}
    {...props}
  >
    <CheckboxIndicator
      render={(props, state) => (
        <span
          {...props}
          data-state={
            state.indeterminate ? 'indeterminate' : state.checked ? 'checked' : 'unchecked'
          }
        />
      )}
      className={cn('group/indicator grid place-content-center text-current')}
    >
      <Check className="h-3.5 w-3.5 group-data-[state=indeterminate]/indicator:hidden" />
      <Minus className="hidden h-3.5 w-3.5 group-data-[state=indeterminate]/indicator:block" />
    </CheckboxIndicator>
  </UiCheckbox>
))
Checkbox.displayName = 'Checkbox'

export { Checkbox }
