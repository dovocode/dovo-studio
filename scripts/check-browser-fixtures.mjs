import { hash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Use Storybook's pinned native parser. Only inspect source, never import a harness.
const design = createRequire(new URL('../apps/design-system/package.json', import.meta.url))
const { parseSync: parse, rawTransferSupported } = createRequire(
  design.resolve('storybook/package.json'),
)('oxc-parser')
const fast = rawTransferSupported()
const parseSync = (file, text) => parse(file, text, { experimentalRawTransfer: fast })
const target = /^@dovo\/(?:studio-ui|protocol)(?:\/|$)/
const root = fileURLToPath(new URL('../', import.meta.url))
const field = (node, key) =>
  node?.properties?.find((p) => (p.key?.name ?? p.key?.value) === key)?.value

function harness(source, file) {
  const values = new Map(),
    stubs = new Map(),
    entries = [],
    modules = new Set()
  const namespaces = new Map()
  const helpers = new Map()
  const boundaries = []
  function register(namespace, specifier, path) {
    if (!namespace || typeof specifier !== 'string') return
    if (!namespaces.has(namespace)) namespaces.set(namespace, new Map())
    namespaces.get(namespace).set(specifier, path ?? specifier)
  }
  function loadStub(body, path) {
    let node = field(body, 'contents')
    while (node?.type === 'ConditionalExpression') {
      const { test } = node
      const matches =
        test.operator === '==='
          ? path === value(test.right)
          : test.callee?.property?.name === 'endsWith'
            ? path.endsWith(value(test.arguments[0]))
            : undefined
      if (matches === undefined) return
      node = matches ? node.consequent : node.alternate
    }
    if (node) return value(node)
    let branch = body?.body?.find?.((statement) => statement.type === 'IfStatement')
    while (branch?.type === 'IfStatement') {
      if (branch.test.operator === '===' && value(branch.test.right) === path)
        return value(branch.consequent.expression?.right)
      branch = branch.alternate
    }
  }
  function pluginCallback(node) {
    const [options, callback] = node.arguments
    const body = callback?.body?.expression ?? callback?.body
    if (node.callee.property.name === 'onResolve') {
      const filter = value(field(options, 'filter'))
      const namespace = value(field(body, 'namespace'))
      if (!(filter instanceof RegExp)) return
      if (body?.test?.callee?.property?.name === 'has') {
        const paths = value(body.test.callee.object)
        if (Array.isArray(paths))
          for (const key of paths) register(value(field(body.consequent, 'namespace')), key)
      }
      for (const branch of body?.body ?? []) {
        if (branch.type !== 'IfStatement' || branch.consequent.type !== 'ReturnStatement') continue
        let test = branch.test
        while (test.operator === '||') test = test.left
        if (test.operator === '===' && test.left.name === 'path') {
          const result = branch.consequent.argument
          register(
            value(field(result, 'namespace')),
            value(test.right),
            value(field(result, 'path')),
          )
        }
      }
      // Some bundles stub all relative imports from one component except a small allowlist.
      if (
        body?.test?.operator === '&&' &&
        body.test.left.callee?.property?.name === 'endsWith' &&
        body.test.right.operator === '!' &&
        body.test.right.argument.callee?.property?.name === 'includes'
      ) {
        const suffix = value(body.test.left.arguments[0])
        const real = value(body.test.right.argument.callee.object)
        if (typeof suffix === 'string' && Array.isArray(real))
          boundaries.push(
            (file, key) => file.endsWith(suffix) && filter.test(key) && !real.includes(key),
          )
      }
      const key = filter.source.replace(/\\([/.])/g, '$1').replace(/^\^|\$$/g, '')
      if ((namespace || field(body, 'path')) && /^\.\.?\/[\w./-]+$/.test(key)) stub(key, '')
      if (!namespace) return
      for (const specifier of ['@dovo/studio-ui', '@dovo/protocol']) {
        if (!filter.source.includes('@dovo') || !filter.test(specifier)) continue
        register(namespace, specifier, value(field(body, 'path')))
      }
    } else {
      const namespace = value(field(options, 'namespace'))
      for (const [specifier, path] of namespaces.get(namespace) ?? [])
        stub(specifier, loadStub(body, path))
    }
  }
  function value(node) {
    if (!node) return
    if (node.type === 'ConditionalExpression') {
      const condition = value(node.test)
      if (typeof condition === 'boolean') return value(condition ? node.consequent : node.alternate)
      return value(node.consequent) ?? value(node.alternate)
    }
    if (node.type === 'Identifier') return values.get(node.name)
    if (node.type === 'Literal') return node.value
    if (node.type === 'TemplateLiteral')
      return node.quasis
        .map((part, index) => part.value.cooked + (value(node.expressions[index]) ?? ''))
        .join('')
    if (node.type === 'BinaryExpression' && node.operator === '+')
      return (value(node.left) ?? '') + (value(node.right) ?? '')
    if (
      node.type === 'NewExpression' &&
      node.callee.name === 'URL' &&
      typeof value(node.arguments[0]) === 'string' &&
      !/^[a-zA-Z][\w+.-]*:/.test(value(node.arguments[0]))
    )
      return fileURLToPath(new URL(value(node.arguments[0]), pathToFileURL(file)))
    if (node.type === 'NewExpression' && node.callee.name === 'Set') return value(node.arguments[0])
    if (node.type === 'MemberExpression' && node.property.name === 'pathname')
      return value(node.object)
    if (node.type === 'ArrayExpression') return node.elements.map(value)
    if (node.type === 'CallExpression') {
      if (node.callee.property?.name === 'join') {
        const map = node.callee.object
        if (map.callee?.property?.name === 'map') {
          const items = value(map.callee.object)
          const fn = map.arguments[0]
          if (Array.isArray(items) && fn.params?.length === 1) {
            return items
              .map((item) => {
                values.set(fn.params[0].name, item)
                const text = value(fn.body)
                values.delete(fn.params[0].name)
                return text
              })
              .join(value(node.arguments[0]))
          }
        }
      }
      if (node.callee.name === 'fileURLToPath') return value(node.arguments[0])
      if (node.callee.property?.name === 'cwd') return process.cwd()
      if (node.callee.property?.name === 'replace') {
        const input = value(node.callee.object)
        const pattern = value(node.arguments[0])
        if (typeof input === 'string' && (typeof pattern === 'string' || pattern instanceof RegExp))
          return input.replace(pattern, value(node.arguments[1]) ?? '')
      }
    }
  }
  function stub(key, content) {
    if (typeof key === 'string' && typeof content === 'string') stubs.set(key, content)
  }
  function visit(node) {
    if (!node || typeof node !== 'object') return
    // Some harnesses pass different entry modules to the same bundle helper.
    const fn = node.type === 'VariableDeclarator' ? node.init : node
    if (fn?.params?.[0]?.name === 'contents' && node.id?.name) {
      helpers.set(node.id.name, fn.body)
      return
    }
    if (node.type === 'CallExpression' && helpers.has(node.callee.name)) {
      const helper = helpers.get(node.callee.name)
      helpers.delete(node.callee.name)
      const previous = values.get('contents')
      values.set('contents', value(node.arguments[0]))
      visit(helper)
      values.set('contents', previous)
      helpers.set(node.callee.name, helper)
      return
    }
    if (
      node.type === 'ForOfStatement' &&
      node.right.type === 'ArrayExpression' &&
      node.right.elements.every((item) => typeof item?.value === 'boolean')
    ) {
      const key = node.left.declarations?.[0]?.id.name
      const previous = values.get(key)
      for (const item of node.right.elements) {
        values.set(key, item.value)
        visit(node.body)
      }
      values.set(key, previous)
      return
    }
    const start = entries.length
    const build =
      node.type === 'CallExpression' && ['bundleBrowser', 'build'].includes(node.callee.name)
    const previous = build ? new Map(stubs) : undefined
    if (
      node.type === 'CallExpression' &&
      ['onResolve', 'onLoad'].includes(node.callee.property?.name)
    )
      pluginCallback(node)
    if (
      node.type === 'ForOfStatement' &&
      node.body.expression?.left?.computed &&
      node.right.type === 'ArrayExpression'
    ) {
      for (const item of node.right.elements) stub(value(item?.elements?.[0] ?? item), '')
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.property?.name === 'map' &&
      field(node.arguments[0]?.body?.expression ?? node.arguments[0]?.body, 'contents')
    ) {
      for (const item of node.callee.object.elements ?? []) stub(value(item), '')
    }
    if (node.type === 'NewExpression' && node.callee.name === 'Map') {
      for (const pair of node.arguments[0]?.elements ?? [])
        stub(value(pair?.elements?.[0]), value(pair?.elements?.[1]))
    }
    if (node.type === 'VariableDeclarator') {
      const id = node.id.name,
        init = node.init
      values.set(id, value(init))
      let output = init
      while (output?.type === 'MemberExpression' || output?.type === 'ParenthesizedExpression')
        output = output.object ?? output.expression
      const options = output?.argument?.arguments?.[0]
      if (id && (value(field(options, 'format')) === 'esm' || modules.has(output?.name)))
        modules.add(id)
    }
    if (node.type === 'ObjectExpression') {
      const input = field(node, 'stdin')
      if (input)
        entries.push({
          source: value(field(input, 'contents')),
          dir: value(field(input, 'resolveDir')) ?? process.cwd(),
        })
      const path = value(field(node, 'path'))
      if (path) stub(path, value(field(node, 'contents')))
      for (const prop of node.properties) {
        const key = prop.key?.value
        if (typeof key === 'string' && (key.startsWith('.') || key.startsWith('@dovo/'))) {
          const content = value(prop.value)
          if (typeof content === 'string' && !isAbsolute(content)) stub(key, content)
        }
      }
    }
    if (node.type === 'AssignmentExpression' && node.left.computed) {
      const key = value(node.left.property)
      if (typeof key === 'string')
        stub(
          key,
          (node.operator === '+=' ? (stubs.get(key) ?? '') : '') + (value(node.right) ?? ''),
        )
    }
    if (node.type === 'UnaryExpression' && node.operator === 'delete')
      stubs.delete(value(node.argument.property))
    if (node.type === 'TemplateLiteral' || node.type === 'Literal') return
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit)
      else if (child?.type) visit(child)
    }
    if (build) {
      for (const entry of entries.slice(start)) {
        entry.stubs = new Map(stubs)
        entry.boundaries = boundaries.splice(0)
      }
      namespaces.clear()
      stubs.clear()
      for (const [key, content] of previous) stubs.set(key, content)
    }
  }
  const launch = source.indexOf('const browser = await chromium.launch')
  const setup =
    launch < 0 ||
    source.indexOf('stdin:', launch) >= 0 ||
    /stdin:\s*\{\s*contents\s*[,}]/.test(source)
      ? source
      : source.slice(0, launch)
  visit(parseSync(file, setup).program)
  return { stubs, entries, modules }
}

