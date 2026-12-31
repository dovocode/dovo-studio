import { useCallback, useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { router, useLocalSearchParams } from 'expo-router'
import { Schema } from 'effect'
import {
  mutableArray,
  mutableStruct,
  responses,
  sovereignAppSchema,
  type SovereignApp,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RuntimeScope, useRuntime } from '../../runtime/connection/provider'
import { summarizeSovereignAppState } from '../../sovereign-apps/sovereign-app-summary'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Chip } from '../../ui/controls/chip'
import { Field } from '../../ui/controls/field'
import { IconButton } from '../../ui/controls/icon-button'
import { Switch } from '../../ui/controls/switch'
import { useTheme } from '../../ui/theme'

const sovereignAppsListSchema = mutableStruct({
  apps: mutableArray(sovereignAppSchema),
})

const sovereignAppLaunchSchema = mutableStruct({
  app: sovereignAppSchema,
  tables: mutableArray(Schema.String),
  previewRows: Schema.Record(
    Schema.String,
    mutableArray(Schema.Record(Schema.String, Schema.Unknown)),
  ),
})

const sovereignAppQuerySchema = mutableStruct({
  appId: Schema.String,
  columns: mutableArray(Schema.String),
  rows: mutableArray(Schema.Record(Schema.String, Schema.Unknown)),
  truncated: Schema.Boolean,
  rowCount: Schema.Number,
})

