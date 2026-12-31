import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { designTokens } from '@dovo/design'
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
import { Choice, SegmentedChoice } from '../../../ui/controls/choice'
import { Icon } from '../../../ui/controls/icon'
import { IconButton } from '../../../ui/controls/icon-button'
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
  const { height: windowHeight } = useWindowDimensions()
  const { colors, styles, highContrast } = useTheme()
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

  const commitText = (commitOid: string | undefined) => {
    const status = pullArtifactCommitStatus({ commitOid }, detail.pull.headSha)
    return status === 'unassociated'
      ? uiText('No commit')
      : status === 'outdated'
        ? `Outdated · ${commitOid?.slice(0, 7) ?? ''}`
        : `Current${commitOid ? ` · ${commitOid.slice(0, 7)}` : ''}`
  }
  const hairline = highContrast ? 1 : StyleSheet.hairlineWidth

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <SegmentedChoice
            role="radio"
            label={uiText('Commit')}
            value={commitScope}
            items={[
              { id: 'current', name: uiText('Current commit') },
              { id: 'all', name: uiText('All commits') },
            ]}
            onChange={setCommitScope}
          />
        </View>
        <IconButton
          icon="refresh"
          label={loading ? uiText('Refreshing…') : uiText('Refresh')}
          disabled={!readConnected || loading}
          onPress={() => void loadList(commitScope)}
        />
      </View>

      {error ? (
        <View style={{ gap: 8 }}>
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
        <View style={{ gap: 4, paddingVertical: 8 }}>
          <Text style={styles.sectionTitle}>
            {commitScope === 'current'
              ? uiText('No artifacts for the current commit')
              : uiText('No pull request artifacts yet')}
          </Text>
          <Text style={styles.muted}>
            {commitScope === 'current'
              ? uiText('Switch to All commits to inspect artifacts from earlier revisions.')
              : uiText('Artifacts published by people, workflows, or agents appear here.')}
          </Text>
        </View>
      ) : null}

      {items.length > 0 && (
        <View accessibilityRole="radiogroup" accessibilityLabel={uiText('Artifacts')}>
          {items.map((item, index) => {
            const isSelected = item.number === selected?.number
            return (
              <Pressable
                key={item.number}
                accessibilityRole="radio"
                accessibilityLabel={item.name}
                accessibilityState={{ selected: isSelected, checked: isSelected }}
                onPress={() => setSelectedNumber(item.number)}
                style={({ pressed }) => ({
                  minHeight: designTokens.touchTarget,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingVertical: 8,
                  paddingHorizontal: 8,
                  borderRadius: 8,
                  borderTopWidth: index ? hairline : 0,
                  borderTopColor: colors.border,
                  backgroundColor: pressed || isSelected ? colors.selection : 'transparent',
                })}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={styles.sectionTitle}>
                    {item.name}
                  </Text>
                  <Text numberOfLines={1} style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                    {[
                      pullArtifactFormatLabel(item.type),
                      commitText(item.commitOid),
                      item.creator?.login,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                {isSelected && <Icon name="check" size={16} color={colors.accent} />}
              </Pressable>
            )
          })}
        </View>
      )}

      {selected && (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>
                {selected.name}
              </Text>
              <Text style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                {[
                  pullArtifactFormatLabel(selected.type),
                  commitText(displayCommitOid),
                  displayActor,
                  displayUpdatedAt ? formatDateTime(displayUpdatedAt) : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <IconButton
              icon="external"
              label={uiText('Open on GitHub')}
              onPress={() =>
                onOpen(selected.url ?? pullArtifactUrl(detail.pull.url, selected.number))
              }
            />
          </View>

          {versions.length > 1 && (
            <Choice
              quiet
              row
              alignValue="trailing"
              label={uiText('Version')}
              value={String(selectedVersion)}
              items={versions.map((version, index) => ({
                id: index === 0 ? 'latest' : String(version.version),
                name: `v${version.version}`,
              }))}
              onChange={(value) =>
                setSelectedVersion(value === 'latest' ? 'latest' : Number(value))
              }
            />
          )}

          {selected.type === 'embedded_html' ? (
            webError ? (
              <Text style={styles.error}>{uiText('Could not render HTML artifact preview.')}</Text>
            ) : (
              <View
                style={{
                  height: Math.max(240, Math.min(460, Math.round(windowHeight * 0.55))),
                  overflow: 'hidden',
                  borderRadius: designTokens.radius.card,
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
