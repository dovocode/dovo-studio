import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  pullArtifactCommitStatus,
  pullArtifactFormatLabel,
  pullArtifactUrl,
  type PullArtifact,
  type PullArtifactCommitScope,
  type PullArtifactDetailResponse,
  type PullArtifactsListResponse,
  type PullArtifactVersion,
  type PullDetail,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../../../ui/content/text'
import { Markdown } from '../../../ui/content/markdown'
import { ArtifactWebView } from '../../../ui/content/artifact-web-view'
import { formatDateTime } from '../../../ui/content/format-date'
import { Action } from '../../../ui/controls/action'
import { useTheme } from '../../../ui/theme'

export type MobilePullArtifactsApi = {
  list: (
    commitScope?: PullArtifactCommitScope,
    expectedDestination?: string,
  ) => Promise<PullArtifactsListResponse>
  detail: (
    artifactNumber: number,
    expectedDestination?: string,
  ) => Promise<PullArtifactDetailResponse>
}

export function MobilePullArtifacts({
  detail,
  api,
  active,
  readConnected,
  onOpen,
}: {
  detail: PullDetail
  api: MobilePullArtifactsApi
  active: boolean
  readConnected: boolean
  onOpen: (url: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [commitScope, setCommitScope] = useState<PullArtifactCommitScope>('current')
  const [items, setItems] = useState<PullArtifact[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedNumber, setSelectedNumber] = useState<number | undefined>(undefined)
  const [versionsByNumber, setVersionsByNumber] = useState<Record<number, PullArtifactVersion[]>>(
    {},
  )
  const [selectedVersion, setSelectedVersion] = useState<number | 'latest'>('latest')
  const [webError, setWebError] = useState(false)
  const loadSeq = useRef(0)
  const detailSeq = useRef(0)

  const expectedDestination = detail.destination ?? detail.pull.destination

  const loadList = useCallback(
    async (scope: PullArtifactCommitScope) => {
      if (!readConnected) return
      const seq = ++loadSeq.current
      setLoading(true)
      setError('')
      try {
        const result = await api.list(scope, expectedDestination)
        if (seq !== loadSeq.current) return
        setItems(result.items)
        setLoaded(true)
        setSelectedNumber((current) =>
          current !== undefined && result.items.some((item) => item.number === current)
            ? current
            : result.items[0]?.number,
        )
      } catch (cause) {
        if (seq !== loadSeq.current) return
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (seq === loadSeq.current) setLoading(false)
      }
    },
    [api, expectedDestination, readConnected],
  )

  useEffect(() => {
    if (!active || !readConnected) return
    void loadList(commitScope)
  }, [active, readConnected, commitScope, detail.pull.headSha, loadList])

  const selected = useMemo(
    () => items.find((item) => item.number === selectedNumber) ?? items[0],
    [items, selectedNumber],
  )

  useEffect(() => {
    setSelectedVersion('latest')
    setWebError(false)
    if (!active || !readConnected || !selected) return
    const artifactNumber = selected.number
    const seq = ++detailSeq.current
    void api
      .detail(artifactNumber, expectedDestination)
      .then((res) => {
        if (seq !== detailSeq.current) return
        setVersionsByNumber((current) => ({ ...current, [artifactNumber]: res.versions }))
      })
      .catch(() => undefined)
  }, [active, readConnected, selected?.number, selected?.updatedAt, api, expectedDestination])

  const versions = selected ? (versionsByNumber[selected.number] ?? []) : []
  const activeVersion =
    selectedVersion === 'latest' ? undefined : versions.find((v) => v.version === selectedVersion)
  const displayBody = activeVersion ? activeVersion.body : (selected?.body ?? '')
  const displayCommitOid = activeVersion ? activeVersion.commitOid : selected?.commitOid
  const displayUpdatedAt = activeVersion ? activeVersion.createdAt : selected?.updatedAt
  const displayActor = activeVersion
    ? activeVersion.actor?.login
    : (selected?.updatedBy?.login ?? selected?.creator?.login)

  const commitStatus = pullArtifactCommitStatus(
    { commitOid: displayCommitOid },
    detail.pull.headSha,
  )
  const commitLabel =
    commitStatus === 'unassociated'
      ? uiText('No commit')
      : commitStatus === 'outdated'
        ? `Outdated · ${displayCommitOid?.slice(0, 7) ?? ''}`
        : `Current${displayCommitOid ? ` · ${displayCommitOid.slice(0, 7)}` : ''}`

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action
          secondary
          label={uiText('Current commit')}
          disabled={commitScope === 'current'}
          onPress={() => setCommitScope('current')}
        />
        <Action
          secondary
          label={uiText('All commits')}
          disabled={commitScope === 'all'}
          onPress={() => setCommitScope('all')}
        />
        <Action
          secondary
          label={loading ? uiText('Refreshing…') : uiText('Refresh')}
          disabled={!readConnected || loading}
          onPress={() => void loadList(commitScope)}
        />
      </View>

      {error ? (
        <View style={[styles.card, { gap: 8 }]}>
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
          {readConnected && (
            <Action secondary label={uiText('Retry')} onPress={() => void loadList(commitScope)} />
          )}
        </View>
      ) : null}

      {loading && !loaded ? <Text style={styles.muted}>{uiText('Loading artifacts…')}</Text> : null}

      {loaded && !items.length && !error ? (
        <View style={[styles.card, { gap: 8 }]}>
          <Text style={styles.title}>
            {commitScope === 'current'
              ? uiText('No artifacts for the current commit')
              : uiText('No pull request artifacts yet')}
          </Text>
          <Text style={styles.muted}>
            {commitScope === 'current'
              ? uiText('Switch to All commits to inspect artifacts from earlier revisions.')
              : uiText('Artifacts published by people, workflows, or agents appear here.')}
          </Text>
          {commitScope === 'current' && (
            <Action
              secondary
              label={uiText('Show all commits')}
              onPress={() => setCommitScope('all')}
            />
          )}
        </View>
      ) : null}

      {items.length > 0 && (
        <View style={{ gap: 8 }}>
          {items.map((item) => {
            const isSelected = item.number === selected?.number
            const status = pullArtifactCommitStatus(item, detail.pull.headSha)
            return (
              <Pressable
                key={item.number}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                onPress={() => setSelectedNumber(item.number)}
                style={[
                  styles.card,
                  {
                    borderColor: isSelected ? colors.accent : colors.border,
                    backgroundColor: isSelected ? colors.elevated : colors.surface,
                    gap: 4,
                  },
                ]}
              >
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <Text style={styles.title}>{item.name}</Text>
                  <Text style={styles.muted}>{pullArtifactFormatLabel(item.type)}</Text>
                </View>
                <Text style={styles.muted}>
                  {[
                    status === 'unassociated'
                      ? 'No commit'
                      : status === 'outdated'
                        ? `Outdated · ${item.commitOid?.slice(0, 7)}`
                        : `Current${item.commitOid ? ` · ${item.commitOid.slice(0, 7)}` : ''}`,
                    item.creator?.login,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </Pressable>
            )
          })}
        </View>
      )}

      {selected && (
        <View style={[styles.card, { gap: 10 }]}>
          <View style={{ gap: 4 }}>
            <Text style={styles.title}>{selected.name}</Text>
            <Text style={styles.muted}>
              {[
                pullArtifactFormatLabel(selected.type),
                commitLabel,
                displayActor,
                displayUpdatedAt ? formatDateTime(displayUpdatedAt) : undefined,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>

          {versions.length > 1 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {versions.slice(0, 6).map((ver, index) => {
                const value = index === 0 ? 'latest' : ver.version
                const activeVer = selectedVersion === value
                return (
                  <Action
                    key={ver.version}
                    secondary
                    label={`v${ver.version}`}
                    disabled={activeVer}
                    onPress={() => setSelectedVersion(value)}
                  />
                )
              })}
            </View>
          )}

          <Action
            secondary
            label={uiText('Open on GitHub')}
            onPress={() =>
              onOpen(selected.url ?? pullArtifactUrl(detail.pull.url, selected.number))
            }
          />

          {selected.type === 'embedded_html' ? (
            webError ? (
              <Text style={styles.error}>{uiText('Could not render HTML artifact preview.')}</Text>
            ) : (
              <View
                style={{
                  height: 460,
                  overflow: 'hidden',
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <ArtifactWebView content={displayBody} onError={() => setWebError(true)} />
              </View>
            )
          ) : (
            <Markdown
              text={displayBody || '_Empty artifact._'}
              baseURL={detail.pull.url}
              fileBaseURL={
                detail.fileBaseUrl ?? `${detail.pull.repositoryUrl}/blob/${detail.pull.headSha}/`
              }
            />
          )}
        </View>
      )}
    </View>
  )
}
