'use client'

import * as React from 'react'
import { Textarea as UiTextarea } from '@ui-sdk/react/textarea'

import { cn } from './utils.js'

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'>>(
  ({ className, value, defaultValue, onSubmit, ...props }, ref) => {
    return (
      <UiTextarea
        value={value?.toString()}
        defaultValue={defaultValue?.toString()}
        render={<textarea onSubmit={onSubmit} />}
        data-slot="textarea"
        className={cn(
          'flex w-full min-w-0 rounded-[var(--radius-control)] border border-border-interactive bg-surface-inset text-base text-ink-primary placeholder:text-ink-tertiary transition-[color,background-color,border-color,box-shadow] duration-[var(--motion-instant)] hover:border-border-strong focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus aria-invalid:border-status-danger-border disabled:cursor-not-allowed disabled:bg-control-disabled disabled:text-ink-disabled disabled:border-border-hairline md:text-[length:var(--type-label-control-size)]',
          className,
        )}
        ref={ref}
        {...props}
      />
    )
  },
)
Textarea.displayName = 'Textarea'

export { Textarea }
