'use client'

import { Button } from '@dovo/web-ui'
import Link from 'next/link'
import { useState } from 'react'
import { WorkspaceScreenshot, type ScreenshotVariant } from './workspace-screenshots'

const views: ReadonlyArray<{
  name: string
  label: string
  description: string
  points: readonly string[]
  variant: ScreenshotVariant
  linkLabel: string
}> = [
  {
    name: 'Agent workspace',
    label: 'One thread per task.',
    description:
      'Give each idea its own thread. Follow your agents as they work, answer questions and keep the conversation connected to your project.',
    points: [
      'Streamed agent conversations',
      'Questions and approvals in context',
      'Projects, threads and follow-ups',
    ],
    variant: 'workbench',
    linkLabel: 'View full-size agent workspace screenshot',
  },
  {
    name: 'Code & review',
    label: 'Stay in the loop. All the way to ship.',
    description:
      'Keep the code close to the conversation. Work with branches and worktrees, inspect changes and browse pull requests without scattering your context.',
    points: [
      'Branches and isolated worktrees',
      'Diffs and pull requests',
      'A real terminal on your host',
    ],
    variant: 'review',
    linkLabel: 'View full-size code review screenshot',
  },
  {
    name: 'Automations',
    label: 'Make your good workflows repeatable.',
    description:
      'Connect schedules, webhooks and agent tasks in a visual editor. Add human review where your workflow needs a decision.',
    points: ['Schedules and webhook triggers', 'Agent tasks and task runs', 'Human review steps'],
    variant: 'automations',
    linkLabel: 'View full-size automation tour screenshot',
  },
]

export function ProductTour() {
  const [selected, setSelected] = useState(0)
  const view = views[selected]
  return (
    <section className="product-tour" id="product" aria-label="Explore the product">
      <div className="tour-tabs" role="group" aria-label="Product features">
        {views.map((item, index) => (
          <Button
            size="touch"
            variant={selected === index ? 'secondary' : 'ghost'}
            type="button"
            key={item.name}
            aria-pressed={selected === index}
            aria-controls="tour-content"
            onClick={() => setSelected(index)}
          >
            <span aria-hidden="true">0{index + 1}</span> {item.name}
          </Button>
        ))}
      </div>
      <div className="tour-content" id="tour-content">
        <div className="tour-copy" aria-live="polite">
          <p className="eyebrow">INSIDE THE WORKSPACE</p>
          <h3>{view.label}</h3>
          <p>{view.description}</p>
          <ul>
            {view.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          <Link className="text-link" href="/docs/">
            Explore the docs
          </Link>
        </div>
        <WorkspaceScreenshot variant={view.variant} linkLabel={view.linkLabel} />
      </div>
    </section>
  )
}
