import * as React from 'react'
import { Switch as UiSwitch, SwitchThumb } from '@ui-sdk/react/switch'
import { cn } from '../../lib/utils'

const Switch = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentPropsWithoutRef<typeof UiSwitch>, 'className' | 'render'> & {
    className?: string
  }
>(({ className, ...props }, ref) => (
  <UiSwitch
    data-slot="switch"
    render={(props, state) => (
      <button {...props} data-state={state.checked ? 'checked' : 'unchecked'} />
    )}
    ref={ref}
    className={cn(
      'peer inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-[background-color,border-color] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed',
      className,
    )}
    {...props}
  >
    <span data-slot="switch-track" className="inline-flex shrink-0 items-center rounded-full">
      <SwitchThumb
        data-slot="switch-thumb"
        render={(props, state) => (
          <span {...props} data-state={state.checked ? 'checked' : 'unchecked'} />
        )}
        className="pointer-events-none block size-4 rounded-full transition-transform duration-[var(--motion-instant)] ease-[var(--ease-tactile)] data-[state=checked]:translate-x-4 rtl:data-[state=checked]:-translate-x-4 data-[state=unchecked]:translate-x-0"
      />
    </span>
  </UiSwitch>
))
Switch.displayName = 'Switch'

export { Switch }
