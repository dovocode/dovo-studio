import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText, useInterfaceLanguage } from '@dovo/studio-core/interface-language'
import type { IconName } from '../ui/controls/icon'
import { mobileSettingsFields } from './settings-search-data'
import { SettingsScrollView } from './settings-search'
import { appVersion, appBuild, appChannel } from '../runtime/preferences/app-build'
import { router } from 'expo-router'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import { Icon } from '../ui/controls/icon'
import { useApplicationState } from '../runtime/state/application-state'
import { SettingsGroup, SettingsRow } from './settings-group'
import { SettingsSearchField as SearchField } from './settings-controls'
import { Text } from '../ui/content/text'
import { useSettingsTheme as useTheme, SettingsPage } from './settings-theme'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { ScreenHeader } from '../ui/layout/screen-header'
import { backToCollection } from '../shell/source-route'
import { SettingsAction as Action } from './settings-controls'
import { useDeferredValue, useEffect } from 'react'
import { clearLastCrash, readLastCrash, type CrashRecord } from '../runtime/diagnostics/crash-log'

const inheritedPages = new Set([
  '/settings/task-defaults',
  '/settings/task-lifecycle',
  '/settings/agents',
  '/settings/resources',
])
function settingsLocation(path: string, local: boolean): { icon: IconName; description: string } {
  if (path === '/settings/devices')
    return {
      icon: 'laptop',
      description:
        'Connections stay on this device. Computer settings are saved on the selected computer and shared with paired devices.',
    }
  if (path === '/settings/usage' || path === '/settings/archived')
    return { icon: 'stack', description: 'Information from your paired computers.' }
  if (local) return { icon: 'device', description: 'Saved automatically on this device.' }
  if (inheritedPages.has(path))
    return {
      icon: 'stack',
      description:
        'Shared defaults → Computer → Project → Project on computer. Choose a target at the top of the page; inheritance icons explain each setting.',
    }
  return {
    icon: 'server',
    description: 'Saved on the computer selected on this page and shared with its paired devices.',
  }
}

