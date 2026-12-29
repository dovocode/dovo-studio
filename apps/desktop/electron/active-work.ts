import { nativeAgentWorking, type RuntimeSnapshot } from '@dovo/protocol'

export function activeWork(snapshot: RuntimeSnapshot) {
  return [
    ...snapshot.workspace.tasks
      .filter(
        (task) =>
          !task.replica && (task.status === 'running' || task.subagents?.some(nativeAgentWorking)),
      )
      .map((task) => task.title || task.id),
    ...snapshot.runs
      .filter((run) => run.status === 'running')
      .map(
        (run) =>
          snapshot.workspace.automations.find((job) => job.id === run.automationId)?.name ??
          run.automationId,
      ),
  ]
}

export function quitGuard(
  inspect: () => Promise<string[]>,
  ask: (names: string[]) => Promise<number>,
  quit: () => void,
) {
  let pending: ReturnType<typeof setTimeout> | undefined
  const defer = () => {
    pending = setTimeout(async () => {
      try {
        if ((await inspect()).length) {
          defer()
          return
        }
      } catch {
        defer()
        return
      }
      pending = undefined
      quit()
    }, 5000)
    pending.unref()
  }
  return async () => {
    clearTimeout(pending)
    pending = undefined
    const work = await inspect().catch(() => ['Could not verify local work.'])
    if (!work.length) return true
    const answer = await ask(work)
    if (answer === 1) defer()
    return answer === 2
  }
}
