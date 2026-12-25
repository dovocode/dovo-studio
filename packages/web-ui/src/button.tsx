'use client'

import * as React from 'react'
import { Button as UiButton } from '@ui-sdk/react/button'
import { renderElement } from '@ui-sdk/react/primitive'
import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2 } from 'lucide-react'

import { renderAsChild } from './as-child.js'
import { cn } from './utils.js'

const buttonVariants = cva(
  "group/button inline-flex shrink-0 select-none items-center whitespace-nowrap pointer-coarse:min-h-[var(--touch-target)] pointer-coarse:min-w-[var(--touch-target)] motion-reduce:transition-none focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus aria-invalid:border-status-danger-border aria-invalid:ring-[3px] aria-invalid:ring-status-danger-soft disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg:not([class*='size-']):where([width='24'],:not([width]))]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: '',
        destructive: '',
        outline: '',
        secondary: '',
        subtle: '',
        ghost: '',
        link: '',
      },
      size: {
        xs: '',
        sm: '',
        default: '',
        md: '',
        lg: '',
        xl: '',
        touch: '',
        'icon-xs': '',
        'icon-sm': '',
        icon: '',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
  loading?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, asChild = false, loading = false, disabled, children, ...props },
    ref,
  ) => {
    const attributes = {
      'data-variant': variant ?? 'default',
      'data-size': size ?? 'default',
      'data-loading': loading ? 'true' : undefined,
      className: cn(buttonVariants({ variant, size, className })),
      ref,
      ...props,
      'aria-busy': loading || props['aria-busy'],
      // A popup trigger or tooltip that renders this button brings its own slot name.
      'data-slot': 'button',
    }
    if (asChild) {
      const { render, ...element } = renderAsChild({ ...attributes, asChild, children })
      return renderElement('button', element, render)
    }
    return (
      <UiButton
        {...attributes}
        onClick={(event) => {
          props.onClick?.(event as React.MouseEvent<HTMLButtonElement>)
        }}
        type={props.type ?? 'submit'}
        disabled={Boolean(disabled || loading)}
      >
        {loading ? (
          <>
            <span className="invisible inline-flex items-center gap-2">{children}</span>
            <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <Loader2 className="size-4 animate-spin" />
            </span>
          </>
        ) : (
          children
        )}
      </UiButton>
    )
  },
)
Button.displayName = 'Button'

export interface ButtonGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: 'horizontal' | 'vertical'
}

const ButtonGroup = React.forwardRef<HTMLDivElement, ButtonGroupProps>(
  ({ className, orientation = 'horizontal', ...props }, ref) => (
    <div
      ref={ref}
      role="group"
      data-slot="button-group"
      data-orientation={orientation}
      className={cn(
        'inline-flex items-stretch',
        orientation === 'horizontal'
          ? '[&>[data-slot=button]]:rounded-none [&>[data-slot=button]:first-child]:rounded-l-[var(--radius-control)] [&>[data-slot=button]:last-child]:rounded-r-[var(--radius-control)] [&>[data-slot=button]:not(:first-child)]:-ml-px [&>[data-slot=button]:focus-visible]:z-10'
          : 'flex-col [&>[data-slot=button]]:rounded-none [&>[data-slot=button]:first-child]:rounded-t-[var(--radius-control)] [&>[data-slot=button]:last-child]:rounded-b-[var(--radius-control)] [&>[data-slot=button]:not(:first-child)]:-mt-px [&>[data-slot=button]:focus-visible]:z-10',
        className,
      )}
      {...props}
    />
  ),
)
ButtonGroup.displayName = 'ButtonGroup'

export { Button, ButtonGroup, buttonVariants }
