import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  lockedUseEntitlementsForPath,
  lockedUseSigningEntries,
  prepareLockedUse,
  toolInfoPlist,
} from './locked-use.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const native = join(root, 'apps/desktop/native/locked-use')
const source = (name) => readFileSync(join(native, name), 'utf8')
const entry = 'com.dovo.studio.locked-use'
const ruleCases = JSON.parse(source('unlock-rule-cases.json'))
const developerId = 'Developer ID Application: Dovo (ABCDE12345)'

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-locked-use-packaging-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('stages every component and rebuilds only when an input changes', async (t) => {
  const directory = await temporary(t)
  await cp(native, join(directory, 'apps/desktop/native/locked-use'), { recursive: true })
  const commands = []
  const run = (_command, args) => {
    if (args.includes('--version')) return 'swift 6.4'
    commands.push(args)
  }
  const prepare = (signIdentity, teamId) =>
    prepareLockedUse({
      rootDir: directory,
      platform: 'darwin',
      arch: 'arm64',
      signIdentity,
      teamId,
      run,
    })

  const { available, bundle, teamId } = await prepare(developerId)
  assert.deepEqual([available, teamId], [true, 'ABCDE12345'])
  assert.equal(bundle, join(directory, 'work/locked-use/darwin-arm64/bundle'))
  assert.deepEqual(readdirSync(bundle).sort(), [
    'DovoLockedUse.bundle',
    'build.json',
    'com.dovo.studio.locked-use.broker.plist',
    'install-locked-use.sh',
    'uninstall-locked-use.sh',
  ])
  assert.ok(existsSync(join(bundle, 'DovoLockedUse.bundle/Contents/Info.plist')))
  assert.match(
    await readFile(join(bundle, 'install-locked-use.sh'), 'utf8'),
    /team_id='ABCDE12345'/,
  )
  assert.equal((await stat(join(bundle, 'install-locked-use.sh'))).mode & 0o777, 0o755)
  assert.deepEqual(
    commands.map((args) => args[args.indexOf('-o') + 1].slice(bundle.length + 1)),
    [
      'DovoLockedUse.bundle/Contents/MacOS/DovoLockedUse',
      'dovo-locked-use-broker',
      'dovo-locked-use-guard',
    ],
  )
  assert.ok(commands.every((args) => args.includes('arm64-apple-macos13.0')))

  await prepare(developerId)
  // The same team named by APPLE_TEAM_ID instead of by the identity.
  await prepare('Dovo', 'ABCDE12345')
  assert.equal(commands.length, 3)
  // An unsigned build ignores APPLE_TEAM_ID, so its installer refuses to run.
  assert.equal((await prepare(null, 'ABCDE12345')).teamId, null)
  assert.equal(commands.length, 6)
  assert.match(await readFile(join(bundle, 'install-locked-use.sh'), 'utf8'), /__DOVO_TEAM_ID__/)
  await assert.rejects(prepare('Dovo', "X'; rm -rf /"), /Set APPLE_TEAM_ID/)
  await assert.rejects(prepare('Dovo', ''), /Set APPLE_TEAM_ID/)
})

test('builds nothing for Windows and Linux', async () => {
  const run = () => assert.fail('No compiler may run')
  for (const platform of ['linux', 'win32'])
    assert.deepEqual(await prepareLockedUse({ rootDir: root, platform, arch: 'x64', run }), {
      available: false,
    })
})

test('signs each file with its own identity and without the app entitlements', () => {
  const app = '/out/Dovo Studio.app'
  const files = lockedUseSigningEntries(app, root)
  assert.equal(files.length, 3)
  for (const { path, relativePath, entitlements, hardenedRuntime } of files) {
    assert.equal(hardenedRuntime, true)
    assert.equal(path, join(app, relativePath))
    // The kernel's entitlement parser rejects XML comments, and then the process cannot start.
    assert.match(readFileSync(entitlements, 'utf8'), /<plist version="1.0"><dict\/><\/plist>\s*$/)
    assert.doesNotMatch(readFileSync(entitlements, 'utf8'), /<!--/)
    assert.equal(lockedUseEntitlementsForPath(path, root), entitlements)
  }
  assert.equal(
    lockedUseEntitlementsForPath(`${app}/Contents/Resources/locked-use/DovoLockedUse.bundle`, root),
    join(native, 'entitlements.broker.plist'),
  )
  for (const other of ['MacOS/Dovo Studio', 'Resources/cua/cua-driver'])
    assert.equal(lockedUseEntitlementsForPath(`${app}/Contents/${other}`, root), undefined)
})

