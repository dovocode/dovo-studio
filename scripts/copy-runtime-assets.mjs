import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { cp, mkdir } from 'node:fs/promises'
await mkdir(new URL('../packages/runtime/dist/mcp-apps/', import.meta.url), { recursive: true })
await cp(
  new URL('../packages/runtime/src/mcp-apps/a2ui-renderer.json', import.meta.url),
  new URL('../packages/runtime/dist/mcp-apps/a2ui-renderer.json', import.meta.url),
)
await mkdir(new URL('../packages/runtime/dist/artifacts/dovo-ui/', import.meta.url), {
  recursive: true,
})
await cp(
  new URL('../packages/runtime/src/artifacts/dovo-ui/', import.meta.url),
  new URL('../packages/runtime/dist/artifacts/dovo-ui/', import.meta.url),
  { recursive: true },
)
const directory = new URL('../packages/runtime/dist/previews/ios-device/', import.meta.url)
await mkdir(directory, { recursive: true })
for (const name of ['Cargo.toml', 'Cargo.lock', 'src', 'LICENSE-idevice'])
  await cp(
    new URL(`../packages/runtime/native/ios-device/${name}`, import.meta.url),
    new URL(name, directory),
    { recursive: true },
  )

// Container sandboxes: the image definition, and the agent-tools MCP server as one Node file
// that runs inside the container without Dovo's node_modules.
await cp(
  new URL('../packages/runtime/sandbox/', import.meta.url),
  new URL('../packages/runtime/dist/sandbox-image/', import.meta.url),
  { recursive: true },
)
await cp(
  new URL('../packages/runtime/bot-desktop/', import.meta.url),
  new URL('../packages/runtime/dist/bot-desktop/', import.meta.url),
  { recursive: true },
)

// Bundle the official Cua Driver skill pack with the runtime for offline, version-locked turns.
await cp(
  new URL('../packages/runtime/cua-skill/', import.meta.url),
  new URL('../packages/runtime/dist/cua-skill/', import.meta.url),
  { recursive: true },
)
const { build: bundle } = await import('esbuild')
await bundle({
  entryPoints: [
    fileURLToPath(new URL('../packages/runtime/src/sandbox/agent-tools-entry.ts', import.meta.url)),
  ],
  outfile: fileURLToPath(
    new URL('../packages/runtime/dist/sandbox-tools/agent-tools.mjs', import.meta.url),
  ),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  conditions: ['development'],
  external: ['bufferutil', 'utf-8-validate'],
  banner: {
    js: "import { createRequire as dovoCreateRequire } from 'node:module'; const require = dovoCreateRequire(import.meta.url);",
  },
  logLevel: 'warning',
})

// Bundle maintained help with the exact runtime build. No network or model call is needed at read time.
const { readFile, writeFile } = await import('node:fs/promises')
const { execFileSync } = await import('node:child_process')
const { helpDocuments: helpNames } =
  await import('../packages/runtime/dist/agent-tools/product-help.js')
const helpDirectory = new URL('../packages/runtime/dist/help-docs/', import.meta.url)
await mkdir(helpDirectory, { recursive: true })
const rootPackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
let revision = process.env.DOVO_SOURCE_COMMIT
if (!revision) {
  try {
    revision = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: new URL('../', import.meta.url),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    revision = 'source-archive'
  }
}
const documents = await Promise.all(
  helpNames.map(async (id) => ({
    id,
    text: await readFile(new URL(`../docs/${id}.md`, import.meta.url), 'utf8'),
  })),
)
await writeFile(
  new URL('index.json', helpDirectory),
  JSON.stringify({ version: process.env.DOVO_VERSION || rootPackage.version, revision, documents }),
)

// Ship the pinned model, WASM runtime and license for offline local vision.
const { prepareMirage, mirageAssets } = await import('./packaging/mirage.mjs')
const mirageBundle = await prepareMirage(fileURLToPath(new URL('../', import.meta.url)))
const mirageDestination = new URL('../packages/runtime/dist/vision/assets/', import.meta.url)
await mkdir(mirageDestination, { recursive: true })
for (const name of [...mirageAssets.map((asset) => asset.name), 'NOTICE', 'manifest.json'])
  await cp(join(mirageBundle, name), new URL(name, mirageDestination))
