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
      className={`flex min-h-0 flex-col items-center justify-center px-5 text-center ${welcome ? 'mt-auto shrink-0 pt-4 pb-2' : 'flex-1 gap-1 py-4'}`}
    >
      <h2 className="startup-heading max-w-lg text-balance text-lg font-medium tracking-tight text-foreground/90">
        {heading}
      </h2>
      {children}
    </div>
  )
}