test('names match across the plug-in, broker, guard, scripts and signatures', () => {
  const service = `${entry}.broker`
  const [plugin, broker, guard] = lockedUseSigningEntries('', root).map((file) => file.identifier)
  assert.ok(source('Info.plist').includes(`<string>${plugin}</string>`))
  assert.ok(toolInfoPlist(broker).includes(`<string>${broker}</string>`))
  assert.ok(source('install-locked-use.sh').includes(plugin))
  assert.ok(source('dovo-locked-use-core.swift').includes(`guardIdentifier = "${guard}"`))
  for (const file of [
    'DovoLockedUsePlugin.m',
    'dovo-locked-use-core.swift',
    `${service}.plist`,
    'install-locked-use.sh',
    'uninstall-locked-use.sh',
  ])
    assert.ok(source(file).includes(service), file)
})

test('the plug-in can only allow a confirmed grant or deny', () => {
  const code = source('DovoLockedUsePlugin.m').replace(/\/\/.*$/gm, '')
  assert.doesNotMatch(code, /UserCanceled|kAuthorizationResultUndefined/)
  assert.deepEqual(code.match(/.*kAuthorizationResultAllow.*/g), [
    '      if (mechanism->consumes && BrokerAllowsUnlock()) result = kAuthorizationResultAllow;',
  ])
})

const hasSwift = spawnSync('swiftc', ['--version']).status === 0
test('the Swift broker core follows the shared rules', { skip: !hasSwift }, async (t) => {
  const directory = await temporary(t)
  const binary = join(directory, 'core-tests')
  execFileSync('swiftc', [
    '-swift-version',
    '5',
    join(native, 'dovo-locked-use-core.swift'),
    join(native, 'dovo-locked-use-core-tests.swift'),
    '-o',
    binary,
  ])
  const enrollment = {
    runtimeId: 'mac-1',
    deviceId: 'iphone',
    deviceName: 'iPhone',
    publicKey: Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'),
      Buffer.alloc(32, 7),
    ]).toString('base64'),
  }
  const challenge = {
    challengeId: 'challenge-1',
    nonce: 'n'.repeat(43),
    runtimeId: 'mac-1',
    taskId: 'task-1',
    turnId: 'turn-1',
    purpose: 'Check the build',
    scope: 'input',
    createdAt: '2026-12-27T12:00:00.000Z',
    expiresAt: '2026-12-27T12:02:00.000Z',
  }
  const spend = (name, { request = {}, change = {}, ...rest } = {}) => ({
    name,
    enrollment,
    now: '2026-12-27T12:00:00.000Z',
    validSignature: true,
    ...rest,
    request: {
      grantId: 'grant-1',
      deviceId: 'iphone',
      signature: Buffer.alloc(64, 1).toString('base64'),
      ...request,
      challenge: { ...challenge, ...change },
    },
  })
  const refused = {
    expired: [spend('expired', { now: '2026-12-27T12:02:00.000Z' }), /expired/],
    'valid for too long': [
      spend('', { change: { expiresAt: '2026-12-27T12:03:00.000Z' } }),
      /expired/,
    ],
    'unreadable expiry': [spend('', { change: { expiresAt: 'tomorrow' } }), /expired/],
    'spent nonce': [spend('', { spentNonce: challenge.nonce }), /already used/],
    'forged signature': [spend('', { validSignature: false }), /signature/],
    'short signature': [spend('', { request: { signature: 'AAAA' } }), /signature/],
    'unknown device': [spend('', { request: { deviceId: 'ipad' } }), /not enrolled/],
    'another Mac': [spend('', { change: { runtimeId: 'mac-2' } }), /not enrolled/],
    'short nonce': [spend('', { change: { nonce: 'n'.repeat(16) } }), /not valid/],
    'field with a newline': [spend('', { change: { taskId: 'task\nturn' } }), /not valid/],
    'unknown scope': [spend('', { change: { scope: 'admin' } }), /not valid/],
  }
  const cases = Object.values(refused).map(([input]) => input)
  const output = JSON.parse(
    execFileSync(binary, {
      input: JSON.stringify({
        rules: ruleCases.map(({ rule }) => rule),
        spends: [spend('valid'), ...cases],
      }),
      encoding: 'utf8',
    }),
  )

  ruleCases.forEach(({ name, added, removed }, index) => {
    for (const [action, expected] of [
      ['adding', added],
      ['removing', removed],
    ]) {
      const result = output[action][index]
      if (expected) assert.deepEqual(result.ok, expected, `${action}: ${name}`)
      else assert.ok(result.error, `${action} must refuse: ${name}`)
    }
  })
  assert.equal(
    output.payloads[0],
    `dovo-locked-use-v1\nmac-1\nchallenge-1\n${challenge.nonce}\ntask-1\nturn-1\ninput\n2026-12-27T12:02:00.000Z`,
  )
  assert.deepEqual(output.spends[0], { ok: { grant: 'grant-1', replayed: false } })
  Object.entries(refused).forEach(([name, [, message]], index) =>
    assert.match(output.spends[index + 1].error ?? 'accepted', message, name),
  )
  assert.deepEqual(output.readiness, {
    ready: true,
    notArmed: false,
    armExpired: false,
    noPrivacyScreen: false,
    neverReported: false,
    staleHeartbeat: false,
    consumed: false,
    closing: false,
    expired: false,
    otherUser: false,
    noConsoleUser: false,
    locksWithGuard: false,
    locksWithoutGuard: true,
    unusedLockIsFinal: true,
    lockIsFinalWhileOpening: false,
    lockIsFinalAfterOpening: true,
  })
})