export default function SettingsScreen({ categorySlug }: { categorySlug?: string } = {}) {
  const uiText = useInterfaceText()
  const language = useInterfaceLanguage()
  const locale = language === 'auto' ? undefined : language

  const { colors, styles } = useTheme()

  const { profileCount, online, archived, policy, studioExtensionsSupported } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      profileCount: runtime.profiles.length,
      online: runtime.overviews.filter((entry) => entry.connected).length,
      archived: runtime.overviews.reduce(
        (count, entry) =>
          count +
          (entry.snapshot?.workspace.tasks.filter((task) => task.archivedAt && !task.example)
            .length ?? 0),
        0,
      ),
      policy: runtime.snapshot?.managedPolicy,
      studioExtensionsSupported: runtime.overviews.some(
        (entry) => entry.snapshot?.studioExtensionsSupported,
      ),
    }),
    sameRuntimeSlice,
  )
  const [query, setQuery] = useApplicationState('')
  const [sectionFilter, setSectionFilter] = useApplicationState<string>('all')
  const [crash, setCrash] = useApplicationState<CrashRecord | null>(null)
  useEffect(() => {
    if (categorySlug) return
    let active = true
    void readLastCrash().then((record) => {
      if (active) setCrash(record)
    })
    return () => {
      active = false
    }
  }, [categorySlug, setCrash])
  const groups = [
    {
      title: uiText('App'),
      path: '/settings/app-preferences',
      items: [
        {
          title: uiText('General'),
          subtitle: uiText('Startup page and time format'),
          icon: 'settings',
          path: '/settings/general',
          group: 'Look & feel',
          local: true,
          keywords:
            'startup launch date time clock format automatic 12-hour 24-hour experimental browser tabs web',
        },
        {
          title: uiText('Appearance'),
          subtitle: uiText('Colors, accessibility, density and fonts'),
          icon: 'preview',
          path: '/settings/appearance',
          group: 'Look & feel',
          local: true,
          keywords:
            'theme system light dark colors palette display terminal font density code syntax accessibility colorblind color blindness contrast motion animation reduce blue orange',
        },
        {
          title: uiText('Conversation'),
          subtitle: uiText('Files, tool activity and keeping the screen on'),
          icon: 'chat',
          path: '/settings/conversation',
          group: 'Chat & voice',
          local: true,
          keywords:
            'collapse changed files tool call details output full inputs commands edits searches collapsed expanded minimal full compact composer context usage keep screen awake on sleep',
        },
        {
          title: uiText('Speech & driving'),
          subtitle: uiText('Dictation, read aloud, voices and car mode'),
          icon: 'microphone',
          path: '/settings/speech',
          group: 'Chat & voice',
          local: true,
          keywords:
            'speech voice siri language dictation read replies aloud speaking speed driving car',
        },
        {
          title: uiText('System keyboard'),
          subtitle: uiText('Clipboard history, snippets, Quick AI and quick threads'),
          icon: 'device',
          path: '/settings/keyboard',
          group: 'Chat & voice',
          local: true,
          keywords:
            'keyboard ime ios android clipboard history snippets templates quick ai dictation en nl',
        },
        {
          title: uiText('Notifications'),
          subtitle: uiText('Task alerts, computer subscriptions and Live Activities'),
          icon: 'settings',
          path: '/settings/notifications',
          group: 'Alerts & background',
          local: true,
          keywords:
            'push alerts completion failed failures input requests lock screen dynamic island managed standalone relay',
        },
        {
          title: uiText('Battery & background'),
          subtitle: uiText('Computer refresh and widget updates on this device'),
          icon: 'settings',
          path: '/settings/battery',
          group: 'Alerts & background',
          local: true,
          keywords:
            'background widgets refresh battery energy network frequency manual 30 seconds 2 minutes',
        },
        {
          title: uiText('App & updates'),
          subtitle: uiText('Version, releases and installing app updates'),
          icon: 'info',
          path: '/settings/updates',
          group: 'About',
          local: true,
          keywords: 'version build testflight google play release install upgrade',
        },
        {
          title: uiText('Report a problem'),
          subtitle: uiText('Preview app diagnostics or start a triage thread'),
          icon: 'info',
          path: '/settings/report-problem',
          group: 'Help',
          local: true,
          keywords: 'bug issue feedback triage diagnostics logs support crash help',
        },
      ],
    },
    {
      title: uiText('Threads'),
      path: '/settings/thread-settings',
      items: [
        {
          title: uiText('Thread defaults'),
          subtitle: uiText('Agent, workspace and prompts'),
          icon: 'settings',
          path: '/settings/task-defaults',
          group: 'Shared defaults',
          keywords:
            'task defaults inherit global computer project checkout worktree setup submodules quota resume settle restart',
        },
        {
          title: uiText('Running threads'),
          subtitle: uiText('Running tasks, child agents, approvals and reviews'),
          icon: 'tasks',
          path: '/settings/task-behavior',
          group: 'Task workflow',
          keywords:
            'running tasks behavior tab completion autocomplete suggest next prompt suggestions restart resume interrupted sleep awake auto archive inactive maximum concurrent child agents limit experimental models tune maestro scope project supervised allow web requests approvals code reviews verification',
        },
        {
          title: uiText('Thread lifecycle'),
          subtitle: uiText('Recovery, settling and archiving across scopes'),
          icon: 'tasks',
          path: '/settings/task-lifecycle',
          group: 'Task workflow',
          keywords:
            'task lifecycle inherit quota limited resume snooze settle merged closed inactive archive restart lifecycle',
        },
        {
          title: uiText('Thread & PR preferences'),
          subtitle: uiText('Task list, confirmations and merge preferences'),
          icon: 'tasks',
          path: '/settings/task-preferences',
          group: 'On this device',
          local: true,
          keywords:
            'sort group working section organization archive stop confirm pull requests draft squash rebase merge snooze snoozing durations minutes hours days weeks',
        },
        {
          title: uiText('Artifacts'),
          subtitle: uiText('Documents, previews and retention'),
          icon: 'preview',
          path: '/settings/artifacts',
          group: 'Files & outputs',
          keywords:
            'enable storage retention settled archived documents diagrams code interactive previews versions delete forever days',
        },
        {
          title: uiText('Automations'),
          subtitle: uiText('Scheduled workflows and runs'),
          icon: 'jobs',
          path: '/settings/automations',
          group: 'Task workflow',
          keywords: 'jobs cron webhooks',
        },
      ],
    },
    {
      title: uiText('Agents & tools'),
      path: '/settings/agent-settings',
      items: [
        {
          title: uiText('Agents'),
          subtitle: uiText('Codex, Claude Code and agent profiles'),
          icon: 'chat',
          tint: colors.done,
          path: '/settings/agents',
          group: 'Agent setup',
          keywords: 'models providers permissions access accounts login reasoning',
        },
        {
          title: uiText('MCP, skills & hooks'),
          subtitle: uiText('Shared tools and project or agent overrides'),
          icon: 'jobs',
          tint: colors.success,
          path: '/settings/resources',
          group: 'Agent setup',
          keywords:
            'resources integrations servers registry tools organizations organisations groups',
        },
        {
          title: uiText('Memory'),
          subtitle: uiText('System, General and project notes'),
          icon: 'fileText',
          path: '/settings/memory',
          group: 'Knowledge',
          keywords: 'notes memory project system-wide general threads scopes enable disable',
        },
        ...(studioExtensionsSupported
          ? [
              {
                title: uiText('Studio extensions'),
                subtitle: uiText('Install and configure extension contributions'),
                icon: 'jobs' as const,
                path: '/settings/studio-extensions',
                group: 'Agent setup',
                keywords: 'extensions manifest tiles tools',
              },
            ]
          : []),
        {
          title: uiText('Usage & limits'),
          subtitle: uiText('Provider quotas, time and tokens across computers'),
          icon: 'jobs',
          tint: colors.warning,
          path: '/settings/usage',
          group: 'Usage',
          keywords: 'codex claude costs models tokens quotas accounts all computers',
        },
      ],
    },
    {
      title: uiText('Git & reviews'),
      path: '/settings/git-settings',
      items: [
        {
          title: uiText('Source control'),
          subtitle: uiText('Accounts and linked projects across your computers'),
          icon: 'changes',
          path: '/settings/source-control',
          group: 'Files & outputs',
          keywords:
            'git accounts forge tokens repositories github bitbucket forgejo gitea azure devops linear api key',
        },
        {
          title: uiText('Pull requests & pipelines'),
          subtitle: uiText('PR linking, lifecycle and feedback watchers'),
          icon: 'changes',
          path: '/settings/pull-requests',
          group: 'Task workflow',
          keywords:
            'smart linking settle merge closed archive watcher monitoring checks pipeline pr pull requests feedback babysitting update branch target approvals',
        },
        {
          title: uiText('Worktrees'),
          subtitle: uiText('Branch names and checkout cleanup'),
          icon: 'changes',
          path: '/settings/worktrees',
          group: 'Files & outputs',
          keywords:
            'git prefix branch remove delete deleting worktree archived cleanup last thread checkout',
        },
      ],
    },
    {
      title: uiText('Computers'),
      path: '/settings/computer-settings',
      footer: profileCount
        ? undefined
        : uiText('Pair a computer to configure agents and project defaults.'),
      items: [
        {
          title: profileCount ? uiText('Manage computers') : uiText('Connect a computer'),
          testID: 'Devices & runtime',
          subtitle: profileCount
            ? uiText('Connections, runtime settings, updates and tools')
            : uiText('Pair your runtime to get started'),
          icon: 'device',
          tint: online > 0 ? colors.accent : colors.muted,
          path: '/settings/devices',
          group: 'Connections',
          local: true,
          keywords:
            'pair runtime devices network address tailscale netbird shell commands installations accounts titles dictation logs debug',
        },
        {
          title: uiText('Runtime tools'),
          subtitle: uiText('Studio Tools, linked projects and retrieval'),
          icon: 'settings',
          path: '/settings/runtime-tools',
          group: 'Tools & previews',
          keywords:
            'experimental studio tools remote desktop threads automations browsers ui diagnostics linked projects share github jira retrieval preferred computer',
        },
        {
          title: uiText('Device previews'),
          subtitle: uiText('Simulators and phones over SSH'),
          icon: 'device',
          path: '/settings/device-hosts',
          group: 'Tools & previews',
          keywords:
            'ssh device hosts simulator emulator ios android iphone install deploy forwarding',
        },
      ],
    },
    {
      title: uiText('History'),
      path: '/settings/history-settings',
      items: [
        {
          title: uiText('Activity retention'),
          subtitle: uiText('How long to keep requests and tool details'),
          icon: 'history',
          path: '/settings/activity-retention',
          group: 'Storage',
          keywords: 'history retention diagnostics events logs requests activity keep forever days',
        },
        {
          title: uiText('Archived threads'),
          subtitle: archived
            ? uiText('{value0} archived · Restore from the task menu', { value0: archived })
            : uiText('Nothing archived'),
          icon: 'archive',
          path: '/settings/archived',
          group: 'Task history',
          keywords: 'restore history deleted archive',
        },
      ],
    },
  ] as const
  const categoryAliases: Readonly<Record<string, string>> = {
    'new-task-defaults': 'thread-settings',
    'running-task-settings': 'thread-settings',
    'task-settings': 'thread-settings',
    'help-settings': 'app-preferences',
  }
  const resolvedSlug = categorySlug ? (categoryAliases[categorySlug] ?? categorySlug) : undefined
  const category = groups.find((group) => group.path === `/settings/${resolvedSlug}`)
  const deferredQuery = useDeferredValue(query)
  const needle = deferredQuery.trim().toLocaleLowerCase(locale)
  const matches = (
    category
      ? [category]
      : !needle && sectionFilter !== 'all'
        ? groups.filter((group) => group.path === sectionFilter)
        : groups
  )
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const text =
          `${group.title} ${uiText(item.group)} ${item.title} ${item.subtitle} ${'keywords' in item ? item.keywords : ''} ${(mobileSettingsFields[item.path] ?? []).flatMap((label) => [label, uiText(label)]).join(' ')}`.toLocaleLowerCase(
            locale,
          )
        return needle.split(/\s+/).every((term) => text.includes(term))
      }),
    }))
    .filter((group) => group.items.length)
  return (
    <SettingsPage>
      <ScreenHeader
        title={category?.title ?? uiText('Settings')}
        testID="Settings heading"
        scrollUnder
        onBack={categorySlug ? undefined : () => backToCollection('/')}
      />
      <SettingsScrollView
        contentContainerStyle={[styles.content, { paddingTop: 4, gap: 20 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        <SearchField
          label={uiText('Search settings')}
          placeholder={
            category
              ? uiText('Search {value0}…', { value0: category.title.toLowerCase() })
              : uiText('Search settings…')
          }
          value={query}
          onChangeText={setQuery}
        />
        {!category && !needle && (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(
                [
                  {
                    title: uiText('Appearance'),
                    icon: 'preview' as const,
                    path: '/settings/appearance',
                    local: true,
                  },
                  {
                    title: uiText('Speech & driving'),
                    icon: 'microphone' as const,
                    path: '/settings/speech',
                    local: true,
                  },
                  {
                    title: uiText('Thread defaults'),
                    icon: 'settings' as const,
                    path: '/settings/task-defaults',
                    local: false,
                  },
                  {
                    title: profileCount ? uiText('Manage computers') : uiText('Connect a computer'),
                    icon: 'device' as const,
                    path: '/settings/devices',
                    local: true,
                  },
                ] as const
              ).map((entry) => {
                const disabled = !profileCount && !entry.local
                return (
                  <Pressable
                    key={entry.path}
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Quick open {value0}', { value0: entry.title })}
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={() => router.push(entry.path)}
                    style={({ pressed }) => ({
                      flexGrow: 1,
                      flexBasis: '46%',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      minHeight: 44,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: pressed ? colors.selection : colors.surface,
                      opacity: disabled ? 0.45 : 1,
                    })}
                  >
                    <Icon name={entry.icon} size={16} color={colors.accent} />
                    <Text
                      numberOfLines={1}
                      style={[styles.text, { flex: 1, fontSize: 13, fontWeight: '600' }]}
                    >
                      {entry.title}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityRole="tablist"
              contentContainerStyle={{ gap: 6 }}
            >
              {[
                { id: 'all', title: uiText('All') },
                ...groups.map((group) => ({ id: group.path, title: group.title })),
              ].map((chip) => {
                const selected = sectionFilter === chip.id
                return (
                  <Pressable
                    key={chip.id}
                    accessibilityRole="tab"
                    accessibilityLabel={chip.title}
                    accessibilityState={{ selected }}
                    onPress={() => setSectionFilter(chip.id)}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: selected ? colors.accent : colors.border,
                      backgroundColor: selected ? colors.selection : colors.surface,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: selected ? '600' : '500',
                        color: selected ? colors.text : colors.muted,
                      }}
                    >
                      {chip.title}
                    </Text>
                  </Pressable>
                )
              })}
            </ScrollView>
          </View>
        )}
        {policy && (
          <View
            style={[styles.card, { gap: 6 }]}
            accessibilityLabel={uiText('Managed by {value0}', { value0: policy.organization })}
          >
            <Text style={[styles.text, { fontWeight: '600' }]}>
              <InterfaceText values={{ value0: policy.organization }}>
                {'Managed by {value0}'}
              </InterfaceText>
            </Text>
            <Text style={styles.muted} selectable>
              <InterfaceText values={{ value0: policy.fingerprint }}>
                {'Policy fingerprint: {value0}'}
              </InterfaceText>
            </Text>
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'Rules are enforced on this computer for every client and agent. Ask your administrator to change them.'
                }
              </InterfaceText>
            </Text>
            {policy.maxPermission && (
              <Text style={styles.muted}>
                <InterfaceText values={{ value0: policy.maxPermission }}>
                  {'Maximum access: {value0}'}
                </InterfaceText>
              </Text>
            )}
            {policy.allowedClients && (
              <Text style={styles.muted}>
                <InterfaceText values={{ value0: policy.allowedClients.join(', ') }}>
                  {'Allowed clients: {value0}'}
                </InterfaceText>
              </Text>
            )}
            {policy.allowedProviders && (
              <Text style={styles.muted}>
                <InterfaceText values={{ value0: policy.allowedProviders.join(', ') }}>
                  {'Allowed providers: {value0}'}
                </InterfaceText>
              </Text>
            )}
            {!!policy.lockedSettings.length && (
              <Text style={styles.muted}>
                <InterfaceText values={{ value0: policy.lockedSettings.join(', ') }}>
                  {'Locked settings: {value0}'}
                </InterfaceText>
              </Text>
            )}
            {!!policy.disabledCapabilities.length && (
              <Text style={styles.muted}>
                <InterfaceText values={{ value0: policy.disabledCapabilities.join(', ') }}>
                  {'Unavailable: {value0}'}
                </InterfaceText>
              </Text>
            )}
          </View>
        )}
        {!category && !needle && crash && (
          <View accessibilityRole="alert" style={[styles.card, { gap: 6 }]}>
            <Text style={[styles.text, { fontWeight: '600' }]}>
              {crash.fatal
                ? uiText('The app closed unexpectedly')
                : uiText('The app hit an unexpected error')}
            </Text>
            <Text style={styles.muted}>{new Date(crash.at).toLocaleString()}</Text>
            <Text selectable numberOfLines={6} style={styles.muted}>
              {crash.message}
            </Text>
            <Text style={[styles.muted, { fontSize: 12 }]}>
              <InterfaceText>
                {'Nothing was sent anywhere. Your tasks and saved work on your computers are safe.'}
              </InterfaceText>
            </Text>
            <Action
              secondary
              label={uiText('Dismiss crash report')}
              onPress={() => {
                setCrash(null)
                void clearLastCrash()
              }}
            />
          </View>
        )}
        {matches.map((group) => (
          <SettingsGroup
            key={group.path}
            title={category ? undefined : group.title}
            footer={'footer' in group ? group.footer : undefined}
          >
            {group.items.map((item) => (
              <View key={item.path}>
                <SettingsRow
                  key={item.path}
                  title={item.title}
                  subtitle={item.subtitle}
                  compact={!needle && !category}
                  value={
                    item.path === '/settings/devices'
                      ? `${online} online`
                      : item.path === '/settings/archived'
                        ? String(archived)
                        : undefined
                  }
                  icon={item.icon}
                  testID={'testID' in item ? item.testID : undefined}
                  tint={'tint' in item ? item.tint : undefined}
                  disabled={!profileCount && !('local' in item && item.local)}
                  mark={{
                    icon: settingsLocation(item.path, 'local' in item && item.local).icon,
                    label: uiText('Settings scope for {value0}', { value0: item.title }),
                    onPress: () =>
                      Alert.alert(
                        item.title,
                        uiText(
                          settingsLocation(item.path, 'local' in item && item.local).description,
                        ),
                      ),
                  }}
                  onPress={() => router.push(item.path)}
                />
                {!!needle &&
                  (mobileSettingsFields[item.path] ?? [])
                    .filter((label) =>
                      needle
                        .split(/\s+/)
                        .every((term) =>
                          `${label} ${uiText(label)} ${item.title}`
                            .toLocaleLowerCase(locale)
                            .includes(term),
                        ),
                    )
                    .map((label) => (
                      <SettingsRow
                        key={label}
                        title={uiText(label)}
                        subtitle={item.title}
                        icon="settings"
                        disabled={!profileCount && !('local' in item && item.local)}
                        onPress={() =>
                          router.push({ pathname: item.path, params: { setting: label } })
                        }
                      />
                    ))}
              </View>
            ))}
          </SettingsGroup>
        ))}
        {needle && <Action secondary label={uiText('Clear search')} onPress={() => setQuery('')} />}
        {!matches.length && (
          <Text accessibilityRole="alert" style={styles.muted}>
            <InterfaceText values={{ value0: query }}>
              {'No settings match “{value0}”.'}
            </InterfaceText>
          </Text>
        )}
        {!category && (
          <Text style={[styles.muted, { textAlign: 'center', fontSize: 12 }]}>
            <InterfaceText
              values={{
                value0: appVersion,
                value1: appBuild ? ` (${appBuild})` : '',
                value2: appChannel ? ` · ${appChannel}` : '',
              }}
            >
              {'Dovo Studio {value0}{value1}{value2}'}
            </InterfaceText>
          </Text>
        )}
      </SettingsScrollView>
    </SettingsPage>
  )
}
