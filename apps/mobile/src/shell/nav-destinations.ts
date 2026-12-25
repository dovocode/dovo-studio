/** The menu destinations people can reorder. All but Threads can also be hidden. */
export const navDestinations = [
  { id: 'tasks', label: 'Threads' },
  { id: 'bots', label: 'Bots' },
  { id: 'issues', label: 'Issues' },
  { id: 'artifacts', label: 'Artifacts' },
  { id: 'dashboards', label: 'Dashboards' },
] as const
export type NavDestinationId = (typeof navDestinations)[number]['id']
