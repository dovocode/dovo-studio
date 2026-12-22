import { execFile } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type {
  IosDeployConfigResult,
  IosDeployConfigUpdate,
  IosDeployRepoCandidate,
  IosDeployTeamCandidate,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { iosDeploymentConfigured } from './device-readiness.js'
import { allowedIosDeployOrigins } from './ios-device-deploy.js'

const exec = promisify(execFile)
const teamIdPattern = /^[A-Z0-9]{10}$/

export type RepositoryEntry = { path: string; name?: string }

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function parseXcodeTeamsPlist(plistJson: unknown): Map<string, string> {
  const teams = new Map<string, string>()
  const root = asRecord(plistJson)
  if (!root) return teams

  const byId = asRecord(root.IDEProvisioningTeamByIdentifier)
  if (byId) {
    for (const [id, entry] of Object.entries(byId)) {
      if (!teamIdPattern.test(id)) continue
      const record = asRecord(entry)
      const name = typeof record?.teamName === 'string' ? record.teamName.trim() : ''
      teams.set(id, name || id)
    }
  }

  const byAccount = root.IDEProvisioningTeams
  const addTeamEntry = (entry: unknown) => {
    const record = asRecord(entry)
    const id =
      typeof record?.teamID === 'string'
        ? record.teamID.trim()
        : typeof record?.teamId === 'string'
          ? record.teamId.trim()
          : ''
    if (!teamIdPattern.test(id)) return
    const name = typeof record?.teamName === 'string' ? record.teamName.trim() : ''
    if (!teams.has(id) || (name && teams.get(id) === id)) teams.set(id, name || id)
  }
  if (Array.isArray(byAccount)) {
    for (const entry of byAccount) addTeamEntry(entry)
  } else {
    const map = asRecord(byAccount)
    if (map) {
      for (const value of Object.values(map)) {
        if (Array.isArray(value)) {
          for (const entry of value) addTeamEntry(entry)
        } else {
          addTeamEntry(value)
        }
      }
    }
  }
  return teams
}

export function parseAppleDevelopmentCertTeamIds(pemBundle: string, now = Date.now()): Set<string> {
  const teams = new Set<string>()
  const blocks = pemBundle.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)
  if (!blocks) return teams
  for (const pem of blocks) {
    try {
      const cert = new X509Certificate(pem)
      const validTo = Date.parse(cert.validTo)
      if (!Number.isNaN(validTo) && validTo < now) continue
      for (const line of cert.subject.split('\n')) {
        const match = /^OU=([A-Z0-9]{10})$/.exec(line.trim())
        if (match) teams.add(match[1]!)
      }
    } catch {
      // Skip unreadable certificates in keychain output.
    }
  }
  return teams
}

export function parseMobileProvisionContent(raw: string): {
  teamId: string
  name: string
  isDovo: boolean
} | null {
  const start = raw.indexOf('<plist')
  const end = raw.indexOf('</plist>')
  if (start === -1 || end === -1 || end <= start) return null
  const xml = raw.slice(start, end + '</plist>'.length)
  const teamIdMatch =
    /<key>TeamIdentifier<\/key>\s*<array>\s*<string>([A-Z0-9]{10})<\/string>/i.exec(xml)
  if (!teamIdMatch) return null
  const teamId = teamIdMatch[1]!.toUpperCase()
  const teamNameMatch = /<key>TeamName<\/key>\s*<string>([^<]+)<\/string>/i.exec(xml)
  const appIdMatch = /<key>application-identifier<\/key>\s*<string>([^<]+)<\/string>/i.exec(xml)
  const appId = appIdMatch?.[1]?.trim() ?? ''
  const isDovo =
    appId === `${teamId}.com.dovo.studio` || appId.startsWith(`${teamId}.com.dovo.studio.`)
  return {
    teamId,
    name: teamNameMatch?.[1]?.trim() || teamId,
    isDovo,
  }
}

