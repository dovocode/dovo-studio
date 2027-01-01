import { readFileSync } from 'node:fs'
import { compile as compileMdx } from '@mdx-js/mdx'
import { build, type Loader } from 'esbuild'
import { createRequire } from 'node:module'
import remarkGfm from 'remark-gfm'
import { ARTIFACT_MAX_BYTES, type ArtifactBundleFile } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import {
  artifactAssetBootstrapScript,
  artifactFileBytes,
  preserveInlineCssUrls,
} from './artifact-bundle.js'
import { DOVO_UI_DYNAMIC_EXPORTS, DOVO_UI_DYNAMIC_MODULE } from './artifact-mdx-dynamic.js'
import { DOVO_MDX_UI_CSS } from './artifact-mdx-styles.js'

const runtimeRequire = createRequire(import.meta.url)

const ALLOWED_RUNTIME_MODULES = new Set([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  'pele',
])

const extension = (path: string) => path.split('.').at(-1)?.toLowerCase() ?? ''

let cachedDovoUiVirtualModule: string | undefined
function loadDovoUiVirtualModule(): string {
  if (cachedDovoUiVirtualModule) return cachedDovoUiVirtualModule
  const template = readFileSync(new URL('./dovo-ui/dovo-ui-module.js', import.meta.url), 'utf8')
  cachedDovoUiVirtualModule = template
    .replace('/* __DOVO_UI_DYNAMIC_MODULE__ */', () => DOVO_UI_DYNAMIC_MODULE)
    .replace('/* __DOVO_UI_DYNAMIC_EXPORTS__ */', () =>
      (DOVO_UI_DYNAMIC_EXPORTS as readonly string[]).join(',\n  '),
    )
  return cachedDovoUiVirtualModule
}

