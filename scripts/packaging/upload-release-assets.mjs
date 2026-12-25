import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Uploads release files to a GitHub release with bounded concurrency and retries.
 * Largest files start first so parallel uploads finish closer together.
 */
export async function uploadReleaseAssets(
  tag,
  directory,
  {
    concurrency = 4,
    attempts = 3,
    uploadFile = async (releaseTag, filePath) => {
      await execFileAsync('gh', ['release', 'upload', releaseTag, filePath, '--clobber'])
    },
  } = {},
) {
  if (!tag) throw new Error('Release tag is required')
  if (!Number.isInteger(concurrency) || concurrency < 1)
    throw new Error('Concurrency must be a positive integer')
  if (!Number.isInteger(attempts) || attempts < 1)
    throw new Error('Attempts must be a positive integer')

  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const filePath = join(directory, entry.name)
    const info = await stat(filePath)
    files.push({ name: entry.name, path: filePath, size: info.size })
  }
  if (!files.length) throw new Error(`No release files found in ${directory}`)

  files.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name))
  const queue = [...files]
  const uploaded = []
  let firstError = null

  const worker = async () => {
    while (!firstError) {
      const next = queue.shift()
      if (!next) return
      let lastError = null
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          await uploadFile(tag, next.path)
          uploaded.push(next.name)
          lastError = null
          break
        } catch (error) {
          lastError = error
          if (attempt < attempts) {
            await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
          }
        }
      }
      if (lastError) {
        firstError ??= lastError
        return
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, files.length) }, worker)
  await Promise.all(workers)
  if (firstError) throw firstError
  return uploaded
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tag, directory, concurrencyArg] = process.argv.slice(2)
  if (!tag || !directory) {
    throw new Error(
      'Usage: node scripts/packaging/upload-release-assets.mjs <tag> <directory> [concurrency]',
    )
  }
  const concurrency = concurrencyArg ? Number(concurrencyArg) : 4
  const uploaded = await uploadReleaseAssets(tag, directory, { concurrency })
  console.log(`Uploaded ${uploaded.length} release assets to ${tag} (concurrency ${concurrency}).`)
}
