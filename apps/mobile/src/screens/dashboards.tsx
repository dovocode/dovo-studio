import {
  useConfirmSettingsNavigation,
  useSettingsDraft,
} from '../runtime/preferences/settings-target'
import { MobileDataSource } from './studio-data-source'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { MobileExtensionTile } from './studio-extensions'
import { useRef, useState, type ReactNode } from 'react'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import WebView from 'react-native-webview'
import {
  STUDIO_BROWSER_SCOPE,
  runtimeComputerName,
  isStudioDataSource,
  needsStudioDataSources,
  studioDataPanelLimit,
  type StudioDataPanel,
  type Dashboard,
  type DashboardTile,
} from '@dovo/protocol'
import {
  dashboardTemplate,
  dashboardTemplateFilename,
  dashboardTemplateMime,
  maxDashboardTemplateBytes,
  importDashboardTemplate,
  dashboardTileFields,
  dashboardProjectOptions,
  dashboardDisplayLabels,
  isDashboardDisplay,
  readDashboardDataSource,
  dashboardTileLabels,
  dashboardTileGroups,
  moveDashboardTile,
  newDashboardTile,
  useDashboardTile,
  useDashboards,
  useMarketplaceSources,
  extensionTileOptions,
  useStudioExtensions,
  extensionComponentVersion,
} from '@dovo/studio-core'
import { RuntimeScope, useRuntime } from '../runtime/connection/provider'
import { DashboardThreads } from './dashboard-threads'
import { router } from 'expo-router'
import { automationHref, pipelineHref } from '../shell/source-route'
import { shareAttachment } from '../tasks/conversation/components/attachment-share'
import { useNavigation } from '../shell/navigation'
import { TerminalSession } from '../terminal/terminal-session'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Icon, type IconName } from '../ui/controls/icon'
import { EmptyState } from '../ui/content/empty-state'
import { McpAppView } from '../ui/content/mcp-app'
import { RemoteBrowser } from '../tasks/preview/remote-browser'
import { Text } from '../ui/content/text'
import { SafeModal } from '../ui/layout/safe-modal'
import { ScreenHeader } from '../ui/layout/screen-header'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { MobileRemoteDesktop } from './remote-desktop'

const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const
const tileIcons = {
  api: 'usage',
  cli: 'code',
  mcp: 'mcp',
  command: 'terminal',
  tui: 'terminal',
  terminal: 'terminal',
  iframe: 'preview',
  browser: 'web',
  gui: 'device',
  app: 'extensions',
  extension: 'studioTools',
  pipelines: 'checklist',
  threads: 'tasks',
  jobs: 'jobs',
} satisfies Record<DashboardTile['kind'], IconName>

export default function DashboardsScreen() {
  const uiText = useInterfaceText()
  const { overviews, activeId } = useRuntime()
  const { navigate } = useNavigation()
  const [owner, setOwner] = useState(activeId ?? '')
  const computers = overviews.filter((entry) => entry.snapshot?.dashboardsSupported)
  const selected =
    computers.find((entry) => entry.profile.id === owner) ??
    computers.find((entry) => entry.profile.id === activeId) ??
    computers[0]
  const { styles } = useTheme()
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Dashboards')}
        scrollUnder={!!selected}
        onBack={() => navigate('tasks')}
      />
      {selected ? (
        <RuntimeScope key={selected.profile.id} runtimeId={selected.profile.id}>
          <Board
            owner={selected.profile.id}
            computers={computers.map((entry) => ({
              id: entry.profile.id,
              name: runtimeComputerName(entry),
            }))}
            setOwner={setOwner}
          />
        </RuntimeScope>
      ) : (
        <View style={{ flex: 1, padding: 16 }}>
          <EmptyState
            icon="artifact"
            title={uiText('Dashboards')}
            description={uiText('Connect a computer with dashboard support.')}
          />
        </View>
      )}
    </View>
  )
}

