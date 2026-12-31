import {
  BookOpen,
  Bot,
  Brain,
  FileCode2,
  Files,
  FolderSymlink,
  GitPullRequest,
  Globe,
  MessagesSquare,
  Monitor,
  PanelBottom,
  Plug,
  ScrollText,
  Shapes,
  Smartphone,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import type { TaskSurface } from './task-header'

export const toolGroupLabels = {
  bot: 'Bot',
  workspace: 'Workspace',
  review: 'Review & checks',
  previews: 'Previews',
} as const
export type ToolGroupId = keyof typeof toolGroupLabels

export type ToolId = Exclude<TaskSurface, 'chat'>
type ToolDefinition = {
  /** The name of the pane tab. */
  label: string
  /** The name in the thread tools menu, when it differs from the tab. */
  menuLabel?: string
  group: ToolGroupId
  Icon: LucideIcon
}

/** Every tool, in menu order. The tools menu, the pane tabs and the add menus read this list. */
export const toolCatalogue = {
  'bot-settings': { label: 'Bot settings', menuLabel: 'Settings', group: 'bot', Icon: Bot },
  'bot-mcp': { label: 'MCP servers', group: 'bot', Icon: Plug },
  'bot-skills': { label: 'Skills', group: 'bot', Icon: BookOpen },
  'bot-memory': { label: 'Memory', group: 'bot', Icon: Brain },
  'bot-routines': { label: 'Routines', group: 'bot', Icon: Workflow },
  files: { label: 'Files', group: 'workspace', Icon: Files },
  brief: { label: 'Brief', group: 'workspace', Icon: ScrollText },
  projects: { label: 'Linked projects', group: 'workspace', Icon: FolderSymlink },
  artifacts: { label: 'Artifacts', group: 'workspace', Icon: Shapes },
  agents: { label: 'Agents', group: 'workspace', Icon: Bot },
  'side-chats': { label: 'Side chats', group: 'workspace', Icon: MessagesSquare },
  changes: { label: 'Changes', menuLabel: 'Diff', group: 'review', Icon: FileCode2 },
  'linked-pulls': { label: 'Linked PRs', group: 'review', Icon: GitPullRequest },
  'pull-preview': { label: 'Pull request', group: 'review', Icon: GitPullRequest },
  terminal: { label: 'Terminal', group: 'previews', Icon: PanelBottom },
  browser: { label: 'Browser', menuLabel: 'Browsers', group: 'previews', Icon: Globe },
  desktop: { label: 'Desktop', group: 'previews', Icon: Monitor },
  devices: { label: 'Devices', group: 'previews', Icon: Smartphone },
} as const satisfies Record<ToolId, ToolDefinition>

export function isToolId(value: unknown): value is ToolId {
  return typeof value === 'string' && Object.hasOwn(toolCatalogue, value)
}

export function toolMenuLabel(id: ToolId): string {
  const tool: ToolDefinition = toolCatalogue[id]
  return tool.menuLabel ?? tool.label
}

type ToolAvailability = {
  bot: boolean
  hasDiff: boolean
  hasLinkedPulls: boolean
  hasArtifacts: boolean
  hasAgents: boolean
  briefsSupported: boolean
  sessionDesktopsSupported?: boolean
}

/** The tools that a thread can open. A pull request preview opens only from a pull request. */
export function threadTools({
  bot,
  hasDiff,
  hasLinkedPulls,
  hasArtifacts,
  hasAgents,
  briefsSupported,
  sessionDesktopsSupported = false,
}: ToolAvailability): ToolId[] {
  const available: Record<ToolId, boolean> = {
    'bot-settings': bot,
    'bot-mcp': bot,
    'bot-skills': bot,
    'bot-memory': bot,
    'bot-routines': bot,
    files: true,
    brief: briefsSupported && !bot,
    projects: !bot,
    artifacts: hasArtifacts,
    agents: hasAgents,
    'side-chats': true,
    changes: hasDiff,
    'linked-pulls': hasLinkedPulls,
    'pull-preview': false,
    terminal: true,
    browser: true,
    desktop: sessionDesktopsSupported && !bot,
    devices: true,
  }
  return Object.keys(toolCatalogue)
    .filter(isToolId)
    .filter((id) => available[id])
}

export function RightPaneTabIcon({
  tab,
  size = 13,
  strokeWidth = 1.8,
}: {
  tab: ToolId
  size?: number
  strokeWidth?: number
}) {
  const { Icon } = toolCatalogue[tab]
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" className="shrink-0" />
}
