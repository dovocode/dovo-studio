import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { decideJobs, readWorkspacePackages } from './ci-changes.mjs'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const packages = readWorkspacePackages(root)

void test('skips heavy code and verification jobs for docs and changelog-only edits', () => {
  const decision = decideJobs(['README.md', 'docs/guide.md', 'changelog.d/fix-thing.md'], packages)
  assert.equal(decision.verification, false)
  assert.equal(decision.code, false)
  assert.equal(decision.unit, false)
  assert.equal(decision.browser, false)
  assert.equal(decision.design_system, false)
  assert.equal(decision.runtime_platform, false)
  assert.equal(decision.native_checks, false)
})

void test('runs verification jobs only when verification files or check.yml change', () => {
  const leanOnly = decideJobs(['verification/tla/Model.tla'], packages)
  assert.equal(leanOnly.verification, true)
  assert.equal(leanOnly.code, false)
  assert.equal(leanOnly.unit, false)
  assert.equal(leanOnly.browser, false)

  const workflowEdit = decideJobs(['.github/workflows/check.yml'], packages)
  assert.equal(workflowEdit.verification, true)
  assert.equal(workflowEdit.everything, true)
})

void test('mobile-only changes skip verification, design-system, runtime-mac, windows, and native-checks', () => {
  const decision = decideJobs(
    ['apps/mobile/src/screens/tasks.tsx', 'scripts/check-mobile-bots-browser.mjs'],
    packages,
  )
  assert.equal(decision.verification, false)
  assert.equal(decision.code, true)
  assert.equal(decision.unit, true)
  assert.equal(decision.browser, true)
  assert.equal(decision.design_system, false)
  assert.equal(decision.runtime_platform, false)
  assert.equal(decision.native_checks, false)
})

void test('shared design or protocol changes propagate transitively to dependents', () => {
  const designEdit = decideJobs(['packages/design/src/tokens.ts'], packages)
  assert.equal(designEdit.verification, false)
  assert.equal(designEdit.design_system, true)
  assert.equal(designEdit.runtime_platform, true)
  assert.equal(designEdit.native_checks, true)

  const siteEdit = decideJobs(['apps/site/src/app/globals.css'], packages)
  assert.equal(siteEdit.design_system, true)
  assert.equal(siteEdit.runtime_platform, false)
  assert.equal(siteEdit.native_checks, false)
})

void test('runtime changes trigger runtime_platform and native_checks but not design-system or verification', () => {
  const decision = decideJobs(['packages/runtime/src/services.ts'], packages)
  assert.equal(decision.verification, false)
  assert.equal(decision.unit, true)
  assert.equal(decision.browser, true)
  assert.equal(decision.runtime_platform, true)
  assert.equal(decision.native_checks, true)
  assert.equal(decision.design_system, false)
})

void test('fails open on unknown root files, lockfile edits, or missing diff base', () => {
  for (const files of [
    null,
    ['pnpm-lock.yaml'],
    ['apps/mobile/package.json'],
    ['unknown-root-file.txt'],
  ]) {
    const decision = decideJobs(files, packages)
    assert.equal(decision.everything, true)
    assert.equal(decision.unit, true)
    assert.equal(decision.browser, true)
    assert.equal(decision.design_system, true)
    assert.equal(decision.runtime_platform, true)
    assert.equal(decision.native_checks, true)
  }
  assert.equal(decideJobs(null, packages).verification, true)
  assert.equal(decideJobs(['pnpm-lock.yaml'], packages).verification, false)
})

void test('CI-only script edits run the check job without unnecessary platform or browser suites', () => {
  const decision = decideJobs(
    ['scripts/ci/ci-changes.mjs', 'scripts/ci/ci-changes.test.mjs'],
    packages,
  )
  assert.equal(decision.verification, false)
  assert.equal(decision.code, true)
  assert.equal(decision.unit, false)
  assert.equal(decision.browser, false)
  assert.equal(decision.design_system, false)
  assert.equal(decision.runtime_platform, false)
  assert.equal(decision.native_checks, false)
})