function Board({
  owner,
  computers,
  setOwner,
}: {
  owner: string
  computers: { id: string; name: string }[]
  setOwner: (id: string) => void
}) {
  const uiText = useInterfaceText()
  const { read, connected, readCache, snapshot } = useRuntime()
  const { focused } = useNavigation()
  const { colors, highContrast } = useTheme()
  const dataSources = snapshot?.studioDataSourcesSupported === true
  const state = useDashboards(
    read,
    connected,
    readCache,
    focused,
    dataSources,
    snapshot?.dashboardSaveReceiptsSupported === true,
  )
  const { dashboard, draft } = state
  useSettingsDraft(state.dirty, !!draft && state.pending)
  const confirmNavigation = useConfirmSettingsNavigation()
  const supported = snapshot?.studioExtensionsSupported === true
  const extensions = useStudioExtensions(
    read,
    focused &&
      connected &&
      supported &&
      (draft?.tiles.some((tile) => tile.kind === 'extension') ?? false),
    null,
    snapshot?.studioExtensionsRevision,
    extensionComponentVersion(snapshot),
  )
  const extensionOptions = extensionTileOptions(extensions.entries)
  const tileGroups = dashboardTileGroups.map(({ label, kinds }) => ({
    label,
    kinds: kinds.filter(
      (kind) => (kind !== 'extension' || supported) && (kind !== 'cli' || dataSources),
    ),
  }))
  const needsUpdate = !!draft && !dataSources && needsStudioDataSources(draft)

  const [editingTile, setEditingTile] = useState<string>()
  const [menu, setMenu] = useState<'actions' | 'tiles'>()
  const sheet = useRef<SheetHandle>(null)
  const choose = (action: () => void) => sheet.current?.dismiss(action)
  const [template, setTemplate] = useState<string>()
  const [templateError, setTemplateError] = useState('')
  const [importedId, setImportedId] = useState('')
  const [fileBusy, setFileBusy] = useState(false)

  async function transferFile(transfer: () => Promise<void>) {
    setFileBusy(true)
    setTemplateError('')
    try {
      await transfer()
    } catch (cause) {
      setTemplateError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setFileBusy(false)
    }
  }

  function importFile() {
    return transferFile(async () => {
      const selection = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        type: '*/*',
      })
      if (selection.canceled) return
      const asset = selection.assets[0]
      const file = asset.file ?? new File(asset.uri)
      if (Math.max(asset.size ?? 0, file.size) > maxDashboardTemplateBytes)
        throw new Error(uiText('Choose a dashboard file of 1 MB or less.'))
      openTemplate(await file.text())
    })
  }

  function exportFile(dashboard: Dashboard) {
    return transferFile(() =>
      shareAttachment(
        dashboardTemplateFilename(dashboard.title),
        dashboardTemplateMime,
        dashboardTemplate(dashboard),
        'utf8',
      ),
    )
  }
  function openTemplate(source: string) {
    const imported = importDashboardTemplate(source)
    state.beginEdit(imported)
    setEditingTile(undefined)
    setImportedId(imported.id)
    setTemplate(undefined)
    setTemplateError('')
  }

  function importTemplate() {
    if (template === undefined) return
    try {
      openTemplate(template)
    } catch (cause) {
      setTemplateError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  function editBoard() {
    if (!dashboard) return
    setEditingTile(undefined)
    state.beginEdit(dashboard)
  }

  const selectedIndex = draft?.tiles.findIndex((tile) => tile.id === editingTile) ?? -1
  const selectedTile = draft?.tiles[selectedIndex]

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {draft ? (
        <Field
          label={uiText('Dashboard title')}
          maxLength={100}
          value={draft.title}
          editable={!state.pending}
          onChangeText={(title) => state.edit({ ...draft, title })}
        />
      ) : (
        <>
          {computers.length > 1 && (
            <Choice
              label={uiText('Computer')}
              value={owner}
              items={computers}
              onChange={setOwner}
              disabled={state.pending || fileBusy}
            />
          )}
          {state.dashboards.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
            >
              {state.dashboards.map((item) => {
                const active = item.id === dashboard?.id
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: state.pending || fileBusy }}
                    disabled={state.pending || fileBusy}
                    onPress={() => state.select(item.id)}
                    style={({ pressed }) => ({
                      minHeight: 36,
                      paddingHorizontal: 14,
                      borderRadius: 999,
                      justifyContent: 'center',
                      borderWidth: active ? (highContrast ? 1 : 0.5) : 0.5,
                      borderColor: active ? colors.accent : colors.border,
                      backgroundColor: active
                        ? colors.selection
                        : pressed
                          ? colors.elevated
                          : colors.surface,
                    })}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 13,
                        fontWeight: active ? '600' : '500',
                        color: active ? colors.text : colors.muted,
                      }}
                    >
                      {item.title}
                    </Text>
                  </Pressable>
                )
              })}
            </ScrollView>
          )}
          {state.dashboards.length === 1 && dashboard && (
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>
              {dashboard.title}
            </Text>
          )}
        </>
      )}
      {!connected && (
        <Text accessibilityRole="alert">
          {state.loaded || draft
            ? uiText('Computer offline. Save your edits when it reconnects.')
            : uiText('Computer offline. Its dashboards appear when it reconnects.')}
        </Text>
      )}
      {state.cacheError && <Text>{state.cacheError}</Text>}
      {state.error && (state.loaded || draft) && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {state.error}
        </Text>
      )}
      <View style={row}>
        {draft ? (
          <>
            <Action
              label={uiText('Save dashboard')}
              disabled={!connected || state.pending || needsUpdate}
              onPress={() => void state.save()}
            />
            {draft.revision > 0 && state.error && (
              <Action
                label={uiText('Keep as new dashboard')}
                secondary
                disabled={state.pending}
                onPress={state.copyDraft}
              />
            )}
            <Action
              label={uiText('Cancel edits')}
              secondary
              disabled={state.pending}
              onPress={() => confirmNavigation(() => state.edit(undefined))}
            />
          </>
        ) : (
          <>
            {dashboard && (
              <>
                <Action
                  label={uiText('Edit dashboard')}
                  variant="outline"
                  disabled={state.pending || fileBusy}
                  onPress={editBoard}
                />
                <Action
                  label={uiText('New dashboard')}
                  icon="add"
                  secondary
                  disabled={state.pending || fileBusy}
                  onPress={() => {
                    setEditingTile(undefined)
                    state.create()
                  }}
                />
              </>
            )}
            <Action
              label={uiText('Dashboard actions')}
              icon="more"
              secondary
              disabled={state.pending || fileBusy}
              onPress={() => setMenu('actions')}
            />
          </>
        )}
      </View>
      {menu === 'actions' && (
        <Sheet
          size="half"
          ref={sheet}
          title={uiText('Dashboard actions')}
          onClose={() => setMenu(undefined)}
        >
          <Action
            label={uiText('Import dashboard')}
            secondary
            onPress={() => choose(() => void importFile())}
          />
          <Action
            label={uiText('Paste template')}
            secondary
            onPress={() =>
              choose(() => {
                setTemplate('')
                setTemplateError('')
              })
            }
          />
          {dashboard && (
            <>
              <Action
                label={uiText('Export dashboard')}
                secondary
                onPress={() => choose(() => void exportFile(dashboard))}
              />
              <Action
                label={uiText('View template')}
                secondary
                onPress={() =>
                  choose(() => {
                    setTemplate(dashboardTemplate(dashboard))
                    setTemplateError('')
                  })
                }
              />
            </>
          )}
          <Action
            label={uiText('Reload')}
            secondary
            disabled={!connected}
            onPress={() => choose(() => void state.load())}
          />
          {dashboard && (
            <Action
              label={uiText('Delete dashboard')}
              secondary
              disabled={!connected}
              destructive
              onPress={() =>
                choose(() => {
                  Alert.alert(uiText('Delete dashboard?'), dashboard.title, [
                    { text: uiText('Cancel'), style: 'cancel' },
                    {
                      text: uiText('Delete'),
                      style: 'destructive',
                      onPress: () => void state.remove(),
                    },
                  ])
                })
              }
            />
          )}
        </Sheet>
      )}
      {!draft && template !== undefined && (
        <>
          <Field
            label={uiText('Dashboard template (JSON)')}
            value={template}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setTemplate}
          />
          <View style={row}>
            <Action
              label={uiText('Open as draft')}
              secondary
              disabled={!template.trim() || fileBusy}
              onPress={importTemplate}
            />
            <Action
              label={uiText('Close template')}
              secondary
              onPress={() => setTemplate(undefined)}
            />
          </View>
        </>
      )}
      {needsUpdate && (
        <Text accessibilityRole="alert">
          {uiText('Update the paired computer to use these data displays.')}
        </Text>
      )}
      {templateError && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {templateError}
        </Text>
      )}
      {draft && draft.id === importedId && (
        <Text>
          {uiText('Review the imported tiles and bind sources on this computer before you save.')}
        </Text>
      )}
      {draft ? (
        <>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text accessibilityRole="header" style={{ fontWeight: '600' }}>
              {uiText('Tiles')}
            </Text>
            <Action
              label={uiText('Add tile')}
              variant="outline"
              disabled={state.pending || draft.tiles.length >= 32}
              onPress={() => setMenu('tiles')}
            />
          </View>
          {menu === 'tiles' && (
            <Sheet ref={sheet} title={uiText('Add tile')} onClose={() => setMenu(undefined)}>
              {tileGroups.map(({ label, kinds }) => (
                <View key={label} style={{ gap: 6 }}>
                  <Text
                    accessibilityRole="header"
                    style={{ color: colors.muted, fontWeight: '600' }}
                  >
                    {uiText(label)}
                  </Text>
                  {kinds.map((kind) => (
                    <Action
                      key={kind}
                      label={uiText(dashboardTileLabels[kind])}
                      secondary
                      onPress={() =>
                        choose(() => {
                          const tile = newDashboardTile(kind)
                          state.edit({ ...draft, tiles: [...draft.tiles, tile] })
                          setEditingTile(tile.id)
                        })
                      }
                    />
                  ))}
                </View>
              ))}
            </Sheet>
          )}
          {draft.tiles.length ? (
            <DashboardGrid
              editing
              tiles={draft.tiles}
              render={(tile) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={tile.title || uiText(dashboardTileLabels[tile.kind])}
                  disabled={state.pending}
                  onPress={() => setEditingTile(tile.id)}
                  style={{ flex: 1, minHeight: 84 + tile.height * 24, padding: 14, gap: 8 }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.elevated,
                      }}
                    >
                      <Icon name={tileIcons[tile.kind]} size={15} color={colors.accent} />
                    </View>
                    <Text numberOfLines={2} style={{ flex: 1, fontWeight: '600', fontSize: 14 }}>
                      {tile.title || uiText(dashboardTileLabels[tile.kind])}
                    </Text>
                  </View>
                  <Text style={{ color: colors.muted, fontSize: 12, marginTop: 'auto' }}>
                    {uiText('{width} × {height}', { width: tile.span, height: tile.height })}
                  </Text>
                </Pressable>
              )}
            />
          ) : (
            <EmptyState
              icon="artifact"
              title={uiText('Tiles')}
              description={uiText('Add a tile to start arranging this dashboard.')}
              action={
                <Action
                  label={uiText('Add tile')}
                  disabled={state.pending}
                  onPress={() => setMenu('tiles')}
                />
              }
            />
          )}
          {selectedTile && (
            <Sheet title={uiText('Tile settings')} onClose={() => setEditingTile(undefined)}>
              <TileEditor
                key={selectedTile.id}
                extensionOptions={extensionOptions}
                tile={selectedTile}
                disabled={state.pending}
                change={(tile) =>
                  state.edit({
                    ...draft,
                    tiles: draft.tiles.map((entry) => (entry.id === tile.id ? tile : entry)),
                  })
                }
                move={(offset) =>
                  state.edit({
                    ...draft,
                    tiles: moveDashboardTile(draft.tiles, selectedIndex, offset),
                  })
                }
                first={selectedIndex === 0}
                last={selectedIndex === draft.tiles.length - 1}
                remove={() => {
                  state.edit({
                    ...draft,
                    tiles: draft.tiles.filter((tile) => tile.id !== selectedTile.id),
                  })
                  setEditingTile(undefined)
                }}
              />
            </Sheet>
          )}
        </>
      ) : dashboard?.tiles.length ? (
        <DashboardGrid
          tiles={dashboard.tiles}
          render={(tile) => (
            <View
              key={`${dashboard.id}:${tile.id}:${dashboard.revision}`}
              style={{ padding: 14, gap: 10 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 7,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.elevated,
                  }}
                >
                  <Icon name={tileIcons[tile.kind]} size={14} color={colors.accent} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text accessibilityRole="header" style={{ fontWeight: '600', fontSize: 14 }}>
                    {tile.title}
                  </Text>
                  {tile.title !== uiText(dashboardTileLabels[tile.kind]) && (
                    <Text style={{ color: colors.muted, fontSize: 12 }}>
                      {uiText(dashboardTileLabels[tile.kind])}
                    </Text>
                  )}
                </View>
              </View>
              <TileContent dashboard={dashboard} tile={tile} />
            </View>
          )}
        />
      ) : !state.loaded ? (
        connected &&
        (state.error ? (
          <View accessibilityRole="alert">
            <EmptyState
              icon="error"
              title={uiText('Dashboards could not be loaded')}
              description={state.error}
              action={<Action label={uiText('Retry')} onPress={() => void state.load()} />}
            />
          </View>
        ) : (
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: colors.muted, textAlign: 'center' }}
          >
            {uiText('Loading dashboards…')}
          </Text>
        ))
      ) : (
        <EmptyState
          icon="artifact"
          title={dashboard ? dashboard.title : uiText('Dashboards')}
          description={
            dashboard
              ? uiText('This dashboard has no tiles yet.')
              : uiText('Create a dashboard to add your first tile.')
          }
          action={
            dashboard ? (
              <Action label={uiText('Add tiles')} onPress={editBoard} />
            ) : (
              <Action
                label={uiText('New dashboard')}
                disabled={state.pending || fileBusy}
                onPress={() => {
                  setEditingTile(undefined)
                  state.create()
                }}
              />
            )
          }
        />
      )}
    </ScrollView>
  )
}

