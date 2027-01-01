import { describe, expect, it } from 'vite-plus/test'
import { parseSshConfig, readLocalSshConfig } from './ssh-config.js'

describe('parseSshConfig', () => {
  it('extracts concrete host aliases and ignores wildcards, negated patterns, and Match blocks', () => {
    const hosts = parseSshConfig(`
      # Global defaults
      Host *
        User ignored-global
        Port 2222

      Host mac-mini studio-mac # inline comment
        HostName 100.64.0.10
        User dominic
        Port 2202
        IdentityFile "~/.ssh/id_ed25519"

      Host !blocked.example *.internal
        HostName 10.0.0.1

      Match host mac-mini
        User override-ignored

      Host build-box
        HostName=build.tail.ts.net
        User=ci
    `)

    expect(hosts).toEqual([
      {
        alias: 'mac-mini',
        hostName: '100.64.0.10',
        user: 'dominic',
        port: 2202,
        identityFile: '~/.ssh/id_ed25519',
      },
      {
        alias: 'studio-mac',
        hostName: '100.64.0.10',
        user: 'dominic',
        port: 2202,
        identityFile: '~/.ssh/id_ed25519',
      },
      {
        alias: 'build-box',
        hostName: 'build.tail.ts.net',
        user: 'ci',
      },
    ])
  })

  it('preserves OpenSSH first-match precedence when an alias appears twice', () => {
    const hosts = parseSshConfig(`
      Host dev
        User first-user
      Host dev
        HostName dev.local
        User second-user
        Port 2222
    `)
    expect(hosts).toEqual([
      {
        alias: 'dev',
        hostName: 'dev.local',
        user: 'first-user',
        port: 2222,
      },
    ])
  })

  it('returns an empty list cleanly when the config path does not exist', async () => {
    const result = await readLocalSshConfig('/nonexistent/path/to/ssh_config_for_test')
    expect(result.hosts).toEqual([])
  })
})
