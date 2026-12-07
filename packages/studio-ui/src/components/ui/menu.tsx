import type { ComponentPropsWithoutRef } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronRight } from 'lucide-react'
import { cn } from '../../lib/utils'

export const menuContentClassName =
  'z-50 min-w-44 overflow-hidden rounded-xl border border-border/80 bg-popover p-1 text-popover-foreground shadow-lg'

export const menuItemClassName =
  'relative flex cursor-default select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs outline-none transition-colors focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0'

export const menuSeparatorClassName = 'my-1 h-px bg-border/80'

export const menuLabelClassName = 'px-2.5 py-1 text-[0.6875rem] font-medium text-muted-foreground'

export function MenuContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        data-surface="solid"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(menuContentClassName, className)}
        {...props}
      />
    </DropdownMenu.Portal>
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
        tone === 'destructive' && 'text-destructive focus:bg-destructive/10 focus:text-destructive',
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
      className={cn(menuItemClassName, 'pl-7', className)}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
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
      <ChevronRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden />
    </DropdownMenu.SubTrigger>
  )
}

export function MenuSubContent({
  className,
  collisionPadding = 8,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.SubContent>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.SubContent
        data-surface="solid"
        collisionPadding={collisionPadding}
        className={cn(menuContentClassName, className)}
        {...props}
      />
    </DropdownMenu.Portal>
  )
}