function DashboardGrid({
  tiles,
  editing = false,
  render,
}: {
  tiles: DashboardTile[]
  editing?: boolean
  render: (tile: DashboardTile) => ReactNode
}) {
  const { colors, highContrast } = useTheme()
  const [width, setWidth] = useState(0)
  const columns = width >= (editing ? 300 : 620) ? 2 : 1
  const gap = 10
  return (
    <View
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}
    >
      {tiles.map((tile) => (
        <View
          key={tile.id}
          style={{
            width: columns === 2 && tile.span <= 2 ? (width - gap) / 2 : '100%',
            backgroundColor: colors.surface,
            borderWidth: highContrast ? 1 : 0.5,
            borderColor: colors.border,
            borderRadius: 14,
            overflow: 'hidden',
          }}
        >
          {render(tile)}
        </View>
      ))}
    </View>
  )
}

function TileEditor({
  tile,
  extensionOptions,
  change,
  move,
  first,
  last,
  remove,
  disabled,
}: {
  tile: DashboardTile
  extensionOptions: ReturnType<typeof extensionTileOptions>
  change: (tile: DashboardTile) => void
  move: (offset: number) => void
  first: boolean
  last: boolean
  remove: () => void
  disabled: boolean
}) {
  const uiText = useInterfaceText()
  const { snapshot, read, connected } = useRuntime()
  const workspace = snapshot?.workspace
  const appSources = useMarketplaceSources(
    read,
    tile.kind === 'app' ? tile.taskId : undefined,
    connected && snapshot?.studioExtensionMarketplaceSupported === true,
  )
  const apps = appSources?.data?.apps ?? []
  const [editAppId, setEditAppId] = useState(false)
  return (
    <View style={{ gap: 10 }}>
      <Field
        label={uiText('Tile title')}
        value={tile.title}
        maxLength={100}
        editable={!disabled}
        onChangeText={(title) => change({ ...tile, title })}
      />
      {(['span', 'height'] as const).map((key) => (
        <Choice
          key={key}
          label={key === 'span' ? uiText('Desktop width') : uiText('Desktop height')}
          value={String(tile[key])}
          disabled={disabled}
          items={['1', '2', '3', '4'].map((id) => ({ id, name: id }))}
          onChange={(size) => change({ ...tile, [key]: Number(size) })}
        />
      ))}
      <View style={row}>
        <Action
          label={uiText('Move earlier')}
          secondary
          disabled={disabled || first}
          onPress={() => move(-1)}
        />
        <Action
          label={uiText('Move later')}
          secondary
          disabled={disabled || last}
          onPress={() => move(1)}
        />
        <Action
          label={uiText('Remove tile')}
          secondary
          destructive
          disabled={disabled}
          onPress={remove}
        />
      </View>
      {tile.kind === 'extension' && (
        <Choice
          label={uiText('Extension contribution')}
          value={`${tile.extensionId}/${tile.contributionId}`}
          selectedLabel={
            tile.extensionId
              ? (extensionOptions.find(
                  (option) => option.id === `${tile.extensionId}/${tile.contributionId}`,
                )?.name ?? `${tile.extensionId}/${tile.contributionId}`)
              : undefined
          }
          items={extensionOptions}
          disabled={disabled}
          onChange={(id) => {
            const option = extensionOptions.find((item) => item.id === id)
            if (option)
              change({
                ...tile,
                extensionId: option.extensionId,
                contributionId: option.contributionId,
              })
          }}
        />
      )}
      {tile.kind !== 'extension' &&
        dashboardTileFields(tile).map(([key, label, value]) => {
          const items =
            key === 'repositoryId'
              ? dashboardProjectOptions(tile.kind, workspace?.repositories ?? []).map((item) => ({
                  id: item.id,
                  name: uiText(item.name),
                }))
              : key === 'terminalId'
                ? snapshot?.terminals.map((item) => ({
                    id: item.id,
                    name: item.customTitle ?? item.title,
                  }))
                : key === 'taskId'
                  ? workspace?.tasks.map((item) => ({ id: item.id, name: item.title }))
                  : undefined
          const update = (next: string) =>
            change(
              tile.kind === 'app' && key === 'taskId' && tile.taskId !== next
                ? { ...tile, taskId: next, appId: '' }
                : { ...tile, [key]: next },
            )
          return items ? (
            <Choice
              key={key}
              label={uiText(label)}
              items={items}
              value={value}
              disabled={disabled}
              onChange={update}
            />
          ) : (
            <Field
              key={key}
              label={uiText(label)}
              value={value}
              editable={!disabled}
              autoCapitalize="none"
              autoCorrect={false}
              multiline={key === 'command' || key === 'arguments'}
              onChangeText={update}
            />
          )
        })}
      {tile.kind === 'app' && (
        <>
          {!!apps.length && (
            <>
              <Choice
                label={uiText('Saved app or A2UI card')}
                items={apps.map(({ id, title }) => ({ id, name: title }))}
                value={tile.appId}
                selectedLabel={
                  apps.find(({ id }) => id === tile.appId)?.title ?? (tile.appId || undefined)
                }
                disabled={disabled}
                onChange={(appId) => change({ ...tile, appId })}
              />
              <Action
                secondary
                label={uiText(editAppId ? 'Hide app ID' : 'Enter app ID')}
                onPress={() => setEditAppId(!editAppId)}
              />
            </>
          )}
          {(!apps.length || editAppId) && (
            <Field
              label={uiText('MCP App ID')}
              value={tile.appId}
              editable={!disabled}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(appId) => change({ ...tile, appId })}
            />
          )}
        </>
      )}
      {isStudioDataSource(tile) && snapshot?.studioDataSourcesSupported && (
        <Field
          label={uiText('Refresh interval in seconds')}
          placeholder={uiText('Manual refresh')}
          keyboardType="number-pad"
          value={String(tile.refreshSeconds ?? '')}
          editable={!disabled}
          onChangeText={(value) => {
            if (!/^\d*$/.test(value)) return
            const { refreshSeconds: _, ...manual } = tile
            change(value ? { ...manual, refreshSeconds: Number(value) } : manual)
          }}
        />
      )}
      {(isStudioDataSource(tile) || tile.kind === 'mcp') && (
        <DisplayEditor
          tile={tile}
          change={change}
          compound={snapshot?.studioDataSourcesSupported === true}
          disabled={disabled}
        />
      )}
    </View>
  )
}

