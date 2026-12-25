import type { ComponentProps } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { renderAsChild } from './as-child.js'
import { cn } from './utils.js'
import { moduleVariants } from './module.js'

export function Card({
  className,
  variant = 'default',
  padding = 'default',
  ...props
}: ComponentProps<'section'> & {
  asChild?: boolean
  variant?: 'default' | 'interactive' | 'inset' | 'elevated' | 'ghost'
  padding?: 'none' | 'compact' | 'default'
}) {
  const { render, ...element } = renderAsChild(props)
  return renderElement(
    'section',
    {
      'data-slot': 'card',
      'data-variant': variant,
      className: cn('studio-glass-pane', moduleVariants({ variant, padding }), className),
      ...element,
    },
    render,
  )
}
