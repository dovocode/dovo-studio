import { expect, it } from 'vite-plus/test'
import { decodeResult } from '../../shared/schema.js'
import { normalizeBranchPrefix, runtimePreferencesSchema } from './runtime.js'

it('defaults new preferences and accepts only Git-safe branch prefixes', () => {
  const defaults = decodeResult(runtimePreferencesSchema, {})
  expect(defaults.success && defaults.data).toMatchObject({
    branchPrefix: 'dovo/',
    enableWorktreeCopyOnWrite: true,
    enableStandbyWorktrees: true,
    allowWebRequests: false,
    autoArchiveDays: 0,
    settleOnPullClose: false,
    autoLinkPullRequests: true,
    activityRetentionDays: 90,
    enableArtifacts: false,
    enableAgentSubthreadRouting: false,
    enableCodeReviews: false,
    enableAutoProjectSelection: false,
    enableSmartModelSelection: false,
    autoProjectModelSelection: 'inherit',
    enablePullRequestWatching: false,
    enableGithubEventStreams: false,
    enablePullRequestBabysitting: false,
    enablePipelineWatching: false,
    enableLinkedProjectsTool: true,
    enableStudioPeerRegistration: true,
    enableStudioThreads: false,
    enableStudioAutomations: false,
    enableStudioBrowsers: false,
    enableStudioUI: false,
    enableStudioDiagnostics: false,
    settledArtifactRetention: 'forever',
    archivedArtifactRetention: 'forever',
  })
  const valid = (branchPrefix: string) =>
    decodeResult(runtimePreferencesSchema, { branchPrefix }).success
  for (const prefix of ['', 'dovo/', 'feature/', 'team/me/', 'v1.2/'])
    expect(valid(prefix)).toBe(true)
  for (const prefix of ['bad', '../x/', 'a b/', '-x/', 'x//', 'a..b/', 'x.lock/', 'x./'])
    expect(valid(prefix)).toBe(false)
  expect(normalizeBranchPrefix(' feature ')).toEqual({ prefix: 'feature/', valid: true })
  expect(normalizeBranchPrefix('')).toEqual({ prefix: '', valid: true })
  expect(normalizeBranchPrefix('a b')).toMatchObject({ valid: false })
})
