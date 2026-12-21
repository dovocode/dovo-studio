import tailwindcss from '@tailwindcss/vite'
import type { StorybookConfig } from '@storybook/react-vite'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const mobileRequire = createRequire(new URL('../../mobile/package.json', import.meta.url))
const expoRequire = createRequire(mobileRequire.resolve('expo/package.json'))
const expoCore = resolve(
  dirname(expoRequire.resolve('expo-modules-core/package.json')),
  'src/index.ts',
)
const reactNativeWebRoot = dirname(require.resolve('react-native-web/package.json'))
const reactNativeWebAssetRegistry = require.resolve('react-native-web/asset-registry')
const reactNativeSvgEntry = mobileRequire.resolve('react-native-svg')
const reactNativeSvg = resolve(dirname(reactNativeSvgEntry), '../module/index.js')
const mobileNativeBoundaries = fileURLToPath(
  new URL('./mobile-native-boundaries.ts', import.meta.url),
)
const mobileThreadNavigation = fileURLToPath(
  new URL('./mobile-thread-navigation.ts', import.meta.url),
)
const mobileGestureHandlerWeb = fileURLToPath(
  new URL('./mobile-gesture-handler-web.ts', import.meta.url),
)
const catalogBoundary = (name: string) => fileURLToPath(new URL('./' + name, import.meta.url))
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.tsx'],
  framework: '@storybook/react-vite',
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  typescript: { reactDocgen: false },
  async viteFinal(config) {
    config.define = {
      ...config.define,
      __DEV__: 'false',
      'process.env.EXPO_OS': JSON.stringify('web'),
    }
    config.plugins = [
      ...(config.plugins ?? []),
      tailwindcss(),
      {
        name: 'mobile-thread-navigation-boundary',
        enforce: 'pre',
        transform(code, id) {
          if (
            /\/packages\/protocol\/(src|dist)\/runtime\/connection\/runtime-upgrades\.(ts|js)$/.test(
              id,
            )
          ) {
            const releaseImport = /\bfetchRuntimeReleases,\s*/
            if (!releaseImport.test(code))
              throw new Error('Catalog upgrade boundary no longer matches the release import')
            return {
              code:
                "import { fetchRuntimeReleases } from 'dovo:catalog-releases'\n" +
                code.replace(releaseImport, ''),
              map: null,
            }
          }
          if (id.endsWith('/packages/studio-core/src/workspace/runtime-updates.ts')) {
            const releaseImport =
              "import { fetchRuntimeReleases, type RuntimeReleases } from '@dovo/protocol'"
            if (!code.includes(releaseImport))
              throw new Error(
                'Catalog release boundary no longer matches the desktop release import',
              )
            return {
              code: code.replace(
                releaseImport,
                "import type { RuntimeReleases } from '@dovo/protocol'\nimport { fetchRuntimeReleases } from 'dovo:catalog-releases'",
              ),
              map: null,
            }
          }
          // Expo's declaration-only globals import ambient classes as values. Metro erases
          // these; make their type-only intent explicit for the catalog's TS compiler.
          if (id.includes('/expo-modules-core/src/ts-declarations/global.ts'))
            return { code: code.replace(/^import \{/gm, 'import type {'), map: null }
          // react-native-web 0.22 forwards RN's accessibilityState.selected and
          // accessibilityValue.text to aria-selected / aria-valuetext regardless of the
          // element's ARIA role, which violates WAI-ARIA on buttons and generic views.
          if (id.includes('/react-native-web/dist/modules/createDOMProps/index.js')) {
            const selectedSnippet =
              'if (domProps["aria-selected"] == null && accessibilityState.selected != null) {\n\t\tdomProps["aria-selected"] = accessibilityState.selected;\n\t}'
            const valueTextSnippet =
              'if (domProps["aria-valuetext"] == null && accessibilityValue.text != null) {\n\t\tdomProps["aria-valuetext"] = accessibilityValue.text;\n\t}'
            if (!code.includes(selectedSnippet) || !code.includes(valueTextSnippet))
              throw new Error(
                'react-native-web createDOMProps ARIA compatibility patch no longer matches',
              )
            const patched = code
              .replace(
                selectedSnippet,
                `const __dovoRole = AccessibilityUtil.propsToAriaRole(props);
	if (domProps["aria-selected"] == null && accessibilityState.selected != null) {
		if (__dovoRole === "columnheader" || __dovoRole === "gridcell" || __dovoRole === "option" || __dovoRole === "row" || __dovoRole === "rowheader" || __dovoRole === "tab" || __dovoRole === "treeitem") {
			domProps["aria-selected"] = accessibilityState.selected;
		} else if ((__dovoRole === "button" || elementType === "button") && domProps["aria-pressed"] == null) {
			domProps["aria-pressed"] = accessibilityState.selected;
		}
	}`,
              )
              .replace(
                valueTextSnippet,
                `if (domProps["aria-valuetext"] == null && accessibilityValue.text != null && (__dovoRole === "meter" || __dovoRole === "progressbar" || __dovoRole === "scrollbar" || __dovoRole === "separator" || __dovoRole === "slider" || __dovoRole === "spinbutton")) {
		domProps["aria-valuetext"] = accessibilityValue.text;
	}`,
              )
            return { code: patched, map: null }
          }
          if (!id.endsWith('/mobile/src/ui/controls/icon-assets.ts')) return null
          const imports: string[] = []
          const transformed = code.replace(/require\('([^']+)\.png'\)/g, (_match, path: string) => {
            const name = 'catalogIcon' + imports.length
            imports.push(`import ${name} from '${path}@3x.png'`)
            return `({ uri: ${name} })`
          })
          return { code: imports.join('\n') + '\n' + transformed, map: null }
        },
        resolveId(source, importer) {
          if (source === 'dovo:catalog-releases')
            return catalogBoundary('catalog-screen-releases.ts')
          if (
            source === '@dovo/protocol' &&
            importer?.endsWith('/apps/mobile/src/screens/app-updates.tsx')
          )
            return catalogBoundary('catalog-screen-releases.ts')
          if (
            importer &&
            source.startsWith('.') &&
            resolve(dirname(importer), source).endsWith(
              '/mobile/src/runtime/connection/peer-transport',
            )
          )
            return catalogBoundary('mobile-screen-peer.ts')
          if (
            importer &&
            source.startsWith('.') &&
            resolve(dirname(importer), source).endsWith('/mobile/src/runtime/connection/provider')
          )
            return catalogBoundary('mobile-screen-runtime.tsx')
          if (
            importer &&
            source.startsWith('.') &&
            resolve(dirname(importer), source).endsWith(
              '/mobile/src/runtime/connection/account-provider',
            )
          )
            return fileURLToPath(
              new URL('../../mobile/src/runtime/connection/account-context.ts', import.meta.url),
            )

          if (
            source === './open-nested-thread' &&
            importer?.endsWith('/apps/mobile/src/tasks/list/nested-threads.tsx')
          ) {
            return mobileThreadNavigation
          }
          if (
            source === './thread-pressable' &&
            importer?.endsWith('/apps/mobile/src/tasks/list/nested-threads.tsx')
          ) {
            return mobileGestureHandlerWeb
          }
          return null
        },
      },
    ]
    config.resolve ??= {}
    config.resolve.alias = [
      ...(Array.isArray(config.resolve.alias)
        ? config.resolve.alias
        : Object.entries(config.resolve.alias ?? {}).map(([find, replacement]) => ({
            find,
            replacement,
          }))),
      { find: /^expo-modules-core$/, replacement: expoCore },
      { find: /^react-native$/, replacement: catalogBoundary('react-native-web-compat.ts') },
      {
        find: /^react-native-web\/(.*)$/,
        replacement: reactNativeWebRoot + '/$1',
      },
      { find: /^expo-router$/, replacement: catalogBoundary('mobile-screen-router.tsx') },
      {
        find: /^@react-native-async-storage\/async-storage$/,
        replacement: catalogBoundary('mobile-screen-storage.ts'),
      },
      { find: /^react-native-svg$/, replacement: reactNativeSvg },
      {
        find: /^@react-native\/assets-registry\/registry$/,
        replacement: reactNativeWebAssetRegistry,
      },
      { find: /^@expo\/ui\/swift-ui$/, replacement: mobileNativeBoundaries },
      { find: /^@expo\/ui\/swift-ui\/modifiers$/, replacement: mobileNativeBoundaries },
    ]
    config.resolve.extensions = [
      '.web.mjs',
      '.web.js',
      '.web.ts',
      '.web.tsx',
      ...(config.resolve.extensions ?? []),
    ]
    return config
  },
  core: { disableTelemetry: true },
}
export default config
