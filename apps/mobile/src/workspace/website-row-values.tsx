import type { ReactNode } from 'react'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { isPrivateBrowserProfile, type BrowserProfile } from '@dovo/protocol'
import type { WorkspaceRowValues } from './row-content'
import { browserTabSite, type BrowserTab } from '../browser/browser-state'

export function WebsiteProfileIcon({ emoji, color }: { emoji?: string; color: string }) {
  return emoji ? (
    <Text accessible={false} importantForAccessibility="no" style={{ fontSize: 12 }}>
      {emoji}
    </Text>
  ) : (
    <Icon name="web" size={12} color={color} />
  )
}

export function websiteRowValues(
  tab: BrowserTab,
  facts: {
    title: string
    status: string
    computer: string
    project?: string
    thread?: string
    profile?: Pick<BrowserProfile, 'name' | 'emoji'>
    icon?: ReactNode
    color: string
  },
): WorkspaceRowValues {
  const site = browserTabSite(tab)
  const color = facts.color
  const privateProfile = isPrivateBrowserProfile(tab.profileId)
  return {
    title: { text: facts.title, icon: tab.pinned && <Icon name="pin" size={12} color={color} /> },
    icon: { content: facts.icon ?? <Icon name="web" size={16} color={color} /> },
    status: { text: facts.status },
    site: site ? { text: site, icon: <Icon name="web" size={12} color={color} /> } : undefined,
    url: tab.url
      ? { text: tab.url, icon: <Icon name="external" size={12} color={color} /> }
      : undefined,
    project: { text: facts.project },
    profile: {
      text: privateProfile ? 'Private · temporary' : (facts.profile?.name ?? tab.profileId),
      icon: (
        <WebsiteProfileIcon emoji={privateProfile ? '🔒' : facts.profile?.emoji} color={color} />
      ),
    },
    computer: { text: facts.computer, icon: <Icon name="device" size={12} color={color} /> },
    thread: facts.thread
      ? { text: facts.thread, icon: <Icon name="tasks" size={12} color={color} /> }
      : undefined,
  }
}
