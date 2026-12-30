import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { SovereignApp } from '@dovo/protocol'
import { View } from 'react-native'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Switch } from '../ui/controls/switch'
import { useTheme } from '../ui/theme'
import { summarizeSovereignAppState } from './sovereign-app-summary'

export { summarizeSovereignAppState, type SovereignAppSummary } from './sovereign-app-summary'

export function MobileSovereignAppCard({
  supported,
  runnerSupported = false,
  app,
  preview = null,
  busy = false,
  onTogglePinMobile,
  onRollback,
  onPreviewApp,
  onOpenApp,
}: {
  supported: boolean
  runnerSupported?: boolean
  app: SovereignApp | null
  preview?: { tables: string[]; rowCounts: Record<string, number> } | null
  busy?: boolean
  onTogglePinMobile: (appId: string, pinned: boolean) => void | Promise<void>
  onRollback: (appId: string, targetVersion: number) => void | Promise<void>
  onPreviewApp?: (appId: string) => void | Promise<void>
  onOpenApp?: (appId: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()

  if (!supported) {
    return (
      <View style={[styles.card, { gap: 6 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Local apps')}</Text>
        <Text style={styles.muted}>
          {uiText('Update this computer runtime to pin local apps and run rollbacks.')}
        </Text>
      </View>
    )
  }

  if (!app) {
    return (
      <View style={[styles.card, { gap: 6 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Local apps')}</Text>
        <Text style={styles.muted}>{uiText('No local apps installed on this computer yet.')}</Text>
      </View>
    )
  }

  const summary = summarizeSovereignAppState(app)

  return (
    <View style={[styles.card, { gap: 10 }]}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.text, { fontWeight: '600' }]}>{app.name}</Text>
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {uiText('Version {value0} · {value1} · {value2} permissions', {
              value0: String(app.activeVersion),
              value1: app.status,
              value2: String(summary.grantedPermissionCount),
            })}
          </Text>
        </View>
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
            {uiText('Shows this local app on your Dovo home screen.')}
          </Text>
        </View>
        <Switch
          value={app.pinnedMobile}
          disabled={busy}
          onValueChange={(next) => void onTogglePinMobile(app.id, next)}
          accessibilityLabel={uiText('Pin {value0} to mobile home', { value0: app.name })}
        />
      </View>

      {runnerSupported && (onOpenApp || onPreviewApp) && (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {onOpenApp && (
              <View style={{ flex: 1 }}>
                <Action
                  disabled={busy}
                  label={uiText('Open live app')}
                  onPress={() => onOpenApp(app.id)}
                />
              </View>
            )}
            {onPreviewApp && (
              <View style={{ flex: 1 }}>
                <Action
                  secondary
                  disabled={busy}
                  label={uiText('Live preview')}
                  onPress={() => void onPreviewApp(app.id)}
                />
              </View>
            )}
          </View>
          {preview && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              {preview.tables.length > 0
                ? preview.tables
                    .map((table) => `${table} (${preview.rowCounts[table] ?? 0})`)
                    .join(' · ')
                : uiText('No user SQLite tables yet.')}
            </Text>
          )}
        </View>
      )}

      {summary.canRollback && summary.rollbackTargetVersion !== undefined ? (
        <View style={{ gap: 6 }}>
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {uiText('Rollback runs {value0} reversible down-migrations to v{value1}.', {
              value0: String(summary.downMigrationCount),
              value1: String(summary.rollbackTargetVersion),
            })}
          </Text>
          <Action
            secondary
            disabled={busy}
            label={uiText('Roll back to v{value0}', {
              value0: String(summary.rollbackTargetVersion),
            })}
            onPress={() => void onRollback(app.id, summary.rollbackTargetVersion!)}
          />
        </View>
      ) : (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('No earlier verified version is available for rollback.')}
        </Text>
      )}
    </View>
  )
}
