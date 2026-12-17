import { nativeEffect, mobileWorkflow } from '../runtime/state/native-effect'
import { Effect } from 'effect'
import { ExtensionHost, runClientEffect } from '@dovo/client-runtime'
import type { ComponentType } from 'react'
type NativeContribution = {
  id: string
  title: string
  hidden?: boolean
  load: () => Promise<{
    default: ComponentType
  }>
}
const contributions: NativeContribution[] = [
  { id: 'bots', title: 'Bots', load: () => import('../screens/bots') },
  { id: 'dashboards', title: 'Dashboards', load: () => import('../screens/dashboards') },
  { id: 'terminal', title: 'Terminals', load: () => import('../screens/terminals') },
  {
    id: 'browser',
    title: 'Browser',
    load: () => import('../screens/browser'),
  },
  {
    id: 'tasks',
    title: 'Threads',
    load: () => import('../screens/workbench-tasks'),
  },
  {
    id: 'issues',
    title: 'Issues',
    load: () => import('../screens/issues'),
  },
  {
    id: 'scm',
    title: 'Projects',
    hidden: true,
    load: () => import('../screens/repositories'),
  },
  {
    id: 'pulls',
    title: 'PRs',
    load: () => import('../screens/pulls'),
  },
  {
    id: 'artifacts',
    title: 'Artifacts',
    load: () => import('../screens/artifacts'),
  },
  {
    id: 'briefs',
    title: 'Briefs',
    hidden: true,
    load: () => import('../screens/briefs'),
  },
  {
    id: 'settings',
    title: 'Settings',
    load: () => import('../screens/settings'),
  },
]
export function createMobileExtensions() {
  const host = new ExtensionHost(),
    views = new Map<string, ComponentType>()
  for (const contribution of contributions)
    host.register({
      manifest: {
        id: `dovo.mobile.${contribution.id}`,
        name: contribution.title,
        version: '0.1.0',
        activationEvents: [`onCommand:mobile.${contribution.id}`],
      },
      activate: (context) => {
        return mobileWorkflow(function* () {
          views.set(contribution.id, (yield* nativeEffect(() => contribution.load())).default)
          context.subscriptions.push({
            dispose: () => {
              views.delete(contribution.id)
            },
          })
        })
      },
    })
  return {
    host,
    peek: (id: string) => views.get(id),
    view(id: string) {
      return runClientEffect(
        mobileWorkflow(function* () {
          yield* host.activateEffect(`dovo.mobile.${id}`)
          const view = views.get(id)
          if (!view)
            return yield* Effect.fail(new Error('Mobile extension did not register its view'))
          return view
        }),
      )
    },
  }
}
