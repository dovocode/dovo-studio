import type { ComponentPropsWithoutRef } from 'react'
import * as DropdownMenu from './dropdown-menu'
import { Check, ChevronRight } from 'lucide-react'
import { cn } from '../../lib/utils'

export const menuContentClassName =
  'studio-menu-surface z-[var(--z-popover)] max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] [--radius-outer:var(--radius-overlay)] [--pad-container:var(--space-1)] border border-border-default bg-[var(--surface-overlay-effective)] p-1 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]'

export const menuItemClassName =
  'relative flex cursor-default select-none items-center gap-2 rounded-[var(--radius-inner)] px-2.5 py-1.5 text-xs text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] focus:bg-control-hover focus:text-ink-primary data-[highlighted]:bg-control-hover data-[highlighted]:text-ink-primary data-[disabled]:pointer-events-none data-[disabled]:text-ink-disabled [&_svg]:size-3.5 [&_svg]:shrink-0'

export const menuSeparatorClassName = 'my-1 h-px bg-border-hairline'

export const menuLabelClassName =
  'px-2.5 py-1 text-[length:var(--type-caption-meta-size)] font-medium text-ink-secondary'

export function MenuContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Content
      data-surface="solid"
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(menuContentClassName, className)}
      {...props}
    />
  )
}

export function MenuItem({
  className,
  tone = 'default',
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Item> & {
  tone?: 'default' | 'destructive'
}) {
  return (
    <DropdownMenu.Item
      className={cn(
        menuItemClassName,
        tone === 'destructive' &&
          'text-status-danger focus:bg-status-danger-soft focus:text-status-danger data-[highlighted]:bg-status-danger-soft data-[highlighted]:text-status-danger',
        className,
      )}
      {...props}
    />
  )
}

export function MenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.CheckboxItem>) {
  return (
    <DropdownMenu.CheckboxItem
      checked={checked}
      className={cn(menuItemClassName, 'ps-7', className)}
      {...props}
    >
      <span className="pointer-events-none absolute start-2 flex size-3.5 items-center justify-center text-ink-accent">
        <DropdownMenu.ItemIndicator>
          <Check className="size-3.5" aria-hidden />
        </DropdownMenu.ItemIndicator>
      </span>
      {children}
    </DropdownMenu.CheckboxItem>
  )
}

export function MenuLabel({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Label>) {
  return <DropdownMenu.Label className={cn(menuLabelClassName, className)} {...props} />
}

export function MenuSeparator({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Separator>) {
  return <DropdownMenu.Separator className={cn(menuSeparatorClassName, className)} {...props} />
}

export function MenuSubTrigger({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.SubTrigger>) {
  return (
    <DropdownMenu.SubTrigger className={cn(menuItemClassName, className)} {...props}>
      {children}
      <ChevronRight className="ms-auto size-3.5 text-ink-secondary rtl:rotate-180" aria-hidden />
    </DropdownMenu.SubTrigger>
  )
}

export function MenuSubContent({
  className,
  collisionPadding = 8,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.SubContent>) {
  return (
    <DropdownMenu.SubContent
      data-surface="solid"
      collisionPadding={collisionPadding}
      className={cn(menuContentClassName, className)}
      {...props}
    />
  )
}
