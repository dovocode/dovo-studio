import { renderAsChild, type AsChildProps } from '@dovo/web-ui/as-child'
import { MenuContextTrigger, type MenuContextTriggerProps } from '@ui-sdk/react/menu'
import type { ComponentProps } from 'react'

export {
  CheckboxItem,
  Content,
  Group,
  Item,
  ItemIndicator,
  Label,
  RadioGroup,
  RadioItem,
  Root,
  Separator,
  Sub,
  SubContent,
  SubTrigger,
} from './dropdown-menu'

export function Trigger(props: ComponentProps<'div'> & MenuContextTriggerProps & AsChildProps) {
  return <MenuContextTrigger {...renderAsChild(props)} />
}
