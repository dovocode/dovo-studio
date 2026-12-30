import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import {
  egressAuditEntrySchema,
  egressPolicySchema,
  mutableArray,
  mutableStruct,
  type EgressAuditEntry,
  type EgressPolicy,
  type EgressPolicyMode,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Chip } from '../ui/controls/chip'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Switch } from '../ui/controls/switch'
import { useTheme } from '../ui/theme'

const policyResponseSchema = mutableStruct({
  policy: egressPolicySchema,
})

const auditResponseSchema = mutableStruct({
  entries: mutableArray(egressAuditEntrySchema),
})

const DOMAIN_PLACEHOLDER = 'api.github.com'

function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
}

function domainMatchesRule(host: string, rule: string): boolean {
  const normalizedHost = normalizeDomain(host)
  const normalizedRule = normalizeDomain(rule)
  if (!normalizedHost || !normalizedRule) return false
  if (normalizedRule.startsWith('*.')) {
    const suffix = normalizedRule.slice(1)
    return normalizedHost.endsWith(suffix) && normalizedHost.length > suffix.length
  }
  return normalizedHost === normalizedRule || normalizedHost.endsWith(`.${normalizedRule}`)
}

export function MobileBotEgressSection({ botId }: { botId: string }) {
  const uiText = useInterfaceText()
  const { connected, call, snapshot } = useRuntime()
  const { colors, styles } = useTheme()

  const supported = snapshot?.egressProxySupported === true
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [policy, setPolicy] = useState<EgressPolicy | null>(null)
  const [audit, setAudit] = useState<EgressAuditEntry[]>([])
  const [allowInput, setAllowInput] = useState('')
  const [blockInput, setBlockInput] = useState('')

  const requestSeqRef = useRef(0)
  const mutatingRef = useRef(false)

  const load = useCallback(async () => {
    if (!connected || !supported) {
      setPolicy(null)
      setAudit([])
      return
    }
    const seq = ++requestSeqRef.current
    setError('')
    try {
      const [policyRes, auditRes] = await Promise.all([
        call(
          '/api/egress-proxy',
          { command: { action: 'get_policy', scopeKind: 'bot', scopeId: botId } },
          policyResponseSchema,
        ),
        call(
          '/api/egress-proxy',
          { command: { action: 'audit_log', scopeKind: 'bot', scopeId: botId, limit: 50 } },
          auditResponseSchema,
        ),
      ])
      if (seq !== requestSeqRef.current) return
      setPolicy(policyRes.policy)
      setAudit(auditRes.entries)
    } catch (cause: unknown) {
      if (seq !== requestSeqRef.current) return
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [botId, call, connected, supported])

  useEffect(() => {
    void load()
  }, [load])

  const persistPatch = async (
    patch: Partial<
      Pick<EgressPolicy, 'mode' | 'allowedDomains' | 'blockedDomains' | 'allowLocalNetwork'>
    >,
  ) => {
    if (!connected || !supported || mutatingRef.current) return
    mutatingRef.current = true
    const seq = ++requestSeqRef.current
    setBusy(true)
    setError('')
    try {
      const res = await call(
        '/api/egress-proxy',
        {
          command: {
            action: 'set_policy',
            scopeKind: 'bot',
            scopeId: botId,
            ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
            ...(patch.allowedDomains !== undefined ? { allowedDomains: patch.allowedDomains } : {}),
            ...(patch.blockedDomains !== undefined ? { blockedDomains: patch.blockedDomains } : {}),
            ...(patch.allowLocalNetwork !== undefined
              ? { allowLocalNetwork: patch.allowLocalNetwork }
              : {}),
          },
        },
        policyResponseSchema,
      )
      if (seq === requestSeqRef.current) {
        setPolicy(res.policy)
      }
    } catch (cause: unknown) {
      if (seq === requestSeqRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      mutatingRef.current = false
      setBusy(false)
    }
  }

  const handleAddAllowedDomain = (raw: string) => {
    if (!policy) return
    const cleaned = normalizeDomain(raw)
    if (!cleaned) return
    const blockingRule = policy.blockedDomains.find((rule) => domainMatchesRule(cleaned, rule))
    if (blockingRule) {
      setError(
        uiText('Blocked by {value0}. Remove that blocked rule first.', { value0: blockingRule }),
      )
      return
    }
    const nextAllowed = Array.from(new Set([...policy.allowedDomains, cleaned]))
    setAllowInput('')
    void persistPatch({ allowedDomains: nextAllowed })
  }

  const handleRemoveAllowedDomain = (domain: string) => {
    if (!policy) return
    void persistPatch({
      allowedDomains: policy.allowedDomains.filter((d) => d !== domain),
    })
  }

  const handleAddBlockedDomain = (raw: string) => {
    if (!policy) return
    const cleaned = normalizeDomain(raw)
    if (!cleaned) return
    const nextBlocked = Array.from(new Set([...policy.blockedDomains, cleaned]))
    setBlockInput('')
    void persistPatch({ blockedDomains: nextBlocked })
  }

  const handleRemoveBlockedDomain = (domain: string) => {
    if (!policy) return
    void persistPatch({
      blockedDomains: policy.blockedDomains.filter((d) => d !== domain),
    })
  }

  if (!supported) return null

  const promptedEntries = audit.filter((entry) => entry.decision === 'prompted').slice(0, 5)
  const blockedEntries = audit.filter((entry) => entry.decision === 'blocked').slice(0, 5)

  return (
    <View style={[styles.card, { gap: 10 }]}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('Network rules (Egress proxy)')}
        </Text>
        <Action
          secondary
          disabled={!connected || busy}
          label={uiText('Refresh')}
          onPress={() => void load()}
        />
      </View>

      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
          {error}
        </Text>
      )}

      {policy ? (
        <>
          <Choice
            label={uiText('Outbound network mode')}
            value={policy.mode}
            disabled={!connected || busy}
            items={[
              { id: 'off', name: uiText('Allow all (except blocked)') },
              { id: 'allowlisted', name: uiText('Allowlisted (prompt new hosts)') },
              { id: 'strict', name: uiText('Strict allowlist (block unknown)') },
            ]}
            onChange={(value) => {
              if (value === 'off' || value === 'allowlisted' || value === 'strict') {
                const mode: EgressPolicyMode = value
                void persistPatch({ mode })
              }
            }}
          />

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.text}>{uiText('Allow local LAN & VPN addresses')}</Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText('Keep plain HTTP loopback, LAN, and Tailscale services reachable.')}
              </Text>
            </View>
            <Switch
              value={policy.allowLocalNetwork}
              disabled={!connected || busy}
              onValueChange={(allowLocalNetwork) => void persistPatch({ allowLocalNetwork })}
              accessibilityLabel={uiText('Allow local LAN & VPN addresses')}
            />
          </View>

          <View style={{ gap: 8, borderTopWidth: 0.5, borderColor: colors.border, paddingTop: 8 }}>
            <Field
              label={uiText('Allowed domains')}
              value={allowInput}
              onChangeText={setAllowInput}
              placeholder={DOMAIN_PLACEHOLDER}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Action
              secondary
              disabled={!connected || busy || !allowInput.trim()}
              label={uiText('Add allowed domain')}
              onPress={() => handleAddAllowedDomain(allowInput)}
            />
            {policy.allowedDomains.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {policy.allowedDomains.map((domain) => (
                  <Chip
                    key={domain}
                    label={`${domain} ×`}
                    selected
                    onPress={() => handleRemoveAllowedDomain(domain)}
                  />
                ))}
              </View>
            )}
          </View>

          <View style={{ gap: 8, borderTopWidth: 0.5, borderColor: colors.border, paddingTop: 8 }}>
            <Field
              label={uiText('Blocked domains')}
              value={blockInput}
              onChangeText={setBlockInput}
              placeholder={DOMAIN_PLACEHOLDER}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Action
              secondary
              disabled={!connected || busy || !blockInput.trim()}
              label={uiText('Add blocked domain')}
              onPress={() => handleAddBlockedDomain(blockInput)}
            />
            {policy.blockedDomains.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {policy.blockedDomains.map((domain) => (
                  <Chip
                    key={domain}
                    label={`${domain} ×`}
                    selected
                    onPress={() => handleRemoveBlockedDomain(domain)}
                  />
                ))}
              </View>
            )}
          </View>

          {promptedEntries.length > 0 && (
            <View
              style={{ gap: 6, borderTopWidth: 0.5, borderColor: colors.border, paddingTop: 8 }}
            >
              <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
                {uiText('Waiting for approval')}
              </Text>
              {promptedEntries.map((entry) => {
                const blockedBy = policy.blockedDomains.find((rule) =>
                  domainMatchesRule(entry.host, rule),
                )
                return (
                  <View
                    key={entry.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={[styles.text, { fontSize: 12 }]}>
                        {entry.host}
                      </Text>
                      {!!blockedBy && (
                        <Text style={[styles.muted, { fontSize: 12 }]}>
                          {uiText('Blocked by {value0}. Remove that blocked rule first.', {
                            value0: blockedBy,
                          })}
                        </Text>
                      )}
                    </View>
                    {!blockedBy && (
                      <Action
                        secondary
                        disabled={!connected || busy}
                        label={uiText('Allow')}
                        onPress={() => handleAddAllowedDomain(entry.host)}
                      />
                    )}
                  </View>
                )
              })}
            </View>
          )}

          {blockedEntries.length > 0 && (
            <View
              style={{ gap: 6, borderTopWidth: 0.5, borderColor: colors.border, paddingTop: 8 }}
            >
              <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
                {uiText('Recently blocked domains')}
              </Text>
              {blockedEntries.map((entry) => (
                <View
                  key={entry.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={[styles.text, { fontSize: 12 }]}>
                      {entry.host}
                    </Text>
                    <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                      {entry.reason}
                    </Text>
                  </View>
                  {!policy.blockedDomains.some((rule) => domainMatchesRule(entry.host, rule)) && (
                    <Action
                      secondary
                      disabled={!connected || busy}
                      label={uiText('Allow')}
                      onPress={() => handleAddAllowedDomain(entry.host)}
                    />
                  )}
                </View>
              ))}
            </View>
          )}
        </>
      ) : (
        <Text style={styles.muted}>{uiText('Connect to edit per-Bot network rules.')}</Text>
      )}
    </View>
  )
}
