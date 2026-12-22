import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  discoverIosDeployConfig,
  mergeDetectedTeams,
  parseMobileProvisionContent,
  parseXcodeTeamsPlist,
  persistIosDeployEnvFile,
  saveIosDeployConfig,
} from './ios-deploy-config'

const dirs: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

it('parses Xcode teams from both IDEProvisioningTeamByIdentifier and IDEProvisioningTeams', () => {
  const teams = parseXcodeTeamsPlist({
    IDEProvisioningTeamByIdentifier: {
      VDXV4YX2UK: { teamName: 'Dovocode', teamType: 'Company/Organization' },
      INVALID: { teamName: 'Bad' },
    },
    IDEProvisioningTeams: {
      'user@example.com': [
        { teamID: 'VDXV4YX2UK', teamName: 'Duplicate' },
        { teamID: 'ABCDE12345', teamName: 'Personal Team' },
      ],
    },
  })
  expect([...teams.entries()]).toEqual([
    ['VDXV4YX2UK', 'Dovocode'],
    ['ABCDE12345', 'Personal Team'],
  ])
})

it('extracts team metadata and Dovo app match from mobileprovision payloads', () => {
  const dovo = parseMobileProvisionContent(
    `binary-prefix<plist version="1.0"><dict>
      <key>TeamIdentifier</key><array><string>VDXV4YX2UK</string></array>
      <key>TeamName</key><string>Dovocode</string>
      <key>Entitlements</key><dict>
        <key>application-identifier</key><string>VDXV4YX2UK.com.dovo.studio.keyboard</string>
      </dict>
    </dict></plist>binary-suffix`,
  )
  expect(dovo).toEqual({ teamId: 'VDXV4YX2UK', name: 'Dovocode', isDovo: true })

  const other = parseMobileProvisionContent(
    `<plist version="1.0"><dict>
      <key>TeamIdentifier</key><array><string>ABCDE12345</string></array>
      <key>TeamName</key><string>Other</string>
      <key>Entitlements</key><dict>
        <key>application-identifier</key><string>ABCDE12345.com.other.app</string>
      </dict>
    </dict></plist>`,
  )
  expect(other).toEqual({ teamId: 'ABCDE12345', name: 'Other', isDovo: false })
})

it('ranks detected teams with Dovo profiles first, then active signing identities', () => {
  const ranked = mergeDetectedTeams(
    new Map([
      ['AAAAAAAAAA', 'Alpha'],
      ['BBBBBBBBBB', 'Beta'],
      ['VDXV4YX2UK', 'Dovocode'],
    ]),
    new Set(['BBBBBBBBBB', 'VDXV4YX2UK']),
    [{ teamId: 'VDXV4YX2UK', name: 'Dovocode', isDovo: true }],
  )
  expect(ranked.map((t) => t.teamId)).toEqual(['VDXV4YX2UK', 'BBBBBBBBBB', 'AAAAAAAAAA'])
  expect(ranked[0]).toMatchObject({ hasDovoProfile: true, hasSigningIdentity: true })
  expect(ranked[1]).toMatchObject({ hasDovoProfile: false, hasSigningIdentity: true })
})

it('persists and clears iOS deploy keys in runtime-environment.json while preserving other keys and 0600 mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dovo-env-file-'))
  dirs.push(dir)
  const envFile = join(dir, 'runtime-environment.json')
  await writeFile(envFile, JSON.stringify({ DOVO_OWNER_TOKEN: 'keep-me' }), { mode: 0o600 })

  await persistIosDeployEnvFile(envFile, {
    repository: '/Users/dominic/Code/dovocode/dovo-studio',
    teamId: 'VDXV4YX2UK',
  })
  expect(JSON.parse(await readFile(envFile, 'utf8'))).toEqual({
    DOVO_OWNER_TOKEN: 'keep-me',
    DOVO_IOS_DEPLOY_REPOSITORY: '/Users/dominic/Code/dovocode/dovo-studio',
    DOVO_APPLE_TEAM_ID: 'VDXV4YX2UK',
  })
  expect((await stat(envFile)).mode & 0o777).toBe(0o600)

  await persistIosDeployEnvFile(envFile, {})
  expect(JSON.parse(await readFile(envFile, 'utf8'))).toEqual({ DOVO_OWNER_TOKEN: 'keep-me' })
})

