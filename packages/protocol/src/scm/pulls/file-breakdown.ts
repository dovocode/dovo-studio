import type { PullDetail } from './pulls.js'
import type { TaskTurn } from '../../workspace.js'
import { checkpointFiles } from '../repositories/file-previews.js'

type File = Pick<PullDetail['files'][number], 'path' | 'attributes'>
export type FileKind = 'normal' | 'mocks' | 'tests' | 'docs' | 'generated'
export type ChangeTypeFile = File & {
  changeKind?: FileKind
  additions?: number | null
  deletions?: number | null
}

/** Keep missing/binary line counts selectable without inventing changed lines for them. */
export function changeTypeDistribution(
  files: readonly ChangeTypeFile[],
  weightBy: 'files' | 'lines' = 'files',
) {
  const counts = new Map<FileKind, number>(),
    lines = new Map<FileKind, number>()
  const count = (value: number | null | undefined) =>
    value != null && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  for (const file of files) {
    const kind = file.changeKind ?? pullFileKind(file)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    lines.set(kind, (lines.get(kind) ?? 0) + count(file.additions) + count(file.deletions))
  }
  const totalLines = [...lines.values()].reduce((sum, value) => sum + value, 0)
  const unit = weightBy === 'lines' && totalLines > 0 ? 'lines' : 'files'
  return {
    counts,
    lines,
    weights: unit === 'lines' ? lines : counts,
    unit,
    total: unit === 'lines' ? totalLines : files.length,
  }
}
const lockfiles = new Set([
  '.pnp.cjs',
  '.pnp.loader.mjs',
  'buf.lock',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'chart.lock',
  'composer.lock',
  'deno.lock',
  'flake.lock',
  'gemfile.lock',
  'gems.locked',
  'go.sum',
  'gradle.lockfile',
  'mise.lock',
  'mix.lock',
  'npm-shrinkwrap.json',
  'package-lock.json',
  'packages.lock.json',
  'pipfile.lock',
  'pnpm-lock.yaml',
  'podfile.lock',
  'poetry.lock',
  'pubspec.lock',
  'uv.lock',
  'yarn.lock',
])

/** Path conventions, as used by T3 Code: test support is separate from executable tests.
 * This is a review aid, not source analysis; explicit generated attributes take precedence. */
export function pullFileKind(file: File): FileKind {
  const path = file.path.replaceAll('\\', '/')
  const parts = path.split('/')
  const name = parts.pop() ?? ''
  const directories = new Set(parts.map((part) => part.toLowerCase()))
  const inside = (...names: string[]) => names.some((name) => directories.has(name))
  if (
    file.attributes?.generated ||
    lockfiles.has(name.toLowerCase()) ||
    /(?:^|\/)graph\/model\/models_gen\.go$/.test(path) ||
    /\.(?:generated|gen)\.|\.g\.dart$|\.pb\.(?:go|cc|h)$|_pb2(?:_grpc)?\.py$|\.min\.(?:js|mjs|cjs|css)$|\.(?:js|css)\.map$/.test(
      name,
    ) ||
    inside('generated', '__generated__', '_generated')
  )
    return 'generated'
  if (
    /\.snap$|\.(?:mocks?|fixtures?|stubs?|fakes?)\.[^.]+$|^(?:mocks?|fixtures?|stubs?|fakes?)(?:[-_.A-Z]|$)/.test(
      name,
    ) ||
    inside(
      '__mocks__',
      '__fixtures__',
      '__snapshots__',
      'mock',
      'mocks',
      'fixture',
      'fixtures',
      'stubs',
      'fakes',
      'testdata',
    )
  )
    return 'mocks'
  if (/(?:^|\/)src\/main\/(?:java|kotlin)\/.*\.(?:java|kt|kts)$/.test(path)) return 'normal'
  if (
    /[._](?:test|spec|e2e|cy|eval)\.[^.]+$|^test_.+\.py$|^conftest\.py$|^(?:vitest|jest)\.setup\.[^.]+$/i.test(
      name,
    ) ||
    /(?:Tests?|Spec)\.(?:java|kt|kts|scala|groovy|cs|php|swift|m)$/.test(name) ||
    inside('__tests__', '__test__', 'test', 'tests', 'spec', 'specs', 'e2e', 'cypress', 'evals')
  )
    return 'tests'
  if (
    /\.(?:md|mdx|markdown|rst|adoc|txt)$/i.test(name) &&
    !/^(?:requirements.*|constraints.*|CMakeLists|robots|llms)\.txt$/i.test(name)
  )
    return 'docs'
  return 'normal'
}

/** Deduplicate paths within each checkout; the same path in another checkout is a different file. */
function fileGroupBreakdown(groups: readonly (readonly File[])[], total?: number | null) {
  const counts: Record<FileKind, number> = { normal: 0, mocks: 0, tests: 0, docs: 0, generated: 0 }
  let loaded = 0
  for (const files of groups) {
    const paths = new Set<string>()
    for (const file of files) {
      if (paths.has(file.path)) continue
      paths.add(file.path)
      counts[pullFileKind(file)]++
    }
    loaded += paths.size
  }
  const categories: readonly [FileKind, string][] = [
    ['normal', 'Code'],
    ['tests', 'Tests'],
    ['mocks', 'Mocks'],
    ['docs', 'Docs'],
    ['generated', 'Generated'],
  ]
  const summary = categories
    .filter(([kind]) => counts[kind] > 0)
    .map(([kind, label]) => `${label} ${counts[kind]}`)
    .join(' · ')
  return [summary, total != null && total > loaded ? `(${loaded} of ${total} files loaded)` : '']
    .filter(Boolean)
    .join(' ')
}

/** Count the complete file list, independently of PR diff display filters or review ordering. */
export function changedFileBreakdown(files: readonly File[], total?: number | null) {
  return fileGroupBreakdown([files], total)
}

/** Include saved/omitted paths and all linked checkouts in the turn's overview. */
export function checkpointFileBreakdown(
  checkpoint: Pick<NonNullable<TaskTurn['checkpoint']>, 'files' | 'omitted' | 'linked'> | undefined,
) {
  return checkpoint
    ? fileGroupBreakdown([
        checkpointFiles(checkpoint),
        ...(checkpoint.linked ?? []).map(checkpointFiles),
      ])
    : ''
}
