import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botCreateHosts, botPairing } from './bot-create-host'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, LayoutGrid, Plus } from 'lucide-react'
import { buildThreadTree, compareBotActivity, runtimeReachability } from '@dovo/protocol'
import { useStudioHost, useWorkspace, type StudioViewProps } from '@dovo/studio-core'
import {
  BotAvatar,
  Button,
  SearchField,
  SidebarHeader,
  useNavigationSidebar,
  useSidebarKeyboard,
} from '@dovo/studio-ui'
import { MiniPlayerHost } from '../detail/mini-player'
import TasksView from '../view'
import { TaskRow } from '../list/task-row'
import {
  collectTasks,
  retainTaskOwner,
  taskCollectionKey,
  taskSources,
  type TaskEntry,
} from '../list/task-collection'
import { ResizableSidebar } from '../detail/resizable-sidebar'
import { BotCreateForm } from './bot-create'
import { BotFleet } from './fleet/fleet-view'

export default function BotsView({ entityId, messageId, navigationKey }: StudioViewProps) {
  const uiText = useInterfaceText()

  const store = useWorkspace()
  const latest = useRef(store)
  latest.current = store
  const host = useStudioHost()
  const sidebar = useNavigationSidebar()
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: '[data-bot-row] button.studio-thread-card',
    clearSearch: () => setSearch(''),
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(
    entityId ? taskCollectionKey(store.activeRuntimeId, entityId) : '',
  )
  const selection = useRef(0)
  const routeEntity = useRef(entityId)
  const sources = useMemo(
    () => taskSources(store),
    [
      store.workspace,
      store.snapshot,
      store.activeRuntimeId,
      store.connected,
      store.runtimes,
      store.connection,
    ],
  )
  const entries = useMemo(() => collectTasks(sources), [sources])
  const botThreads = useMemo(() => buildThreadTree(entries).nodes, [entries])
  const bots = useMemo(
    () =>
      entries
        .filter(
          (entry) =>
            entry.task.bot &&
            !entry.task.delegation &&
            !entry.task.replica &&
            !entry.task.archivedAt,
        )
        .sort((a, b) => compareBotActivity(a.task, b.task) || a.key.localeCompare(b.key)),
    [entries],
  )
  useEffect(() => {
    // Workbench keeps this view mounted when the Bots route entity changes.
    // Our own navigation is already selected; an external entity change cancels creation.
    if (entityId !== routeEntity.current) {
      routeEntity.current = entityId
      selection.current++
      setBusy(false)
      setError('')
      setCreating(false)
      setSelected(entityId ? taskCollectionKey(store.activeRuntimeId, entityId) : '')
    } else if (entityId && !creating && !bots.some((entry) => entry.key === selected)) {
      setSelected(taskCollectionKey(store.activeRuntimeId, entityId))
    }
  }, [entityId, store.activeRuntimeId])
  useEffect(
    () => () => {
      selection.current++
    },
    [],
  )
  const current = bots.find((entry) => entry.key === selected)
  const deletionGeneration = selection.current
  const selectedKey = useRef(selected)
  selectedKey.current = selected
  const supported = store.snapshot?.botsSupported === true
  const canCreate = botCreateHosts(store).some((item) => item.online && item.supported)
  const select = async (entry: TaskEntry) => {
    const attempt = ++selection.current
    setBusy(true)
    setError('')
    try {
      if (entry.source.runtimeId && entry.source.runtimeId !== store.activeRuntimeId)
        await store.switchRuntime(entry.source.runtimeId)
      if (attempt !== selection.current) return
      setSelected(entry.key)
      setCreating(false)
      routeEntity.current = entry.task.id
      host.navigate({ viewId: 'bots', entityId: entry.task.id })
    } catch (cause) {
      if (attempt === selection.current)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (attempt === selection.current) setBusy(false)
    }
  }
  const openFleet = () => {
    selection.current++
    routeEntity.current = undefined
    setBusy(false)
    setSelected('')
    setCreating(false)
    setError('')
    host.navigate({ viewId: 'bots' })
  }
  const beginCreate = () => {
    selection.current++
    routeEntity.current = undefined
    setSelected('')
    setCreating(true)
    setError('')
    host.navigate({ viewId: 'bots' })
  }
  const matches = bots.filter((entry) =>
    `${entry.task.title} ${entry.task.bot?.role} ${entry.source.name}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  )
  const showThread = !creating && !!current && current.source.runtimeId === store.activeRuntimeId
  const fleetOpen = !creating && !current && !entityId && bots.length > 0
  return (
    <section aria-label={uiText('Bots')} className="flex min-h-0 min-w-0 flex-1">
      <SidebarHeader enabled={!!sidebar?.collapsed} />
      {!sidebar?.collapsed && (
        <ResizableSidebar
          preference="threadListWidth"
          side="left"
          label="Bots sidebar"
          minPaneWidth={220}
          maxFraction={0.4}
          maxWidth={480}
          className="studio-task-sidebar flex min-h-0 flex-col"
        >
          <SidebarHeader />
          <div
            onKeyDown={onKeyDown}
            className="studio-overview-pane studio-embedded-list flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div className="studio-sidebar-controls flex shrink-0 items-center gap-1 p-2">
              <h1 className="sr-only">{uiText('Bots')}</h1>
              <SearchField
                inputRef={searchRef}
                aria-label="Search Bots"
                placeholder="Search Bots…"
                containerClassName="min-w-0 flex-1"
                className="h-7.5 text-xs md:text-xs"
                value={search}
                onValueChange={setSearch}
              />
              {bots.length > 0 && (
                <Button
                  size="icon"
                  className="size-7.5"
                  variant={fleetOpen ? 'secondary' : 'ghost'}
                  aria-label={uiText('Fleet')}
                  title={uiText('Fleet')}
                  aria-pressed={fleetOpen}
                  onClick={openFleet}
                >
                  <LayoutGrid className="size-4" />
                </Button>
              )}
              <Button
                size="icon"
                className="size-7.5"
                variant="ghost"
                aria-label={uiText('New Bot')}
                title={uiText('New Bot')}
                disabled={!canCreate || busy}
                onClick={beginCreate}
              >
                <Plus className="size-4" />
              </Button>
            </div>
            <div className="studio-sidebar-list min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5">
              {matches.map((entry) => (
                <div key={entry.key} data-bot-row={entry.task.id}>
                  <TaskRow
                    task={entry.task}
                    owner={retainTaskOwner(undefined, entry.source)}
                    selected={selected === entry.key && !creating}
                    onSelect={() => void select(entry)}
                    needsInput={entry.needsInput}
                    terminals={0}
                    thread={botThreads.get(entry.key)}
                    editable={false}
                    disabled={busy}
                    titleIcon={
                      <BotAvatar
                        avatar={entry.task.bot?.avatar}
                        name={entry.task.title}
                        className="size-6 rounded-lg [&_svg]:size-3.5"
                      />
                    }
                  />
                </div>
              ))}
              {!matches.length && (
                <p className="p-3 text-xs text-muted-foreground">
                  {search
                    ? 'No Bots match this search.'
                    : 'Your ongoing assistants will appear here.'}
                </p>
              )}
            </div>
          </div>
        </ResizableSidebar>
      )}
      <div
        className={`flex min-h-0 min-w-0 flex-1 flex-col ${showThread ? '' : 'studio-page-pane overflow-hidden'}`}
      >
        {error && (
          <p role="alert" className="border-b p-3 text-sm text-destructive">
            {error}
          </p>
        )}
        {creating ? (
          <BotCreateForm
            navigating={busy}
            onCancel={() => {
              selection.current++
              setCreating(false)
            }}
            onCreated={async (id, profile, refreshError) => {
              const attempt = ++selection.current
              setBusy(true)
              try {
                const pairing = botPairing(profile)
                const paired = () =>
                  botCreateHosts(latest.current).some((item) => item.pairing === pairing)
                if (!paired())
                  throw Error('This computer’s pairing changed. Reopen its Bots to continue.')
                if (profile.id !== latest.current.activeRuntimeId)
                  await latest.current.switchRuntime(profile.id)
                if (attempt !== selection.current) return false
                if (!paired())
                  throw Error('The active computer changed. Select Open Bot to continue.')
                setError(refreshError ?? '')
                setCreating(false)
                setSelected(taskCollectionKey(profile.id, id))
                routeEntity.current = id
                host.navigate({ viewId: 'bots', entityId: id })
                return true
              } finally {
                if (attempt === selection.current) setBusy(false)
              }
            }}
          />
        ) : showThread ? (
          <TasksView
            entityId={current.task.id}
            messageId={current.task.id === entityId ? messageId : undefined}
            navigationKey={current.task.id === entityId && messageId ? navigationKey : undefined}
            embedded
            onBotDeleted={(id) => {
              if (
                deletionGeneration !== selection.current ||
                selectedKey.current !== current.key ||
                latest.current.activeRuntimeId !== current.source.runtimeId ||
                id !== current.task.id
              )
                return
              selection.current++
              setSelected('')
              routeEntity.current = undefined
              host.navigate({ viewId: 'bots' })
            }}
          />
        ) : entityId && !current ? (
          <div role="status" className="p-6 text-sm">
            {store.connected
              ? 'Waiting for this Bot’s thread from its computer.'
              : 'This computer is offline. Reconnect to load this Bot’s thread.'}
            <Button
              className="mt-3 block"
              variant="outline"
              onClick={() => {
                setSelected('')
                host.navigate({ viewId: 'bots' })
              }}
            >
              Back to Bots
            </Button>
          </div>
        ) : fleetOpen ? (
          <BotFleet
            entries={bots}
            sources={sources}
            disabled={busy}
            onOpen={(entry) => void select(entry)}
          />
        ) : (
          <div className="m-auto max-w-md p-6 text-center">
            <Bot className="mx-auto mb-3 size-8 text-muted-foreground" />
            <h2 className="text-lg font-semibold">
              {bots.length ? 'Select a Bot' : 'An assistant that keeps working with you'}
            </h2>
            <p className="mb-4 mt-2 text-sm text-muted-foreground">
              Each Bot has one lasting thread, a clear role, private memory and tool permissions.
              Give it work here or send it work from routines.
            </p>
            {canCreate ? (
              <Button disabled={busy} onClick={beginCreate}>
                {bots.length ? 'Create a Bot' : 'Create your first Bot'}
              </Button>
            ) : !store.connected || !store.snapshot ? (
              <p role="status" className="text-sm text-muted-foreground">
                {runtimeReachability({ connected: store.connected, error: store.syncError }) ===
                'offline'
                  ? 'This computer is offline. Connect to create a Bot.'
                  : uiText('Connecting…')}
              </p>
            ) : !supported ? (
              <p role="status" className="text-sm text-muted-foreground">
                Update this runtime to use Bots. Bots on other saved computers remain in the list.
              </p>
            ) : null}
          </div>
        )}
      </div>
      <MiniPlayerHost />
    </section>
  )
}