/** Stand-ins for the macOS tools the root scripts call. The rule database is a JSON file. */
const shims = {
  id: `[ "$1" = -u ] && { [ -n "$2" ] && echo 501 || echo 0; }`,
  stat: 'echo dominic',
  launchctl: `echo "launchctl $*" >>"$FAKE/log"
case "$1" in asuser) shift 2; exec "$@" ;; print) [ ! -e "$FAKE/no-daemon" ] && echo 'state = running' ;; esac`,
  sudo: 'shift 2; exec "$@"',
  sysadminctl: `[ -e "$FAKE/slow-lock" ] && echo 'screenLock delay is 300 seconds' >&2 || echo 'screenLock delay is immediate' >&2`,
  // The requirement is the argument after -R, and exactly one = marks it as text.
  codesign: `while [ "$1" != -R ]; do shift || exit 2; done
case "$2" in '=anchor apple generic and identifier '*) ;; *) exit 2 ;; esac
echo "codesign $(basename "$3")" >>"$FAKE/log"
[ ! -e "$FAKE/bad-signature" ]`,
  sleep: ':',
  chown: ':',
  ditto: 'mkdir -p "$(dirname "$2")"; cp -R "$1" "$2"',
  install: 'cp "$7" "$8"; chmod "$6" "$8"',
  security: `[ "$1" = authorizationdb ] || exit 1
echo "security $2 $3" >>"$FAKE/log"
case "$2" in
  read) cat "$FAKE/db/$3" ;;
  write) [ ! -e "$FAKE/read-only-db" ] && cat >"$FAKE/db/$3" ;;
  remove) rm "$FAKE/db/$3" ;;
esac`,
}
const buddyShim = `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs')
const [, , , command, file] = process.argv
const [verb, path] = command.split(' ')
const [, key, index] = path.split(':')
const plist = JSON.parse(readFileSync(file, 'utf8'))
const value = index === undefined ? plist[key] : [plist[key]].flat()[index]
if (value === undefined || plist.class !== 'rule') process.exit(1)
if (verb === 'Print') console.log(value)
else {
  if (index === undefined) delete plist[key]
  else plist[key].splice(Number(index), 1)
  writeFileSync(file, JSON.stringify(plist))
}
`
const merged = ruleCases.find(({ name }) => name === 'a rule that already names Dovo').rule
const stock = ruleCases[0].rule