const SQL_PLACEHOLDER = 'SELECT * FROM items LIMIT 25'

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function SovereignAppScreenBody({ appId }: { appId?: string }) {
  const uiText = useInterfaceText()
  const { connected, call, snapshot } = useRuntime()
  const { colors, styles } = useTheme()

  const supported = snapshot?.sovereignAppsSupported === true
  const runnerSupported = snapshot?.sovereignAppRunnerSupported === true

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusNote, setStatusNote] = useState('')
  const [app, setApp] = useState<SovereignApp | null>(null)
  const [tables, setTables] = useState<string[]>([])
  const [selectedTable, setSelectedTable] = useState('')
  const [previewRows, setPreviewRows] = useState<Record<string, Record<string, unknown>[]>>({})
  const [sqlInput, setSqlInput] = useState('')
  const [sqlResult, setSqlResult] = useState<Schema.Schema.Type<
    typeof sovereignAppQuerySchema
  > | null>(null)

  useEffect(() => {
    setSqlResult(null)
    setStatusNote('')
    setError('')
  }, [appId])

  const loadApp = useCallback(async () => {
    if (!connected || !supported || !appId) {
      setApp(null)
      return
    }
    setBusy(true)
    setError('')
    try {
      if (runnerSupported) {
        const res = await call(
          '/api/sovereign-app',
          { command: { action: 'launch', appId } },
          sovereignAppLaunchSchema,
        )
        setApp(res.app)
        setTables(res.tables)
        setPreviewRows(res.previewRows)
        const firstTable = res.tables[0] ?? ''
        setSelectedTable((prev) => (prev && res.tables.includes(prev) ? prev : firstTable))
        setSqlInput((prev) =>
          prev ? prev : firstTable ? `SELECT * FROM "${firstTable}" LIMIT 25` : 'SELECT 1 AS ok',
        )
      } else {
        const res = await call('/api/sovereign-apps', undefined, sovereignAppsListSchema, 'GET')
        setApp(res.apps.find((entry) => entry.id === appId) ?? null)
      }
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [appId, call, connected, runnerSupported, supported])

  useEffect(() => {
    void loadApp()
  }, [loadApp])

  const summary = useMemo(() => (app ? summarizeSovereignAppState(app) : null), [app])
  const hasPreview = Boolean(selectedTable && Object.hasOwn(previewRows, selectedTable))
  const activeRows = hasPreview ? (previewRows[selectedTable] ?? []) : []

  const handleTogglePinMobile = async (pinned: boolean) => {
    if (!app) return
    setBusy(true)
    setError('')
    try {
      await call('/api/sovereign-apps/pin', { id: app.id, pinnedMobile: pinned }, responses.ok)
      setApp((prev) => (prev ? { ...prev, pinnedMobile: pinned } : prev))
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleRollback = async (targetVersion: number) => {
    if (!app) return
    setBusy(true)
    setError('')
    setStatusNote('')
    setSqlResult(null)
    try {
      await call('/api/sovereign-apps/rollback', { id: app.id, targetVersion }, Schema.Unknown)
      setStatusNote(uiText('Rolled back to v{value0}.', { value0: String(targetVersion) }))
      await loadApp()
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleRunQuery = async () => {
    if (!app || !sqlInput.trim()) return
    setBusy(true)
    setError('')
    setSqlResult(null)
    try {
      const res = await call(
        '/api/sovereign-app',
        { command: { action: 'query', appId: app.id, sql: sqlInput.trim() } },
        sovereignAppQuerySchema,
      )
      setSqlResult(res)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          paddingTop: 16,
          gap: 12,
        }}
      >
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[styles.title, { fontSize: 20, flex: 1, minWidth: 0 }]}
        >
          {app?.name ?? uiText('Local app')}
        </Text>
        <IconButton
          label={uiText('Close')}
          icon="close"
          variant="bordered"
          onPress={() => {
            if (router.canGoBack()) router.back()
            else router.dismissTo('/frontier-labs')
          }}
        />
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
      >
        {!connected ? (
          <View style={[styles.card, { gap: 8 }]}>
            <Text style={styles.muted}>
              {uiText('Connect to this computer to open local apps.')}
            </Text>
          </View>
        ) : !supported ? (
          <View style={[styles.card, { gap: 8 }]}>
            <Text style={styles.muted}>
              {uiText('Update this computer runtime to pin local apps and run rollbacks.')}
            </Text>
          </View>
        ) : !app ? (
          <View style={[styles.card, { gap: 8 }]}>
            <Text style={styles.muted}>
              {busy
                ? uiText('Loading…')
                : uiText('This local app is unavailable on the selected computer.')}
            </Text>
            {!!error && <Text style={{ color: colors.error, fontSize: 13 }}>{error}</Text>}
          </View>
        ) : (
          <>
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 13 }}>
                {error}
              </Text>
            )}
            {!!statusNote && <Text style={[styles.text, { fontSize: 13 }]}>{statusNote}</Text>}

            <View style={[styles.card, { gap: 10 }]}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.text, { fontWeight: '600' }]}>{app.name}</Text>
                  <Text style={[styles.muted, { fontSize: 12 }]}>
                    {uiText('Version {value0} · {value1} · {value2} permissions', {
                      value0: String(app.activeVersion),
                      value1: app.status,
                      value2: String(summary?.grantedPermissionCount ?? 0),
                    })}
                  </Text>
                </View>
                <Action
                  secondary
                  disabled={busy}
                  label={busy ? uiText('Loading…') : uiText('Refresh')}
                  onPress={() => void loadApp()}
                />
              </View>
              {!!app.description && <Text style={styles.muted}>{app.description}</Text>}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  borderTopWidth: 1,
                  borderColor: colors.border,
                  paddingTop: 10,
                }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.text}>{uiText('Pin to mobile home')}</Text>
                  <Text style={[styles.muted, { fontSize: 12 }]}>
                    {uiText('Shows this local app in Quick Open and the navigation menu.')}
                  </Text>
                </View>
                <Switch
                  value={app.pinnedMobile}
                  disabled={busy}
                  onValueChange={(next) => void handleTogglePinMobile(next)}
                  accessibilityLabel={uiText('Pin {value0} to mobile home', { value0: app.name })}
                />
              </View>
              {summary?.canRollback && summary.rollbackTargetVersion !== undefined && (
                <Action
                  secondary
                  disabled={busy}
                  label={uiText('Roll back to v{value0}', {
                    value0: String(summary.rollbackTargetVersion),
                  })}
                  onPress={() => void handleRollback(summary.rollbackTargetVersion!)}
                />
              )}
            </View>

            {runnerSupported && (
              <View style={[styles.card, { gap: 10 }]}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('Live SQLite data')}
                </Text>
                {tables.length === 0 ? (
                  <Text style={styles.muted}>{uiText('No user SQLite tables yet.')}</Text>
                ) : (
                  <>
                    <ScrollView
                      horizontal
                      nestedScrollEnabled
                      keyboardShouldPersistTaps="handled"
                      persistentScrollbar={false}
                      contentContainerStyle={{ gap: 8 }}
                    >
                      {tables.map((table) => {
                        const tablePreviewed = Object.hasOwn(previewRows, table)
                        return (
                          <Chip
                            key={table}
                            label={
                              tablePreviewed
                                ? `${table} (${previewRows[table]?.length ?? 0})`
                                : table
                            }
                            selected={selectedTable === table}
                            onPress={() => {
                              setSelectedTable(table)
                              setSqlResult(null)
                              setSqlInput(`SELECT * FROM "${table}" LIMIT 25`)
                            }}
                          />
                        )
                      })}
                    </ScrollView>
                    {!hasPreview ? (
                      <Text style={styles.muted}>
                        {uiText('No preview for this table. Use a query to read it.')}
                      </Text>
                    ) : activeRows.length === 0 ? (
                      <Text style={styles.muted}>{uiText('No rows in this table yet.')}</Text>
                    ) : (
                      activeRows.slice(0, 15).map((row, index) => (
                        <View
                          key={index}
                          style={{
                            borderWidth: 0.5,
                            borderColor: colors.border,
                            borderRadius: 10,
                            padding: 10,
                            gap: 4,
                          }}
                        >
                          {Object.entries(row).map(([column, value]) => (
                            <Text key={column} style={[styles.text, { fontSize: 12 }]}>
                              {`${column}: ${formatCellValue(value)}`}
                            </Text>
                          ))}
                        </View>
                      ))
                    )}
                  </>
                )}
              </View>
            )}

            {runnerSupported && (
              <View style={[styles.card, { gap: 10 }]}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('Read-only SQL query')}
                </Text>
                <Field
                  label={uiText('SELECT query')}
                  value={sqlInput}
                  onChangeText={setSqlInput}
                  placeholder={SQL_PLACEHOLDER}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Action
                  secondary
                  disabled={busy || !sqlInput.trim()}
                  label={uiText('Run SELECT')}
                  onPress={() => void handleRunQuery()}
                />
                {sqlResult && (
                  <View style={{ gap: 6 }}>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {uiText('{value0} rows returned', { value0: String(sqlResult.rowCount) })}
                    </Text>
                    {sqlResult.rows.slice(0, 15).map((row, index) => (
                      <View
                        key={index}
                        style={{
                          borderWidth: 0.5,
                          borderColor: colors.border,
                          borderRadius: 10,
                          padding: 10,
                          gap: 4,
                        }}
                      >
                        {Object.entries(row).map(([column, value]) => (
                          <Text key={column} style={[styles.text, { fontSize: 12 }]}>
                            {`${column}: ${formatCellValue(value)}`}
                          </Text>
                        ))}
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}

export default function SovereignAppScreen() {
  const { appId, runtimeId } = useLocalSearchParams<{ appId?: string; runtimeId?: string }>()
  if (runtimeId) {
    return (
      <RuntimeScope runtimeId={runtimeId}>
        <SovereignAppScreenBody appId={appId} />
      </RuntimeScope>
    )
  }
  return <SovereignAppScreenBody appId={appId} />
}
