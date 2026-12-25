import { popupContainer, renderAsChild, type AsChildProps } from '@dovo/web-ui/as-child'
import * as Primitive from '@ui-sdk/react/popover'
import type { ComponentProps } from 'react'

export function Root({ container = popupContainer(), ...props }: Primitive.PopoverProps) {
  return <Primitive.Popover container={container} {...props} />
}

export function Trigger(
  props: Omit<ComponentProps<'button'>, 'value' | 'defaultValue' | 'onChange'> &
    Primitive.PopoverTriggerProps &
    AsChildProps,
) {
  return <Primitive.PopoverTrigger {...renderAsChild(props)} />
}

export function Content({
  align = 'center',
  sideOffset = 0,
  ...props
}: ComponentProps<'div'> & Primitive.PopoverContentProps) {
  return <Primitive.PopoverContent align={align} sideOffset={sideOffset} {...props} />
}

export function Close(props: ComponentProps<'button'> & AsChildProps) {
  return <Primitive.PopoverClose {...renderAsChild(props)} />
}
