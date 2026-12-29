import type { RuntimeIcon } from '@dovo/protocol'
import type { IconName } from '../../ui/controls/icon'

const icons = {
  desktop: 'device',
  laptop: 'laptop',
  server: 'server',
  cloud: 'cloud',
  cpu: 'cpu',
  terminal: 'terminal',
} satisfies Record<RuntimeIcon, IconName>

/** The icon a person chose for a computer. Every menu and list that names a computer uses it. */
export const runtimeIconName = (icon: RuntimeIcon = 'desktop'): IconName => icons[icon]
