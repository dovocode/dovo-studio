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

export function ProjectMemoryVault({
  repositoryId,
  showWhenQuiet = false,
}: {
  repositoryId?: string
  showWhenQuiet?: boolean
}) {
  const uiText = useInterfaceText()
  const { connected, call, snapshot } = useRuntime()
  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5

  const vaultsSupported = snapshot?.clientVaultsSupported === true
  const searchSupported = snapshot?.knowledgeBrainGlobalSearchSupported === true

  const [expanded, setExpanded] = useState(false)
  const [vault, setVault] = useState<ClientVault | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeSearchHit[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    setVault(null)
    setHits([])
    setQuery('')
    setStatus('')
    setError('')
    if (!connected || !vaultsSupported || !repositoryId) return
    let active = true
    void call('/api/client-vault', { command: { action: 'list' } }, clientVaultsListSchema)
      .then((res) => {
        if (!active) return
        const matched = res.vaults.find((entry) => entry.repositoryIds.includes(repositoryId))
        setVault(matched ?? null)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [call, connected, repositoryId, vaultsSupported])

  useEffect(() => {
    const trimmed = query.trim()
    if (!expanded || !connected || !searchSupported || !repositoryId || trimmed.length < 2) {
      setHits([])
      return
    }
    setHits([])
    let active = true
    const timer = setTimeout(() => {
      void call(
        `/api/knowledge-brain/search?q=${encodeURIComponent(trimmed)}&repositoryId=${encodeURIComponent(repositoryId)}&limit=5`,
        undefined,
        knowledgeHitsSchema,
        'GET',
      )
        .then((res) => {
          if (active) setHits(res.hits)
        })
        .catch(() => {
          if (active) setHits([])
        })
    }, 220)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [call, connected, expanded, query, repositoryId, searchSupported])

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
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [call, connected, repositoryId, searchSupported, uiText])

  if (!repositoryId || (!vaultsSupported && !searchSupported)) return null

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
          {vaultsSupported && (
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
              {query.trim().length >= 2 && hits.length === 0 && (
                <Text style={[styles.muted, { fontSize: 12 }]}>
                  {uiText('No matching memory entries yet.')}
                </Text>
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
