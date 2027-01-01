import { build } from 'esbuild'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
export { chromium } from 'playwright'
export {
  assertAccessibilitySmoke,
  assertDialogFocusTrap,
  auditAccessibilitySnapshot,
  collectAccessibilitySnapshot,
} from './a11y-smoke.mjs'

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

function hasStubExport(source, name) {
  if (
    new RegExp(
      `\\bexport\\s+(?:const|let|var|function|class)\\s+${name}\\b|\\bexport\\s*\\{[^}]*\\b${name}\\b`,
    ).test(source)
  ) {
    return true
  }
  // Handle comma-separated declarations: `export const A = 1, ScrollView = View`
  const exportDecl = /\bexport\s+(?:const|let|var)\s+/g
  let match
  while ((match = exportDecl.exec(source))) {
    let i = match.index + match[0].length
    let depth = 0
    let quote = ''
    let expectingIdent = true
    while (i < source.length) {
      const ch = source[i]
      if (quote) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === quote) quote = ''
        i++
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        i++
        continue
      }
      if (ch === '(' || ch === '{' || ch === '[') {
        depth++
        expectingIdent = false
        i++
        continue
      }
      if (ch === ')' || ch === '}' || ch === ']') {
        depth = Math.max(0, depth - 1)
        i++
        continue
      }
      if (depth === 0) {
        if (ch === ';' || ch === '\n') {
          if (ch === ';') break
          // newline ends declaration only if not immediately followed by comma
          const rest = source.slice(i + 1).trimStart()
          if (!rest.startsWith(',')) break
        }
        if (ch === ',') {
          expectingIdent = true
          i++
          continue
        }
        if (expectingIdent && /[A-Za-z_$]/.test(ch)) {
          const ident = /^[A-Za-z_$][\w$]*/.exec(source.slice(i))?.[0]
          if (ident === name) return true
          if (ident) {
            i += ident.length
            expectingIdent = false
            continue
          }
        }
      }
      i++
    }
  }
  return false
}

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
    if (!hasStubExport(out, 'Platform')) {
      out +=
        "\nexport const Platform = { OS: 'ios', Version: '18.0', select: (spec) => spec?.ios ?? spec?.default };\n"
    }
    if (!hasStubExport(out, 'AppState')) {
      out +=
        "\nexport const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };\n"
    }
    if (!hasStubExport(out, 'ScrollView')) {
      out +=
        "\nimport * as __HarnessReactScroll from 'react';\nexport const ScrollView = ({ children, style, contentContainerStyle }) => __HarnessReactScroll.createElement('div', { style: { overflow: 'auto', ...(Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style) } }, __HarnessReactScroll.createElement('div', { style: { ...(Array.isArray(contentContainerStyle) ? Object.assign({}, ...contentContainerStyle.flat(Infinity).filter(Boolean)) : contentContainerStyle) } }, children));\n"
    }
    if (!hasStubExport(out, 'StyleSheet')) {
      out +=
        "\nexport const StyleSheet = { hairlineWidth: 1, create: (styles) => styles, flatten: (style) => (Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style ?? {}), absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } };\n"
    }
    if (!hasStubExport(out, 'FlatList')) {
      out +=
        "\nexport const FlatList = ({ data = [], renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, ListEmptyComponent, style, contentContainerStyle }) => { const Header = typeof ListHeaderComponent === 'function' ? <ListHeaderComponent /> : ListHeaderComponent; const Footer = typeof ListFooterComponent === 'function' ? <ListFooterComponent /> : ListFooterComponent; const Empty = typeof ListEmptyComponent === 'function' ? <ListEmptyComponent /> : ListEmptyComponent; return <div style={{ overflow: 'auto', ...(Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style) }}><div style={{ display: 'flex', flexDirection: 'column', ...(Array.isArray(contentContainerStyle) ? Object.assign({}, ...contentContainerStyle.flat(Infinity).filter(Boolean)) : contentContainerStyle) }}>{Header}{data.length ? data.map((item, index) => <div key={keyExtractor ? keyExtractor(item, index) : index}>{renderItem({ item, index })}</div>) : Empty}{Footer}</div></div>; };\n"
    }
    if (!hasStubExport(out, 'SectionList')) {
      out +=
        "\nimport * as __HarnessReactSection from 'react';\nexport const SectionList = ({ sections = [], renderItem, renderSectionHeader, keyExtractor, ListHeaderComponent, ListFooterComponent, ListEmptyComponent, style, contentContainerStyle }) => { const Header = typeof ListHeaderComponent === 'function' ? __HarnessReactSection.createElement(ListHeaderComponent) : ListHeaderComponent; const Footer = typeof ListFooterComponent === 'function' ? __HarnessReactSection.createElement(ListFooterComponent) : ListFooterComponent; const Empty = typeof ListEmptyComponent === 'function' ? __HarnessReactSection.createElement(ListEmptyComponent) : ListEmptyComponent; const hasItems = sections.some((section) => section.data?.length); return __HarnessReactSection.createElement('div', { style: { overflow: 'auto', ...(Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style) } }, __HarnessReactSection.createElement('div', { style: { display: 'flex', flexDirection: 'column', ...(Array.isArray(contentContainerStyle) ? Object.assign({}, ...contentContainerStyle.flat(Infinity).filter(Boolean)) : contentContainerStyle) } }, Header, hasItems ? sections.map((section, sIndex) => __HarnessReactSection.createElement('div', { key: section.key ?? section.title ?? sIndex }, renderSectionHeader?.({ section }), section.data.map((item, index) => __HarnessReactSection.createElement('div', { key: keyExtractor ? keyExtractor(item, index) : `${sIndex}:${index}` }, renderItem({ item, index, section }))))) : Empty, Footer)); };\n"
    }
    if (!hasStubExport(out, 'Animated')) {
      out +=
        '\nclass __HarnessAnimatedValue { constructor(v) { this.value = v } setValue(v) { this.value = v } stopAnimation() {} interpolate({ outputRange }) { return outputRange?.[0] ?? 0 } }\nexport const Animated = { Value: __HarnessAnimatedValue, View: ({ children }) => children ?? null, timing: () => ({ start() {}, stop() {} }), loop: () => ({ start() {}, stop() {} }), sequence: () => ({ start() {}, stop() {} }), parallel: () => ({ start() {}, stop() {} }), delay: () => ({ start() {}, stop() {} }) };\n'
    }
    if (!hasStubExport(out, 'PanResponder')) {
      out += '\nexport const PanResponder = { create: () => ({ panHandlers: {} }) };\n'
    }
    if (!hasStubExport(out, 'useWindowDimensions')) {
      out +=
        "\nexport const useWindowDimensions = () => ({ width: typeof window !== 'undefined' ? window.innerWidth : 390, height: typeof window !== 'undefined' ? window.innerHeight : 844, scale: 2, fontScale: 1 });\n"
    }
    if (!hasStubExport(out, 'KeyboardAvoidingView')) {
      out +=
        "\nimport * as __HarnessReactKav from 'react';\nexport const KeyboardAvoidingView = ({ children, style }) => __HarnessReactKav.createElement('div', { style: Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style }, children);\n"
    }
    if (!hasStubExport(out, 'Alert')) {
      out += '\nexport const Alert = { alert: () => {} };\n'
    }
    if (!hasStubExport(out, 'Linking')) {
      out +=
        '\nexport const Linking = { openURL: async () => true, canOpenURL: async () => true, addEventListener: () => ({ remove() {} }), getInitialURL: async () => null };\n'
    }
    if (!hasStubExport(out, 'Share')) {
      out += "\nexport const Share = { share: async () => ({ action: 'sharedAction' }) };\n"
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
          if (
            hasReactNativeStub &&
            importer.includes('/apps/mobile/src/') &&
            path.startsWith('.') &&
            /\/apps\/mobile\/src\/ui\/layout\/scroll(?:\.tsx?)?$/.test(
              resolve(dirname(importer), path),
            )
          ) {
            return { path: 'default-mobile-scroll', namespace: 'browser-fixture-default' }
          }
          return
        }
        used.add(stub)
        return { path: String(stubs.indexOf(stub)), namespace: 'browser-fixture' }
      })
      builder.onLoad({ filter: /.*/, namespace: 'browser-fixture-default' }, ({ path }) => {
        if (path === 'default-mobile-scroll') {
          return {
            contents: `
import * as React from 'react';
import * as RN from 'react-native';
export const HORIZONTAL_SCROLL_BASE_STYLE = { flexGrow: 0, maxWidth: '100%' };
export const AppScrollView = React.forwardRef(({ directionalLockEnabled = true, nestedScrollEnabled = true, surfaceColor: _surfaceColor, ...props }, ref) =>
  React.createElement(RN.ScrollView, { ref, directionalLockEnabled, nestedScrollEnabled, ...props }),
);
export const AppFlatList = React.forwardRef(({ directionalLockEnabled = true, nestedScrollEnabled = true, surfaceColor: _surfaceColor, ...props }, ref) =>
  React.createElement(RN.FlatList, { ref, directionalLockEnabled, nestedScrollEnabled, ...props }),
);
const RNSectionList = RN.SectionList ?? RN.FlatList ?? RN.ScrollView;
export const AppSectionList = React.forwardRef(({ directionalLockEnabled = true, nestedScrollEnabled = true, surfaceColor: _surfaceColor, ...props }, ref) =>
  React.createElement(RNSectionList, { ref, directionalLockEnabled, nestedScrollEnabled, ...props }),
);
export const parseHexLuminance = () => undefined;
export const scrollIndicatorStyle = (mode) => (mode === 'dark' ? 'white' : 'black');
export const computeScrollThumb = () => ({ visible: false, length: 0, offset: 0 });
export const computeScrollOffsetFromTrack = () => 0;
export const horizontalScrollProps = () => ({ horizontal: true, directionalLockEnabled: true, nestedScrollEnabled: true, showsHorizontalScrollIndicator: true });
export const verticalScrollProps = () => ({ directionalLockEnabled: true, nestedScrollEnabled: true, showsVerticalScrollIndicator: true });
export const useHorizontalScrollProps = horizontalScrollProps;
export const useVerticalScrollProps = verticalScrollProps;
export const useViewportScrollbars = () => ({
  metrics: { viewportWidth: 0, viewportHeight: 0, contentWidth: 0, contentHeight: 0, scrollX: 0, scrollY: 0 },
  active: false,
  onViewportLayout: () => {},
  onHorizontalLayout: () => {},
  onVerticalLayout: () => {},
  onHorizontalScroll: () => {},
  onHorizontalContentSizeChange: () => {},
  onVerticalScroll: () => {},
  onVerticalContentSizeChange: () => {},
  syncScrollOffset: () => {},
});
export const ViewportScrollbarOverlay = () => null;
`,
            loader: 'tsx',
            resolveDir: options.stdin?.resolveDir ?? options.absWorkingDir,
          }
        }
        return {
          contents: `
export const requireOptionalNativeModule = () => null;
export const requireNativeModule = () => ({});
export class NativeModule {}
export class UnavailabilityError extends Error {}
export const Platform = { OS: 'ios', select: (spec) => spec?.ios ?? spec?.default };
export const isRunningInExpoGo = () => false;
`,
          loader: 'js',
          resolveDir: options.stdin?.resolveDir ?? options.absWorkingDir,
        }
      })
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
