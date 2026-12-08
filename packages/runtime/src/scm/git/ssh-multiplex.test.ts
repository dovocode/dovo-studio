import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  buildSshMultiplexCommand,
  isNetworkRemoteUrl,
  parseSshRemoteTarget,
  shellQuotePosix,
  SshMultiplexer,
  wrappableSshCommand,
} from './ssh-multiplex'

const disposers: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

describe('parseSshRemoteTarget', () => {
  it('parses SCP-style and ssh:// remotes into normalized host keys', () => {
    expect(parseSshRemoteTarget('git@github.com:dovocode/dovo-studio.git')).toBe(
      'git@github.com:22',
    )
    expect(parseSshRemoteTarget('git@GitHub.COM:owner/repo.git')).toBe('git@github.com:22')
    expect(parseSshRemoteTarget('github-work:owner/repo.git')).toBe('@github-work:22')
    expect(parseSshRemoteTarget('ssh://git@gitlab.example.com:2222/group/repo.git')).toBe(
      'git@gitlab.example.com:2222',
    )
    expect(parseSshRemoteTarget('git+ssh://git@bitbucket.org/team/repo.git')).toBe(
      'git@bitbucket.org:22',
    )
  })

  it('returns undefined for HTTP(S), git://, file://, and local filesystem paths', () => {
    expect(parseSshRemoteTarget('https://github.com/dovocode/dovo-studio.git')).toBeUndefined()
    expect(parseSshRemoteTarget('http://100.64.0.10:3000/team/repo.git')).toBeUndefined()
    expect(parseSshRemoteTarget('git://example.com/repo.git')).toBeUndefined()
    expect(parseSshRemoteTarget('file:///tmp/origin.git')).toBeUndefined()
    expect(parseSshRemoteTarget('/tmp/origin.git')).toBeUndefined()
    expect(parseSshRemoteTarget('./origin.git')).toBeUndefined()
    expect(parseSshRemoteTarget('../origin.git')).toBeUndefined()
    expect(parseSshRemoteTarget('~/origin.git')).toBeUndefined()
    expect(parseSshRemoteTarget('C:\\repos\\origin.git')).toBeUndefined()
    expect(parseSshRemoteTarget('')).toBeUndefined()
  })
})

describe('isNetworkRemoteUrl', () => {
  it('distinguishes network remotes from local paths and file:// URLs', () => {
    expect(isNetworkRemoteUrl('git@github.com:dovocode/dovo-studio.git')).toBe(true)
    expect(isNetworkRemoteUrl('ssh://git@github.com/dovocode/dovo-studio.git')).toBe(true)
    expect(isNetworkRemoteUrl('https://github.com/dovocode/dovo-studio.git')).toBe(true)
    expect(isNetworkRemoteUrl('http://192.168.1.5:3000/org/repo.git')).toBe(true)
    expect(isNetworkRemoteUrl('git://example.com/repo.git')).toBe(true)
    expect(isNetworkRemoteUrl('github-alias:org/repo.git')).toBe(true)

    expect(isNetworkRemoteUrl('file:///tmp/origin.git')).toBe(false)
    expect(isNetworkRemoteUrl('/tmp/origin.git')).toBe(false)
    expect(isNetworkRemoteUrl('./origin.git')).toBe(false)
    expect(isNetworkRemoteUrl('C:\\repos\\origin.git')).toBe(false)
    expect(isNetworkRemoteUrl('   ')).toBe(false)
  })
})

describe('shellQuotePosix & buildSshMultiplexCommand', () => {
  it('safely single-quotes socket paths and includes ControlMaster directives', () => {
    expect(shellQuotePosix("/tmp/dovo's ssh/sock")).toBe("'/tmp/dovo'\\''s ssh/sock'")
    const command = buildSshMultiplexCommand('/tmp/dovo-ssh-123/abcd', 120)
    expect(command).toContain('ControlMaster=auto')
    expect(command).toContain('ControlPersist=120')
    expect(command).toContain('ServerAliveInterval=15')
    expect(command).toContain('ServerAliveCountMax=2')
    expect(command).toContain("ControlPath='/tmp/dovo-ssh-123/abcd'")
  })
})