export function mergeDetectedTeams(
  xcodeTeams: ReadonlyMap<string, string>,
  identityTeams: ReadonlySet<string>,
  profiles: ReadonlyArray<{ teamId: string; name: string; isDovo: boolean }>,
): IosDeployTeamCandidate[] {
  const byId = new Map<string, IosDeployTeamCandidate>()
  const upsert = (teamId: string, name?: string) => {
    let entry = byId.get(teamId)
    if (!entry) {
      entry = {
        teamId,
        name: name?.trim() || teamId,
        hasSigningIdentity: false,
        hasDovoProfile: false,
      }
      byId.set(teamId, entry)
    } else if (name?.trim() && entry.name === entry.teamId) {
      entry.name = name.trim()
    }
    return entry
  }
  for (const [teamId, name] of xcodeTeams) upsert(teamId, name)
  for (const teamId of identityTeams) upsert(teamId).hasSigningIdentity = true
  for (const profile of profiles) {
    const entry = upsert(profile.teamId, profile.name)
    if (profile.isDovo) entry.hasDovoProfile = true
  }
  return [...byId.values()].sort(
    (a, b) =>
      Number(b.hasDovoProfile) - Number(a.hasDovoProfile) ||
      Number(b.hasSigningIdentity) - Number(a.hasSigningIdentity) ||
      a.name.localeCompare(b.name) ||
      a.teamId.localeCompare(b.teamId),
  )
}

async function gitOrigin(path: string): Promise<string | undefined> {
  try {
    const { stdout } = await exec('git', ['-C', path, 'remote', 'get-url', 'origin'], {
      timeout: 5000,
      maxBuffer: 64 * 1024,
    })
    return stdout.trim() || undefined
  } catch {
    return undefined
  }
}

async function detectRepositories(
  repositories: readonly RepositoryEntry[],
): Promise<IosDeployRepoCandidate[]> {
  const seen = new Set<string>()
  const candidates: Array<{ path: string; name: string }> = []
  const current = process.env.DOVO_IOS_DEPLOY_REPOSITORY?.trim()
  if (current && isAbsolute(current) && !seen.has(current)) {
    seen.add(current)
    candidates.push({ path: current, name: basename(current) || current })
  }
  for (const repo of repositories) {
    const path = repo.path.trim()
    if (!path || !isAbsolute(path) || seen.has(path)) continue
    seen.add(path)
    candidates.push({ path, name: repo.name?.trim() || basename(path) || path })
  }
  const results = await Promise.all(
    candidates.map(async (entry) => {
      const origin = await gitOrigin(entry.path)
      if (!origin || !allowedIosDeployOrigins.has(origin)) return null
      return { path: entry.path, name: entry.name, origin }
    }),
  )
  return results.filter((entry): entry is IosDeployRepoCandidate => entry !== null)
}

async function detectXcodeTeams(): Promise<Map<string, string>> {
  const plistPath = join(homedir(), 'Library/Preferences/com.apple.dt.Xcode.plist')
  try {
    const { stdout } = await exec('plutil', ['-convert', 'json', '-o', '-', plistPath], {
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
    })
    return parseXcodeTeamsPlist(JSON.parse(stdout))
  } catch {
    return new Map()
  }
}

async function detectSigningIdentityTeams(): Promise<Set<string>> {
  try {
    const { stdout } = await exec(
      'security',
      ['find-certificate', '-a', '-c', 'Apple Development', '-p'],
      { timeout: 5000, maxBuffer: 4 * 1024 * 1024 },
    )
    return parseAppleDevelopmentCertTeamIds(stdout)
  } catch {
    return new Set()
  }
}

async function detectProvisioningProfiles(): Promise<
  Array<{ teamId: string; name: string; isDovo: boolean }>
> {
  const directories = [
    join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles'),
    join(homedir(), 'Library/MobileDevice/Provisioning Profiles'),
  ]
  const found: Array<{ teamId: string; name: string; isDovo: boolean }> = []
  for (const dir of directories) {
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch {
      continue
    }
    for (const file of entries) {
      if (!file.endsWith('.mobileprovision')) continue
      try {
        const content = await readFile(join(dir, file), 'latin1')
        const parsed = parseMobileProvisionContent(content)
        if (parsed) found.push(parsed)
      } catch {
        // Skip unreadable profiles.
      }
    }
  }
  return found
}

