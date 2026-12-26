'use client'

import * as React from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from './utils.js'

const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-pill)] border px-2 py-0.5 text-[length:var(--type-caption-meta-size)] leading-[var(--type-caption-meta-line)] font-medium transition-colors focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-action text-action-foreground',
        secondary: 'border-border-hairline bg-surface-l3 text-ink-secondary',
        outline: 'border-border-default bg-transparent text-ink-primary',
        destructive:
          'border-transparent bg-status-danger-solid text-[var(--status-danger-on-solid)]',
        info: 'border-status-info-border bg-status-info-soft text-status-info',
        success: 'border-status-success-border bg-status-success-soft text-status-success',
        warning: 'border-status-warning-border bg-status-warning-soft text-status-warning',
        danger: 'border-status-danger-border bg-status-danger-soft text-status-danger',
        done: 'border-status-done-border bg-status-done-soft text-status-done',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return renderElement('div', {
    'data-slot': 'badge',
    'data-variant': variant ?? 'default',
    className: cn(badgeVariants({ variant }), className),
    ...props,
  })
}

const statusDotColors = {
  neutral: 'bg-ink-tertiary',
  info: 'bg-status-info',
  success: 'bg-status-success',
  warning: 'bg-status-warning',
  danger: 'bg-status-danger',
  done: 'bg-status-done',
} as const

export interface StatusDotProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: keyof typeof statusDotColors
  pulse?: boolean
  size?: 'sm' | 'md'
}

function StatusDot({
  tone = 'neutral',
  pulse = false,
  size = 'md',
  className,
  ...props
}: StatusDotProps) {
  const dim = size === 'sm' ? 'size-1.5' : 'size-2'
  return (
    <span
      data-slot="status-dot"
      data-tone={tone}
      className={cn('relative inline-flex shrink-0 items-center justify-center', dim, className)}
      {...props}
    >
      {pulse && (
        <span
          aria-hidden="true"
          className={cn(
            'absolute inset-0 rounded-full opacity-55 motion-safe:animate-ping',
            statusDotColors[tone],
          )}
        />
      )}
      <span className={cn('relative rounded-full', dim, statusDotColors[tone])} />
    </span>
  )
}

export { Badge, StatusDot, badgeVariants }
