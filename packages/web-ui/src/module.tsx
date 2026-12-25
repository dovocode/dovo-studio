import * as React from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { cva, type VariantProps } from 'class-variance-authority'

import { renderAsChild } from './as-child.js'
import { cn } from './utils.js'

const moduleVariants = cva(
  'dovo-module relative flex flex-col text-ink-primary transition-[background-color,border-color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-fast)]',
  {
    variants: {
      variant: {
        default: 'dovo-module-default',
        interactive: 'dovo-module-interactive cursor-pointer',
        inset: 'dovo-module-inset',
        elevated: 'dovo-module-elevated',
        ghost: 'dovo-module-ghost',
      },
      padding: {
        none: 'p-0 [--pad-container:0px]',
        compact: 'p-[var(--module-pad-compact)] [--pad-container:var(--module-pad-compact)]',
        default: 'p-[var(--module-pad)] [--pad-container:var(--module-pad)]',
      },
    },
    defaultVariants: {
      variant: 'default',
      padding: 'default',
    },
  },
)

export interface ModuleProps
  extends React.HTMLAttributes<HTMLElement>, VariantProps<typeof moduleVariants> {
  asChild?: boolean
}

const Module = React.forwardRef<HTMLElement, ModuleProps>(
  ({ className, variant, padding, ...props }, ref) => {
    const { render, ...element } = renderAsChild(props)
    return renderElement(
      'section',
      {
        ref,
        'data-slot': 'module',
        'data-variant': variant ?? 'default',
        className: cn(moduleVariants({ variant, padding }), className),
        ...element,
      },
      render,
    )
  },
)
Module.displayName = 'Module'

const ModuleHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="module-header"
      className={cn('flex items-start justify-between gap-[var(--gap-md)] min-w-0', className)}
      {...props}
    />
  ),
)
ModuleHeader.displayName = 'ModuleHeader'

const ModuleTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h3
      ref={ref}
      data-slot="module-title"
      className={cn(
        'text-[length:var(--type-title-section-size)] leading-[var(--type-title-section-line)] font-[var(--type-title-section-weight)] tracking-[var(--type-title-section-tracking)] text-ink-primary truncate',
        className,
      )}
      {...props}
    />
  ),
)
ModuleTitle.displayName = 'ModuleTitle'

const ModuleDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    data-slot="module-description"
    className={cn(
      'text-[length:var(--type-caption-meta-size)] leading-[var(--type-caption-meta-line)] text-ink-secondary',
      className,
    )}
    {...props}
  />
))
ModuleDescription.displayName = 'ModuleDescription'

const ModuleActions = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="module-actions"
      className={cn('flex shrink-0 items-center gap-[var(--gap-sm)]', className)}
      {...props}
    />
  ),
)
ModuleActions.displayName = 'ModuleActions'

const ModuleBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="module-body"
      className={cn('min-w-0 flex-1 flex flex-col gap-[var(--gap-md)]', className)}
      {...props}
    />
  ),
)
ModuleBody.displayName = 'ModuleBody'

const ModuleFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="module-footer"
      className={cn(
        'mt-[var(--gap-md)] flex items-center justify-end gap-[var(--gap-sm)] border-t border-border-hairline pt-[var(--gap-md)]',
        className,
      )}
      {...props}
    />
  ),
)
ModuleFooter.displayName = 'ModuleFooter'

export {
  Module,
  ModuleHeader,
  ModuleTitle,
  ModuleDescription,
  ModuleActions,
  ModuleBody,
  ModuleFooter,
  moduleVariants,
}
