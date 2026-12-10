import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { access, appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isWindowsPe, targetNodeVersion, targetPlatform } from './target-platform.mjs'

async function sha256File(file) {
  const hash = createHash('sha256')
  hash.update(await readFile(file))
  return hash.digest('hex')
}

async function fetchWithRetry(url, attempts = 5) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
      if (response.ok && response.body) return response
      lastError = new Error(`HTTP ${response.status} fetching ${url}`)
    } catch (error) {
      lastError = error
    }
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, attempt * 3000))
  }
  throw lastError
}

export function expectedNodeArchiveSha256(shasumsText, archiveName) {
  for (const line of shasumsText.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
    if (match && match[2] === archiveName) return match[1].toLowerCase()
  }
  throw new Error(`SHASUMS256.txt does not list ${archiveName}`)
}

function extractZipEntry(archivePath, entryPath, outputPath) {
  try {
    const bytes = execFileSync('unzip', ['-p', archivePath, entryPath], {
      maxBuffer: 256 * 1024 * 1024,
    })
    return writeFile(outputPath, bytes)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    const bytes = execFileSync('bsdtar', ['-xOf', archivePath, entryPath], {
      maxBuffer: 256 * 1024 * 1024,
    })
    return writeFile(outputPath, bytes)
  }
}

/** Download, checksum-verify and extract the official Windows Node.js binary for cross-packaging. */
export async function prepareTargetNode(root, target = targetPlatform()) {
  if (!target.cross || target.platform !== 'win32') return process.execPath
  const version = await targetNodeVersion(root, target)
  const name = `node-v${version}-win-${target.arch}`
  const archiveName = `${name}.zip`
  const cacheDir = resolve(
    process.env.DOVO_TARGET_NODE_CACHE ||
      join(root, 'work/node-download', `v${version}-win-${target.arch}`),
  )
  await mkdir(cacheDir, { recursive: true })
  const archivePath = join(cacheDir, archiveName)
  const shasumsPath = join(cacheDir, 'SHASUMS256.txt')
  const nodePath = join(cacheDir, 'node.exe')

  const hasVerifiedArchive = async () => {
    try {
      await access(archivePath)
      await access(shasumsPath)
      const expected = expectedNodeArchiveSha256(await readFile(shasumsPath, 'utf8'), archiveName)
      return (await sha256File(archivePath)) === expected
    } catch {
      return false
    }
  }

  if (!(await hasVerifiedArchive())) {
    const baseUrl = `https://nodejs.org/dist/v${version}`
    const shasumsResponse = await fetchWithRetry(`${baseUrl}/SHASUMS256.txt`)
    const shasumsText = await shasumsResponse.text()
    const expected = expectedNodeArchiveSha256(shasumsText, archiveName)

    const partialArchive = `${archivePath}.tmp`
    await rm(partialArchive, { force: true })
    const archiveResponse = await fetchWithRetry(`${baseUrl}/${archiveName}`)
    await pipeline(Readable.fromWeb(archiveResponse.body), createWriteStream(partialArchive))
    const actual = await sha256File(partialArchive)
    if (actual !== expected) {
      await rm(partialArchive, { force: true })
      throw new Error(
        `Checksum mismatch for ${archiveName}: expected ${expected}, received ${actual}`,
      )
    }
    await rename(partialArchive, archivePath)
    await writeFile(shasumsPath, shasumsText)
  }

  const partialNode = `${nodePath}.tmp`
  await rm(partialNode, { force: true })
  await extractZipEntry(archivePath, `${name}/node.exe`, partialNode)
  if (!(await isWindowsPe(partialNode))) {
    await rm(partialNode, { force: true })
    throw new Error(`Extracted ${name}/node.exe is not a valid Windows PE executable`)
  }
  await rename(partialNode, nodePath)
  return nodePath
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const nodePath = await prepareTargetNode(root)
  if (process.env.GITHUB_ENV)
    await appendFile(process.env.GITHUB_ENV, `DOVO_TARGET_NODE=${nodePath}\n`)
  console.log(`Verified target Node binary: ${nodePath}`)
}
