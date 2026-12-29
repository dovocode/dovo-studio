import { designTokens } from '@dovo/design'
import { mcpOAuthStatusListSchema, providerDisplayName, type McpOAuthStatus } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { HarnessIcon } from '../agents/harness-icon'
import { useRuntime } from '../runtime/connection/provider'
import { useOptionalSettingsTarget } from '../runtime/preferences/settings-target'
import { SettingsGroup, settingsInset } from '../screens/settings-group'
import { useSettingsTheme } from '../screens/settings-theme'
import { Text } from '../ui/content/text'
import { RuntimeIcon } from '../ui/content/runtime-icon'
import {
  mcpServerGroups,
  oauthTargets,
  providerAccountGroups,
  type ComputerPresence,
  type PresenceState,
} from './fleet-connections'

const stateLabels = {
  active: 'Active',
  off: 'Off',
  'sign-in': 'Sign in needed',
  unknown: 'No sign-in seen',
  offline: 'Offline',
} satisfies Record<PresenceState, string>

/** With one computer, the settings below already list everything once. */
export function ProviderAccountsOverview() {
  const uiText = useInterfaceText()
  const { overviews } = useRuntime()
  const groups = useMemo(() => providerAccountGroups(overviews), [overviews])
  if (overviews.length < 2 || !groups.length) return null
  return (
    <SettingsGroup title={uiText('Accounts on all computers')}>
      {groups.map(({ key, provider, label, subscription, computers }) => (
        <ConnectionRow
          key={key}
          icon={<HarnessIcon provider={provider} size={20} />}
          title={label}
          detail={[providerDisplayName(provider), subscription].filter(Boolean).join(' · ')}
          computers={computers}
        />
      ))}
    </SettingsGroup>
  )
}

export function McpServersOverview() {
  const uiText = useInterfaceText()
  const { overviews, readRuntime } = useRuntime()
  const [signIns, setSignIns] = useState<Record<string, McpOAuthStatus[]>>({})
  const checks = overviews.flatMap((entry) => {
    const servers = oauthTargets(entry)
    return entry.connected && entry.snapshot?.mcpOAuthSupported && servers.length
      ? [{ profile: entry.profile, servers }]
      : []
  })
  const checkKey = JSON.stringify(checks.map(({ profile, servers }) => [profile.id, servers]))
  useEffect(() => {
    let active = true
    for (const { profile, servers } of checks)
      void readRuntime(
        profile,
        '/api/agents/mcp/oauth',
        { action: 'status', servers },
        mcpOAuthStatusListSchema,
        'POST',
      ).then(
        ({ statuses }) =>
          active && setSignIns((current) => ({ ...current, [profile.id]: statuses })),
        () => undefined,
      )
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey, readRuntime])
  const groups = useMemo(() => mcpServerGroups(overviews, signIns), [overviews, signIns])
  if (overviews.length < 2 || !groups.length) return null
  return (
    <SettingsGroup title={uiText('MCP servers on all computers')}>
      {groups.map(({ key, name, detail, computers }) => (
        <ConnectionRow key={key} title={name} detail={detail} computers={computers} />
      ))}
    </SettingsGroup>
  )
}

/** One account or server, with a pill for each computer. A pill opens that computer's settings. */
function ConnectionRow({
  icon,
  title,
  detail,
  computers,
}: {
  icon?: ReactNode
  title: string
  detail: string
  computers: readonly ComputerPresence[]
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useSettingsTheme()
  const settings = useOptionalSettingsTarget()
  return (
    <View style={{ padding: settingsInset, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {icon}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.text}>
            {title}
          </Text>
          {!!detail && (
            <Text numberOfLines={1} style={styles.muted}>
              {detail}
            </Text>
          )}
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {computers.map((computer) => {
          const state = uiText(stateLabels[computer.state])
          return (
            <Pressable
              key={computer.id}
              accessibilityRole="button"
              accessibilityLabel={`${title}, ${computer.name}, ${state}`}
              disabled={!settings}
              onPress={() => settings?.setTarget({ environmentId: computer.id, projectId: '' })}
              style={({ pressed }) => ({
                minHeight: designTokens.touchTarget,
                maxWidth: '100%',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                borderRadius: 999,
                backgroundColor: pressed ? colors.selection : colors.elevated,
              })}
            >
              <RuntimeIcon
                icon={computer.icon}
                size={14}
                color={
                  computer.state === 'active'
                    ? colors.success
                    : computer.state === 'sign-in'
                      ? colors.warning
                      : colors.muted
                }
              />
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13, flexShrink: 1 }}>
                {computer.name}
              </Text>
              {computer.state !== 'active' && (
                <Text style={[styles.muted, { fontSize: 12 }]}>{state}</Text>
              )}
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
