import { access, open, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

const supportedPlatforms = new Set(['darwin', 'linux', 'win32'])
const supportedArchitectures = new Set(['arm64', 'x64'])

export function targetPlatform(
  env = process.env,
  host = { platform: process.platform, arch: process.arch },
) {
  const platform = env.DOVO_TARGET_PLATFORM?.trim() || host.platform
  const arch = env.DOVO_TARGET_ARCH?.trim() || host.arch
  if (!supportedPlatforms.has(platform) || !supportedArchitectures.has(arch))
    throw new Error(`Unsupported target platform/architecture: ${platform}-${arch}`)
  const cross = platform !== host.platform || arch !== host.arch
  if (cross && !(host.platform === 'linux' && platform === 'win32'))
    throw new Error(
      `Unsupported cross-target packaging from ${host.platform}-${host.arch} to ${platform}-${arch}. Only Linux to Windows is supported.`,
    )
  return { platform, arch, cross, hostPlatform: host.platform, hostArch: host.arch }
}

export async function isWindowsPe(file) {
  const handle = await open(file, 'r')
  try {
    const header = Buffer.alloc(64)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (bytesRead !== 64 || header.readUInt16LE(0) !== 0x5a4d) return false
    const signature = Buffer.alloc(4)
    const offset = header.readUInt32LE(0x3c)
    const pe = await handle.read(signature, 0, signature.length, offset)
    return pe.bytesRead === 4 && signature.equals(Buffer.from([0x50, 0x45, 0, 0]))
  } finally {
    await handle.close()
  }
}

export async function targetNodeVersion(root, target = targetPlatform()) {
  if (!target.cross) return process.versions.node
  const version = (await readFile(join(root, '.node-version'), 'utf8')).trim()
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Invalid .node-version: ${version}`)
  return version
}

export async function targetNodePath(target = targetPlatform(), env = process.env) {
  if (!target.cross) return process.execPath
  const nodePath = env.DOVO_TARGET_NODE?.trim()
  if (!nodePath || !isAbsolute(nodePath))
    throw new Error(
      'Cross-target Windows packaging requires DOVO_TARGET_NODE (absolute node.exe path)',
    )
  await access(nodePath)
  if (target.platform === 'win32' && !(await isWindowsPe(nodePath)))
    throw new Error(`DOVO_TARGET_NODE is not a Windows PE executable: ${nodePath}`)
  return nodePath
}
