import type { ComponentProps } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cn } from './utils.js'
import { moduleVariants } from './module.js'

export function Card({
  className,
  asChild = false,
  variant = 'default',
  padding = 'default',
  ...props
}: ComponentProps<'section'> & {
  asChild?: boolean
  variant?: 'default' | 'interactive' | 'inset' | 'elevated' | 'ghost'
  padding?: 'none' | 'compact' | 'default'
}) {
  const Comp = asChild ? Slot : 'section'
  return (
    <Comp
      data-slot="card"
      data-variant={variant}
      className={cn('studio-glass-pane', moduleVariants({ variant, padding }), className)}
      {...props}
    />
  )
}
