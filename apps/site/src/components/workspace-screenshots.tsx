import Image from 'next/image'

export type ScreenshotVariant = 'workbench' | 'review' | 'automations'

const screenshotConfig: Record<
  ScreenshotVariant,
  { source: string; description: string; caption: string; defaultLabel: string }
> = {
  workbench: {
    source: '/screenshots/workbench.png',
    description:
      'Dovo Studio workbench showing project threads, a coding agent conversation and the follow-up composer in the graphite and blue theme.',
    caption: 'The Dovo Studio workbench captured with a demo project.',
    defaultLabel: 'View full-size workbench screenshot',
  },
  review: {
    source: '/screenshots/review.png',
    description:
      'Dovo Studio pull request view showing changed files, a unified diff, check status and viewed-file tracking.',
    caption: 'Diff review, branch status and pull request checks inside Dovo Studio.',
    defaultLabel: 'View full-size code review screenshot',
  },
  automations: {
    source: '/screenshots/automations.png',
    description:
      'Dovo Studio automation canvas connecting a weekday schedule, an agent task and a human review step.',
    caption: 'Schedules, agent tasks and human review in the automation editor.',
    defaultLabel: 'View full-size automation editor screenshot',
  },
}

export function WorkspaceScreenshot({
  automation = false,
  variant,
  linkLabel,
}: {
  automation?: boolean
  variant?: ScreenshotVariant
  linkLabel?: string
}) {
  const resolvedVariant: ScreenshotVariant = variant ?? (automation ? 'automations' : 'workbench')
  const config = screenshotConfig[resolvedVariant]
  return (
    <figure className="product-screenshot">
      <a href={config.source} aria-label={linkLabel ?? config.defaultLabel}>
        <Image
          src={config.source}
          width={1500}
          height={980}
          sizes="(max-width: 1260px) 100vw, 1180px"
          alt={config.description}
          preload={resolvedVariant === 'workbench'}
        />
      </a>
      <figcaption>{config.caption}</figcaption>
    </figure>
  )
}
