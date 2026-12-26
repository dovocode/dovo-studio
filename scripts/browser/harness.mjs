import { build } from 'esbuild'
import { readdir, readFile } from 'node:fs/promises'
export { chromium } from 'playwright'

/** Fixed overlays need the application's sizing and scroll constraints. */
export async function addDesktopStyles(page) {
  const assets = new URL('../../apps/desktop/dist/assets/', import.meta.url)
  for (const file of await readdir(assets)) {
    if (file.endsWith('.css'))
      await page.addStyleTag({ content: await readFile(new URL(file, assets), 'utf8') })
  }
}

// Fixtures that exercise taps but do not drive native drag handlers.
export const passiveNativeGestures = `
export const GestureHandlerRootView=({children})=>children,GestureDetector=({children})=>children;
export const Gesture={Native:()=>({}),Pan:()=>{const pan={};for(const key of ['maxPointers','minDistance','activateAfterLongPress','blocksExternalGesture','runOnJS','onStart','onUpdate','onFinalize'])pan[key]=()=>pan;return pan}};
`

function withSelectorStubExports(contents, stubPath) {
  let out = contents
  if (
    /\bexport\s+(?:const|function)\s+useWorkspace\b/.test(out) &&
    !/\buseWorkspaceSelector\b/.test(out)
  ) {
    out +=
      '\nexport const useWorkspaceSelector = (select) => select(useWorkspace());\nexport const sameWorkspaceFields = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => Object.is(a[k], b[k]));\n'
  }
  if (
    /\bexport\s+(?:const|function)\s+useRuntime\b/.test(out) &&
    !/\buseRuntimeSelector\b/.test(out)
  ) {
    out +=
      '\nexport const useRuntimeSelector = (select) => select(useRuntime());\nexport const sameRuntimeFields = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => Object.is(a[k], b[k]));\n'
  }
  if (stubPath === 'react-native') {
    if (
      !/\bexport\s+(?:const|let|var|function|class)\s+Platform\b|\bexport\s*\{[^}]*\bPlatform\b/.test(
        out,
      )
    ) {
      out +=
        "\nexport const Platform = { OS: 'ios', Version: '18.0', select: (spec) => spec?.ios ?? spec?.default };\n"
    }
    if (
      !/\bexport\s+(?:const|let|var|function|class)\s+AppState\b|\bexport\s*\{[^}]*\bAppState\b/.test(
        out,
      )
    ) {
      out +=
        "\nexport const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };\n"
    }
    if (
      !/\bexport\s+(?:const|let|var|function|class)\s+Animated\b|\bexport\s*\{[^}]*\bAnimated\b/.test(
        out,
      )
    ) {
      out +=
        '\nclass __HarnessAnimatedValue { constructor(v) { this.value = v } setValue(v) { this.value = v } stopAnimation() {} interpolate({ outputRange }) { return outputRange?.[0] ?? 0 } }\nexport const Animated = { Value: __HarnessAnimatedValue, View: ({ children }) => children ?? null, timing: () => ({ start() {}, stop() {} }), loop: () => ({ start() {}, stop() {} }), sequence: () => ({ start() {}, stop() {} }), parallel: () => ({ start() {}, stop() {} }), delay: () => ({ start() {}, stop() {} }) };\n'
    }
  }
  return out
}

/** Resolve relative stubs by importer, and reject stale fixtures before launching a browser. */
export async function bundleBrowser(options, stubs) {
  for (const stub of stubs) {
    if (stub.path.startsWith('.') && !stub.importer)
      throw new Error(`Relative browser stub requires an importer: ${stub.path}`)
  }
  const hasReactNativeStub = stubs.some((entry) => entry.path === 'react-native')
  const hasExpoStub = stubs.some((entry) => entry.path === 'expo')
  const used = new Set()
  const plugin = {
    name: 'browser-fixtures',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
        const stub = stubs.find(
          (entry) =>
            entry.path === path && (!entry.importer || importer.startsWith(entry.importer)),
        )
        if (!stub) {
          if (hasReactNativeStub && !hasExpoStub && path === 'expo') {
            return { path: 'default-expo', namespace: 'browser-fixture-default' }
          }
          return
        }
        used.add(stub)
        return { path: String(stubs.indexOf(stub)), namespace: 'browser-fixture' }
      })
      builder.onLoad({ filter: /.*/, namespace: 'browser-fixture-default' }, () => ({
        contents: 'export const requireOptionalNativeModule = () => null;',
        loader: 'js',
        resolveDir: options.stdin?.resolveDir ?? options.absWorkingDir,
      }))
      builder.onLoad({ filter: /.*/, namespace: 'browser-fixture' }, ({ path }) => {
        const stub = stubs[Number(path)]
        return {
          contents: withSelectorStubExports(stub.contents, stub.path),
          loader: 'tsx',
          resolveDir: options.stdin?.resolveDir ?? options.absWorkingDir,
        }
      })
    },
  }
  const result = await build({ ...options, plugins: [...(options.plugins ?? []), plugin] })
  const unused = stubs.filter((stub) => !used.has(stub)).map((stub) => stub.path)
  if (unused.length) throw new Error(`Unused browser stubs: ${unused.join(', ')}`)
  return result
}