function DisplayEditor({
  tile,
  change,
  compound,
  disabled,
}: {
  tile: Extract<DashboardTile, { kind: 'api' | 'cli' | 'mcp' }>
  change: (tile: DashboardTile) => void
  compound: boolean
  disabled: boolean
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const panels = tile.panels ?? []
  const options = Object.entries(dashboardDisplayLabels).map(([id, label]) => ({
    id,
    name: uiText(label),
  }))
  const changePanels = (next: StudioDataPanel[]) => {
    const { panels: _, ...single } = tile
    change(next.length ? { ...single, panels: next } : single)
  }
  return (
    <View style={{ gap: 8 }}>
      {panels.length === 0 && (
        <Choice
          label={uiText('Display')}
          value={tile.chart}
          items={options}
          disabled={disabled}
          onChange={(chart) => {
            if (isDashboardDisplay(chart)) change({ ...tile, chart })
          }}
        />
      )}
      {panels.map((panel, index) => {
        const update = (patch: Partial<StudioDataPanel>) =>
          changePanels(
            panels.map((item, position) => (position === index ? { ...item, ...patch } : item)),
          )
        return (
          <View
            key={index}
            style={{
              gap: 8,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 10,
              padding: 8,
            }}
          >
            <Field
              label={uiText('Display title')}
              value={panel.title}
              maxLength={100}
              editable={!disabled}
              onChangeText={(title) => update({ title })}
            />
            <Field
              label={uiText('JSON pointer')}
              value={panel.pointer}
              editable={!disabled}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(pointer) => update({ pointer })}
            />
            <Choice
              label={uiText('Display')}
              value={panel.chart}
              items={options}
              disabled={disabled}
              onChange={(chart) => {
                if (isDashboardDisplay(chart)) update({ chart })
              }}
            />
            <Action
              label={uiText('Remove display')}
              secondary
              destructive
              disabled={disabled}
              onPress={() => changePanels(panels.filter((_, position) => position !== index))}
            />
          </View>
        )
      })}
      {compound && (
        <Action
          label={uiText('Add display')}
          variant="outline"
          disabled={disabled || panels.length >= studioDataPanelLimit}
          onPress={() => {
            const chart = panels.length ? 'number' : tile.chart
            changePanels([
              ...panels,
              { title: uiText(dashboardDisplayLabels[chart]), chart, pointer: '' },
            ])
          }}
        />
      )}
    </View>
  )
}

