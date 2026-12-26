import { popupContainer, renderAsChild, type AsChildProps } from '@dovo/web-ui/as-child'
import * as Primitive from '@ui-sdk/react/menu'
import { useId, type ComponentProps } from 'react'

type Element = Omit<ComponentProps<'div'>, 'onSelect' | 'onChange' | 'defaultValue'>

export function Root({ container = popupContainer(), ...props }: Primitive.MenuProps) {
  return <Primitive.Menu container={container} {...props} />
}

export function Trigger(
  props: Omit<ComponentProps<'button'>, 'value' | 'defaultValue' | 'onChange'> &
    Primitive.MenuTriggerProps &
    AsChildProps,
) {
  return <Primitive.MenuTrigger {...renderAsChild(props)} />
}

export function Content({
  align = 'center',
  sideOffset = 0,
  ...props
}: Element & Primitive.MenuContentProps) {
  return <Primitive.MenuContent align={align} sideOffset={sideOffset} {...props} />
}

export type ItemProps = Element &
  AsChildProps &
  Pick<Primitive.MenuItemProps, 'disabled' | 'label' | 'closeOnSelect'> & {
    /** Prevent the default to keep the menu open. */
    onSelect?: (event: Event) => void
  }

export function Item({ onSelect, ...props }: ItemProps) {
  return (
    <Primitive.MenuItem
      {...renderAsChild(props)}
      // The SDK keeps a menu open while a returned promise runs. Our actions report on their own.
      onSelect={(event) => {
        onSelect?.(event)
      }}
    />
  )
}

export function CheckboxItem({
  value,
  closeOnSelect = true,
  ...props
}: Element & Omit<Primitive.MenuCheckboxItemProps, 'value'> & { value?: string }) {
  const id = useId()
  return <Primitive.MenuCheckboxItem value={value ?? id} closeOnSelect={closeOnSelect} {...props} />
}

export function RadioGroup(props: Element & Primitive.MenuRadioGroupProps) {
  return <Primitive.MenuRadioGroup {...props} />
}

export function RadioItem({
  closeOnSelect = true,
  ...props
}: Element & Primitive.MenuRadioItemProps) {
  return <Primitive.MenuRadioItem closeOnSelect={closeOnSelect} {...props} />
}

export function ItemIndicator(
  props: ComponentProps<'span'> & Pick<Primitive.MenuItemIndicatorProps, 'keepMounted'>,
) {
  return <Primitive.MenuItemIndicator {...props} />
}

/** A heading that names no group. */
export function Label(props: ComponentProps<'div'>) {
  return <div {...props} />
}

export function Group(props: ComponentProps<'div'>) {
  return <Primitive.MenuGroup {...props} />
}

export function Separator(props: ComponentProps<'div'>) {
  return <Primitive.MenuSeparator {...props} />
}

export const Sub = Primitive.MenuSub

export function SubTrigger(props: Element & Primitive.MenuSubTriggerProps) {
  return <Primitive.MenuSubTrigger {...props} />
}

export function SubContent({ sideOffset = 0, ...props }: Element & Primitive.MenuContentProps) {
  return <Primitive.MenuSubContent sideOffset={sideOffset} {...props} />
}
