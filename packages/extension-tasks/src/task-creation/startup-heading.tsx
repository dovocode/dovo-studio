import type { ComponentProps, ReactNode } from 'react'

/** Minimal shared heading and spacing for unified, thread, terminal and browser starters. */
export function StartupHeading({
  welcome = true,
  children,
  heading = 'What would you like to work on?',
  ...props
}: ComponentProps<'div'> & { welcome?: boolean; heading?: ReactNode }) {
  return (
    <div
      {...props}
      data-startup-heading={welcome ? '' : undefined}
      className={`flex min-h-0 flex-col items-center justify-center px-5 text-center ${welcome ? 'mt-auto shrink-0 pt-6 pb-3' : 'flex-1 gap-2 py-6'}`}
    >
      <h2
        className={
          welcome
            ? 'startup-heading max-w-lg text-balance text-xl font-medium tracking-tight text-foreground/90 sm:text-2xl'
            : 'startup-heading max-w-xl text-balance text-lg font-medium tracking-tight text-foreground/90 sm:text-xl'
        }
      >
        {heading}
      </h2>
      {children}
    </div>
  )
}