it('returns supported: false on non-darwin hosts', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
  const config = await discoverIosDeployConfig([])
  expect(config).toEqual({
    supported: false,
    configured: false,
    envFileConfigured: Boolean(process.env.DOVO_RUNTIME_ENV_FILE),
    detectedRepositories: [],
    detectedTeams: [],
  })
})

it('validates, applies live in memory, persists, and reversibly clears config on darwin', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  const dir = await mkdtemp(join(tmpdir(), 'dovo-ios-config-'))
  dirs.push(dir)
  const repo = join(dir, 'dovo-studio')
  const other = join(dir, 'other-repo')
  execFileSync('git', ['init', repo], { stdio: 'ignore' })
  execFileSync('git', [
    '-C',
    repo,
    'remote',
    'add',
    'origin',
    'git@github.com:dovocode/dovo-studio.git',
  ])
  execFileSync('git', ['init', other], { stdio: 'ignore' })
  execFileSync('git', ['-C', other, 'remote', 'add', 'origin', 'git@github.com:other/repo.git'])

  const envFile = join(dir, 'runtime-environment.json')
  vi.stubEnv('DOVO_RUNTIME_ENV_FILE', envFile)
  vi.stubEnv('DOVO_IOS_DEPLOY_REPOSITORY', '')
  vi.stubEnv('DOVO_APPLE_TEAM_ID', '')

  await expect(
    saveIosDeployConfig({ repository: other, teamId: 'VDXV4YX2UK' }, []),
  ).rejects.toThrow('dovocode/dovo-studio')
  await expect(saveIosDeployConfig({ repository: repo, teamId: 'bad' }, [])).rejects.toThrow(
    '10 uppercase letters or digits',
  )
  await expect(saveIosDeployConfig({ repository: repo, teamId: '' }, [])).rejects.toThrow(
    'Provide both',
  )

  const saved = await saveIosDeployConfig({ repository: repo, teamId: 'vdxv4yx2uk' }, [
    { path: repo, name: 'dovo-studio' },
    { path: other, name: 'other' },
  ])
  expect(saved.supported).toBe(true)
  expect(saved.configured).toBe(true)
  expect(saved.repository).toBe(repo)
  expect(saved.teamId).toBe('VDXV4YX2UK')
  expect(saved.detectedRepositories).toEqual([
    { path: repo, name: 'dovo-studio', origin: 'git@github.com:dovocode/dovo-studio.git' },
  ])
  expect(process.env.DOVO_IOS_DEPLOY_REPOSITORY).toBe(repo)
  expect(process.env.DOVO_APPLE_TEAM_ID).toBe('VDXV4YX2UK')
  expect(JSON.parse(await readFile(envFile, 'utf8'))).toEqual({
    DOVO_IOS_DEPLOY_REPOSITORY: repo,
    DOVO_APPLE_TEAM_ID: 'VDXV4YX2UK',
  })

  const cleared = await saveIosDeployConfig({ repository: '', teamId: '' }, [{ path: repo }])
  expect(cleared.configured).toBe(false)
  expect(cleared.repository).toBeUndefined()
  expect(cleared.teamId).toBeUndefined()
  expect(process.env.DOVO_IOS_DEPLOY_REPOSITORY).toBeUndefined()
  expect(process.env.DOVO_APPLE_TEAM_ID).toBeUndefined()
  expect(JSON.parse(await readFile(envFile, 'utf8'))).toEqual({})
})
