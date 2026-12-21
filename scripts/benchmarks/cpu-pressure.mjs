import { Worker } from 'node:worker_threads'

/**
 * Configurable multi-core CPU pressure simulator for realistic loaded-machine perf runs.
 * Spawns lightweight worker threads running a bounded duty cycle (`busyMs` / `idleMs`)
 * and shuts them down cleanly on `stop()`.
 */
export function startCpuPressure({ workers = 1, dutyCycle = 0.5, periodMs = 20 } = {}) {
  const count = Math.max(0, Math.min(8, Math.floor(workers)))
  const clampedDuty = Math.max(0.05, Math.min(0.95, Number(dutyCycle) || 0.5))
  const busyMs = Math.max(1, Math.round(periodMs * clampedDuty))
  const idleMs = Math.max(1, periodMs - busyMs)

  const script = `
    const { parentPort, workerData } = require('node:worker_threads');
    let running = true;
    parentPort.on('message', (msg) => { if (msg === 'stop') running = false; });
    function tick() {
      if (!running) return;
      const end = performance.now() + workerData.busyMs;
      let acc = 0;
      while (performance.now() < end) acc = (acc + 1) | 0;
      setTimeout(tick, workerData.idleMs);
    }
    tick();
  `

  const handles = []
  for (let i = 0; i < count; i++) {
    const worker = new Worker(script, { eval: true, workerData: { busyMs, idleMs } })
    handles.push(worker)
  }

  return {
    workers: handles.length,
    async stop() {
      await Promise.all(
        handles.map(async (worker) => {
          worker.postMessage('stop')
          await worker.terminate()
        }),
      )
    },
  }
}
