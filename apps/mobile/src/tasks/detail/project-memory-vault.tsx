import { useCallback, useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Schema } from 'effect'
import {
  clientVaultSchema,
  knowledgeSearchHitSchema,
  mutableArray,
  mutableStruct,
  type ClientVault,
  type KnowledgeSearchHit,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { connectionStatusText } from '../../runtime/connection/runtime-support'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { SearchField } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'

const clientVaultsListSchema = mutableStruct({
  vaults: mutableArray(clientVaultSchema),
})

const knowledgeHitsSchema = mutableStruct({
  hits: mutableArray(knowledgeSearchHitSchema),
})

const reindexResponseSchema = mutableStruct({
  indexed: Schema.Number,
})

type Assignment =
  | { status: 'loading' }
  | { status: 'loaded'; vault?: ClientVault }
  | { status: 'failed'; message: string }
type Search = { query: string; hits: KnowledgeSearchHit[]; error?: string }

const failureMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export function ProjectMemoryVault({
  repositoryId,
  showWhenQuiet = false,
}: {
  repositoryId?: string
  showWhenQuiet?: boolean
}) {
  const uiText = useInterfaceText()
  const runtime = useRuntime()
  const { connected, call, snapshot } = runtime
  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5

  const vaultsSupported = snapshot?.clientVaultsSupported === true
  const searchSupported = snapshot?.knowledgeBrainGlobalSearchSupported === true

  const [expanded, setExpanded] = useState(false)
  const [assignment, setAssignment] = useState<Assignment>({ status: 'loading' })
  const [retry, setRetry] = useState(0)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<Search>({ query: '', hits: [] })
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  // Results of one project must never appear under another.
  useEffect(() => {
    setQuery('')
    setSearch({ query: '', hits: [] })
    setStatus('')
    setError('')
  }, [call, repositoryId])

  useEffect(() => {
    setAssignment({ status: 'loading' })
    if (!connected || !vaultsSupported || !repositoryId) return
    let active = true
    void call('/api/client-vault', { command: { action: 'list' } }, clientVaultsListSchema)
      .then((res) => {
        if (!active) return
        const matched = res.vaults.find((entry) => entry.repositoryIds.includes(repositoryId))
        setAssignment({ status: 'loaded', vault: matched })
      })
      .catch((cause: unknown) => {
        if (active) setAssignment({ status: 'failed', message: failureMessage(cause) })
      })
    return () => {
      active = false
    }
  }, [call, connected, repositoryId, vaultsSupported, retry])

  const trimmed = query.trim()
  useEffect(() => {
    if (!expanded || !connected || !searchSupported || !repositoryId || trimmed.length < 2) return
    let active = true
    const timer = setTimeout(() => {
      void call(
        `/api/knowledge-brain/search?q=${encodeURIComponent(trimmed)}&repositoryId=${encodeURIComponent(repositoryId)}&limit=5`,
        undefined,
        knowledgeHitsSchema,
        'GET',
      )
        .then((res) => {
          if (active) setSearch({ query: trimmed, hits: res.hits })
        })
        .catch((cause: unknown) => {
          if (active) setSearch({ query: trimmed, hits: [], error: failureMessage(cause) })
        })
    }, 220)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [call, connected, expanded, trimmed, repositoryId, searchSupported])

  const handleReindex = useCallback(async () => {
    if (!connected || !searchSupported || !repositoryId) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const res = await call(
        '/api/knowledge-brain',
        { repositoryId, command: { action: 'index' } },
        reindexResponseSchema,
      )
      setStatus(uiText('Indexed {value0} items.', { value0: String(res.indexed) }))
    } catch (cause: unknown) {
      setError(failureMessage(cause))
    } finally {
      setBusy(false)
    }
  }, [call, connected, repositoryId, searchSupported, uiText])

  if (!repositoryId || (!vaultsSupported && !searchSupported)) return null

  const vault = assignment.status === 'loaded' ? assignment.vault : undefined
  const results = trimmed.length >= 2 && search.query === trimmed ? search : undefined
  const hits = results?.hits ?? []
  const isStrictVault = Boolean(vault?.strictIsolation)
  if (!showWhenQuiet && !isStrictVault) return null

  const detail = vault
    ? vault.strictIsolation
      ? uiText('Strict vault: {value0}', { value0: vault.name })
      : uiText('Vault: {value0}', { value0: vault.name })
    : uiText('Search project memory and isolation')

  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Project memory & vault')}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          borderRadius: 10,
          paddingVertical: 6,
          paddingHorizontal: 4,
          backgroundColor: pressed ? colors.elevated : undefined,
        })}
      >
        <View
          style={{
            width: 20,
            height: 24,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon
            name={isStrictVault ? 'lock' : 'memory'}
            size={17}
            color={isStrictVault ? colors.accent : colors.muted}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>
            {uiText('Project memory & vault')}
          </Text>
          <Text
            numberOfLines={1}
            style={{
              color: isStrictVault ? colors.accent : colors.muted,
              fontSize: 12,
            }}
          >
            {detail}
          </Text>
        </View>
        <Icon name={expanded ? 'down' : 'next'} size={14} color={colors.muted} />
      </Pressable>

      {expanded && (
        <View
          style={{
            borderWidth: hairline,
            borderColor: colors.border,
            borderRadius: 10,
            padding: 10,
            backgroundColor: colors.surface,
            gap: 8,
          }}
        >
          {vaultsSupported && assignment.status === 'loading' && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              {connected ? uiText('Loading…') : connectionStatusText(runtime, uiText)}
            </Text>
          )}
          {vaultsSupported && assignment.status === 'failed' && (
            <>
              <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
                {assignment.message}
              </Text>
              <Action
                secondary
                disabled={!connected}
                label={uiText('Retry')}
                onPress={() => setRetry((value) => value + 1)}
              />
            </>
          )}
          {vaultsSupported && assignment.status === 'loaded' && (
            <View style={{ gap: 2 }}>
              <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                {vault ? vault.name : uiText('No client vault assigned')}
              </Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {vault
                  ? vault.strictIsolation
                    ? uiText('Strict isolation keeps this project out of cross-project search.')
                    : uiText('Shared memory is enabled for this vault.')
                  : uiText(
                      'Assign a client vault on the connected computer to isolate this project.',
                    )}
              </Text>
            </View>
          )}

          {searchSupported && (
            <View style={{ gap: 8 }}>
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder={uiText('Search project memory…')}
                label={uiText('Search project memory')}
              />
              {hits.length > 0 && (
                <View style={{ gap: 6 }}>
                  {hits.map((hit, index) => (
                    <View
                      key={`${hit.documentId}:${index}`}
                      style={{
                        borderTopWidth: hairline,
                        borderColor: colors.border,
                        paddingTop: 6,
                        gap: 2,
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.text, { fontSize: 13, fontWeight: '500' }]}
                      >
                        {hit.title || hit.kind}
                      </Text>
                      <Text numberOfLines={2} style={[styles.muted, { fontSize: 12 }]}>
                        {hit.snippet}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
              {results?.error ? (
                <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
                  {results.error}
                </Text>
              ) : (
                trimmed.length >= 2 &&
                !hits.length && (
                  <Text style={[styles.muted, { fontSize: 12 }]}>
                    {results
                      ? uiText('No matching memory entries yet.')
                      : connected
                        ? uiText('Searching…')
                        : connectionStatusText(runtime, uiText)}
                  </Text>
                )
              )}
              <Action
                secondary
                disabled={!connected || busy}
                label={busy ? uiText('Indexing…') : uiText('Reindex memory')}
                onPress={() => void handleReindex()}
              />
            </View>
          )}

          {!!status && <Text style={[styles.muted, { fontSize: 12 }]}>{status}</Text>}
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
              {error}
            </Text>
          )}
        </View>
      )}
    </View>
  )
}