function TileContent({ dashboard, tile }: { dashboard: Dashboard; tile: DashboardTile }) {
  const uiText = useInterfaceText()
  const { call, connected, snapshot, activeId, profile } = useRuntime()
  const { navigate, focused } = useNavigation()
  const workspace = snapshot?.workspace
  const { colors } = useTheme()
  const state = useDashboardTile(call, dashboard, tile, connected, focused)
  const { terminalId, busy, error, pipelines } = state
  const [open, setOpen] = useState(false)
  const terminal = snapshot?.terminals.find((entry) => entry.id === terminalId)
  const project =
    tile.kind === 'command' || tile.kind === 'tui'
      ? uiText(
          dashboardProjectOptions(tile.kind, workspace?.repositories ?? []).find(
            (entry) => entry.id === tile.repositoryId,
          )?.name ?? tile.repositoryId,
        )
      : undefined
  const computer = runtimeComputerName({ profile, snapshot })

  if (isStudioDataSource(tile) || tile.kind === 'mcp')
    return (
      <MobileDataSource
        owner={['dashboard', dashboard.id]}
        revision={dashboard.revision}
        source={tile}
        read={(automatic) => readDashboardDataSource(call, dashboard, tile, automatic)}
      />
    )
  if (tile.kind === 'extension')
    return (
      <MobileExtensionTile
        id={tile.extensionId}
        contributionId={tile.contributionId}
        visible={focused}
      />
    )
  const close = () => setOpen(false)
  const sessionId = tile.kind === 'terminal' ? tile.terminalId : terminalId
  return (
    <>
      {(tile.kind === 'command' || tile.kind === 'tui') && (
        <>
          <Text>{tile.kind === 'tui' ? `${project} · ${computer}` : project}</Text>
          <Text selectable>{tile.command}</Text>
          <View style={row}>
            <Action
              label={
                busy
                  ? uiText('Working…')
                  : state.recovering
                    ? uiText('Recover run')
                    : tile.kind === 'tui'
                      ? uiText('Start TUI')
                      : uiText('Run command')
              }
              secondary
              disabled={
                !connected ||
                busy ||
                state.sessionLoading ||
                (!!terminalId && terminal?.exited !== true)
              }
              onPress={() => {
                const run = () => void state.run(() => setOpen(true))
                if (state.recovering) run()
                else
                  Alert.alert(
                    tile.kind === 'tui'
                      ? uiText('Start this TUI in {folder} on {computer}?', {
                          folder: project,
                          computer,
                        })
                      : uiText('Run this command in {project}?', { project }),
                    tile.command,
                    [
                      { text: uiText('Cancel'), style: 'cancel' },
                      { text: uiText('Run'), onPress: run },
                    ],
                  )
              }}
            />
            {terminalId && (
              <Action
                label={uiText('Close session')}
                secondary
                disabled={!connected || busy}
                onPress={() => void state.close()}
              />
            )}
          </View>
          {terminal?.exited && (
            <Text>
              {terminal.exitCode === undefined
                ? uiText('Exited')
                : uiText('Exited with code {code}', { code: terminal.exitCode })}
            </Text>
          )}
        </>
      )}
      {sessionId && (
        <Action label={uiText('Open terminal')} secondary onPress={() => setOpen(true)} />
      )}
      {sessionId && open && focused && (
        <SafeModal visible onRequestClose={close}>
          <View style={{ flex: 1, backgroundColor: colors.background }}>
            <ScreenHeader title={tile.title} onBack={close} />
            <View style={{ flex: 1 }}>
              <TerminalSession id={sessionId} readOnly={tile.kind === 'command'} />
            </View>
          </View>
        </SafeModal>
      )}
      {tile.kind === 'iframe' && (
        <>
          <Text selectable>{tile.url}</Text>
          <Action label={uiText('Open embed')} secondary onPress={() => setOpen(true)} />
          {open && focused && (
            <SafeModal visible onRequestClose={close}>
              <View style={{ flex: 1, backgroundColor: colors.background }}>
                <ScreenHeader title={tile.title} onBack={close} />
                <WebView
                  source={{
                    html:
                      '<meta name="viewport" content="width=device-width,initial-scale=1"><iframe referrerpolicy="no-referrer" sandbox="allow-scripts allow-forms" style="position:fixed;inset:0;width:100%;height:100%;border:0" src="' +
                      tile.url
                        .replaceAll('&', '&amp;')
                        .replaceAll('"', '&quot;')
                        .replaceAll('<', '&lt;') +
                      '"></iframe>',
                  }}
                  originWhitelist={['*']}
                  allowFileAccess={false}
                  sharedCookiesEnabled={false}
                  javaScriptCanOpenWindowsAutomatically={false}
                  onShouldStartLoadWithRequest={(entry) =>
                    !entry.isTopFrame || entry.url === 'about:blank'
                  }
                />
              </View>
            </SafeModal>
          )}
        </>
      )}
      {tile.kind === 'browser' && (
        <>
          <Text selectable>{tile.url}</Text>
          <Action
            label={uiText('Open browser tile')}
            secondary
            disabled={!connected}
            onPress={() => setOpen(true)}
          />
          {open && focused && (
            <SafeModal visible onRequestClose={close}>
              <View style={{ flex: 1, backgroundColor: colors.background }}>
                <ScreenHeader title={tile.title} onBack={close} />
                <RemoteBrowser
                  taskId={STUDIO_BROWSER_SCOPE}
                  tabId={`dashboard-${dashboard.id}-${tile.id}`}
                  initialUrl={tile.url}
                  expanded
                />
              </View>
            </SafeModal>
          )}
        </>
      )}
      {tile.kind === 'app' && (
        <>
          <Action
            label={uiText('Open MCP App')}
            secondary
            disabled={!connected}
            onPress={() => setOpen(true)}
          />
          {open && focused && (
            <McpAppView
              visible
              reference={{ id: tile.appId, taskId: tile.taskId, title: tile.title }}
            />
          )}
        </>
      )}
      {tile.kind === 'gui' && (
        <>
          <Action
            label={uiText('Open remote desktop')}
            secondary
            disabled={!snapshot?.remoteDesktopEnabled}
            onPress={() => setOpen(true)}
          />
          {open && focused && <MobileRemoteDesktop onClose={close} />}
        </>
      )}
      {tile.kind === 'pipelines' && (
        <>
          <Action
            label={uiText('Refresh pipelines')}
            secondary
            disabled={!connected || busy}
            onPress={() => void state.refreshPipelines()}
          />
          {pipelines?.refreshError && <Text>{pipelines.refreshError}</Text>}
          {pipelines?.items.slice(0, 8).map((run) => (
            <Action
              key={run.id}
              label={`${run.title} · ${run.status}`}
              secondary
              onPress={() => {
                if (activeId)
                  router.navigate(pipelineHref(activeId, tile.repositoryId, run.id, run.url), {
                    withAnchor: true,
                  })
              }}
            />
          ))}
          {pipelines?.items.length === 0 && <Text>{uiText('No pipelines found.')}</Text>}
        </>
      )}
      {tile.kind === 'jobs' && (
        <>
          <Action label={uiText('Open automations')} secondary onPress={() => navigate('jobs')} />
          {workspace?.automations.slice(0, 8).map((entry) => (
            <Action
              key={entry.id}
              label={entry.name}
              secondary
              onPress={() => {
                if (activeId)
                  router.navigate(automationHref(activeId, entry.id), { withAnchor: true })
              }}
            />
          ))}
        </>
      )}
      {tile.kind === 'threads' && <DashboardThreads />}
      {error && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {error}
        </Text>
      )}
    </>
  )
}
