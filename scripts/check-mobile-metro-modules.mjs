import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'

const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = join(root, 'apps/mobile')
const previousDirectory = process.cwd()
const temporary = await mkdtemp(join(tmpdir(), 'dovo-metro-modules-'))
const fixture = join(root, 'packages/studio-core', `.metro-modules-${process.pid}.js`)
try {
  process.chdir(mobile)
  const require = createRequire(join(mobile, 'package.json'))
  const clientRuntime = await import(require.resolve('@dovo/client-runtime'))
  assert.equal(typeof clientRuntime.ModelCatalogCache, 'function')
  assert.equal(typeof clientRuntime.imageEditorDocument, 'function')
  assert.equal(typeof clientRuntime.parseImageEditorResult, 'function')
  const metro = createRequire(require.resolve('@expo/metro-config'))('metro')
  const config = await require('@expo/metro-config').loadUserConfig({
    projectRoot: mobile,
    serverRoot: root,
  })
  // Exercise the production Hermes resolver/transformer without starting React Native.
  config.serializer.getModulesRunBeforeMainModule = () => []
  config.reporter = { update() {} }
  await writeFile(
    fixture,
    `
    import {parse} from 'jsonc-parser';
    import {Effect} from 'effect';
    import {jiraReader} from '@dovo/studio-core/jira-reads';
    import {Schema} from 'effect';
    import {changedFileFingerprint, decodeResult, snapshotSchema, syncFrameSchema, sharedSettingsSchema, browserProfileEmojiSchema} from '@dovo/protocol';
    const reviewFile={path:'mobile.ts',before:'old',after:'new',viewed:false};
    const reviewFingerprint=changedFileFingerprint(reviewFile);
    reviewFile.viewed=true;
    globalThis.metroReviewFingerprint={stable:changedFileFingerprint(reviewFile)===reviewFingerprint};
    reviewFile.after='changed';
    globalThis.metroReviewFingerprint.changed=changedFileFingerprint(reviewFile)!==reviewFingerprint;
    const hermesSnapshotInput = {
      revision: 1,
      owner: true,
      workspace: {
        version: 1,
        runtimeAddress: '',
        repositories: [],
        tasks: [],
        agents: [],
        automations: [],
      },
      approvals: [],
      questions: [],
      terminals: [],
      runs: [],
      devices: [],
      pendingDevices: [],
      defaults: {
        sharedBrowserProfiles: {
          entries: [
            {
              id: 'work',
              profile: { id: 'work', name: 'Work', emoji: '👩🏽‍💻' },
              updatedAt: 1,
              changeId: 'c1',
            },
          ],
        },
      },
    };
    globalThis.metroHermesEmojiOk = ['💼', '👩🏽‍💻', '🇳🇱', '1️⃣', '👨‍👩‍👧‍👦'].every((emoji) => decodeResult(browserProfileEmojiSchema, emoji).success);
    globalThis.metroHermesEmojiRejects = ['', 'work', '💼🏠', '🇳🇱🇺🇸'].every((value) => !decodeResult(browserProfileEmojiSchema, value).success);
    globalThis.metroHermesSnapshot = decodeResult(snapshotSchema, hermesSnapshotInput);
    globalThis.metroHermesSyncFrame = decodeResult(syncFrameSchema, {
      type: 'snapshot',
      epoch: 'e1',
      sequence: 1,
      tag: 't1',
      snapshot: hermesSnapshotInput,
    });
    globalThis.metroHermesSharedSettings = decodeResult(sharedSettingsSchema, []);
    globalThis.metroJiraRead = Effect.runPromise(jiraReader({}, 'paired/account/jira', () => Effect.succeed({value:{ok:true},readVersion:'b'.repeat(64)}))('/api/scm/work/options', {jiraSourceId:'jira'}, Schema.Struct({ok:Schema.Boolean})));
    import {readPullPage} from '@dovo/studio-core/pull-reads';
    globalThis.metroPullRead = Effect.runPromise(readPullPage({}, 'paired/account/repository', () => Effect.succeed({pulls:[],page:1,hasMore:false,readVersion:'a'.repeat(64)})));
    import {imageEditorDocument,parseImageEditorResult} from '../client-runtime/dist/images/image-editor.js';
    globalThis.metroEditorDocument = imageEditorDocument('data:image/png;base64,AA==');
    globalThis.metroEditorCancel = parseImageEditorResult({channel:'dovo-image-editor',type:'cancel'});
    globalThis.metroThemeResult = parse('{ /* theme */ "name": "Native theme", "colors": {}, }');
  `,
  )
  const output = join(temporary, 'modules.js')
  await metro.runBuild(config, {
    entry: fixture,
    out: output,
    platform: 'ios',
    customTransformOptions: { engine: 'hermes' },
    unstable_transformProfile: 'hermes-stable',
    dev: false,
    minify: true,
    maxWorkers: 2,
  })
  // Compile the production bundle with the bundled Hermes compiler when available on this OS
  // so regexes or syntax unsupported by Hermes fail CI before reaching a physical iPhone.
  const hermesBinDir =
    process.platform === 'linux'
      ? 'linux64-bin'
      : process.platform === 'darwin'
        ? 'osx-bin'
        : process.platform === 'win32'
          ? 'win64-bin'
          : null
  const reactNativeRequire = createRequire(require.resolve('react-native/package.json'))
  const hermesCompilerPkg = reactNativeRequire.resolve('hermes-compiler/package.json')
  const hermescPath = hermesBinDir
    ? join(
        dirname(hermesCompilerPkg),
        'hermesc',
        hermesBinDir,
        process.platform === 'win32' ? 'hermesc.exe' : 'hermesc',
      )
    : null
  if (hermescPath && existsSync(hermescPath)) {
    const bytecode = join(temporary, 'modules.hbc')
    execFileSync(hermescPath, ['-emit-binary', '-out', bytecode, output], {
      stdio: 'pipe',
    })
  }
  // Hermes on iOS/Android does not implement Intl.Segmenter. Strip it in the VM context so
  // any unguarded Intl.Segmenter usage in mobile-loaded protocol schemas fails CI.
  const hermesIntl = new Proxy(Intl, {
    get(target, prop, receiver) {
      if (prop === 'Segmenter') return undefined
      return Reflect.get(target, prop, receiver)
    },
    has(target, prop) {
      if (prop === 'Segmenter') return false
      return Reflect.has(target, prop)
    },
  })
  const context = {
    console,
    Intl: hermesIntl,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    TextEncoder,
    TextDecoder,
    process,
  }
  runInNewContext(await readFile(output, 'utf8'), context, { timeout: 10000 })
  assert.equal((await context.metroPullRead).page, 1)
  assert.equal((await context.metroJiraRead).ok, true)
  assert.equal(context.metroReviewFingerprint.stable, true)
  assert.equal(context.metroReviewFingerprint.changed, true)
  assert.equal(context.metroHermesEmojiOk, true)
  assert.equal(context.metroHermesEmojiRejects, true)
  assert.equal(context.metroHermesSnapshot.success, true)
  assert.equal(context.metroHermesSyncFrame.success, true)
  assert.equal(context.metroHermesSharedSettings.success, true)
  assert.equal(context.metroThemeResult.name, 'Native theme')
  assert.ok(context.metroEditorDocument.includes('Edit image'))
  assert.equal(context.metroEditorCancel.type, 'cancel')
  console.log(
    'Compiled model catalog, Hermes bytecode + Intl.Segmenter-free protocol schemas, production iOS PR and Jira readers, review fingerprints, theme parser and image editor exports load successfully.',
  )
} finally {
  process.chdir(previousDirectory)
  await rm(fixture, { force: true })
  await rm(temporary, { recursive: true, force: true })
}
