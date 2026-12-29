import type { RuntimeIcon as RuntimeIconName } from '@dovo/protocol'
import { Icon } from '../controls/icon'
import type { ComponentProps } from 'react'
import { runtimeIconName } from '../../runtime/connection/runtime-icon-name'

export { runtimeIconName }
export function RuntimeIcon({
  icon,
  ...props
}: Omit<ComponentProps<typeof Icon>, 'name'> & { icon?: RuntimeIconName }) {
  return <Icon name={runtimeIconName(icon)} {...props} />
}
