'use client'

import * as React from 'react'
import * as Primitive from '@ui-sdk/react/dialog'
import { X } from 'lucide-react'

import { popupContainer, renderAsChild, type AsChildProps } from './as-child.js'
import { cn } from './utils.js'

type PartProps<Part extends (props: never) => unknown> = Omit<
  Parameters<Part>[0],
  'className' | 'render' | 'children'
> & { className?: string; children?: React.ReactNode }

const Dialog = ({ container = popupContainer(), ...props }: Primitive.DialogProps) => (
  <Primitive.Dialog container={container} {...props} />
)

const DialogTrigger = (props: PartProps<typeof Primitive.DialogTrigger> & AsChildProps) => (
  <Primitive.DialogTrigger {...renderAsChild(props)} />
)

const DialogClose = (props: PartProps<typeof Primitive.DialogClose> & AsChildProps) => (
  <Primitive.DialogClose {...renderAsChild(props)} />
)

const DialogContent = ({
  className,
  children,
  ...props
}: PartProps<typeof Primitive.DialogContent>) => (
  <>
    <Primitive.DialogBackdrop className="dovo-dialog-overlay dovo-dialog-fade fixed inset-0 z-[var(--z-modal-backdrop)]" />
    <Primitive.DialogContent
      className={cn(
        'dovo-dialog-content dovo-dialog-fade fixed left-[50%] top-[calc((100dvh+var(--studio-window-top-inset,0px))/2)] grid w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-var(--studio-window-top-inset,0px)-2rem)] grid-cols-1 overflow-y-auto overscroll-contain translate-x-[-50%] translate-y-[-50%] gap-4 p-6 transition-none',
        className,
      )}
      {...props}
    >
      {children}
      <div className="dovo-dialog-close-anchor pointer-events-none z-10 h-0">
        <Primitive.DialogClose
          data-dialog-close
          className="pointer-events-auto absolute right-0 -top-1 flex size-[var(--control-h-md)] items-center justify-center rounded-[var(--radius-control)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:pointer-events-none max-sm:size-11"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </Primitive.DialogClose>
      </div>
    </Primitive.DialogContent>
  </>
)

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="dialog-header"
    className={cn('flex flex-col space-y-1.5 text-center sm:text-left', className)}
    {...props}
  />
)

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
    {...props}
  />
)

const DialogTitle = ({ className, ...props }: PartProps<typeof Primitive.DialogTitle>) => (
  <Primitive.DialogTitle
    className={cn(
      'pr-12 text-base font-semibold leading-snug tracking-tight text-ink-primary max-sm:pr-12',
      className,
    )}
    {...props}
  />
)

const DialogDescription = ({
  className,
  ...props
}: PartProps<typeof Primitive.DialogDescription> & AsChildProps) => (
  <Primitive.DialogDescription
    className={cn('text-sm text-ink-secondary', className)}
    {...renderAsChild(props)}
  />
)

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
