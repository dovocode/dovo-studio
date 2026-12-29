import type { RuntimeSnapshot, Task } from '@dovo/studio-core'

type Terminal = RuntimeSnapshot['terminals'][number]
export type RunningTerminal = { id: string; command: string }

/** Terminals whose program stops when their thread is archived. An idle shell loses nothing. */
export function runningThreadTerminals(
  terminals: readonly Terminal[],
  taskId: string,
): RunningTerminal[] {
  return terminals
    .filter(
      (terminal) =>
        terminal.taskId === taskId &&
        !terminal.exited &&
        !terminal.dormant &&
        terminal.foregroundProcess?.idle !== true,
    )
    .map((terminal) => ({
      id: terminal.id,
      command:
        terminal.foregroundProcess?.name ||
        terminal.customTitle ||
        terminal.terminalTitle ||
        terminal.title,
    }))
}

type ArchiveTarget = { task: Pick<Task, 'id' | 'title'>; terminals: readonly Terminal[] }

/** One line for each running program, named with its thread when several threads are archived. */
export function archiveTerminalWarning(targets: readonly ArchiveTarget[]) {
  const running = targets.flatMap(({ task, terminals }) =>
    runningThreadTerminals(terminals, task.id).map(({ command }) =>
      targets.length > 1 ? `${task.title}: ${command}` : command,
    ),
  )
  return running.length ? { count: running.length, details: running.join('\n') } : null
}
