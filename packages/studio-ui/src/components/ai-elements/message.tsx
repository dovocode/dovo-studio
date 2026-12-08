// Adapted from Vercel AI Elements (MIT), packages/elements/src/message.tsx.
import { lazy, memo, Suspense, type HTMLAttributes } from 'react'
import { cn } from '../../lib/utils'
import { IconButton } from '../icon-button'
import type { MessageResponseProps } from './message-response-impl'

const LazyMessageResponse = lazy(() => import('./message-response-impl'))

export { Message, MessageContent } from '@dovo/web-ui/message'

export const MessageResponse = memo(function MessageResponse(props: MessageResponseProps) {
  return (
    <Suspense
      fallback={
        <div
          className={cn(
            'studio-markdown min-w-0 max-w-full whitespace-pre-wrap break-words',
            props.preserveLineBreaks && 'whitespace-pre-wrap',
          )}
        >
          {props.children}
        </div>
      }
    >
      <LazyMessageResponse {...props} />
    </Suspense>
  )
})

export function MessageActions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('flex items-center gap-1 group-[.is-user]:ml-auto', className)} {...props} />
  )
}
export const MessageAction = IconButton
