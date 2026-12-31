'use client'

import * as React from 'react'
import * as Primitive from '@ui-sdk/react/dialog'
import { X } from 'lucide-react'

import { Dialog, DialogClose, DialogDescription, DialogTitle, DialogTrigger } from './dialog.js'
import { cn } from './utils.js'

const Drawer = Dialog
const DrawerTrigger = DialogTrigger
const DrawerClose = DialogClose

export type DrawerContentProps = React.ComponentProps<'div'> & {
  side?: 'left' | 'right' | 'bottom'
}

const sideClasses = {
  right:
    'inset-y-0 right-0 h-full w-[min(100vw-2rem,420px)] border-l rounded-l-[var(--radius-overlay)] data-[open]:slide-in-from-right data-[closed]:slide-out-to-right',
  left: 'inset-y-0 left-0 h-full w-[min(100vw-2rem,360px)] border-r rounded-r-[var(--radius-overlay)] data-[open]:slide-in-from-left data-[closed]:slide-out-to-left',
  bottom:
    'inset-x-0 bottom-0 max-h-[85dvh] w-full border-t rounded-t-[var(--radius-overlay)] data-[open]:slide-in-from-bottom data-[closed]:slide-out-to-bottom',
} as const

const DrawerContent = ({ className, children, side = 'right', ...props }: DrawerContentProps) => (
  <>
    <Primitive.DialogBackdrop className="dovo-dialog-overlay dovo-dialog-fade fixed inset-0 z-[var(--z-modal-backdrop)]" />
    <Primitive.DialogContent
      data-side={side}
      className={cn(
        'dovo-dialog-content fixed z-[var(--z-modal)] flex flex-col gap-[var(--gap-md)] overflow-hidden overscroll-contain border-border-default bg-[var(--surface-overlay-effective)] p-[var(--module-pad)] text-ink-primary shadow-[var(--skin-shadow-elevation-4)] transition-transform duration-[var(--motion-structural)] ease-[var(--ease-structural)]',
        sideClasses[side],
        className,
      )}
      {...props}
    >
      {children}
      <Primitive.DialogClose
        data-dialog-close
        className="absolute right-4 top-4 flex size-[var(--control-h-sm)] items-center justify-center rounded-[var(--radius-control)] text-ink-secondary hover:bg-control-hover hover:text-ink-primary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus"
      >
        <X className="size-4" />
        <span className="sr-only">Close</span>
      </Primitive.DialogClose>
    </Primitive.DialogContent>
  </>
)

const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="drawer-header" className={cn('flex flex-col gap-1 pr-8', className)} {...props} />
)

const DrawerTitle = DialogTitle
const DrawerDescription = DialogDescription

const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="drawer-footer"
    className={cn(
      'mt-auto flex items-center justify-end gap-2 border-t border-border-hairline pt-3',
      className,
    )}
    {...props}
  />
)

export {
  Drawer,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerFooter,
}
