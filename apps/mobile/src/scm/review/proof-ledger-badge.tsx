import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { Schema } from 'effect'
import { mutableStruct, responses } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'

const verificationSchema = Schema.Union([
  mutableStruct({
    valid: Schema.Literal(true),
    commitSha: Schema.String,
    checks: Schema.Number,
    failed: Schema.Number,
  }),
  mutableStruct({
    valid: Schema.Literal(false),
    reason: Schema.String,
  }),
])

const signedEntrySchema = mutableStruct({
  entry: mutableStruct({
    algorithm: Schema.Literal('ed25519'),
    publicKeyBase64: Schema.String,
    signatureBase64: Schema.String,
  }),
})

const proofIdentitySchema = mutableStruct({
  commitSha: Schema.String,
  treeOid: Schema.String,
  matchesExpectedTree: Schema.Boolean,
  signed: Schema.Boolean,
  valid: Schema.Boolean,
  checks: Schema.optional(Schema.Number),
  failed: Schema.optional(Schema.Number),
  reason: Schema.optional(Schema.String),
})

export function MobileProofLedgerBadge({
  taskId,
  commitSha,
  checkoutId,
  expectedTreeOid,
  isLinkedCheckout = false,
}: {
  taskId: string
  commitSha?: string
  checkoutId?: string
  expectedTreeOid?: string
  isLinkedCheckout?: boolean
}) {
  const uiText = useInterfaceText()
  const { connected, call, read, snapshot } = useRuntime()
  const { colors, styles } = useTheme()

  const supported = snapshot?.signedProofLedgerSupported === true
  const identitySupported = snapshot?.proofIdentityResolutionSupported === true
  const linkedBlocked = isLinkedCheckout && !identitySupported
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lastCheckedSha, setLastCheckedSha] = useState<string>()
  const [status, setStatus] = useState<Schema.Schema.Type<typeof verificationSchema> | null>(null)
  const [identity, setIdentity] = useState<Schema.Schema.Type<typeof proofIdentitySchema> | null>(
    null,
  )

  const displaySha = commitSha?.trim() || identity?.commitSha || lastCheckedSha

  useEffect(() => {
    setStatus(null)
    setIdentity(null)
    setError('')
    setLastCheckedSha(undefined)
  }, [checkoutId, commitSha, expectedTreeOid, isLinkedCheckout, taskId])

  useEffect(() => {
    if (!connected || !supported || !identitySupported) return
    let active = true
    void call(
      '/api/proof-ledger',
      {
        taskId,
        command: {
          action: 'resolve',
          ...(commitSha?.trim() ? { commitSha: commitSha.trim() } : {}),
          ...(checkoutId ? { checkoutId } : {}),
          ...(expectedTreeOid ? { expectedTreeOid } : {}),
        },
      },
      proofIdentitySchema,
    )
      .then((resolved) => {
        if (!active) return
        setIdentity(resolved)
        setLastCheckedSha(resolved.commitSha)
        if (resolved.valid) {
          setStatus({
            valid: true,
            commitSha: resolved.commitSha,
            checks: resolved.checks ?? 0,
            failed: resolved.failed ?? 0,
          })
        } else if (resolved.signed && resolved.reason) {
          setStatus({ valid: false, reason: resolved.reason })
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [
    call,
    checkoutId,
    commitSha,
    connected,
    expectedTreeOid,
    identitySupported,
    supported,
    taskId,
  ])

  const resolveCurrentCommitSha = useCallback(async (): Promise<{
    sha?: string
    treeMismatch?: boolean
  }> => {
    const explicit = commitSha?.trim()
    if (identitySupported) {
      const resolved = await call(
        '/api/proof-ledger',
        {
          taskId,
          command: {
            action: 'resolve',
            ...(explicit ? { commitSha: explicit } : {}),
            ...(checkoutId ? { checkoutId } : {}),
            ...(expectedTreeOid ? { expectedTreeOid } : {}),
          },
        },
        proofIdentitySchema,
      )
      setIdentity(resolved)
      return {
        sha: resolved.commitSha,
        treeMismatch: Boolean(expectedTreeOid && !resolved.matchesExpectedTree),
      }
    }
    if (explicit) return { sha: explicit }
    const page = await read(
      '/api/tasks/commits/read',
      { id: taskId },
      responses.localCommits,
    ).catch(() => undefined)
    return { sha: page?.commits[0]?.sha }
  }, [call, checkoutId, commitSha, expectedTreeOid, identitySupported, read, taskId])

  const handleVerify = useCallback(async () => {
    if (!connected || !supported || linkedBlocked) return
    setBusy(true)
    setError('')
    try {
      const resolved = await resolveCurrentCommitSha()
      if (!resolved.sha) {
        setStatus({ valid: false, reason: uiText('No commits found for this checkout yet.') })
        return
      }
      setLastCheckedSha(resolved.sha)
      const verified = await call(
        '/api/proof-ledger',
        {
          taskId,
          command: {
            action: 'verify',
            commitSha: resolved.sha,
            ...(identitySupported && checkoutId ? { checkoutId } : {}),
            ...(identitySupported && expectedTreeOid ? { expectedTreeOid } : {}),
          },
        },
        verificationSchema,
      )
      setStatus(verified)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [
    call,
    checkoutId,
    connected,
    expectedTreeOid,
    identitySupported,
    linkedBlocked,
    resolveCurrentCommitSha,
    supported,
    taskId,
    uiText,
  ])

  const handleSign = useCallback(async () => {
    if (!connected || !supported || linkedBlocked) return
    setBusy(true)
    setError('')
    try {
      const resolved = await resolveCurrentCommitSha()
      if (!resolved.sha) {
        setStatus({ valid: false, reason: uiText('No commits found for this checkout yet.') })
        return
      }
      if (resolved.treeMismatch) {
        setStatus({
          valid: false,
          reason: uiText('Checkout moved since this turn. Commit or re-verify before signing.'),
        })
        return
      }
      setLastCheckedSha(resolved.sha)
      await call(
        '/api/proof-ledger',
        {
          taskId,
          command: {
            action: 'sign',
            commitSha: resolved.sha,
            ...(identitySupported && checkoutId ? { checkoutId } : {}),
            ...(identitySupported && expectedTreeOid ? { expectedTreeOid } : {}),
          },
        },
        signedEntrySchema,
      )
      const verified = await call(
        '/api/proof-ledger',
        {
          taskId,
          command: {
            action: 'verify',
            commitSha: resolved.sha,
            ...(identitySupported && checkoutId ? { checkoutId } : {}),
            ...(identitySupported && expectedTreeOid ? { expectedTreeOid } : {}),
          },
        },
        verificationSchema,
      )
      setStatus(verified)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [
    call,
    checkoutId,
    connected,
    expectedTreeOid,
    identitySupported,
    linkedBlocked,
    resolveCurrentCommitSha,
    supported,
    taskId,
    uiText,
  ])

  if (!supported) return null

  return (
    <View
      style={{
        borderWidth: 0.5,
        borderColor: colors.border,
        borderRadius: 10,
        padding: 10,
        marginBottom: 8,
        backgroundColor: colors.surface,
        gap: 6,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
            {uiText('Commit proof')}
          </Text>
          <Text
            style={[
              styles.muted,
              {
                fontSize: 12,
                color:
                  status && (!status.valid || status.failed > 0)
                    ? colors.error
                    : status?.valid
                      ? colors.success
                      : colors.muted,
              },
            ]}
          >
            {linkedBlocked
              ? uiText('Commit proofs apply to the primary thread checkout.')
              : status
                ? status.valid
                  ? status.failed > 0
                    ? uiText('Failed {value0} · {value1} of {value2} checks failed', {
                        value0: status.commitSha.slice(0, 7),
                        value1: String(status.failed),
                        value2: String(status.checks),
                      })
                    : uiText('Verified {value0} · {value1} checks passed', {
                        value0: status.commitSha.slice(0, 7),
                        value1: String(status.checks),
                      })
                  : status.reason
                : identity && expectedTreeOid && !identity.matchesExpectedTree
                  ? uiText('Checkout moved past {value0}', {
                      value0: identity.commitSha.slice(0, 7),
                    })
                  : displaySha
                    ? uiText('Ready to verify {value0}', { value0: displaySha.slice(0, 7) })
                    : uiText('Check signed Git proof notes for this checkout.')}
          </Text>
        </View>
        {!linkedBlocked && (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Action
              secondary
              disabled={!connected || busy}
              label={busy ? uiText('Checking…') : uiText('Verify')}
              onPress={() => void handleVerify()}
            />
            {(!status || !status.valid) && (
              <Action
                secondary
                disabled={
                  !connected ||
                  busy ||
                  Boolean(identity && expectedTreeOid && !identity.matchesExpectedTree)
                }
                label={uiText('Sign')}
                onPress={() => void handleSign()}
              />
            )}
          </View>
        )}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
          {error}
        </Text>
      )}
    </View>
  )
}
