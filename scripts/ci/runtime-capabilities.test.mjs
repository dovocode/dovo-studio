import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  PRODUCER_PATH,
  SCHEMA_PATH,
  SYNC_PRODUCER_PATH,
  collectCapabilityInventory,
  findMismatchRegressions,
  formatInventory,
} from './runtime-capabilities.mjs'

const repoRoot = resolve(import.meta.dirname, '../..')

function writeFixtureFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
}

function withFixture(files, fn) {
  const root = mkdtempSync(join(tmpdir(), 'dovo-runtime-capabilities-'))
  try {
    writeFixtureFiles(root, files)
    return fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function minimalFixture({
  schemaFields = '  demoFeatureSupported: Schema.optional(Schema.Literal(true)),',
  producerFields = '      demoFeatureSupported: true,',
  syncFile = null,
  extraFiles = {},
} = {}) {
  const files = {
    [SCHEMA_PATH]: `export const snapshotSchema = mutableStruct({
  revision: Schema.Number,
${schemaFields}
})
`,
    [PRODUCER_PATH]: `export function runtimeSnapshot() {
  return Effect.gen(function* () {
    const snapshot: RuntimeSnapshot = {
      revision: 1,
${producerFields}
    }
    return snapshot
  })
}
`,
    'packages/studio-core/src/demo-consumer.ts': `export function canUseDemo(snapshot?: { demoFeatureSupported?: boolean }) {
  if (!snapshot?.demoFeatureSupported) return 'Update this computer to use demo feature.'
  return 'ready'
}
`,
    'packages/studio-core/src/demo-consumer.test.ts': `import { expect, it } from 'vite-plus/test'
it('falls back on older runtimes without demoFeatureSupported', () => {
  expect({ demoFeatureSupported: undefined }).toBeDefined()
})
`,
    ...extraFiles,
  }
  if (syncFile !== null) files[SYNC_PRODUCER_PATH] = syncFile
  return files
}

await test('live repository capability inventory reports schema, producers, consumers, fallback evidence, and tests with zero new mismatches', () => {
  const inventory = collectCapabilityInventory(repoRoot)
  assert.ok(inventory.summary.total > 200, 'Expected full snapshot capability set')
  assert.ok(
    inventory.summary.consumed > 150,
    'Expected consumed capabilities across client surfaces',
  )
  assert.ok(inventory.summary.tested > 100, 'Expected test references across unit/browser suites')

  const internet = inventory.capabilities.find((cap) => cap.name === 'internetSetupSupported')
  assert.ok(internet, 'Expected internetSetupSupported in inventory')
  assert.equal(internet.schema.defined, true)
  assert.equal(internet.schema.optional, true)
  assert.equal(internet.producer.emitted, true)
  assert.ok(
    internet.producer.locations.some((loc) => loc.file === PRODUCER_PATH) &&
      internet.producer.locations.some((loc) => loc.file === SYNC_PRODUCER_PATH),
    'Expected both primary runtimeSnapshot and runtime-sync producer locations',
  )
  assert.ok(internet.consumers.length >= 2, 'Expected mobile and desktop/web consumers')
  assert.ok(
    internet.fallbackEvidence.kinds.includes('update-message') &&
      internet.fallbackEvidence.kinds.includes('guard-branch'),
    'Expected update-message and guard-branch fallback evidence',
  )
  assert.ok(internet.tests.length >= 2, 'Expected unit and browser tests')
  assert.ok(internet.fallbackEvidence.testFallbackFiles.length >= 1)
  assert.deepEqual(internet.mismatches, [])

  const liveRecovery = inventory.capabilities.find(
    (cap) => cap.name === 'terminalLiveRecoverySupported',
  )
  assert.ok(liveRecovery?.producer.emitted, 'Expected conditional spread producer to be parsed')
  assert.equal(liveRecovery.producer.locations[0]?.conditional, true)
  assert.ok(liveRecovery.consumers.length >= 1)

  const retired = inventory.capabilities.find((cap) => cap.name === 'threadReplicationVersion')
  assert.ok(retired)
  assert.equal(retired.schema.defined, true)
  assert.equal(retired.producer.emitted, false)
  assert.deepEqual(
    retired.mismatches.map((m) => m.kind),
    ['schema-missing-producer'],
  )

  const regression = findMismatchRegressions(inventory)
  assert.equal(
    regression.ok,
    true,
    `Unexpected new capability mismatches:\n${regression.newMismatches
      .map((m) => `  [${m.kind}] ${m.capability}: ${m.detail}`)
      .join('\n')}`,
  )
})

await test('accepts a valid capability with optional schema, producer, fallback consumer, and test reference', () => {
  withFixture(minimalFixture(), (root) => {
    const inventory = collectCapabilityInventory(root)
    assert.equal(inventory.summary.total, 1)
    assert.equal(inventory.summary.consumed, 1)
    assert.equal(inventory.summary.withFallbackEvidence, 1)
    assert.equal(inventory.summary.tested, 1)
    assert.equal(inventory.summary.withTestFallback, 1)
    const [cap] = inventory.capabilities
    assert.equal(cap.name, 'demoFeatureSupported')
    assert.deepEqual(cap.mismatches, [])
    const regression = findMismatchRegressions(inventory, {})
    assert.equal(regression.ok, true)
    assert.deepEqual(regression.newMismatches, [])
  })
})

await test('detects every structural and wiring mismatch kind as a regression', () => {
  withFixture(
    minimalFixture({
      schemaFields: [
        '  demoFeatureSupported: Schema.optional(Schema.Literal(true)),',
        '  requiredFlagSupported: Schema.Boolean,',
        '  schemaOnlySupported: Schema.optional(Schema.Literal(true)),',
        '  unconsumedFlagSupported: Schema.optional(Schema.Literal(true)),',
        '  noFallbackSupported: Schema.optional(Schema.Literal(true)),',
        '  dupFlagSupported: Schema.optional(Schema.Literal(true)),',
        '  dupFlagSupported: Schema.optional(Schema.Literal(true)),',
      ].join('\n'),
      producerFields: [
        '      demoFeatureSupported: true,',
        '      requiredFlagSupported: true,',
        '      producerOnlySupported: true,',
        '      unconsumedFlagSupported: true,',
        '      noFallbackSupported: true,',
        '      dupFlagSupported: true,',
        '      dupFlagSupported: true,',
      ].join('\n'),
      extraFiles: {
        'packages/extension-tasks/src/extra-consumer.ts': `export function readFlags(snapshot: Record<string, unknown>) {
  if (!snapshot?.requiredFlagSupported) return null
  if (!snapshot?.dupFlagSupported) return null
  const ghost = snapshot?.ghostFlagSupported
  const bare = snapshot?.noFallbackSupported
  return { ghost, bare }
}
`,
      },
    }),
    (root) => {
      const inventory = collectCapabilityInventory(root)
      const regression = findMismatchRegressions(inventory, {})
      assert.equal(regression.ok, false)
      const pairs = new Set(regression.newMismatches.map((m) => `${m.kind}:${m.capability}`))
      assert.ok(pairs.has('schema-non-optional:requiredFlagSupported'))
      assert.ok(pairs.has('schema-missing-producer:schemaOnlySupported'))
      assert.ok(pairs.has('producer-missing-schema:producerOnlySupported'))
      assert.ok(pairs.has('consumer-missing-schema:ghostFlagSupported'))
      assert.ok(pairs.has('unconsumed-capability:unconsumedFlagSupported'))
      assert.ok(pairs.has('consumer-missing-fallback:noFallbackSupported'))
      assert.ok(pairs.has('duplicate-schema-flag:dupFlagSupported'))
      assert.ok(pairs.has('duplicate-producer-flag:dupFlagSupported'))
    },
  )
})

await test('ratchet baseline allows known mismatches, flags new ones, and reports resolved baseline entries', () => {
  withFixture(
    minimalFixture({
      schemaFields: [
        '  demoFeatureSupported: Schema.optional(Schema.Literal(true)),',
        '  legacyOrphanSupported: Schema.optional(Schema.Literal(true)),',
        '  brandNewOrphanSupported: Schema.optional(Schema.Literal(true)),',
      ].join('\n'),
      producerFields: [
        '      demoFeatureSupported: true,',
        '      legacyOrphanSupported: true,',
        '      brandNewOrphanSupported: true,',
      ].join('\n'),
    }),
    (root) => {
      const inventory = collectCapabilityInventory(root)
      const baseline = {
        'unconsumed-capability': ['legacyOrphanSupported', 'alreadyFixedSupported'],
      }
      const regression = findMismatchRegressions(inventory, baseline)
      assert.equal(regression.ok, false)
      assert.deepEqual(
        regression.newMismatches.map((m) => `${m.kind}:${m.capability}`),
        ['unconsumed-capability:brandNewOrphanSupported'],
      )
      assert.deepEqual(
        regression.knownMismatches.map((m) => `${m.kind}:${m.capability}`),
        ['unconsumed-capability:legacyOrphanSupported'],
      )
      assert.deepEqual(regression.resolvedBaseline, [
        { kind: 'unconsumed-capability', capability: 'alreadyFixedSupported' },
      ])
    },
  )
})

await test('CLI supports --check, --format json/markdown, --capability, and fails non-zero on regressions', () => {
  const scriptPath = join(repoRoot, 'scripts/ci/runtime-capabilities.mjs')

  withFixture(minimalFixture(), (root) => {
    const pass = spawnSync(process.execPath, [scriptPath, '--root', root, '--check'], {
      encoding: 'utf8',
    })
    assert.equal(pass.status, 0, pass.stderr)
    assert.match(pass.stdout, /Regression check: PASS/)

    const jsonRun = spawnSync(
      process.execPath,
      [scriptPath, '--root', root, '--format', 'json', '--capability', 'demoFeatureSupported'],
      { encoding: 'utf8' },
    )
    assert.equal(jsonRun.status, 0, jsonRun.stderr)
    const parsed = JSON.parse(jsonRun.stdout)
    assert.equal(parsed.summary.total, 1)
    assert.equal(parsed.capabilities.length, 1)
    assert.equal(parsed.capabilities[0].name, 'demoFeatureSupported')
    assert.equal(parsed.regression.ok, true)

    const markdown = formatInventory(
      collectCapabilityInventory(root),
      {
        ok: true,
        newMismatches: [],
        knownMismatches: [],
        resolvedBaseline: [],
      },
      { format: 'markdown' },
    )
    assert.match(markdown, /^# Runtime Capability Inventory/m)
    assert.match(markdown, /\| `demoFeatureSupported` \|/)
  })

  withFixture(
    minimalFixture({
      producerFields: '      demoFeatureSupported: true,\n      undeclaredFlagSupported: true,',
    }),
    (root) => {
      const fail = spawnSync(process.execPath, [scriptPath, '--root', root, '--check'], {
        encoding: 'utf8',
      })
      assert.equal(fail.status, 1)
      assert.match(fail.stdout, /Regression check: FAIL/)
      assert.match(fail.stdout, /\[producer-missing-schema\] undeclaredFlagSupported/)
    },
  )

  const badArg = spawnSync(process.execPath, [scriptPath, '--format', 'xml'], {
    encoding: 'utf8',
  })
  assert.equal(badArg.status, 2)
  assert.match(badArg.stderr, /Unsupported --format/)
})
