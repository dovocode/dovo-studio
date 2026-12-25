import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { validateShard } from './design-system-shards.mjs'

/**
 * Split one shard into finer shards that together own exactly the same cases. Round-robin
 * assignment gives shard s of n the cases where index % n === s, which are the cases of shards
 * s, s + n, s + 2n, ... of n * lanes.
 */
export function laneShards({ shard, count }, lanes) {
  validateShard({ shard, count })
  if (!Number.isSafeInteger(lanes) || lanes < 1)
    throw new Error('Lane count must be a positive integer')
  return Array.from({ length: lanes }, (_, lane) => ({
    shard: shard + lane * count,
    count: count * lanes,
  }))
}

function runLane({ shard, count }) {
  return new Promise((resolve) => {
    const check = fileURLToPath(new URL('../check-design-system-browser.mjs', import.meta.url))
    const child = spawn(process.execPath, [check, String(shard), String(count)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const output = []
    child.stdout.on('data', (chunk) => output.push(chunk))
    child.stderr.on('data', (chunk) => output.push(chunk))
    const finish = (code) => {
      process.stdout.write(Buffer.concat(output))
      resolve(code)
    }
    child.once('error', (error) => {
      console.error(error.message)
      finish(1)
    })
    child.once('close', (code) => finish(code ?? 1))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [shard, count, lanes] = process.argv.slice(2).map(Number)
  const codes = await Promise.all(laneShards({ shard, count }, lanes).map(runLane))
  process.exitCode = codes.find((code) => code !== 0) ?? 0
}
