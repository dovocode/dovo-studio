import { build } from 'esbuild'
import { readdir } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { dirname, join } from 'node:path'

/** Check emitted imports against the staged app, without workspace dependency links. */
export async function verifyDesktopImports(application) {
  const directory = join(application, 'dist-electron')
  for (const file of await readdir(directory, { recursive: true })) {
    if (!/\.[cm]?js$/.test(file)) continue
    const entry = join(directory, file)
    const missing = []
    await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'esm',
      write: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'verify-desktop-imports',
          setup(pluginBuild) {
            pluginBuild.onResolve({ filter: /.*/ }, async (args) => {
              if (args.kind === 'entry-point' || args.pluginData?.verified) return null
              if (args.path === 'electron' || isBuiltin(args.path)) return { external: true }
              const resolved = await pluginBuild.resolve(args.path, {
                kind: args.kind,
                resolveDir: args.resolveDir || dirname(entry),
                pluginData: { verified: true },
              })
              if (resolved.errors.length > 0 || !resolved.path)
                missing.push({ path: args.path, error: resolved.errors[0]?.text })
              return { external: true }
            })
          },
        },
      ],
    })
    if (missing.length > 0) {
      const [first] = missing
      throw new Error(
        `Packaged desktop import is missing: ${first.path} (${file})${first.error ? `: ${first.error}` : ''}`,
      )
    }
  }
}
