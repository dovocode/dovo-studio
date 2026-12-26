import { availableParallelism, loadavg } from 'node:os'

/**
 * Processor cores that other work leaves free. A quarter always counts as free, so a busy computer
 * slows a check down but never stops it. Windows reports no load average, which counts as idle.
 */
export function freeCores(cores = availableParallelism(), load = loadavg()[0]) {
  return Math.max(Math.ceil(cores / 4), Math.floor(cores - load))
}