// Keep the module graph small. The CLI caches only names, keyed by file contents.
function symbols(file, source) {
  const { staticImports, staticExports } = parseSync(file, source).module
  const dependencies = []
  const names = []
  const stars = []
  for (const group of [...staticImports, ...staticExports]) {
    const entries = group.entries.filter((item) => !item.isType)
    if (!entries.length && group.entries.length) continue
    const request = (group.moduleRequest ?? entries[0]?.moduleRequest)?.value
    if (request)
      dependencies.push([
        request,
        entries
          .map((item) => (item.importName.kind === 'Default' ? 'default' : item.importName.name))
          .filter(Boolean),
      ])
    if (group.moduleRequest) continue
    for (const entry of entries) {
      if (entry.exportName.kind === 'Default') names.push('default')
      else if (entry.exportName.name) names.push(entry.exportName.name)
      if (entry.importName.kind === 'AllButDefault') stars.push(request)
    }
  }
  return { dependencies, names, stars }
}

const parsed = new Map(),
  paths = new Map()
const cacheFile = join(root, 'scripts/node_modules/.cache/browser-fixtures.json')
const cache = new Map()
function readModule(path) {
  if (!parsed.has(path)) {
    const source = readFileSync(path, 'utf8')
    const key = hash('sha256', source)
    let record = cache.get(path)
    if (record?.key !== key) record = { key, ...symbols(path, source) }
    parsed.set(path, record)
  }
  return parsed.get(path)
}
function runtimeImport(file, specifier, name) {
  if (file === 'stdin' || file.startsWith('stub ') || !/\.tsx?$/.test(file)) return true
  const record = readModule(resolve(file))
  if (!record.emitted) {
    // Implicit type imports vanish in the JS emitted by the browser bundler.
    const { transformSync } = createRequire(import.meta.url)('esbuild')
    const { code } = transformSync(readFileSync(file, 'utf8'), {
      loader: file.endsWith('x') ? 'tsx' : 'ts',
    })
    record.emitted = symbols('emitted.jsx', code).dependencies
  }
  return record.emitted.some(([request, names]) => request === specifier && names.includes(name))
}

