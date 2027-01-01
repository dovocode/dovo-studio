'use client'

import { Button, Card } from '@dovo/web-ui'

import { useEffect, useRef, useState } from 'react'
import { releases, repository } from './site-links'
import { HomebrewInstall } from './homebrew-install'
import { createNightlyDiscovery, type NightlyState } from './nightly-discovery'

const platforms = [
  {
    name: 'macOS',
    symbol: '⌘',
    architecture: 'Apple silicon · ARM64',
    formats: 'DMG or ZIP',
    detail: 'Developer ID signed and notarized.',
  },
  {
    name: 'Windows',
    symbol: '⊞',
    architecture: 'x64 & ARM64',
    formats: 'EXE installer',
    detail: 'Signed with Azure Artifact Signing.',
  },
  {
    name: 'Linux',
    symbol: '⋊',
    architecture: 'x64 & ARM64',
    formats: 'AppImage, DEB or RPM',
    detail: 'Choose the format for your distribution.',
  },
]
const nightlyReleases = `${repository}/releases?q=nightly&expanded=true`

export function ReleaseDownloads() {
  const [channel, setChannel] = useState<'stable' | 'nightly'>('stable')
  const [discovery, setDiscovery] = useState<NightlyState>({ nightly: null, status: 'idle' })
  const controllerRef = useRef<ReturnType<typeof createNightlyDiscovery> | null>(null)

  useEffect(() => {
    const controller = createNightlyDiscovery({ onChange: setDiscovery })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    controllerRef.current?.setChannel(channel)
  }, [channel])

  const { nightly, status } = discovery

  const isNightly = channel === 'nightly'
  const url = isNightly ? (nightly?.latest.url ?? nightlyReleases) : releases
  const windowsUrl = isNightly
    ? (nightly?.windows?.url ?? nightly?.latest.url ?? nightlyReleases)
    : releases
  return (
    <>
      <div className="release-channels" role="group" aria-label="Release channel">
        <Button
          size="touch"
          variant={!isNightly ? 'secondary' : 'outline'}
          className="release-channel-option"
          type="button"
          aria-pressed={!isNightly}
          onClick={() => setChannel('stable')}
        >
          <strong>{!isNightly && <span aria-hidden="true">✓ </span>}Stable</strong>
          <span>Recommended for everyday work</span>
        </Button>
        <Button
          size="touch"
          variant={isNightly ? 'secondary' : 'outline'}
          className="release-channel-option"
          type="button"
          aria-pressed={isNightly}
          onClick={() => setChannel('nightly')}
        >
          <strong>{isNightly && <span aria-hidden="true">✓ </span>}Nightly</strong>
          <span>Try the latest changes</span>
        </Button>
      </div>
      <div className="channel-description" aria-live="polite">
        {isNightly ? (
          <>
            <p>
              Nightly builds are prereleases with the newest changes. They may be less reliable than
              Stable.
            </p>
            {status === 'ready' && nightly && (
              <p>
                <a href={nightly.latest.url}>Latest nightly: {nightly.latest.name} ↗</a> · Published{' '}
                {new Date(nightly.latest.publishedAt).toLocaleDateString('en', {
                  dateStyle: 'medium',
                  timeZone: 'UTC',
                })}
                {nightly.windows && nightly.windows.name !== nightly.latest.name && (
                  <>
                    {' '}
                    · Windows nightly: <a href={nightly.windows.url}>{nightly.windows.name} ↗</a>
                  </>
                )}
              </p>
            )}
            {(status === 'loading' || status === 'idle') && (
              <p>
                Checking the latest published nightly… You can also browse nightly releases below.
              </p>
            )}
            {status === 'unavailable' && (
              <p>
                The latest nightly could not be loaded. Browse the published nightly releases on
                GitHub below.
              </p>
            )}
          </>
        ) : (
          <p>
            Use the latest stable release for everyday work. Nightly builds are available when you
            want to try what’s next.
          </p>
        )}
      </div>
      <div className="feature-grid downloads">
        {platforms.map((platform) => (
          <Card asChild key={platform.name}>
            <article className="feature-card">
              <span className="feature-symbol" aria-hidden="true">
                {platform.symbol}
              </span>
              <h2>{platform.name}</h2>
              <p>
                {platform.architecture}
                <br />
                {platform.formats}
              </p>
              <Button asChild size="touch">
                <a href={platform.name === 'Windows' ? windowsUrl : url}>
                  View {platform.name} {isNightly ? 'nightlies' : 'downloads'}{' '}
                  <span aria-hidden="true">↗</span>
                </a>
              </Button>
              <small>
                {platform.name === 'Windows' && isNightly
                  ? `${platform.detail} Built nightly.`
                  : platform.detail}
              </small>
            </article>
          </Card>
        ))}
      </div>
      <p className="download-note">
        Downloads open{' '}
        {isNightly ? 'the published nightly releases' : 'the latest stable GitHub release'}. Under
        Assets, select the installer matching your operating system and architecture.{' '}
        <a href={`${repository}/releases`}>All releases ↗</a>
      </p>
      {isNightly && (
        <p className="download-note">
          Stable and Nightly use separate app identities but share workspace and pairing data. Run
          one local runtime at a time. You can also choose the release channel in Settings → General
          → Updates.
        </p>
      )}
      <HomebrewInstall channel={channel} />
    </>
  )
}
