import { BotAvatar } from '@dovo/studio-ui'
import { Star } from 'lucide-react'

export function BotTitle({
  name,
  avatar,
  pinned,
}: {
  name: string
  avatar?: string
  pinned?: boolean
}) {
  return (
    <span className="inline-flex max-w-full flex-col items-center align-middle">
      <span className="relative z-10 inline-flex" aria-hidden="true">
        <BotAvatar avatar={avatar} name={name} className="size-5 rounded-full [&>svg]:size-3" />
        {pinned && (
          <Star className="absolute -right-0.5 bottom-0 size-2.5 rounded-full bg-status-warning fill-current p-0.5 text-white" />
        )}
      </span>
      <span className="-mt-0.5 max-w-full truncate rounded-full border border-border-hairline bg-control-bg/80 px-2 text-xs font-semibold leading-5 group-hover/title:bg-control-hover">
        {name}
      </span>
    </span>
  )
}