function local(dir, specifier) {
  if (specifier.startsWith('@dovo/web-ui/'))
    return local(resolve('packages/web-ui/src'), './' + specifier.slice(13))
  if (!specifier.startsWith('.') && !isAbsolute(specifier)) return
  const path = resolve(dir, specifier).replace(/\.js$/, '')
  if (!path.startsWith(root) || path.includes(sep + 'node_modules' + sep)) return
  if (!paths.has(path))
    paths.set(
      path,
      ['.tsx', '.ts', '.js', '/index.ts', '/index.tsx', '']
        .map((ext) => path + ext)
        .find((candidate) => /\.[cm]?[jt]sx?$/.test(candidate) && existsSync(candidate)),
    )
  return paths.get(path)
}
function exportsOf(module, dir, seen = new Set()) {
  const names = new Set(module.names)
  for (const request of module.stars) {
    const path = local(dir, request)
    if (!path || seen.has(path)) continue
    seen.add(path)
    for (const name of exportsOf(readModule(path), dirname(path), seen))
      if (name !== 'default') names.add(name)
  }
  return names
}

export function checkFixture(source, file) {
  const errors = new Set()
  if (
    !/(@dovo\/(?:studio-ui|protocol)(?:\/[\w.-]+)*['"]\s*(?:,|:|\])|filter:\s*\/[^\n]*@dovo[^\n]*(?:studio-ui|protocol)|format\s*:\s*['"]esm)/.test(
      source,
    )
  )
    return []
  const { stubs: allStubs, entries, modules } = harness(source, file)
  for (const id of modules) {
    for (const [tag] of source.matchAll(/\.addScriptTag\(\s*\{[^}]*\}|<script\b[^>]*>[^<]*/g)) {
      if (
        ((tag.match(/[\w$]+/g) ?? []).some((word) => word === id || word === '$' + id) ||
          /\bsrc\s*=\s*['"][^'"]+\.mjs['"]/.test(tag)) &&
        !/\btype\s*[:=]\s*['"]module['"]/.test(tag)
      )
        errors.add(id + ' needs type="module"')
    }
  }
  for (const entry of entries) {
    const stubs = entry.stubs ?? allStubs
    if (![...stubs.keys()].some((key) => target.test(key))) continue
    if (!entry.source) continue
    const seen = new Set(),
      inspectedStubs = new Set(),
      available = new Map()
    function inspect(module, dir, importer) {
      for (const [specifier, imports] of module.dependencies) {
        if (!stubs.has(specifier)) {
          if (entry.boundaries?.some((matches) => matches(importer, specifier))) continue
          const path = local(dir, specifier)
          if (!path || seen.has(path) || stubs.has(path)) continue
          seen.add(path)
          inspect(readModule(path), dirname(path), relative(process.cwd(), path))
          continue
        }
        const content = stubs.get(specifier)
        if (!inspectedStubs.has(specifier) && /@dovo\/(studio-ui|protocol)/.test(content)) {
          inspectedStubs.add(specifier)
          const stub = symbols('stub.tsx', content)
          inspect(
            { dependencies: stub.dependencies.filter(([request]) => target.test(request)) },
            entry.dir,
            'stub ' + specifier,
          )
        }
        if (!target.test(specifier)) continue
        if (!available.has(specifier))
          available.set(specifier, exportsOf(symbols('stub.tsx', content), entry.dir))
        const names = available.get(specifier)
        for (const name of imports) {
          if (!names.has(name) && runtimeImport(importer, specifier, name))
            errors.add(importer + ' imports missing ' + name + ' from ' + specifier)
        }
      }
    }
    inspect(symbols('entry.tsx', entry.source), entry.dir, 'stdin')
  }
  return [...errors]
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = hash('sha256', readFileSync(import.meta.filename))
  try {
    const previous = JSON.parse(readFileSync(cacheFile, 'utf8'))
    if (previous.version === version)
      for (const [path, record] of previous.entries) cache.set(path, record)
  } catch {
    /* A missing or partial cache just means a cold scan. */
  }
  const dir = fileURLToPath(new URL('.', import.meta.url))
  const files = readdirSync(dir).filter((name) => /^check-.*-browser\.mjs$/.test(name))
  for (const file of files) {
    const path = join(dir, file)
    for (const error of checkFixture(readFileSync(path, 'utf8'), path)) {
      console.error(file + ': ' + error)
      process.exitCode = 1
    }
  }
  if (
    parsed.size !== cache.size ||
    [...parsed].some(([file, record]) => cache.get(file) !== record)
  ) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true })
      const temporary = cacheFile + '.' + process.pid
      writeFileSync(temporary, JSON.stringify({ version, entries: [...parsed] }))
      renameSync(temporary, cacheFile)
    } catch {
      /* The check also runs in read-only checkouts. */
    }
  }
  if (!process.exitCode) console.log('Checked ' + files.length + ' browser harnesses.')
}
