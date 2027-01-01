'use client'

import * as React from 'react'
import { popupContainer, renderAsChild, type AsChildProps } from '@dovo/web-ui/as-child'
import * as Primitive from '@ui-sdk/react/tooltip'

import { useNativeTooltipContainer } from '../../native-tooltip'

import { cn } from '../../lib/utils'

const DelayContext = React.createContext(700)

/** Sets how long the pointer rests on a trigger before the tooltips inside open. */
function TooltipProvider({
  delayDuration = 700,
  children,
}: {
  delayDuration?: number
  children: React.ReactNode
}) {
  return <DelayContext.Provider value={delayDuration}>{children}</DelayContext.Provider>
}

const OpenContext = React.createContext<{
  open: boolean
  close: () => void
  hoverable: boolean
}>({ open: false, close: () => {}, hoverable: true })

function Tooltip({
  open: controlled,
  defaultOpen,
  onOpenChange,
  delayDuration,
  disableHoverableContent = false,
  children,
}: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  delayDuration?: number
  disableHoverableContent?: boolean
  children: React.ReactNode
}) {
  const inherited = React.useContext(DelayContext)
  const [value, setValue] = React.useState(defaultOpen ?? false)
  const open = controlled ?? value
  const change = React.useCallback(
    (next: boolean) => {
      setValue(next)
      onOpenChange?.(next)
    },
    [onOpenChange],
  )
  const close = React.useCallback(() => change(false), [change])
  return (
    <OpenContext.Provider value={{ open, close, hoverable: !disableHoverableContent }}>
      <Primitive.Tooltip open={open} onOpenChange={change} delay={delayDuration ?? inherited}>
        {children}
      </Primitive.Tooltip>
    </OpenContext.Provider>
  )
}

function TooltipTrigger(
  props: Omit<React.ComponentProps<'button'>, 'value' | 'defaultValue' | 'onChange'> & AsChildProps,
) {
  return <Primitive.TooltipTrigger {...renderAsChild(props)} />
}

function TooltipContent({
  className,
  ...props
}: React.ComponentProps<'div'> & Omit<Primitive.TooltipContentProps, 'container'>) {
  const { open, close, hoverable } = React.useContext(OpenContext)
  const native = useNativeTooltipContainer(open, close)
  // The SDK names or describes the trigger from this element even before focus.
  const hidden = !open || (native.enabled && !native.container)
  return (
    <Primitive.TooltipContent
      container={native.container ?? popupContainer()}
      className={cn(
        'studio-tooltip studio-menu-surface z-[var(--z-tooltip)] overflow-hidden rounded-[var(--radius-pill)] border border-border-default bg-[var(--surface-overlay-effective)] px-3 py-1.5 text-xs text-ink-primary',
        className,
      )}
      {...props}
      hidden={hidden || props.hidden}
      style={hoverable ? props.style : { ...props.style, pointerEvents: 'none' }}
    />
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