/** Runs the shipped scripts with macOS paths moved into a temporary directory. */
async function fakeMac(t, rule) {
  const fake = await temporary(t)
  const bin = join(fake, 'bin')
  const source = join(fake, 'source')
  for (const path of [
    bin,
    source,
    join(fake, 'db'),
    join(fake, 'private/var/root'),
    join(fake, 'Library/LaunchDaemons'),
  ])
    await mkdir(path, { recursive: true })
  const executable = async (path, text) => {
    await writeFile(path, text)
    await chmod(path, 0o755)
  }
  for (const [name, body] of Object.entries(shims))
    await executable(join(bin, name), `#!/bin/bash\n${body}\n`)
  await writeFile(join(bin, 'package.json'), '{"type":"commonjs"}')
  await executable(join(bin, 'PlistBuddy'), buddyShim)
  for (const name of ['install-locked-use.sh', 'uninstall-locked-use.sh'])
    await executable(
      join(source, name),
      readFileSync(join(native, name), 'utf8')
        .replace('__DOVO_TEAM_ID__', 'ABCDE12345')
        .replace('PATH=/usr/bin', `PATH=${bin}:/usr/bin`)
        .replaceAll('/usr/libexec/PlistBuddy', join(bin, 'PlistBuddy'))
        .replaceAll('/private/var/root', join(fake, 'private/var/root'))
        .replaceAll('/Library/', `${fake}/Library/`),
    )
  await cp(
    join(native, 'com.dovo.studio.locked-use.broker.plist'),
    join(source, 'com.dovo.studio.locked-use.broker.plist'),
  )
  await mkdir(join(source, 'DovoLockedUse.bundle'))
  await writeFile(join(source, 'DovoLockedUse.bundle/binary'), '')
  await writeFile(join(source, 'dovo-locked-use-guard'), '')
  await writeFile(join(fake, 'merged'), JSON.stringify(merged))
  await executable(
    join(source, 'dovo-locked-use-broker'),
    `#!/bin/bash
if [ "$1" = can-lock-immediately ]; then
  [ ! -e "$FAKE/no-immediate-lock" ]
  exit $?
fi
echo "broker $1" >>"$FAKE/log"
echo '{}' >"$FAKE/db/${entry}"
cp "$FAKE/merged" "$FAKE/db/system.login.screensaver"
[ ! -e "$FAKE/rule-fails" ]
`,
  )
  await writeFile(join(fake, 'db/system.login.screensaver'), JSON.stringify(rule))
  return {
    path: (name) => join(fake, name),
    flag: (name) => writeFile(join(fake, name), ''),
    run: (script) =>
      spawnSync('bash', [join(source, `${script}-locked-use.sh`)], {
        env: { ...process.env, FAKE: fake },
        encoding: 'utf8',
      }),
    rule: () => JSON.parse(readFileSync(join(fake, 'db/system.login.screensaver'), 'utf8')),
    hasRight: () => existsSync(join(fake, 'db', entry)),
    installed: () =>
      readdirSync(join(fake, 'Library'), { recursive: true, withFileTypes: true })
        .filter((file) => file.isFile())
        .map((file) => file.name)
        .sort(),
    log: () =>
      existsSync(join(fake, 'log')) ? readFileSync(join(fake, 'log'), 'utf8').split('\n') : [],
    leftovers: () => readdirSync(join(fake, 'private/var/root')),
  }
}

test('installs, changes the unlock rule last, and removes everything again', async (t) => {
  const system = await fakeMac(t, stock)
  const install = system.run('install')
  assert.equal(install.status, 0, install.stderr)
  assert.deepEqual(system.installed(), [
    'binary',
    'com.dovo.studio.locked-use.broker.plist',
    'dovo-locked-use-broker',
    'uninstall-locked-use.sh',
  ])
  assert.deepEqual(
    system.log().filter((line) => line.startsWith('codesign')),
    [
      'codesign DovoLockedUse.bundle',
      'codesign dovo-locked-use-broker',
      'codesign dovo-locked-use-guard',
    ],
  )
  assert.equal(system.log().filter(Boolean).at(-1), 'broker install-rule')
  assert.deepEqual(system.rule(), merged)

  const uninstall = system.run('uninstall')
  assert.equal(uninstall.status, 0, uninstall.stderr)
  assert.deepEqual(system.rule(), stock)
  assert.equal(system.hasRight(), false)
  assert.deepEqual(system.installed(), [])
  assert.deepEqual(system.leftovers(), [])
  assert.equal(system.run('uninstall').status, 0)
  assert.deepEqual(system.rule(), stock)
})

test('installs with a delayed screen lock when SACLockScreenImmediate is available', async (t) => {
  const system = await fakeMac(t, stock)
  await system.flag('slow-lock')
  const result = system.run('install')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(system.rule(), merged)
})

for (const [name, flags, message] of [
  [
    'a delayed screen lock without immediate lock support',
    ['no-immediate-lock', 'slow-lock'],
    /require the password immediately/,
  ],
  ['an invalid signature', ['bad-signature'], /signature .* is not valid/],
])
  test(`refuses ${name} before it changes anything`, async (t) => {
    const system = await fakeMac(t, stock)
    for (const flag of flags) await system.flag(flag)
    const result = system.run('install')
    assert.equal(result.status, 1)
    assert.match(result.stderr, message)
    assert.deepEqual(system.installed(), [])
    assert.deepEqual(system.rule(), stock)
    assert.deepEqual(system.leftovers(), [])
  })

