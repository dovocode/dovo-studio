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
  let generation = 0
  let pending: ReturnType<typeof setTimeout> | undefined
  const checkWork = async () => {
    try {
      return await inspect()
    } catch {
      return ['Could not verify local work.']
    }
  }
  const defer = (attempt: number) => {
    pending = setTimeout(async () => {
      const work = await checkWork()
      if (attempt !== generation) return
      pending = undefined
      if (work.length) defer(attempt)
      else quit()
    }, 5000)
    pending.unref()
  }
  return async () => {
    const attempt = ++generation
    clearTimeout(pending)
    pending = undefined
    const work = await checkWork()
    if (attempt !== generation) return false
    if (!work.length) return true
    const answer = await ask(work)
    if (attempt !== generation) return false
    if (answer === 1) defer(attempt)
    return answer === 2
  }
}
