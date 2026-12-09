// Adapted from Vercel AI Elements (MIT), prompt-input.tsx.
import { useAppPreferences } from '@dovo/studio-core'
import type { ComponentProps } from 'react'
import { CornerDownLeft, LoaderCircle } from 'lucide-react'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'
import { cn } from '../../lib/utils'
export function PromptInput({ className, ...props }: ComponentProps<'form'>) {
  return <form className={cn('w-full', className)} {...props} />
}
export function PromptInputTextarea({
  className,
  onKeyDown,
  ...props
}: ComponentProps<typeof Textarea>) {
  const { sendWith } = useAppPreferences()
  return (
    <Textarea
      className={cn(
        'resize-none rounded-none border-0 bg-transparent bg-none text-[0.8125rem] shadow-none [field-sizing:content] focus-visible:outline-none focus-visible:ring-0 disabled:border-0 disabled:bg-transparent',
        className,
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (
          event.defaultPrevented ||
          event.key !== 'Enter' ||
          event.shiftKey ||
          event.nativeEvent.isComposing ||
          event.keyCode === 229 ||
          // Settings → General → Send messages with ⌘/Ctrl+Enter: plain Enter adds a line.
          (sendWith === 'mod-enter' && !event.metaKey && !event.ctrlKey)
        )
          return
        event.preventDefault()
        const form = event.currentTarget.form
        if (!form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled)
          form?.requestSubmit()
      }}
      {...props}
    />
  )
}
export function PromptInputFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn(className)} {...props} />
}
export function PromptInputTools({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn(className)} {...props} />
}
export function PromptInputSubmit({
  busy,
  className,
  children,
  ...props
}: ComponentProps<typeof Button> & { busy?: boolean }) {
  return (
    <Button
      type="submit"
      size="icon"
      className={cn('size-7 shrink-0 rounded-lg', className)}
      {...props}
    >
      {children ??
        (busy ? (
          <LoaderCircle className="size-3.5 animate-spin" />
        ) : (
          <CornerDownLeft className="size-3.5" />
        ))}
    </Button>
  )
}
