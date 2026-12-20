import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, rename, mkdir, rm, stat } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'
import {
  catalogSkillSource,
  decodeResult,
  managedSkillSchema,
  type ManagedSkill,
} from '@dovo/protocol'
import { installCatalogSkill } from '../catalogs/skills.js'

/** Pinned public bundles are installed on the host that runs the thread, never at a foreign path. */
export class SharedSkillBundles {
  private pending = new Map<string, Promise<ManagedSkill>>()
  constructor(private root: string) {}
  async materialize(skills: readonly ManagedSkill[]) {
    return Promise.all(
      skills.map(async (skill) => {
        const source = !skill.sourcePath ? catalogSkillSource(skill) : undefined
        if (!source) return skill
        const key = createHash('sha256').update(JSON.stringify(source)).digest('hex')
        let pending = this.pending.get(key)
        if (!pending) {
          pending = this.install(source, key).catch((error) => {
            this.pending.delete(key)
            throw error
          })
          this.pending.set(key, pending)
          while (this.pending.size > 64) {
            const oldest = this.pending.keys().next().value
            if (oldest !== undefined) this.pending.delete(oldest)
          }
        }
        const installed = await pending
        return { ...skill, sourcePath: installed.sourcePath }
      }),
    )
  }
  async preflight(skills: readonly ManagedSkill[]): Promise<{
    ready: boolean
    items: Array<{
      name: string
      status: 'local' | 'cached' | 'needs-download' | 'missing-path' | 'error'
      detail: string
    }>
  }> {
    const items = await Promise.all(
      skills.map(async (skill) => {
        if (skill.sourcePath) {
          try {
            const info = await stat(skill.sourcePath)
            if (info.isFile()) {
              return {
                name: skill.name,
                status: 'local' as const,
                detail: 'Skill file is present on this computer.',
              }
            }
            return {
              name: skill.name,
              status: 'missing-path' as const,
              detail: 'Skill path exists but is not a file.',
            }
          } catch {
            return {
              name: skill.name,
              status: 'missing-path' as const,
              detail: 'Skill file is missing on this execution computer.',
            }
          }
        }
        const source = catalogSkillSource(skill)
        if (!source) {
          return {
            name: skill.name,
            status: 'local' as const,
            detail: 'Inline skill instructions require no remote bundle.',
          }
        }
        const key = createHash('sha256').update(JSON.stringify(source)).digest('hex')
        const index = join(this.root, `.shared-${key}.json`)
        try {
          const result = decodeResult(managedSkillSchema, JSON.parse(await readFile(index, 'utf8')))
          const saved = result.success ? result.data : undefined
          const path = saved?.sourcePath
          if (
            path &&
            saved &&
            JSON.stringify(catalogSkillSource(saved)) === JSON.stringify(source)
          ) {
            const local = relative(resolve(this.root), resolve(path))
            if (
              !isAbsolute(local) &&
              local !== '..' &&
              !local.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
              (await stat(path)).isFile()
            ) {
              return {
                name: skill.name,
                status: 'cached' as const,
                detail: 'Pinned shared bundle is cached offline on this computer.',
              }
            }
          }
          return {
            name: skill.name,
            status: 'needs-download' as const,
            detail: 'Pinned bundle is not cached yet and will download on next run.',
          }
        } catch (error) {
          const code = error instanceof Error && 'code' in error ? String(error.code) : undefined
          if (error instanceof SyntaxError || code === 'ENOENT' || code === 'ENOTDIR') {
            return {
              name: skill.name,
              status: 'needs-download' as const,
              detail: 'Pinned bundle is not cached yet and will download on next run.',
            }
          }
          return {
            name: skill.name,
            status: 'error' as const,
            detail: error instanceof Error ? error.message : String(error),
          }
        }
      }),
    )
    const ready = items.every((item) => item.status === 'local' || item.status === 'cached')
    return { ready, items }
  }

  private async install(
    source: { source: string; skill: string; revision: string; package?: boolean },
    key: string,
  ) {
    const index = join(this.root, `.shared-${key}.json`)
    try {
      const result = decodeResult(managedSkillSchema, JSON.parse(await readFile(index, 'utf8')))
      const saved = result.success ? result.data : undefined
      const path = saved?.sourcePath
      if (path && saved && JSON.stringify(catalogSkillSource(saved)) === JSON.stringify(source)) {
        const local = relative(resolve(this.root), resolve(path))
        if (
          !isAbsolute(local) &&
          local !== '..' &&
          !local.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
          (await stat(path)).isFile()
        )
          return saved
      }
    } catch (error) {
      // A missing/stale disposable index can be rebuilt; a filesystem failure must remain visible.
      if (
        !(error instanceof SyntaxError) &&
        (!(error instanceof Error) ||
          !('code' in error) ||
          !['ENOENT', 'ENOTDIR'].includes(String(error.code)))
      )
        throw error
    }
    const skill = await installCatalogSkill(source, this.root)
    await mkdir(this.root, { recursive: true })
    const staging = `${index}.${randomUUID()}.tmp`
    try {
      await writeFile(staging, JSON.stringify(skill), { mode: 0o600, flag: 'wx' })
      await rename(staging, index)
    } finally {
      await rm(staging, { force: true })
    }
    return skill
  }
}