const MDX_ENTRY_BOOTSTRAP = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { dovoMdxComponents } from 'dovo/ui';
import MDXContent from './__entry__';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return React.createElement(
        'div',
        { className: 'dovo-ui-error', role: 'alert' },
        React.createElement('strong', null, 'Could not render MDX artifact'),
        React.createElement('pre', null, String(this.state.error?.message || this.state.error))
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    React.createElement(
      ErrorBoundary,
      null,
      React.createElement(
        'main',
        { className: 'dovo-mdx-root' },
        React.createElement(MDXContent, { components: dovoMdxComponents })
      )
    )
  );
}
`

const DOVO_UI_EXPORTS = [
  'Grid',
  'Stack',
  'Row',
  'Badge',
  'Card',
  'Callout',
  'Metric',
  'MetricGrid',
  'Progress',
  'Tabs',
  'Tab',
  'Details',
  'Steps',
  'Step',
  'KeyValue',
  'Item',
  'BarChart',
  'Bar',
  'DataTable',
  'Divider',
  'Button',
  'Mermaid',
  'Diff',
  'CodeBlock',
  'Terminal',
  'Timeline',
  'Event',
  'FileTree',
  'Folder',
  'File',
  'Compare',
  'Option',
  'Table',
  'TableRow',
  'ReviewList',
  'Finding',
  'Checklist',
  'CheckItem',
  'Http',
  'Endpoint',
  'Request',
  'Response',
  'Log',
  'LogLine',
  'Sparkline',
  'DonutChart',
  'Slice',
  'Command',
  'FileRef',
  'Kbd',
  'StatusDot',
  'TagList',
  'Tag',
  'Rating',
  'Avatar',
  'LinkCard',
  'Banner',
  'Accordion',
  'AccordionItem',
  'Quote',
  'ProsCons',
  'Pro',
  'Con',
  'DefinitionList',
  'Def',
  'TestResults',
  'TestCase',
  'EnvVars',
  'Env',
  'Schema',
  'Field',
  'Changelog',
  'Change',
  'GitCommit',
  'Gauge',
  'Heatmap',
  'HeatRow',
  'Roadmap',
  'Milestone',
  'Pill',
  'CopyText',
  'Timestamp',
  'Breadcrumb',
  'Crumb',
  'ColorSwatch',
  'Pipeline',
  'Stage',
  'ServiceStatus',
  'Service',
  'AlertRule',
  'DependencyList',
  'Dep',
  'PermissionMatrix',
  'PermRow',
  'Benchmark',
  'BenchRow',
  'Trace',
  'Span',
  'SqlQuery',
  'Vulnerability',
  'Migration',
  'MigStep',
  'StatRow',
  'StatItem',
  'StackedBar',
  'Segment',
  'Funnel',
  'FunnelStep',
  'Scorecard',
  'ScoreRow',
  'Matrix',
  'MatrixCell',
  'Kanban',
  'KanbanColumn',
  'KanbanCard',
  'DecisionRecord',
  'ReleaseNotes',
  'ReleaseItem',
  'IssueCard',
  'PullRequest',
  'EmptyState',
  'FeatureGrid',
  'Feature',
  'PricingTable',
  'Plan',
  'ApiParamList',
  'Param',
  'KeyboardShortcuts',
  'Shortcut',
  'IdeaCard',
  'Feasibility',
  'FeasibilityItem',
  'ScopeFence',
  'InScope',
  'OutOfScope',
  'Later',
  'AssumptionList',
  'Assumption',
  'Hypothesis',
  'OpenQuestions',
  'Question',
  'TradeoffMatrix',
  'TradeoffRow',
  'UserJourney',
  'JourneyStage',
  'PriorityMap',
  'PriorityItem',
  'ConceptShift',
  'ShiftItem',
  'Wireframe',
  'WireRegion',
  'Region',
  'ProblemFrame',
  'Persona',
  'Scenario',
  'DecisionTree',
  'Branch',
  'NonGoals',
  'NonGoal',
  'RiskRegister',
  'RiskItem',
  'TracerBullet',
  'SlicePlan',
  'SliceItem',
  'SystemFlow',
  'FlowHop',
  'BlastRadius',
  'AffectedSurface',
  'DependencyMap',
  'DepLink',
  'SuccessCriteria',
  'Criterion',
  'RolloutPlan',
  'RolloutPhase',
  'EffortBreakdown',
  'EffortTask',
  'StateFlow',
  'StateNode',
  'JsonViewer',
  'BeforeAfter',
  'SplitDiff',
  'Walkthrough',
  'Slide',
  'Input',
  'Select',
  'Slider',
  'Toggle',
  'PageBreak',
  'NoPrint',
  'Slot',
  'SignalAction',
  ...DOVO_UI_DYNAMIC_EXPORTS,
  'useSignal',
  'useSignals',
  'emitSignal',
] as const

function injectDovoUiBindings(compiledJs: string): string {
  const importHeader = compiledJs
    .split('\n')
    .filter((line) => /^\s*import\b/.test(line))
    .join('\n')
  const toImport = DOVO_UI_EXPORTS.filter((name) => {
    const word = new RegExp(`\\b${name}\\b`)
    if (!word.test(compiledJs)) return false
    if (word.test(importHeader)) return false
    if (new RegExp(`\\b(?:function|class|const|let|var)\\s+${name}\\b`).test(compiledJs)) {
      return false
    }
    if (new RegExp(`\\bexport\\s+(?:const|let|var)\\s*\\{[^}]*\\b${name}\\b`).test(compiledJs)) {
      return false
    }
    return true
  })
  if (toImport.length === 0) return compiledJs
  return `import { ${toImport.join(', ')} } from 'dovo/ui';\n${compiledJs}`
}

async function compileMdxSource(source: string, filePath: string): Promise<string> {
  try {
    const compiled = await compileMdx(source, {
      jsx: false,
      development: false,
      remarkPlugins: [remarkGfm],
    })
    return injectDovoUiBindings(String(compiled))
  } catch (error) {
    throw new HttpError(
      400,
      `Could not compile MDX file ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * Compile a single-file or multi-file MDX artifact into a self-contained offline HTML preview
 * suitable for Dovo's opaque, networkless artifact sandbox.
 */
