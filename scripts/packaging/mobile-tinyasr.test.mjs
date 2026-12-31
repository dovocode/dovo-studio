import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { androidTinyAsrRustflags } from './mobile-tinyasr.mjs'

const tinyAsrGradle = fileURLToPath(
  new URL('../../apps/mobile/modules/dovo-tinyasr/android/build.gradle', import.meta.url),
)

test('Android TinyASR Gradle config restricts CMake to prebuilt and requested ABIs', () => {
  const source = readFileSync(tinyAsrGradle, 'utf8')
  assert.match(source, /libdovo_tinyasr_mobile\.so/)
  assert.match(source, /findProperty\("reactNativeArchitectures"\)/)
  assert.match(source, /abiFilters\(\*tinyAsrAbis\)/)
  assert.match(source, /-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON/)
})

test('Android TinyASR Rust flags set DT_SONAME and 16KB page alignment', () => {
  const flags = androidTinyAsrRustflags()
  assert.match(flags, /-Clink-arg=-Wl,-soname,libdovo_tinyasr_mobile\.so/)
  assert.match(flags, /-Clink-arg=-Wl,-z,max-page-size=16384/)
  assert.equal(
    androidTinyAsrRustflags('-C debuginfo=1'),
    '-C debuginfo=1 -Clink-arg=-Wl,-soname,libdovo_tinyasr_mobile.so -Clink-arg=-Wl,-z,max-page-size=16384',
  )
})
