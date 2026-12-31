import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./build-android-release.sh', import.meta.url))
const mirror = fileURLToPath(new URL('./android-central-mirror.gradle', import.meta.url))
const kotlinFailure =
  "- Plugin Repositories (could not resolve plugin artifact 'org.jetbrains.kotlin.jvm:org.jetbrains.kotlin.jvm.gradle.plugin:2.2.0')"
const target = ':app:assembleRelease --build-cache -PreactNativeArchitectures=x86_64'

function build(t, failure, retryStatus = 0) {
  const cwd = mkdtempSync(join(tmpdir(), 'dovo-android-build-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(
    join(cwd, 'gradlew'),
    `#!/usr/bin/env bash
echo "$*" >> calls
if [[ -n "$4" ]]; then exit "$RETRY_STATUS"; fi
if [[ -n "$FAILURE" ]]; then echo "$FAILURE" >&2; exit 7; fi
`,
    { mode: 0o755 },
  )
  const result = spawnSync('bash', [script], {
    cwd,
    env: { ...process.env, FAILURE: failure, RETRY_STATUS: String(retryStatus) },
  })
  return {
    status: result.status,
    calls: readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n'),
  }
}

test('retries the same release once through the mirror on Kotlin plugin resolution failure', (t) => {
  assert.deepEqual(build(t, kotlinFailure), {
    status: 0,
    calls: [target, target + ' --init-script ' + mirror],
  })
})
test('keeps the second failure when Maven Central downloads fail twice', (t) => {
  assert.deepEqual(
    build(t, "Could not GET 'https://repo.maven.apache.org/maven2/example.jar'.", 9),
    {
      status: 9,
      calls: [target, target + ' --init-script ' + mirror],
    },
  )
})
test('retries through the mirror when Gradle Plugin Portal downloads fail', (t) => {
  assert.deepEqual(
    build(
      t,
      "Could not get resource 'https://plugins.gradle.org/m2/org/jetbrains/kotlin/kotlin-gradle-plugins-bom/2.2.10/kotlin-gradle-plugins-bom-2.2.10.pom'.",
    ),
    {
      status: 0,
      calls: [target, target + ' --init-script ' + mirror],
    },
  )
})
test('mirror init script prepends Google Maven Central mirror to plugin and buildscript repositories', () => {
  const initScript = readFileSync(mirror, 'utf8')
  assert.match(initScript, /prependMirror\(settings\.pluginManagement\.repositories\)/)
  assert.match(initScript, /prependMirror\(settings\.buildscript\.repositories\)/)
  assert.match(initScript, /prependMirror\(project\.buildscript\.repositories\)/)
})
test('successful builds and compiler failures never switch repositories', (t) => {
  assert.deepEqual(build(t, ''), { status: 0, calls: [target] })
  assert.deepEqual(build(t, 'Execution failed for task :app:compileReleaseKotlin.'), {
    status: 7,
    calls: [target],
  })
})
