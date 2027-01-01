import type {
  RuntimeOverview,
  StudioCommand,
  StudioNavigation,
  StudioView,
} from '@dovo/studio-core'

/** Builds scoped command-palette entries for PRs, issues, artifacts, automations, settings, and outbox (#10, #30). */
export function buildScopedPaletteCommands(input: {
  runtimes: readonly RuntimeOverview[]
  settingsViews: readonly StudioView[]
  navigate: (target: StudioNavigation) => void
  onOpenOutbox: () => void
}): StudioCommand[] {
  const out: StudioCommand[] = [
    {
      id: 'dovo.outbox.inspect',
      kind: 'command',
      title: 'Inspect offline outbox',
      subtitle: 'View, retry, or discard queued offline changes',
      category: 'Sync',
      aliases: ['outbox', 'offline', 'sync', 'queue', 'pending'],
      run: input.onOpenOutbox,
    },
    {
      id: 'dovo.nav.issues',
      kind: 'issue',
      title: 'Browse Issues',
      subtitle: 'Open code-host issues view',
      category: 'Issue',
      aliases: ['issue', 'issues', 'bug', 'ticket'],
      run: () => input.navigate({ viewId: 'issues' }),
    },
    {
      id: 'dovo.nav.artifacts',
      kind: 'artifact',
      title: 'Browse Artifacts Library',
      subtitle: 'Inspect saved documents, visuals, and reports',
      category: 'Artifact',
      aliases: ['artifact', 'artifacts', 'report', 'document'],
      run: () => input.navigate({ viewId: 'artifacts' }),
    },
    {
      id: 'dovo.nav.pulls',
      kind: 'pr',
      title: 'Browse Pull Requests',
      subtitle: 'Review open and merged pull requests across repositories',
      category: 'PR',
      aliases: ['pr', 'pull', 'pulls', 'review'],
      run: () => input.navigate({ viewId: 'pulls', pullTarget: null }),
    },
  ]

  for (const view of input.settingsViews) {
    out.push({
      id: `dovo.setting.${view.id}`,
      kind: 'setting',
      title: `Settings: ${view.title}`,
      subtitle: view.settingsSection,
      category: 'Settings',
      aliases: ['settings', 'setting', view.id, ...(view.settingsFields ?? [])],
      run: () => input.navigate({ viewId: view.id }),
    })
  }

  for (const entry of input.runtimes) {
    const snap = entry.snapshot
    if (!snap) continue
    const runtimeId = entry.profile.id
    const computerName = snap.runtimeHost || entry.profile.name

    for (const automation of snap.workspace.automations ?? []) {
      out.push({
        id: `dovo.auto.${runtimeId}.${automation.id}`,
        kind: 'automation',
        title: automation.name || automation.id,
        subtitle: [
          automation.enabled === false ? 'Paused' : `${automation.nodes.length} steps`,
          computerName,
        ]
          .filter(Boolean)
          .join(' · '),
        category: 'Automation',
        status: automation.enabled === false ? 'archived' : 'running',
        aliases: ['automation', 'auto', 'job', automation.id, computerName].filter(Boolean),
        run: () =>
          input.navigate({
            viewId: 'jobs',
            automationTarget: { runtimeId, automationId: automation.id },
          }),
      })
    }

    for (const task of snap.workspace.tasks ?? []) {
      if (task.archived || task.archivedAt) continue
      const workItem = task.workItem
      if (workItem && workItem.kind === 'issue') {
        out.push({
          id: `dovo.work-issue.${runtimeId}.${task.id}.${workItem.id}`,
          kind: 'issue',
          title: `${workItem.id} ${workItem.title || task.title}`,
          subtitle: [workItem.provider, computerName].filter(Boolean).join(' · '),
          category: 'Issue',
          aliases: ['issue', workItem.id, workItem.provider, task.title, computerName].filter(
            Boolean,
          ),
          run: () => input.navigate({ viewId: 'tasks', entityId: task.id }),
        })
      }
    }
  }

  return out
}
