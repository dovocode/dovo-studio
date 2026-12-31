import { Bot } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'

export function BrowserAgentIndicator() {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <span
          role="img"
          data-browser-agent-active
          aria-label="An agent is using this page"
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 text-micro font-medium text-primary"
        >
          <Bot aria-hidden className="size-3.5 motion-safe:animate-pulse" />
          <span className="@max-[900px]/browser:hidden">Agent</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="studio-icon-tooltip">An agent is using this page</TooltipContent>
    </Tooltip>
  )
}