export async function persistIosDeployEnvFile(
  envFilePath: string,
  values: { repository?: string; teamId?: string },
) {
  let existing: Record<string, string> = {}
  try {
    const raw = await readFile(envFilePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'string') existing[key] = value
      }
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
  }
  if (values.repository) existing.DOVO_IOS_DEPLOY_REPOSITORY = values.repository
  else delete existing.DOVO_IOS_DEPLOY_REPOSITORY
  if (values.teamId) existing.DOVO_APPLE_TEAM_ID = values.teamId
  else delete existing.DOVO_APPLE_TEAM_ID

  await mkdir(dirname(envFilePath), { recursive: true })
  const temporary = `${envFilePath}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(existing), { mode: 0o600 })
  await chmod(temporary, 0o600)
  await rename(temporary, envFilePath)
}

export async function discoverIosDeployConfig(
  repositories: readonly RepositoryEntry[],
): Promise<IosDeployConfigResult> {
  const envFileConfigured = Boolean(process.env.DOVO_RUNTIME_ENV_FILE?.trim())
  if (process.platform !== 'darwin') {
    return {
      supported: false,
      configured: false,
      envFileConfigured,
      detectedRepositories: [],
      detectedTeams: [],
    }
  }
  const [detectedRepositories, xcodeTeams, identityTeams, profiles] = await Promise.all([
    detectRepositories(repositories),
    detectXcodeTeams(),
    detectSigningIdentityTeams(),
    detectProvisioningProfiles(),
  ])
  const repository = process.env.DOVO_IOS_DEPLOY_REPOSITORY?.trim() || undefined
  const teamId = process.env.DOVO_APPLE_TEAM_ID?.trim() || undefined
  return {
    supported: true,
    configured: iosDeploymentConfigured(),
    ...(repository ? { repository } : {}),
    ...(teamId ? { teamId } : {}),
    envFileConfigured,
    detectedRepositories,
    detectedTeams: mergeDetectedTeams(xcodeTeams, identityTeams, profiles),
  }
}

export async function saveIosDeployConfig(
  input: IosDeployConfigUpdate,
  repositories: readonly RepositoryEntry[],
): Promise<IosDeployConfigResult> {
  const repository = input.repository.trim()
  const teamId = input.teamId.trim().toUpperCase()
  const envFilePath = process.env.DOVO_RUNTIME_ENV_FILE?.trim()

  if (!repository && !teamId) {
    delete process.env.DOVO_IOS_DEPLOY_REPOSITORY
    delete process.env.DOVO_APPLE_TEAM_ID
    if (envFilePath) await persistIosDeployEnvFile(envFilePath, {})
    return discoverIosDeployConfig(repositories)
  }

  if (process.platform !== 'darwin')
    throw new HttpError(400, 'Signed iPhone deployment can only be configured on a Mac.')
  if (!repository || !teamId)
    throw new HttpError(
      400,
      'Provide both a Dovo Studio checkout path and a 10-character Apple Team ID, or clear both to disable.',
    )
  if (!isAbsolute(repository) || repository.includes('\0'))
    throw new HttpError(400, 'Choose an absolute path to a local Dovo Studio checkout.')
  if (!teamIdPattern.test(teamId))
    throw new HttpError(400, 'Apple Team ID must be 10 uppercase letters or digits.')

  const origin = await gitOrigin(repository)
  if (!origin || !allowedIosDeployOrigins.has(origin))
    throw new HttpError(
      400,
      'The selected checkout must be a Git repository whose origin points to dovocode/dovo-studio.',
    )

  process.env.DOVO_IOS_DEPLOY_REPOSITORY = repository
  process.env.DOVO_APPLE_TEAM_ID = teamId
  if (envFilePath) await persistIosDeployEnvFile(envFilePath, { repository, teamId })
  return discoverIosDeployConfig(repositories)
}
