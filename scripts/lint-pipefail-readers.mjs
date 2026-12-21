import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Detect `set -o pipefail` (or `set -euo pipefail`) scripts and GitHub Actions workflow steps
 * that pipe into early-exit readers (`head`, `grep -q`, `grep -m`, `sed ... q`, `awk ... exit`),
 * which trigger SIGPIPE (exit 141) flakiness in CI.
 */

const PIPEFAIL_RE =
  /\bset\s+(?:-[a-zA-Z]*o\s+pipefail|-[a-zA-Z]*e[a-zA-Z]*o\s+pipefail|-o\s+pipefail)\b/
const EARLY_EXIT_READER_RE =
  /\|\s*(?:head\b|grep\s+(?:-[a-zA-Z]*[qm]|--quiet|--silent|--max-count)|sed\b[^|\n]*\bq\b|awk\b[^|\n]*\bexit\b)/
const SAFE_GUARD_RE = /\|\|\s*(?:true|:)\b|pipefail-ok/

function listCandidateFiles(repoRoot) {
  const results = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === 'build')
        continue
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) {
        walk(full)
      } else if (
        entry.endsWith('.sh') ||
        (dir.includes('.github/workflows') && /\.ya?ml$/.test(entry))
      ) {
        results.push(full)
      }
    }
  }
  walk(join(repoRoot, 'scripts'))
  walk(join(repoRoot, '.github/workflows'))
  return results
}

export function scanPipefailContent(relFile, content) {
  const findings = []
  const lines = content.split('\n')
  const isWorkflow = relFile.endsWith('.yml') || relFile.endsWith('.yaml')
  // GitHub Actions defaults bash `run:` steps to `bash -e {0}` (with pipefail on bash defaults in many runners);
  // flag explicit pipefail OR workflow steps that enable pipefail.
  let pipefailActive = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (isWorkflow && /^\s*-\s+(?:name|uses|run):/.test(line)) {
      pipefailActive = false
    }
    if (PIPEFAIL_RE.test(line)) {
      pipefailActive = true
    }
    if (pipefailActive && EARLY_EXIT_READER_RE.test(line) && !SAFE_GUARD_RE.test(line)) {
      findings.push({
        file: relFile,
        line: i + 1,
        snippet: trimmed.slice(0, 140),
      })
    }
  }
  return findings
}

export function lintPipefailReaders(repoRoot = process.cwd()) {
  const findings = []
  for (const full of listCandidateFiles(repoRoot)) {
    const rel = relative(repoRoot, full).replace(/\\/g, '/')
    const content = readFileSync(full, 'utf8')
    findings.push(...scanPipefailContent(rel, content))
  }
  return findings
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const findings = lintPipefailReaders(process.cwd())
  if (findings.length > 0) {
    console.error('Found pipefail + early-exit reader pipelines (risk of SIGPIPE exit 141):')
    for (const f of findings) {
      console.error(`  ${f.file}:${f.line}: ${f.snippet}`)
    }
    process.exit(1)
  }
  console.log('lint-pipefail-readers: 0 findings')
}