for (const [flag, reached] of [
  ['no-daemon', 'launchctl print system/com.dovo.studio.locked-use.broker'],
  ['rule-fails', 'broker install-rule'],
])
  test(`rolls back when installation stops at ${flag}`, async (t) => {
    const system = await fakeMac(t, stock)
    await system.flag(flag)
    const result = system.run('install')
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Removing the partial installation/)
    assert.ok(system.log().includes(reached))
    assert.deepEqual(system.rule(), stock)
    assert.deepEqual(system.installed(), [])
    assert.equal(system.hasRight(), false)
  })

for (const { name, rule, removed } of ruleCases.filter(({ rule }) => rule.class === 'rule'))
  test(`the recovery script handles ${name}`, async (t) => {
    const system = await fakeMac(t, rule)
    const result = system.run('uninstall')
    if (removed) assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(system.rule(), removed ?? rule)
  })

test('keeps the plug-in when macOS refuses the restored rule', async (t) => {
  const system = await fakeMac(t, stock)
  assert.equal(system.run('install').status, 0)
  await system.flag('read-only-db')
  const result = system.run('uninstall')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Nothing was removed/)
  assert.equal(system.installed().length, 4)
  assert.deepEqual(system.rule(), merged)
})

test('refuses a redirected install directory', async (t) => {
  const system = await fakeMac(t, stock)
  await mkdir(system.path('elsewhere'))
  await mkdir(system.path('Library/Application Support'))
  await symlink(system.path('elsewhere'), system.path('Library/Application Support/Dovo Studio'))
  const result = system.run('install')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /is a symbolic link/)
  assert.deepEqual(readdirSync(system.path('elsewhere')), [])
  assert.deepEqual(system.rule(), stock)
})

test('launchd starts the broker from the path the installer uses', () => {
  const support = '/Library/Application Support/Dovo Studio/locked-use'
  assert.ok(
    source(`${entry}.broker.plist`).includes(`<string>${support}/dovo-locked-use-broker</string>`),
  )
  assert.ok(source('dovo-locked-use-broker.swift').includes(`"${support}"`))
  assert.ok(source('uninstall-locked-use.sh').includes(`rm -rf '${support}'`))
  assert.ok(source('README.md').includes(`"${support}/uninstall-locked-use.sh"`))
})

for (const name of ['install-locked-use.sh', 'uninstall-locked-use.sh'])
  test(`${name} is valid bash`, () => {
    const result = spawnSync('bash', ['-n', join(native, name)], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  })

const plistCheck = [
  ['plutil', '-lint'],
  ['xmllint', '--noout', '--nonet'],
  ['python3', '-Ic', 'import plistlib, sys; plistlib.load(open(sys.argv[1], "rb"))'],
].find(([command]) => !spawnSync(command, ['--help']).error)
test('every property list is valid', { skip: !plistCheck }, async (t) => {
  const generated = join(await temporary(t), 'tool.plist')
  await writeFile(generated, toolInfoPlist('com.dovo.studio.locked-use.guard'))
  const files = readdirSync(native).filter((name) => name.endsWith('.plist'))
  assert.equal(files.length, 4)
  const [command, ...args] = plistCheck
  for (const file of [generated, ...files.map((name) => join(native, name))]) {
    const result = spawnSync(command, [...args, file], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr || result.stdout)
  }
})

test('guard submits loginwindow unlock unattended and never triggers display-dim grace period during relock', () => {
  const guard = source('dovo-locked-use-guard.swift')
  const activateBlock = guard.slice(
    guard.indexOf('private func activate()'),
    guard.indexOf('private func waitForUnlock('),
  )
  assert.ok(activateBlock.includes('scheduleLoginWindowSubmit('))
  assert.ok(activateBlock.includes('canSubmitUnlock'))
  assert.ok(activateBlock.includes('CGEvent(keyboardEventSource:'))
  assert.ok(!activateBlock.includes('"/usr/bin/pmset"'))

  const endBlock = guard.slice(
    guard.indexOf('func end(_ reason: String)'),
    guard.indexOf('private func lockScreen()'),
  )
  assert.ok(endBlock.includes('finish(self.grantId)'))
  assert.ok(!endBlock.includes('"/usr/bin/pmset"'))
})