describe('SshMultiplexer', () => {
  it('creates a short, private socket shared per host on POSIX and cleans it up on dispose', async () => {
    const mux = new SshMultiplexer({ platform: 'linux', persistSeconds: 90 })
    disposers.push(() => mux.dispose())

    const first = await mux.environment('git@github.com:dovocode/dovo-studio.git', {})
    const second = await mux.environment('git@github.com:dovocode/other-repo.git', {})
    const otherHost = await mux.environment('ssh://git@gitlab.com:2222/team/repo.git', {})

    expect(first.target).toBe('git@github.com:22')
    expect(first.env?.GIT_SSH_COMMAND).toBeDefined()
    expect(second.env?.GIT_SSH_COMMAND).toBe(first.env?.GIT_SSH_COMMAND)
    expect(otherHost.target).toBe('git@gitlab.com:2222')
    expect(otherHost.env?.GIT_SSH_COMMAND).not.toBe(first.env?.GIT_SSH_COMMAND)

    const match = /ControlPath='([^']+)'/.exec(first.env!.GIT_SSH_COMMAND!)
    expect(match).not.toBeNull()
    const socketPath = match![1]!
    expect(Buffer.byteLength(socketPath, 'utf8')).toBeLessThanOrEqual(96)

    const dir = dirname(socketPath)
    const dirStat = await stat(dir)
    expect(dirStat.isDirectory()).toBe(true)
    expect(process.platform === 'win32' ? 0o700 : dirStat.mode & 0o777).toBe(0o700)

    await mux.dispose()
    await expect(stat(dir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await mux.environment('git@github.com:dovocode/dovo-studio.git', {})).toEqual({})
  })

  it('wraps plain ssh identity commands with isolated sockets per key while skipping custom scripts and existing mux', async () => {
    const linuxMux = new SshMultiplexer({ platform: 'linux' })
    disposers.push(() => linuxMux.dispose())

    const keyA =
      'ssh -o IdentitiesOnly=yes -o IdentityAgent=/run/agent.sock -i ~/.ssh/keyhold-org-a.pub'
    const keyB =
      'ssh -o IdentitiesOnly=yes -o IdentityAgent=/run/agent.sock -i ~/.ssh/keyhold-org-b.pub'
    const wrappedA = await linuxMux.environment('git@github.com:org-a/repo.git', {}, keyA)
    const wrappedA2 = await linuxMux.environment('git@github.com:org-a/other.git', {}, keyA)
    const wrappedB = await linuxMux.environment('git@github.com:org-b/repo.git', {}, keyB)

    expect(wrappedA.env?.GIT_SSH_COMMAND).toContain(keyA)
    expect(wrappedA.env?.GIT_SSH_COMMAND).toContain('ControlMaster=auto')
    expect(wrappedA2.env?.GIT_SSH_COMMAND).toBe(wrappedA.env?.GIT_SSH_COMMAND)
    expect(wrappedB.env?.GIT_SSH_COMMAND).toContain(keyB)
    // Distinct SSH identities on the same host MUST get distinct control sockets.
    expect(wrappedB.target).not.toBe(wrappedA.target)
    expect(wrappedB.env?.GIT_SSH_COMMAND).not.toBe(wrappedA.env?.GIT_SSH_COMMAND)

    // Custom wrapper scripts, shell compounds, and user-managed ControlMaster are left untouched.
    expect(wrappableSshCommand('/tmp/custom-ssh-wrapper.sh')).toBeUndefined()
    expect(wrappableSshCommand('ssh -i ~/.ssh/id && echo hi')).toBeUndefined()
    expect(wrappableSshCommand('ssh -o ControlMaster=yes -o ControlPath=/tmp/u')).toBeUndefined()
    expect(wrappableSshCommand('ssh -S /tmp/u')).toBeUndefined()
    expect(
      await linuxMux.environment('git@github.com:org/repo.git', {
        GIT_SSH_COMMAND: '/tmp/custom-ssh-wrapper.sh',
      }),
    ).toEqual({})
    expect(
      await linuxMux.environment('git@github.com:org/repo.git', {
        GIT_SSH_COMMAND: 'ssh -o ControlMaster=no',
      }),
    ).toEqual({})
    expect(
      await linuxMux.environment('git@github.com:org/repo.git', {
        GIT_SSH: '/usr/local/bin/custom-ssh',
      }),
    ).toEqual({})
    expect(
      await linuxMux.environment('git@github.com:org/repo.git', {}, '/opt/custom/git-ssh'),
    ).toEqual({})
  })

  it('respects Windows, non-SSH remotes, and socket length limits', async () => {
    const winMux = new SshMultiplexer({ platform: 'win32' })
    disposers.push(() => winMux.dispose())
    expect(await winMux.environment('git@github.com:org/repo.git', {})).toEqual({})

    const linuxMux = new SshMultiplexer({ platform: 'linux' })
    disposers.push(() => linuxMux.dispose())
    expect(await linuxMux.environment('https://github.com/org/repo.git', {})).toEqual({})
    expect(await linuxMux.environment('/tmp/local-origin.git', {})).toEqual({})

    const constrained = new SshMultiplexer({ platform: 'linux', maxSocketPathBytes: 10 })
    disposers.push(() => constrained.dispose())
    expect(await constrained.environment('git@github.com:org/repo.git', {})).toEqual({})
  })
})
