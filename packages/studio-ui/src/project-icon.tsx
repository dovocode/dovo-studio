import { projectIcon, projectIconColor, projectIconInitials, type Repository } from '@dovo/protocol'
import { cn } from './lib/utils'

export function ProjectIcon({
  repository,
  className,
}: {
  repository?: Repository
  className?: string
}) {
  const icon = projectIcon(repository)
  const color = projectIconColor(repository)
  return (
    <span
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-[6px] text-glyph font-semibold uppercase tracking-[0.02em]',
        className,
      )}
      style={
        icon
          ? undefined
          : {
              backgroundColor: `color-mix(in oklch, ${color} 26%, transparent)`,
              color: 'var(--ink-primary)',
            }
      }
      aria-hidden="true"
    >
      {icon ? (
        <img src={icon} alt="" className="size-full object-contain" />
      ) : (
        projectIconInitials(repository)
      )}
    </span>
  )
}