export async function compileMdxArtifact(
  input: { source: string } | { files: ArtifactBundleFile[]; entrypoint: string },
): Promise<string> {
  const files: ArtifactBundleFile[] =
    'files' in input
      ? input.files
      : [{ path: 'index.mdx', content: input.source, encoding: 'utf8' }]
  const entrypoint = 'files' in input ? input.entrypoint : 'index.mdx'

  const entries = new Map(files.map((file) => [file.path, file]))
  const consumed = new Set<string>([entrypoint])
  let totalBytes = 0
  for (const file of files) {
    totalBytes += Buffer.byteLength(file.content, 'utf8')
    if (totalBytes > ARTIFACT_MAX_BYTES)
      throw new HttpError(413, 'Artifact folder exceeds the 100 MB limit')
    artifactFileBytes(file)
  }

  const entry = entries.get(entrypoint)
  if (!entry || entry.encoding === 'base64' || !/\.mdx?$/i.test(entrypoint)) {
    throw new HttpError(400, 'Choose an .mdx entry file inside the artifact folder')
  }

  const resolveVirtualFile = (reference: string, from: string) => {
    let url: URL
    try {
      url = new URL(reference, `https://artifact.invalid/${from}`)
    } catch {
      throw new HttpError(400, `Invalid artifact resource: ${reference}`)
    }
    if (url.origin !== 'https://artifact.invalid') {
      throw new HttpError(400, `Include this resource in the artifact folder: ${reference}`)
    }
    let path: string
    try {
      path = decodeURIComponent(url.pathname).slice(1)
    } catch {
      throw new HttpError(400, `Invalid artifact resource: ${reference}`)
    }
    const candidates = [
      path,
      ...['.mdx', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '.css'].map((ext) => path + ext),
      ...['/index.mdx', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'].map(
        (suffix) => path + suffix,
      ),
    ]
    const found = candidates.map((candidate) => entries.get(candidate)).find((f) => f !== undefined)
    if (!found) throw new HttpError(400, `Missing artifact file: ${path}`)
    return found
  }

  let outputJs = ''
  let extraCss = ''
  try {
    const result = await build({
      stdin: {
        contents: MDX_ENTRY_BOOTSTRAP,
        loader: 'js',
        sourcefile: '__bootstrap__.js',
        resolveDir: '/',
      },
      bundle: true,
      minify: true,
      write: false,
      outdir: '/mdx-output',
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      legalComments: 'none',
      logLevel: 'silent',
      plugins: [
        {
          name: 'dovo-mdx-artifact',
          setup(builder) {
            preserveInlineCssUrls(builder)
            builder.onResolve({ filter: /^dovo\/ui$/ }, () => ({
              path: 'dovo/ui',
              namespace: 'dovo-ui',
            }))
            builder.onResolve({ filter: /^\.\/__entry__$/ }, () => ({
              path: entrypoint,
              namespace: 'artifact',
            }))
            builder.onResolve({ filter: /.*/ }, (args) => {
              if (ALLOWED_RUNTIME_MODULES.has(args.path)) {
                return { path: runtimeRequire.resolve(args.path) }
              }
              if (args.namespace === 'file' || args.namespace === '') {
                // Allow internal relative imports inside react / react-dom themselves
                if (args.importer && !args.importer.startsWith('__')) {
                  try {
                    const resolved = runtimeRequire.resolve(args.path, {
                      paths: [args.resolveDir],
                    })
                    return { path: resolved }
                  } catch {
                    // Fall through to strict rejection
                  }
                }
              }
              if (
                args.kind === 'url-token' ||
                args.kind === 'import-rule' ||
                /^(?:\.{1,2}\/|\/)/.test(args.path)
              ) {
                const from = args.namespace === 'artifact' ? args.importer : entrypoint
                const file = resolveVirtualFile(args.path, from)
                consumed.add(file.path)
                return {
                  path: file.path,
                  namespace: 'artifact',
                  suffix: new URL(args.path, 'https://artifact.invalid/').hash,
                  pluginData: { asset: args.kind === 'url-token' },
                }
              }
              return {
                errors: [
                  {
                    text: `Disallowed import "${args.path}". MDX artifacts only allow "react", "dovo/ui", and relative files inside the artifact folder.`,
                  },
                ],
              }
            })

            builder.onLoad({ filter: /.*/, namespace: 'dovo-ui' }, () => ({
              contents: loadDovoUiVirtualModule(),
              loader: 'js',
            }))

            builder.onLoad({ filter: /.*/, namespace: 'artifact' }, async (args) => {
              const file = entries.get(args.path)
              if (!file) return { errors: [{ text: `Missing artifact file: ${args.path}` }] }
              const ext = extension(file.path)
              if (ext === 'mdx') {
                const compiled = await compileMdxSource(
                  artifactFileBytes(file).toString('utf8'),
                  file.path,
                )
                return { contents: compiled, loader: 'js' }
              }
              const loaders: Record<string, Loader> = {
                js: 'js',
                mjs: 'js',
                ts: 'ts',
                jsx: 'jsx',
                tsx: 'tsx',
                css: 'css',
                json: 'json',
              }
              const loader = args.pluginData?.asset ? 'dataurl' : (loaders[ext] ?? 'dataurl')
              return { contents: artifactFileBytes(file), loader }
            })
          },
        },
      ],
    })

    const jsFile = result.outputFiles.find((file) => file.path.endsWith('.js'))
    outputJs = jsFile?.text ?? ''
    extraCss = result.outputFiles
      .filter((file) => file.path.endsWith('.css'))
      .map((file) => file.text)
      .join('\n')
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(
      400,
      `Could not build MDX artifact: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const safeCss = `${DOVO_MDX_UI_CSS}\n${extraCss}`.replace(/<\/style/gi, '\\3c /style')
  const safeJs = outputJs.replace(/<\/script/gi, '<\\/script')
  const bootstrap = artifactAssetBootstrapScript(files, entrypoint, consumed, [outputJs])
  const bootstrapTag = bootstrap
    ? `<script>${bootstrap.replace(/<\/script/gi, '<\\/script')}</script>`
    : ''
  const html = `<style>${safeCss}</style>${bootstrapTag}<div id="root"></div><script>${safeJs}</script>`

  if (Buffer.byteLength(html, 'utf8') > ARTIFACT_MAX_BYTES) {
    throw new HttpError(413, 'Artifact preview exceeds the 100 MB limit')
  }
  return html
}
