import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { releaseVariant } from './release-variant.mjs'
// pnpm's production deploy can prune development links in its source workspace.
// Stage manifests and compiled runtime packages so packaging never changes the working install.
export async function stageWorkspace(
  root,
  target,
  { platform = process.platform, arch = process.arch } = {},
) {
  const { version } = await releaseVariant(root)
  await mkdir(target)
  for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'patches'])
    await cp(join(root, name), join(target, name), { recursive: true })
  if (platform !== process.platform || arch !== process.arch) {
    const workspaceFile = join(target, 'pnpm-workspace.yaml')
    const workspaceYaml = await readFile(workspaceFile, 'utf8')
    if (/^supportedArchitectures\s*:/m.test(workspaceYaml))
      throw new Error('Staged pnpm-workspace.yaml already defines supportedArchitectures')
    await writeFile(
      workspaceFile,
      `${workspaceYaml.trimEnd()}\nsupportedArchitectures:\n  os:\n    - ${platform}\n  cpu:\n    - ${arch}\n`,
    )
  }
  await mkdir(join(target, 'scripts'))
  await cp(join(root, 'scripts/prepare-pty.mjs'), join(target, 'scripts/prepare-pty.mjs'))
  const runtimePackages = new Set([
    'apps/api',
    'packages/runtime',
    'packages/protocol',
    'packages/client-runtime',
    'packages/durable-connections',
    'packages/push',
  ])
  for (const category of ['apps', 'packages'])
    for (const entry of await readdir(join(root, category), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const relative = `${category}/${entry.name}`
      await mkdir(join(target, relative), { recursive: true })
      await cp(join(root, relative, 'package.json'), join(target, relative, 'package.json'))
      if (relative === 'apps/api') {
        const manifest = join(target, relative, 'package.json')
        await writeFile(
          manifest,
          JSON.stringify({ ...JSON.parse(await readFile(manifest, 'utf8')), version }, null, 2),
        )
      }
      if (runtimePackages.has(relative))
        await cp(join(root, relative, 'dist'), join(target, relative, 'dist'), {
          recursive: true,
          filter: (source) => !source.endsWith('.tsbuildinfo'),
        })
    }
}

// The renderer and Electron main/preload are bundled. Only these host dependencies
// are declared by the packaged app; deploying renderer workspaces wastes hundreds of packages.
export async function stageDesktopWorkspace(root, target, targetInfo) {
  await stageWorkspace(root, target, targetInfo)
  const file = join(target, 'apps/desktop/package.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  const dependencies = {
    ws: manifest.dependencies.ws,
    'electron-updater': manifest.dependencies['electron-updater'],
    ...(manifest.dependencies['@trycua/cua-driver']
      ? { '@trycua/cua-driver': manifest.dependencies['@trycua/cua-driver'] }
      : {}),
  }
  await writeFile(file, JSON.stringify({ ...manifest, dependencies }, null, 2))
  return dependencies
}
