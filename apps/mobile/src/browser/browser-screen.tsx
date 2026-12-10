import { BrowserTimezoneSettings } from './browser-timezone-settings'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useBrowserWorkspace } from './browser-workspace'
import { BrowserCertificateSheet } from './browser-certificate-sheet'
import { BrowserBarSurface } from './browser-bar-surface'
import { BrowserNavigation } from './browser-navigation'
import { useSoftwareKeyboard } from '../shell/use-software-keyboard'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SafeAreaView as NativeSafeAreaView } from 'react-native-screens/experimental'
import { WorkspaceRowLayoutSheet } from '../workspace/row-layout-settings'
import { WorkspaceRowContent } from '../workspace/row-content'
import { websiteRowValues } from '../workspace/website-row-values'
import * as Clipboard from 'expo-clipboard'
import { randomUUID } from 'expo-crypto'
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Share,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { WebView } from 'react-native-webview'
import { BrowserSearchSettings } from './browser-search-settings'
import { WebsiteCustomizationEditor } from './website-customization-editor'
import { BrowserThreadPanel } from './browser-thread-panel'
import { BrowserSnoozeSheet } from './browser-snooze-sheet'
import {
  browserProfilesResultSchema,
  browserSelectionSchema,
  decodeResult,
  responses,
  selectedBrowserText,
  STUDIO_BROWSER_SCOPE,
  studioReference,
  isPrivateBrowserProfile,
  browserTabCategory,
  runtimeComputerName,
  tomorrowBrowserTabWake,
  cleanBrowserTabs,
  browserTabActivitySchema,
  remoteBrowserCloseResultSchema,
  type BrowserTabCategory,
  type BrowserProfile,
  type BrowserSearchEngine,
  type BrowserWebsiteCustomization,
  browserWebsiteCustomizationScript,
  websiteCustomizationPrompt,
} from '@dovo/protocol'
import { RuntimeScope, useRuntime } from '../runtime/connection/provider'
import { useBrowserTabProfiles, type BrowserProfileTab } from './use-browser-tab-profiles'
import { useNavigation } from '../shell/navigation'
import {
  useMobilePreferences,
  useWorkspaceRowLayout,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { appendRuntimeDraft } from '../tasks/draft/use-draft'
import { usePreviewActive } from '../tasks/preview/use-preview-active'
import { RemoteBrowser } from '../tasks/preview/remote-browser'
import {
  DovoWebKitBrowser,
  DovoWebKitBrowserView,
  useNativeBrowser,
  type BrowserTabState,
} from './native-browser'
import { prepareNativeTab, closeNativeTab } from './native-session'
import { Action } from '../ui/controls/action'
import { Icon } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { Choice } from '../ui/controls/choice'
import { Field, SearchField } from '../ui/controls/field'
import { Text } from '../ui/content/text'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { ScreenHeader } from '../ui/layout/screen-header'
import {
  promoteTab,
  inactivePreviews,
  moveBrowserTab,
  browserAddress,
  browserTabProjectName,
  browserTabThreadContext,
  browserTabSite,
  recordPage,
  recentTabs,
  visitTab,
  addTab,
  adoptNativeTab,
  closeTab,
  toggleBookmark,
  togglePinnedTab,
  pageKey,
  appendBrowserDraft,
  type BrowserSelection,
  type BrowserTab,
} from './browser-state'

/** Parent owns the experimental route/menu gate. Local WebView has one device cookie session. */
export function BrowserScreen({ unified = false }: { unified?: boolean }) {
  const uiText = useInterfaceText()

  const { styles, colors, mode } = useTheme()
  const insets = useSafeAreaInsets()
  const keyboard = useSoftwareKeyboard()
  const { width } = useWindowDimensions()
  const compactLocalNavigation = width < 420
  const runtime = useRuntime()
  const runtimeRef = useRef(runtime)
  runtimeRef.current = runtime
  const preferences = useMobilePreferences()
  const rowLayout = useWorkspaceRowLayout('website')
  const native = useNativeBrowser()
  const nativeAvailable = !!(
    native.status?.enabled &&
    native.status.browsingAvailable &&
    DovoWebKitBrowserView
  )
  const [nativeReady, setNativeReady] = useState('')
  const [nativeOpenError, setNativeOpenError] = useState('')
  const [nativeAttempt, setNativeAttempt] = useState(0)
  const [nativeProfileId, setNativeProfileId] = useState('')
  const [localProfiles, setLocalProfiles] = useState<string[]>(['device'])
  const switchingProfiles = useRef(new Set<string>())
  const nativeInstances = useRef(new Map<string, { instanceId: string; profileId: string }>())
  const adoptedRemoteTabs = useRef(new Set<string>())
  const closingPreviews = useRef(new Set<string>())
  const [waitingForPreviewClose, setWaitingForPreviewClose] = useState<ReadonlySet<string>>(
    new Set(),
  )
  const { navigate } = useNavigation()
  const focused = usePreviewActive()
  const { state, current, loaded, writable, storageError, change, resetStorage } =
    useBrowserWorkspace()
  const [pageError, setError] = useState('')
  const [localPageError, setLocalPageError] = useState('')
  const [floatingBarHeight, setFloatingBarHeight] = useState<{
    keyboard: boolean
    height: number
  } | null>(null)
  const error = pageError || storageError
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [address, setAddress] = useState('')
  const editing = useRef(false)
  const addressField = useRef<ComponentRef<typeof TextInput>>(null)
  const addressAtFocus = useRef(address)
  const onAddressEditing = (value: boolean) => {
    editing.current = value
    if (value) addressAtFocus.current = address
    else if (address === addressAtFocus.current) {
      const tab = current.current.tabs.find((tab) => tab.id === current.current.active)
      if (tab) setAddress(tab.url === 'about:blank' ? '' : tab.url)
    }
  }
  const [navigation, setNavigation] = useState({ back: false, forward: false })
  const [source, setSource] = useState('device')
  const [clock, setClock] = useState(() => Date.now())
  const [tabCategory, setTabCategory] = useState<BrowserTabCategory>('active')
  const [snoozingTab, setSnoozingTab] = useState<BrowserTab | null>(null)
  const [profiles, setProfiles] = useState<BrowserProfile[]>([
    { id: 'default', name: uiText('Default') },
  ])
  const [profilesOwner, setProfilesOwner] = useState<string | null>(null)
  const [profileApply, setProfileApply] = useState<{ scope: string; error: string }>()
  const [customization, setCustomization] = useState<BrowserWebsiteCustomization | null>(null)
  const [threadOpen, setThreadOpen] = useState(false)
  const [customizationRequest, setCustomizationRequest] = useState<{
    tabId: string
    text: string
  } | null>(null)
  const [websiteReload, setWebsiteReload] = useState(0)
  const [rowLayoutOpen, setRowLayoutOpen] = useState(false)
  const [library, setLibrary] = useState<'tabs' | 'bookmarks' | 'history' | null>(null)
  const [certificateFor, setCertificateFor] = useState('')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [pageActionsOpen, setPageActionsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<BrowserSelection | null>(null)
  const consumedSelection = useRef<BrowserSelection | null>(null)
  const draftSheet = useRef<SheetHandle>(null)
  const pageActionsSheet = useRef<SheetHandle>(null)
  const librarySheet = useRef<SheetHandle>(null)
  const optionsSheet = useRef<SheetHandle>(null)
  const web = useRef<WebView>(null)
  const pending = useRef<{
    id: string
    resolve: (value: BrowserSelection) => void
    reject: (cause: Error) => void
    timer: ReturnType<typeof setTimeout>
  } | null>(null)
  const active = state.tabs.find((tab) => tab.id === state.active) ?? state.tabs[0]
  const hasSnoozedTabs = state.tabs.some((tab) => browserTabCategory(tab, clock) === 'snoozed')
  const visibleTabCategory = tabCategory === 'snoozed' && !hasSnoozedTabs ? 'active' : tabCategory
  const nativeOpening =
    nativeAvailable && active.kind === 'local' && nativeReady !== `${active.id}:${active.profileId}`
  const owner =
    active.kind === 'remote'
      ? runtime.overviews.find((entry) => entry.profile.id === active.runtimeId)
      : undefined
  const browserOwner =
    active.kind === 'local'
      ? uiText('This device')
      : (owner?.profile.name ?? uiText('Unavailable computer'))
  const profileScope = JSON.stringify([
    owner?.profile.id,
    owner?.profile.connection.address,
    owner?.profile.connection.token,
    owner?.profile.connection.runtimeId,
  ])
  const currentProfileScope = useRef(profileScope)
  currentProfileScope.current = profileScope
  const profileApplyError = profileApply?.scope === profileScope ? profileApply.error : ''
  const otherTabProfile = useBrowserTabProfiles(
    state.tabs,
    focused && (!!rowLayout || !!library || rowLayoutOpen),
    owner?.profile.id,
  )
  const tabProfile = (tab: BrowserProfileTab) =>
    tab.kind === 'remote' && tab.runtimeId === profilesOwner && profileApply?.scope === profileScope
      ? profiles.find(({ id }) => id === tab.profileId)
      : otherTabProfile(tab)
  const acceptRemoteProfiles = (result: typeof browserProfilesResultSchema.Type) => {
    if (currentProfileScope.current !== profileScope) return
    setProfiles(result.profiles)
    setProfilesOwner(owner?.profile.id ?? null)
    setProfileApply({ scope: profileScope, error: result.applyError ?? '' })
  }
  useEffect(() => {
    setCustomization(null)
    setThreadOpen(false)
  }, [active.id, active.profileId])
  const websiteOrigin = (() => {
    try {
      const url = new URL(active.url)
      return /^https?:$/.test(url.protocol) ? url.origin : undefined
    } catch {
      return undefined
    }
  })()
  const certificatePage = native.status?.tabs.find(
    (tab) => tab.tabId === active.id && tab.profileId === active.profileId,
  )
  const certificateKey = JSON.stringify([
    active.kind,
    active.id,
    active.profileId,
    active.url,
    certificatePage?.certificateDocumentId,
    certificatePage?.loadState,
  ])
  useEffect(() => setCertificateFor(''), [certificateKey])
  useEffect(() => setCustomization(null), [websiteOrigin])
  const websiteProfiles = active.kind === 'local' ? preferences.browserProfiles : profiles
  const websiteProfile = websiteProfiles.find((profile) => profile.id === active.profileId)
  const searchProfile =
    websiteProfile ?? websiteProfiles.find((profile) => profile.id === 'default')
  const saveProfileSettings = async (patch: {
    search?: BrowserSearchEngine
    timezone?: string
  }) => {
    // Read the destination before saving so loading or switching computers cannot replace its profiles.
    const existing =
      active.kind === 'remote'
        ? owner?.connected
          ? (
              await runtime.readRuntime(
                owner.profile,
                '/api/previews/browser/profiles/read',
                {},
                browserProfilesResultSchema,
              )
            ).profiles
          : undefined
        : preferences.browserProfiles
    if (!existing) throw new Error('This computer is offline.')
    const target =
      existing.find((profile) => profile.id === active.profileId) ??
      (active.kind === 'local' ? existing.find((profile) => profile.id === 'default') : undefined)
    if (!target) throw new Error('This browser profile is unavailable.')
    const next = existing.map((profile) =>
      profile.id === target.id ? { ...profile, ...patch } : profile,
    )
    if (active.kind === 'remote') {
      if (!owner?.connected) throw new Error('This computer is offline.')
      const result = await runtime.readRuntime(
        owner.profile,
        '/api/previews/browser/profiles/save',
        { profiles: next, expected: existing },
        browserProfilesResultSchema,
      )
      acceptRemoteProfiles(result)
    } else updateMobilePreferences({ browserProfiles: next })
  }
  const saveSearchEngine = (search: BrowserSearchEngine) => saveProfileSettings({ search })
  const websiteScripts = useMemo(
    () => (websiteProfile?.websites ?? []).map((site) => browserWebsiteCustomizationScript([site])),
    [websiteProfile?.websites],
  )
  const customizationSupported =
    active.kind === 'remote'
      ? !!owner?.connected
      : !nativeAvailable || !!DovoWebKitBrowser?.setWebsiteCustomizationScripts
  const openWebsiteEditor = () => {
    if (!websiteOrigin) return
    setCustomization(
      websiteProfile?.websites?.find((site) => site.origin === websiteOrigin) ?? {
        origin: websiteOrigin,
        enabled: true,
        css: '',
        script: '',
      },
    )
  }
  const saveWebsite = async (website: BrowserWebsiteCustomization | null) => {
    if (!customization) return
    const profile = websiteProfile ?? { id: active.profileId, name: active.profileId }
    const websites = [
      ...(profile.websites ?? []).filter((site) => site.origin !== customization.origin),
      ...(website ? [website] : []),
    ]
    const next = websiteProfiles.some((item) => item.id === profile.id)
      ? websiteProfiles.map((item) => (item.id === profile.id ? { ...item, websites } : item))
      : [...websiteProfiles, { ...profile, websites }]
    if (active.kind === 'remote') {
      if (!owner?.connected) throw new Error('This computer is offline.')
      const result = await runtime.readRuntime(
        owner.profile,
        '/api/previews/browser/profiles/save',
        { profiles: next, expected: websiteProfiles },
        browserProfilesResultSchema,
      )
      acceptRemoteProfiles(result)
      setWebsiteReload((previous) => previous + 1)
    } else {
      if (nativeAvailable) {
        if (!DovoWebKitBrowser?.setWebsiteCustomizationScripts)
          throw new Error('Update the iPhone app to use website customizations.')
        await DovoWebKitBrowser.setWebsiteCustomizationScripts(
          active.profileId,
          websites.map((site) => browserWebsiteCustomizationScript([site])),
        )
      }
      updateMobilePreferences({ browserProfiles: next })
      if (nativeAvailable && DovoWebKitBrowser) await DovoWebKitBrowser.reload(active.id)
      else setWebsiteReload((previous) => previous + 1)
    }
  }
  useEffect(() => {
    setAddress(active.url)
    editing.current = false
    setLocalPageError('')
    setNavigation({ back: false, forward: false })
    return () => {
      const request = pending.current
      if (request) {
        clearTimeout(request.timer)
        request.reject(new Error('Browser tab changed. Select text again.'))
        pending.current = null
      }
    }
  }, [active.id, active.profileId])
  useEffect(() => {
    let alive = true
    setProfiles([{ id: 'default', name: uiText('Default') }])
    setProfilesOwner(null)
    if (owner?.connected)
      void runtime
        .readRuntime(
          owner.profile,
          '/api/previews/browser/profiles/read',
          {},
          browserProfilesResultSchema,
        )
        .then(
          (result) => {
            if (alive) {
              acceptRemoteProfiles(result)
            }
          },
          (cause) => {
            if (alive)
              setError(
                uiText('Could not load browser profiles: {value0}', { value0: String(cause) }),
              )
          },
        )
    return () => {
      alive = false
    }
  }, [profileScope, owner?.connected, runtime.readRuntime])
  useEffect(() => {
    const module = DovoWebKitBrowser
    if (!nativeAvailable || !module || !loaded) return
    let alive = true
    const updated = (page: BrowserTabState) => {
      if (!alive) return
      const instance = nativeInstances.current.get(page.tabId)
      if (instance && instance.instanceId !== page.instanceId) return
      const tab = current.current.tabs.find((tab) => tab.id === page.tabId)
      if (!tab || tab.kind !== 'local' || tab.profileId !== page.profileId) return
      nativeInstances.current.set(page.tabId, {
        instanceId: page.instanceId,
        profileId: page.profileId,
      })
      if (page.url)
        pageState(page.tabId, {
          url: page.url,
          title: page.title,
          back: page.canGoBack,
          forward: page.canGoForward,
        })
      if (page.tabId === current.current.active) setLocalPageError(page.error ?? '')
    }
    const created = (page: BrowserTabState) => {
      if (!alive) return
      const existing = nativeInstances.current.get(page.tabId)
      if (
        existing &&
        existing.profileId === page.profileId &&
        existing.instanceId !== page.instanceId
      )
        return
      nativeInstances.current.set(page.tabId, {
        instanceId: page.instanceId,
        profileId: page.profileId,
      })
      try {
        change((state) => adoptNativeTab(state, page))
        updated(page)
      } catch (cause) {
        setError(String(cause))
        void module
          .closeTab(page.tabId)
          .catch((error) =>
            setError(
              uiText('Could not close rejected native tab: {value0}', { value0: String(error) }),
            ),
          )
      }
    }
    const subscriptions = [
      module.addListener('onTabCreated', created),
      module.addListener('onTabUpdated', updated),
      module.addListener('onTabClosed', (page) => {
        if (!alive) return
        if (switchingProfiles.current.delete(page.instanceId)) return
        const instance = nativeInstances.current.get(page.tabId)
        if (instance && instance.instanceId !== page.instanceId) return
        nativeInstances.current.delete(page.tabId)
        const tab = current.current.tabs.find((tab) => tab.id === page.tabId)
        if (tab?.kind === 'local' && tab.profileId === page.profileId) {
          change((state) => closeTab(state, page.tabId, randomUUID()))
          if (tab.pinned && current.current.active === tab.id)
            setNativeAttempt((value) => value + 1)
        }
      }),
      module.addListener('onExternalUrlBlocked', (page) => {
        if (alive)
          setError(
            uiText('This page requested an unsupported external address: {value0}', {
              value0: page.url,
            }),
          )
      }),
    ]
    for (const closed of native.closedTabs) {
      const tab = current.current.tabs.find((tab) => tab.id === closed.tabId)
      const live = native.status?.tabs.some(
        (tab) => tab.tabId === closed.tabId && tab.profileId === closed.profileId,
      )
      if (!live && tab?.kind === 'local' && tab.profileId === closed.profileId)
        change((state) => closeTab(state, closed.tabId, randomUUID()))
    }
    for (const page of native.status?.tabs ?? []) created(page)
    return () => {
      alive = false
      subscriptions.forEach((subscription) => subscription.remove())
    }
  }, [nativeAvailable, loaded])
  useEffect(() => {
    const module = DovoWebKitBrowser
    setNativeReady('')
    setNativeOpenError('')
    if (!module || !nativeAvailable || !loaded || !focused || active.kind !== 'local') return
    let alive = true
    const key = `${active.id}:${active.profileId}`
    void (async () => {
      if (module.setWebsiteCustomizationScripts)
        await module.setWebsiteCustomizationScripts(active.profileId, websiteScripts)
      else if (websiteScripts.length)
        throw new Error('Update the iPhone app to use website customizations.')
      const page = await prepareNativeTab(module, {
        tabId: active.id,
        profileId: active.profileId,
        url: active.url || 'about:blank',
      })
      if (!alive) return
      nativeInstances.current.set(active.id, {
        instanceId: page.instanceId,
        profileId: page.profileId,
      })
      await module.activateTab(active.id)
      if (!alive) return
      if (page.url)
        pageState(active.id, {
          url: page.url,
          title: page.title,
          back: page.canGoBack,
          forward: page.canGoForward,
        })
      setNativeReady(key)
    })().catch((cause) => {
      if (alive) {
        const message = `Could not open native tab: ${String(cause)}`
        setError(message)
        setNativeOpenError(message)
      }
    })
    return () => {
      alive = false
    }
  }, [
    nativeAvailable,
    loaded,
    focused,
    active.id,
    active.profileId,
    active.kind,
    nativeAttempt,
    JSON.stringify(websiteScripts),
  ])
  const localProfile = async (id: string) => {
    const module = DovoWebKitBrowser
    if (!module || !nativeAvailable || active.kind !== 'local')
      throw new Error('Separate local profiles require the native WebKit browser.')
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id))
      throw new Error('Profile ID must be 1–64 letters, digits, underscores or hyphens.')
    if (isPrivateBrowserProfile(active.profileId) || isPrivateBrowserProfile(id))
      throw new Error('Private tabs keep their temporary profile until closed.')
    if (id === active.profileId) return
    await module.ensureProfile(id)
    const closingInstance = nativeInstances.current.get(active.id)?.instanceId
    if (closingInstance) switchingProfiles.current.add(closingInstance)
    try {
      const closed = await closeNativeTab(module, active.id)
      if (!closed && closingInstance) switchingProfiles.current.delete(closingInstance)
    } catch (cause) {
      if (closingInstance) switchingProfiles.current.delete(closingInstance)
      throw cause
    }
    change((state) => ({
      ...state,
      tabs: state.tabs.map((tab) => (tab.id === active.id ? { ...tab, profileId: id } : tab)),
    }))
    setLocalProfiles((ids) => [...new Set([...ids, id])])
    setNativeProfileId('')
  }
  const act = async (work: () => Promise<void>) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const open = (tab: BrowserTab) => {
    change((state) =>
      visitTab(closingPreviews.current.has(tab.id) ? promoteTab(state, tab.id) : state, tab.id),
    )
    librarySheet.current?.dismiss()
  }
  const newTab = (saved?: BrowserTab, incognito = false) => {
    const tab: BrowserTab = saved
      ? {
          ...saved,
          id: randomUUID(),
          visitedAt: Date.now(),
          settledAt: undefined,
          snoozedUntil: undefined,
        }
      : source === 'device'
        ? {
            id: randomUUID(),
            kind: 'local',
            profileId: 'device',
            url: '',
            title: '',
            visitedAt: Date.now(),
          }
        : {
            id: randomUUID(),
            kind: 'remote',
            profileId: 'default',
            runtimeId: source,
            url: '',
            title: '',
            visitedAt: Date.now(),
          }
    if (incognito) tab.profileId = `private-${randomUUID()}`
    change((state) => addTab(state, tab))
    librarySheet.current?.dismiss()
  }
  const disposeTab = async (tab: BrowserTab, whenIdle?: true) => {
    if (tab.kind === 'local' && nativeAvailable && DovoWebKitBrowser)
      await closeNativeTab(DovoWebKitBrowser, tab.id)
    if (tab.kind === 'remote') {
      const runtime = runtimeRef.current
      const profile = runtime.profiles.find((profile) => profile.id === tab.runtimeId)
      const online = runtime.overviews.some(
        (entry) => entry.profile.id === tab.runtimeId && entry.connected,
      )
      if (profile && online)
        return !(
          await runtime.readRuntime(
            profile,
            '/api/previews/browser/close',
            { taskId: STUDIO_BROWSER_SCOPE, tabId: tab.id, profileId: tab.profileId, whenIdle },
            remoteBrowserCloseResultSchema,
          )
        ).kept
    }
  }
  const close = async (tab: BrowserTab) => {
    if (tab.pinned) return
    await disposeTab(tab)
    change((state) => closeTab(state, tab.id, randomUUID()))
  }
  const protectedTabIds = async (candidates: readonly BrowserTab[]) => {
    const ids = new Set<string>()
    const local = candidates.filter((tab) => tab.kind === 'local')
    if (nativeAvailable && local.length) {
      try {
        const activeIds = await DovoWebKitBrowser?.getActiveMediaTabIds?.()
        for (const id of activeIds ?? local.map((tab) => tab.id)) ids.add(id)
      } catch {
        for (const tab of local) ids.add(tab.id)
      }
    }
    await Promise.all(
      candidates.map(async (tab) => {
        if (tab.kind !== 'remote') return
        const runtime = runtimeRef.current
        const owner = runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
        if (!owner?.connected) {
          ids.add(tab.id)
          return
        }
        try {
          const status = await runtime.readRuntime(
            owner.profile,
            '/api/previews/browser/activity',
            { taskId: STUDIO_BROWSER_SCOPE, tabId: tab.id, profileId: tab.profileId },
            browserTabActivitySchema,
          )
          if (status.active) ids.add(tab.id)
        } catch {
          ids.add(tab.id)
        }
      }),
    )
    return ids
  }
  useEffect(() => {
    const runtime = runtimeRef.current
    const legacy: BrowserTab[] = []
    const pending = closingPreviews.current.size
    for (const tab of inactivePreviews(current.current)) {
      if (tab.kind !== 'remote') {
        legacy.push(tab)
        continue
      }
      const owner = runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
      if (!owner?.connected || !owner.snapshot?.browserIdleCloseSupported) {
        legacy.push(tab)
        continue
      }
      if (closingPreviews.current.has(tab.id)) continue
      closingPreviews.current.add(tab.id)
      void runtime
        .readRuntime(
          owner.profile,
          '/api/previews/browser/close',
          { taskId: STUDIO_BROWSER_SCOPE, tabId: tab.id, profileId: tab.profileId, whenIdle: true },
          remoteBrowserCloseResultSchema,
        )
        .then((result) => {
          change((state) => {
            const live = state.tabs.find((item) => item.id === tab.id)
            if (
              live?.kind !== 'remote' ||
              !live.previewOf ||
              live.runtimeId !== tab.runtimeId ||
              live.profileId !== tab.profileId
            )
              return state
            return result.kept || !inactivePreviews(state).includes(live)
              ? promoteTab(state, tab.id)
              : closeTab(state, tab.id, randomUUID())
          })
        })
        .catch((cause) =>
          setError(uiText('Could not close preview: {value0}', { value0: String(cause) })),
        )
        .finally(() => {
          closingPreviews.current.delete(tab.id)
          setWaitingForPreviewClose(new Set(closingPreviews.current))
        })
    }
    if (closingPreviews.current.size !== pending)
      setWaitingForPreviewClose(new Set(closingPreviews.current))
    if (!legacy.length) return
    let stopped = false
    void protectedTabIds(legacy).then((protectedIds) => {
      if (stopped) return
      const candidates = inactivePreviews(current.current).filter((tab) => legacy.includes(tab))
      const closing = candidates.filter((tab) => !protectedIds.has(tab.id))
      const closingIds = new Set(closing.map((tab) => tab.id))
      change((state) => {
        let next = state
        for (const tab of candidates) {
          if (protectedIds.has(tab.id)) next = promoteTab(next, tab.id)
        }
        return closing.length
          ? { ...next, tabs: next.tabs.filter((tab) => !closingIds.has(tab.id)) }
          : next
      })
      for (const tab of closing)
        void disposeTab(tab).catch((cause) =>
          setError(uiText('Could not close preview: {value0}', { value0: String(cause) })),
        )
    })
    return () => {
      stopped = true
    }
  }, [state.tabs, state.active, nativeAvailable])
  useEffect(() => {
    if (!loaded || !focused) return
    let stopped = false,
      running = false
    const settings = {
      browserAutoSettleMinutes: preferences.browserAutoSettleMinutes ?? 0,
      browserCloseSettledMinutes: preferences.browserCloseSettledMinutes ?? 0,
    }
    const sweep = async () => {
      if (running) return
      running = true
      try {
        const now = Date.now()
        setClock(now)
        const before = current.current
        const plan = cleanBrowserTabs(before.tabs, settings, before.active, now)
        const candidates = before.tabs.filter(
          (tab) =>
            plan.closeIds.includes(tab.id) ||
            plan.tabs.find((item) => item.id === tab.id)?.settledAt !== tab.settledAt,
        )
        const protectedIds = await protectedTabIds(
          candidates.filter((tab) => tab.kind !== 'remote' || !plan.closeIds.includes(tab.id)),
        )
        if (stopped) return
        const remoteClosures = current.current.tabs.filter(
          (tab) =>
            tab.kind === 'remote' &&
            tab.id !== current.current.active &&
            candidates.includes(tab) &&
            plan.closeIds.includes(tab.id) &&
            !closingPreviews.current.has(tab.id) &&
            runtimeRef.current.overviews.some(
              (entry) =>
                entry.profile.id === tab.runtimeId &&
                entry.connected &&
                entry.snapshot?.browserIdleCloseSupported,
            ),
        )
        const confirmed = new Set<BrowserTab>()
        for (const tab of remoteClosures) closingPreviews.current.add(tab.id)
        if (remoteClosures.length) {
          setWaitingForPreviewClose(new Set(closingPreviews.current))
          await Promise.all(
            remoteClosures.map(async (tab) => {
              try {
                if (await disposeTab(tab, true)) confirmed.add(tab)
              } catch (cause) {
                if (!stopped)
                  setError(
                    uiText('Could not close settled tab: {value0}', { value0: String(cause) }),
                  )
              } finally {
                closingPreviews.current.delete(tab.id)
                setWaitingForPreviewClose(new Set(closingPreviews.current))
              }
            }),
          )
        }
        if (stopped) return
        const currentState = current.current
        for (const tab of currentState.tabs)
          if (
            (candidates.length && !candidates.includes(tab)) ||
            (tab.kind === 'remote' && tab.settledAt !== undefined && !confirmed.has(tab))
          )
            protectedIds.add(tab.id)
        const result = cleanBrowserTabs(
          currentState.tabs,
          settings,
          currentState.active,
          now,
          protectedIds,
        )
        if (
          result.tabs.length === currentState.tabs.length &&
          result.tabs.every((tab, index) => tab === currentState.tabs[index])
        )
          return
        const closing = currentState.tabs.filter((tab) => result.closeIds.includes(tab.id))
        const restorable = closing.filter((tab) => !isPrivateBrowserProfile(tab.profileId))
        change((state) => ({
          ...state,
          tabs: result.tabs,
          closed: [...restorable, ...state.closed].slice(0, 20),
        }))
        for (const tab of closing.filter((item) => item.kind === 'local'))
          void disposeTab(tab).catch((cause) =>
            setError(uiText('Could not close settled tab: {value0}', { value0: String(cause) })),
          )
      } catch (cause) {
        if (!stopped) setError(uiText('Tab cleanup failed: {value0}', { value0: String(cause) }))
      } finally {
        running = false
      }
    }
    void sweep()
    const timer = setInterval(() => void sweep(), 30000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [
    loaded,
    focused,
    nativeAvailable,
    preferences.browserAutoSettleMinutes,
    preferences.browserCloseSettledMinutes,
  ])
  const move = (until?: number) =>
    optionsSheet.current?.dismiss(() =>
      change((state) => moveBrowserTab(state, active.id, randomUUID(), until)),
    )
  const pageState = (
    id: string,
    page: { url: string; title?: string; back?: boolean; forward?: boolean },
  ) => {
    try {
      change((state) => recordPage(state, id, { url: page.url, title: page.title ?? '' }))
      if (current.current.active === id) {
        if (!editing.current) setAddress(page.url === 'about:blank' ? '' : page.url)
        setNavigation({ back: page.back ?? false, forward: page.forward ?? false })
      }
    } catch (cause) {
      setError(String(cause))
    }
  }
  const navigateLocal = () =>
    void act(async () => {
      if (active.kind === 'local' && !nativeAvailable && active.profileId !== 'device')
        throw new Error('This tab requires its native WebKit profile.')
      if (DovoWebKitBrowser && !native.status)
        throw new Error(native.error || 'Native browser is still starting.')
      const url = browserAddress(address, searchProfile?.search)
      setLocalPageError('')
      editing.current = false
      addressField.current?.blur()
      setAddress(url)
      Keyboard.dismiss()
      if (nativeAvailable && DovoWebKitBrowser) {
        if (url === active.url) await DovoWebKitBrowser.reload(active.id)
        else await DovoWebKitBrowser.navigate(active.id, url)
        // Native navigation can already have reported a redirect before its promise resolves.
        if (current.current.tabs.find((tab) => tab.id === active.id)?.url === active.url)
          change((state) => recordPage(state, active.id, { url, title: '' }))
      } else if (url === active.url) web.current?.reload()
      else change((state) => recordPage(state, active.id, { url, title: '' }))
    })
  const moveHistory = (direction: 'back' | 'forward') =>
    void act(async () => {
      setLocalPageError('')
      if (nativeAvailable && DovoWebKitBrowser) {
        if (direction === 'back') await DovoWebKitBrowser.goBack(active.id)
        else await DovoWebKitBrowser.goForward(active.id)
      } else if (direction === 'back') web.current?.goBack()
      else web.current?.goForward()
    })
  const reloadLocal = () =>
    void act(async () => {
      setLocalPageError('')
      if (nativeAvailable && DovoWebKitBrowser) await DovoWebKitBrowser.reload(active.id)
      else web.current?.reload()
    })
  const capture = async (): Promise<BrowserSelection> => {
    if (active.kind === 'remote') {
      if (!owner?.connected) throw new Error('This tab’s computer is offline or no longer paired.')
      return runtime.readRuntime(
        owner.profile,
        '/api/previews/browser/selection',
        { taskId: STUDIO_BROWSER_SCOPE, tabId: active.id, profileId: active.profileId },
        browserSelectionSchema,
      )
    }
    if (nativeAvailable && DovoWebKitBrowser) {
      const result = await DovoWebKitBrowser.getSelection(active.id)
      return { text: result.text.slice(0, 32000), url: active.url, title: active.title }
    }
    if (!web.current || !active.url) throw new Error('Open a page first.')
    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const timer = setTimeout(() => {
        pending.current = null
        reject(new Error('Could not read selection. Select text on the page and try again.'))
      }, 5000)
      pending.current = { id, resolve, reject, timer }
      web.current?.injectJavaScript(
        `(()=>{const text=(${selectedBrowserText.toString()})();window.ReactNativeWebView.postMessage(JSON.stringify({channel:'dovo-browser-selection',id:${JSON.stringify(id)},text,url:location.href,title:document.title}));})();true;`,
      )
    })
  }
  const selected = async () => {
    const value = await capture()
    if (!value.text.trim()) throw new Error('Select text on the page first.')
    return { ...value, text: value.text.slice(0, 32000) }
  }
  const saveDraft = async (runtimeId: string, taskId: string) => {
    if (!selection || consumedSelection.current === selection) return
    const entry = runtime.overviews.find((entry) => entry.profile.id === runtimeId)
    const task = entry?.snapshot?.workspace.tasks.find((task) => task.id === taskId)
    if (!entry?.connected || !task)
      throw new Error('This thread’s computer is offline or the thread is unavailable.')
    const captured = selection
    consumedSelection.current = captured
    const sheet = draftSheet.current
    let dismissed = !sheet
    let saved = false
    let navigated = false
    const openSavedDraft = () => {
      if (!saved || !dismissed || navigated) return
      navigated = true
      navigate('tasks', task.id, entry.profile.id)
    }
    // Consume before appending: the composer can receive text even when disk persistence fails.
    if (sheet)
      sheet.dismiss(() => {
        dismissed = true
        openSavedDraft()
      })
    else setSelection(null)
    try {
      await appendRuntimeDraft(
        entry.profile.id,
        task.id,
        appendBrowserDraft('', captured),
        task.draft,
      )
    } catch (cause) {
      setError(
        uiText(
          'The phone draft could not be saved: {value0}. The quote may already be in the composer. Open the thread to review it before adding again.',
          { value0: String(cause) },
        ),
      )
      return
    }
    setNotice(uiText('Added to the thread draft. Review before sending.'))
    saved = true
    openSavedDraft()
  }
  const describe = (tab: BrowserTab) =>
    isPrivateBrowserProfile(tab.profileId)
      ? 'Private · temporary profile'
      : tab.kind === 'local'
        ? !nativeAvailable && tab.profileId === 'device'
          ? 'This device · shared device session'
          : `This device · ${tab.profileId} profile${!nativeAvailable ? ' (native required)' : ''}`
        : `${runtime.profiles.find((profile) => profile.id === tab.runtimeId)?.name ?? 'Unavailable computer'} · ${tab.profileId}`
  const matches = (tab: BrowserTab) =>
    `${tab.title} ${tab.url} ${describe(tab)}`.toLowerCase().includes(query.trim().toLowerCase())
  const tabMetadata = (tab: BrowserTab) =>
    [
      browserTabSite(tab),
      browserTabProjectName(tab, runtime.overviews) ||
        (tab.profileId === 'device' || tab.profileId === 'default' ? '' : tab.profileId),
    ]
      .filter(Boolean)
      .join(' · ')
  const customTabRow = (tab: BrowserTab) => {
    if (!rowLayout) return null
    const owner =
      tab.kind === 'remote'
        ? runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
        : undefined
    const context = browserTabThreadContext(tab, runtime.overviews)
    const category = browserTabCategory(tab, clock)
    return (
      <WorkspaceRowContent
        layout={rowLayout}
        values={websiteRowValues(tab, {
          ...context,
          title: tab.title || tab.url || uiText('New tab'),
          status:
            category === 'settled'
              ? uiText('Settled')
              : category === 'snoozed'
                ? uiText('Snoozed')
                : tab.kind === 'remote' && !owner?.connected
                  ? uiText('Offline')
                  : tab.id === active.id
                    ? uiText('Active')
                    : uiText('Open'),
          computer: owner
            ? runtimeComputerName(owner)
            : tab.kind === 'local'
              ? uiText('This device')
              : uiText('Unavailable computer'),
          profile: tabProfile(tab),
          color: colors.muted,
        })}
      />
    )
  }
  const list = (tabs: BrowserTab[], kind: 'tabs' | 'saved' | 'bookmarks') =>
    tabs.filter(matches).map((tab) => (
      <View
        key={tab.id + pageKey(tab)}
        style={{ gap: 4, borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 8 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Open {value0}', {
            value0: tab.title || tab.url || 'New tab',
          })}
          onPress={() =>
            void act(async () => {
              const existing = current.current.tabs.find((item) =>
                kind === 'tabs' ? item.id === tab.id : pageKey(item) === pageKey(tab),
              )
              if (existing) open(existing)
              else newTab(tab)
            })
          }
        >
          {rowLayout ? (
            customTabRow(tab)
          ) : (
            <>
              <Text style={styles.text}>{tab.title || tab.url || uiText('New tab')}</Text>
              <Text style={styles.muted}>{describe(tab)}</Text>
              {!!tab.title && (
                <Text numberOfLines={1} style={styles.muted}>
                  {tab.url}
                </Text>
              )}
            </>
          )}
        </Pressable>
        {kind === 'tabs' ? (
          <Action
            secondary
            label={`${tab.pinned ? uiText('Unpin') : uiText('Close')} ${tab.title || uiText('tab')}`}
            onPress={() =>
              tab.pinned
                ? change((state) => togglePinnedTab(state, tab.id))
                : void act(() => close(tab))
            }
          />
        ) : kind === 'bookmarks' ? (
          <Action
            destructive
            secondary
            label={uiText('Remove bookmark')}
            onPress={() =>
              change((state) => ({
                ...state,
                bookmarks: state.bookmarks.filter((item) => pageKey(item) !== pageKey(tab)),
              }))
            }
          />
        ) : null}
      </View>
    ))
  const iosTabCanvas = Platform.OS === 'ios' && !unified
  if (!loaded)
    return (
      <View
        style={[
          styles.content,
          iosTabCanvas ? { paddingTop: Math.max(16, insets.top + 8) } : undefined,
        ]}
      >
        <Text style={styles.muted}>
          <InterfaceText>{'Restoring browser…'}</InterfaceText>
        </Text>
      </View>
    )
  const fullBleed = iosTabCanvas && !active.previewOf
  const hasStatusBanner = !!(
    native.error ||
    (active.kind === 'local' && localPageError) ||
    error ||
    notice ||
    (active.kind === 'remote' && profileApplyError) ||
    !writable
  )
  const localWebSurface =
    active.kind === 'local' &&
    !waitingForPreviewClose.has(active.id) &&
    (nativeAvailable && DovoWebKitBrowserView
      ? nativeReady === `${active.id}:${active.profileId}`
      : active.profileId === 'device' && !!active.url)
  const floatingLocalBar = fullBleed && active.kind === 'local'
  const floatingBarInset =
    floatingBarHeight?.keyboard === keyboard ? floatingBarHeight.height : keyboard ? 58 : 72
  const localNavigationBar = (
    <BrowserNavigation
      addressRef={addressField}
      address={address}
      onAddress={setAddress}
      onEditing={onAddressEditing}
      onNavigate={navigateLocal}
      changed={address !== active.url || !active.url}
      back={navigation.back}
      forward={navigation.forward}
      disabled={busy || nativeOpening}
      compact={compactLocalNavigation}
      onBack={() => moveHistory('back')}
      onForward={() => moveHistory('forward')}
      tabs={recentTabs(state.tabs).length}
      onTabs={() => {
        setQuery('')
        setLibrary('tabs')
      }}
      onOptions={() => setOptionsOpen(true)}
    />
  )
  const remoteNavigationBar = (
    <View
      style={{
        paddingHorizontal: width >= 380 ? 16 : 10,
        paddingTop: 6,
        paddingBottom: fullBleed ? (keyboard ? 4 : 10) : 6,
      }}
    >
      <BrowserBarSurface
        style={{
          borderRadius: 999,
          paddingHorizontal: 6,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 48,
        }}
      >
        <IconButton
          label={uiText('Browser options')}
          icon="more"
          onPress={() => setOptionsOpen(true)}
        />
        <IconButton
          label={uiText('Page actions')}
          icon="share"
          disabled={!active.url || nativeOpening}
          onPress={() => setPageActionsOpen(true)}
        />
        <IconButton
          label={uiText('Bookmarks')}
          icon="history"
          onPress={() => {
            setQuery('')
            setLibrary('bookmarks')
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Tabs ({value0})', {
            value0: recentTabs(state.tabs).length,
          })}
          onPress={() => {
            setQuery('')
            setLibrary('tabs')
          }}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <View
            style={{
              borderWidth: 1.5,
              borderColor: colors.text,
              borderRadius: 6,
              minWidth: 21,
              height: 21,
              paddingHorizontal: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                color: colors.text,
                fontSize: 11,
                fontWeight: '700',
                fontVariant: ['tabular-nums'],
              }}
            >
              {recentTabs(state.tabs).length}
            </Text>
          </View>
        </Pressable>
      </BrowserBarSurface>
    </View>
  )
  return (
    <KeyboardAvoidingView
      style={[
        styles.screen,
        active.previewOf
          ? {
              margin: 10,
              marginTop: iosTabCanvas ? Math.max(10, insets.top + 4) : 10,
              marginLeft: iosTabCanvas ? Math.max(10, insets.left + 4) : 10,
              marginRight: iosTabCanvas ? Math.max(10, insets.right + 4) : 10,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: colors.border,
              overflow: 'hidden',
            }
          : undefined,
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader
        hidden={Platform.OS === 'ios'}
        title={
          active.previewOf
            ? uiText('Link preview')
            : unified
              ? active.title || uiText('Page')
              : uiText('Browser')
        }
        onBack={() => (active.previewOf ? void act(() => close(active)) : navigate('tasks'))}
      />
      {active.previewOf && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 12,
            paddingTop: 6,
            paddingBottom: 8,
          }}
        >
          <Action
            secondary
            label={uiText('Close preview')}
            disabled={busy}
            onPress={() => void act(() => close(active))}
          />
          <Action
            label={uiText('Keep as tab')}
            onPress={() => change((state) => promoteTab(state, active.id))}
          />
        </View>
      )}
      {hasStatusBanner && (
        <View
          style={{
            paddingLeft: Math.max(12, insets.left + 8),
            paddingRight: Math.max(12, insets.right + 8),
            paddingTop: fullBleed ? insets.top + 6 : 4,
            paddingBottom: 4,
          }}
        >
          {native.error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {native.error}
            </Text>
          ) : null}
          {active.kind === 'local' && !!localPageError && (
            <View style={{ backgroundColor: colors.surface, paddingVertical: 8, gap: 4 }}>
              <Text accessibilityRole="alert" style={styles.error}>
                {localPageError}
              </Text>
              <Action
                secondary
                label={uiText('Reload page')}
                disabled={busy || nativeOpening}
                onPress={reloadLocal}
              />
            </View>
          )}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          {notice ? <Text style={styles.muted}>{notice}</Text> : null}
          {active.kind === 'remote' && !!profileApplyError && (
            <View>
              <Text accessibilityRole="alert" style={styles.muted}>
                <InterfaceText values={{ value0: profileApplyError }}>
                  {'Profiles are saved. Some open browser settings could not apply: {value0}'}
                </InterfaceText>
              </Text>
              <Action
                secondary
                label={uiText('Retry browser settings')}
                disabled={busy || !owner?.connected}
                onPress={() =>
                  void act(async () => {
                    if (!owner?.connected) throw new Error('This computer is offline.')
                    acceptRemoteProfiles(
                      await runtime.readRuntime(
                        owner.profile,
                        '/api/previews/browser/profiles/apply',
                        {},
                        browserProfilesResultSchema,
                      ),
                    )
                  })
                }
              />
            </View>
          )}
          {!writable && (
            <Action
              label={uiText('Reset saved browser data')}
              onPress={() =>
                void act(async () => {
                  await resetStorage()
                })
              }
            />
          )}
        </View>
      )}
      <View
        style={{
          flex: 1,
          paddingTop: fullBleed && !hasStatusBanner && !localWebSurface ? insets.top : 0,
          paddingBottom:
            floatingLocalBar && !localWebSurface
              ? floatingBarInset + (keyboard ? 0 : insets.bottom)
              : 0,
        }}
      >
        {waitingForPreviewClose.has(active.id) ? (
          <View style={styles.content}>
            <Text accessibilityRole="progressbar" style={styles.muted}>
              {uiText('Loading…')}
            </Text>
          </View>
        ) : !focused && nativeAvailable && active.kind === 'local' ? null : active.kind ===
          'remote' ? (
          owner?.connected ? (
            <RuntimeScope runtimeId={active.runtimeId}>
              <RemoteBrowser
                key={`${active.id}:${active.profileId}`}
                taskId={STUDIO_BROWSER_SCOPE}
                tabId={active.id}
                profileId={active.profileId}
                searchEngine={searchProfile?.search}
                searchReady={profilesOwner === active.runtimeId}
                initialUrl={active.url}
                reloadToken={websiteReload}
                onClosed={() => change((state) => closeTab(state, active.id, randomUUID()))}
                onState={(page) => {
                  pageState(active.id, page)
                  const additions = (page.createdTabs ?? []).filter((child) => {
                    const key = JSON.stringify([active.runtimeId, child.id])
                    if (adoptedRemoteTabs.current.has(key)) return false
                    adoptedRemoteTabs.current.add(key)
                    return !current.current.tabs.some((tab) => tab.id === child.id)
                  })
                  const capacity = Math.max(0, 100 - current.current.tabs.length)
                  for (const child of additions.slice(capacity)) {
                    if (owner?.connected)
                      void runtime
                        .readRuntime(
                          owner.profile,
                          '/api/previews/browser/close',
                          {
                            taskId: STUDIO_BROWSER_SCOPE,
                            tabId: child.id,
                            profileId: active.profileId,
                          },
                          responses.ok,
                        )
                        .catch((error) => setError(String(error)))
                  }
                  if (additions.length > capacity)
                    setError(uiText('Close a tab before opening more browser tabs.'))
                  if (additions.length)
                    change((state) => {
                      const tabs = additions
                        .slice(0, capacity)
                        .filter((child) => !state.tabs.some((tab) => tab.id === child.id))
                        .map((child) => ({
                          ...active,
                          id: child.id,
                          url: child.url,
                          title: '',
                          pinned: false,
                          visitedAt: Date.now(),
                          previewOf: active.id,
                        }))
                      return {
                        ...state,
                        tabs: [...state.tabs, ...tabs],
                        active: tabs[tabs.length - 1]?.id ?? state.active,
                      }
                    })
                }}
              />
            </RuntimeScope>
          ) : (
            <View style={[styles.content, { backgroundColor: colors.surface, gap: 8 }]}>
              <Text accessibilityRole="alert" style={styles.text}>
                {owner
                  ? uiText('{value0} · Offline', { value0: browserOwner })
                  : uiText('Unavailable computer')}
              </Text>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'This tab’s computer is offline or no longer paired. Its computer and profile are retained.'
                  }
                </InterfaceText>
              </Text>
              {owner && (
                <Action
                  secondary
                  label={uiText('Retry')}
                  disabled={busy}
                  onPress={() => void act(() => runtime.refreshRuntime(owner.profile))}
                />
              )}
            </View>
          )
        ) : nativeAvailable && DovoWebKitBrowserView ? (
          nativeReady === `${active.id}:${active.profileId}` ? (
            <DovoWebKitBrowserView
              key={nativeReady}
              tabId={active.id}
              bottomInset={floatingLocalBar ? floatingBarInset : 0}
              darkChrome={mode === 'dark'}
              style={{ flex: 1 }}
            />
          ) : (
            <View style={styles.content}>
              <Text style={styles.muted}>
                {nativeOpenError || uiText('Opening native browser…')}
              </Text>
              {!!nativeOpenError && (
                <Action
                  label={uiText('Retry native tab')}
                  onPress={() => setNativeAttempt((attempt) => attempt + 1)}
                />
              )}
            </View>
          )
        ) : DovoWebKitBrowser && !native.status ? (
          <Text style={styles.muted}>
            {native.error
              ? uiText('Native browser could not start.')
              : uiText('Native browser is starting.')}
          </Text>
        ) : active.profileId !== 'device' ? (
          <Text style={styles.error}>
            <InterfaceText>
              {
                'This tab requires its native WebKit profile. It will not be opened in the shared device session.'
              }
            </InterfaceText>
          </Text>
        ) : active.url ? (
          <WebView
            key={`${active.id}:${websiteReload}`}
            ref={web}
            injectedJavaScript={websiteScripts.join(';\n') + ';true;'}
            style={{ flex: 1 }}
            contentInsetAdjustmentBehavior={floatingLocalBar ? 'automatic' : undefined}
            automaticallyAdjustsScrollIndicatorInsets={floatingLocalBar ? true : undefined}
            contentInset={floatingLocalBar ? { bottom: floatingBarInset } : undefined}
            source={{ uri: active.url }}
            originWhitelist={['http://*', 'https://*']}
            mixedContentMode="always"
            allowFileAccess={false}
            sharedCookiesEnabled
            allowsBackForwardNavigationGestures
            setSupportMultipleWindows
            onOpenWindow={(event) =>
              void act(async () =>
                newTab({
                  ...active,
                  pinned: false,
                  previewOf: active.id,
                  url: browserAddress(event.nativeEvent.targetUrl),
                }),
              )
            }
            onShouldStartLoadWithRequest={(request) => {
              try {
                return (
                  request.url === 'about:blank' ||
                  (!!browserAddress(request.url) && /^https?:\/\//i.test(request.url))
                )
              } catch {
                return false
              }
            }}
            onNavigationStateChange={(page) =>
              pageState(active.id, {
                url: page.url,
                title: page.title,
                back: page.canGoBack,
                forward: page.canGoForward,
              })
            }
            onError={(event) => setLocalPageError(event.nativeEvent.description)}
            onLoad={() => setLocalPageError('')}
            onMessage={(event) => {
              try {
                const value: unknown = JSON.parse(event.nativeEvent.data)
                if (
                  !value ||
                  typeof value !== 'object' ||
                  !('channel' in value) ||
                  value.channel !== 'dovo-browser-selection' ||
                  !('id' in value) ||
                  value.id !== pending.current?.id
                )
                  return
                const decoded = decodeResult(browserSelectionSchema, value)
                if (!decoded.success) return
                const request = pending.current
                if (request) {
                  clearTimeout(request.timer)
                  pending.current = null
                  request.resolve({
                    ...decoded.data,
                    text: decoded.data.text.slice(0, 32000),
                    title: decoded.data.title.slice(0, 500),
                  })
                }
              } catch {
                setError(uiText('Could not read browser selection.'))
              }
            }}
          />
        ) : (
          <View style={styles.content}>
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'Enter an address or search below. Localhost refers to this phone; choose a paired computer to browse its services.'
                }
              </InterfaceText>
            </Text>
          </View>
        )}
      </View>
      {floatingLocalBar ? (
        <NativeSafeAreaView
          pointerEvents="box-none"
          edges={{ bottom: !keyboard, left: true, right: true }}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            flex: 0,
          }}
        >
          <View
            pointerEvents="box-none"
            onLayout={(event) => {
              const next = Math.max(0, Math.min(180, Math.round(event.nativeEvent.layout.height)))
              if (next > 0)
                setFloatingBarHeight((current) =>
                  current?.keyboard === keyboard && current.height === next
                    ? current
                    : { keyboard, height: next },
                )
            }}
            style={{
              paddingHorizontal: width >= 380 ? 6 : 0,
              paddingBottom: keyboard ? 4 : 10,
            }}
          >
            {localNavigationBar}
          </View>
        </NativeSafeAreaView>
      ) : iosTabCanvas ? (
        <NativeSafeAreaView
          edges={{ bottom: !keyboard, left: true, right: true }}
          style={{ flex: 0 }}
        >
          {active.kind === 'local' ? localNavigationBar : remoteNavigationBar}
        </NativeSafeAreaView>
      ) : active.kind === 'local' ? (
        localNavigationBar
      ) : (
        remoteNavigationBar
      )}
      {customization && (
        <WebsiteCustomizationEditor
          key={`${active.id}:${active.profileId}:${customization.origin}:${customization.css}:${customization.script}`}
          website={customization}
          profileName={websiteProfile?.name ?? active.profileId}
          onClose={() => setCustomization(null)}
          onSave={saveWebsite}
          onAgent={
            active.kind === 'remote'
              ? (website) => {
                  setCustomization(null)
                  setCustomizationRequest({
                    tabId: active.id,
                    text: websiteCustomizationPrompt(active.profileId, website, active.url),
                  })
                  setThreadOpen(true)
                }
              : undefined
          }
        />
      )}
      {threadOpen && (
        <BrowserThreadPanel
          runtimeId={active.kind === 'remote' ? active.runtimeId : undefined}
          thread={customizationRequest?.tabId === active.id ? undefined : active.thread}
          origin={
            !isPrivateBrowserProfile(active.profileId) && customizationSupported
              ? websiteOrigin
              : undefined
          }
          onClose={() => setThreadOpen(false)}
          onThread={async (thread) => {
            if (active.kind !== 'remote' || thread.runtimeId !== active.runtimeId)
              throw new Error('Choose a thread on this tab’s computer.')
            if (customizationRequest?.tabId === active.id) {
              const entry = runtime.overviews.find((item) => item.profile.id === thread.runtimeId)
              const task = entry?.snapshot?.workspace.tasks.find((item) => item.id === thread.id)
              if (!entry?.connected || !task) throw new Error('This thread is unavailable.')
              const request = customizationRequest
              // Consume before appending: a disk failure can still leave the draft in the composer.
              setCustomizationRequest(null)
              await appendRuntimeDraft(thread.runtimeId, thread.id, request.text, task.draft)
            }
            change((state) => ({
              ...state,
              tabs: state.tabs.map((tab) => (tab.id === active.id ? { ...tab, thread } : tab)),
            }))
          }}
          onProposal={(proposal) => {
            setThreadOpen(false)
            setCustomization(proposal)
          }}
        />
      )}
      {pageActionsOpen && (
        <Sheet
          ref={pageActionsSheet}
          title={uiText('Page actions')}
          onClose={() => setPageActionsOpen(false)}
        >
          <Text numberOfLines={2} style={styles.title}>
            {active.title || active.url}
          </Text>
          <Action
            secondary
            label={uiText('Thread for this tab')}
            onPress={() => pageActionsSheet.current?.dismiss(() => setThreadOpen(true))}
          />
          <Action
            secondary
            label={uiText('Customize website')}
            disabled={
              !websiteOrigin || !customizationSupported || isPrivateBrowserProfile(active.profileId)
            }
            onPress={() => pageActionsSheet.current?.dismiss(openWebsiteEditor)}
          />
          <Action
            secondary
            label={uiText('Share page')}
            disabled={busy}
            onPress={() =>
              void act(async () => {
                await Share.share(
                  Platform.OS === 'ios'
                    ? { url: active.url, title: active.title }
                    : { message: active.url, title: active.title },
                )
              })
            }
          />
          <Action
            secondary
            label={uiText('Copy page address')}
            onPress={() =>
              void act(async () => {
                await Clipboard.setStringAsync(active.url)
                setNotice(uiText('Page address copied.'))
              })
            }
          />
          {active.kind === 'remote' && !isPrivateBrowserProfile(active.profileId) && (
            <Action
              secondary
              label={uiText('Copy Studio ID (for agents)')}
              onPress={() =>
                void act(async () => {
                  await Clipboard.setStringAsync(
                    studioReference(
                      owner?.profile.connection.runtimeId ?? active.runtimeId,
                      'browser',
                      `workspace:${active.id}`,
                    ),
                  )
                  setNotice(uiText('Studio ID copied.'))
                })
              }
            />
          )}
          <Action
            destructive={
              state.bookmarks.some((tab) => pageKey(tab) === pageKey(active)) ? true : false
            }
            secondary
            label={
              state.bookmarks.some((tab) => pageKey(tab) === pageKey(active))
                ? uiText('Remove bookmark')
                : uiText('Bookmark page')
            }
            disabled={busy || !!active.previewOf || isPrivateBrowserProfile(active.profileId)}
            onPress={() => change((state) => toggleBookmark(state, active))}
          />
          <Action
            secondary
            label={uiText('Copy selection')}
            disabled={busy || !active.url || nativeOpening}
            onPress={() =>
              void act(async () => {
                const value = await selected()
                await Clipboard.setStringAsync(value.text)
                setNotice(uiText('Selection copied.'))
              })
            }
          />
          <Action
            secondary
            label={uiText('Add selection to thread')}
            disabled={busy || !active.url || nativeOpening}
            onPress={() =>
              void act(async () => {
                const value = await selected()
                pageActionsSheet.current?.dismiss(() => setSelection(value))
                setQuery('')
              })
            }
          />
          <Action
            secondary
            label={uiText('Add page to thread')}
            disabled={busy || !active.url || nativeOpening}
            onPress={() => {
              pageActionsSheet.current?.dismiss(() =>
                setSelection({ text: '', url: active.url, title: active.title }),
              )
              setQuery('')
            }}
          />
        </Sheet>
      )}
      {certificateFor === certificateKey && active.kind === 'local' && websiteOrigin && (
        <BrowserCertificateSheet
          tabId={active.id}
          documentId={certificatePage?.certificateDocumentId ?? undefined}
          origin={websiteOrigin}
          nativeAvailable={nativeAvailable}
          onClose={() => setCertificateFor('')}
        />
      )}
      {optionsOpen && (
        <Sheet
          ref={optionsSheet}
          title={uiText('Browser options')}
          onClose={() => setOptionsOpen(false)}
        >
          <Text style={styles.muted}>
            {uiText('Computer')} · {browserOwner}
          </Text>
          {active.kind === 'local' && compactLocalNavigation && navigation.forward && (
            <Action
              secondary
              label={uiText('Forward')}
              disabled={busy || nativeOpening}
              onPress={() => optionsSheet.current?.dismiss(() => moveHistory('forward'))}
            />
          )}
          {active.kind === 'local' && (
            <>
              <Action
                secondary
                label={uiText('Page actions')}
                disabled={!active.url || nativeOpening}
                onPress={() => optionsSheet.current?.dismiss(() => setPageActionsOpen(true))}
              />
              {websiteOrigin && (
                <Action
                  secondary
                  label={uiText('Site information')}
                  onPress={() =>
                    optionsSheet.current?.dismiss(() => setCertificateFor(certificateKey))
                  }
                />
              )}
              <Action
                secondary
                label={uiText('Bookmarks')}
                onPress={() =>
                  optionsSheet.current?.dismiss(() => {
                    setQuery('')
                    setLibrary('bookmarks')
                  })
                }
              />
            </>
          )}
          <Action secondary label={uiText('Settle tab')} disabled={busy} onPress={() => move()} />
          <Action
            secondary
            label={uiText('Snooze for 1 hour')}
            disabled={busy}
            onPress={() => move(Date.now() + 3600000)}
          />
          <Action
            secondary
            label={uiText('Snooze for 4 hours')}
            disabled={busy}
            onPress={() => move(Date.now() + 14400000)}
          />
          <Action
            secondary
            label={uiText('Snooze until tomorrow')}
            disabled={busy}
            onPress={() => move(tomorrowBrowserTabWake())}
          />
          <Action
            secondary
            label={uiText('Choose date and time…')}
            disabled={busy || active.pinned}
            onPress={() => {
              const tab = active
              optionsSheet.current?.dismiss(() => setSnoozingTab(tab))
            }}
          />
          <Action
            secondary
            label={active.pinned ? uiText('Unpin tab') : uiText('Pin tab')}
            onPress={() => change((state) => togglePinnedTab(state, active.id))}
          />
          <Action
            secondary
            label={uiText('History')}
            onPress={() => {
              optionsSheet.current?.dismiss(() => {
                setQuery('')
                setLibrary('history')
              })
            }}
          />
          {!isPrivateBrowserProfile(active.profileId) && (
            <BrowserSearchSettings
              key={JSON.stringify([
                active.kind === 'remote' ? active.runtimeId : 'local',
                active.profileId,
                searchProfile?.search,
              ])}
              value={searchProfile?.search}
              disabled={
                busy ||
                (active.kind === 'remote' &&
                  (!owner?.connected || profilesOwner !== active.runtimeId))
              }
              onSave={saveSearchEngine}
            />
          )}
          {active.kind === 'remote' && !isPrivateBrowserProfile(active.profileId) && (
            <BrowserTimezoneSettings
              key={`${active.runtimeId}:${active.profileId}:${searchProfile?.timezone ?? ''}`}
              value={searchProfile?.timezone}
              supported={!!owner?.snapshot?.browserTimezoneSupported}
              disabled={busy || !owner?.connected || profilesOwner !== active.runtimeId}
              onSave={(timezone) => saveProfileSettings({ timezone })}
            />
          )}
          <Text style={styles.title}>
            <InterfaceText>{'Tab profile'}</InterfaceText>
          </Text>
          {isPrivateBrowserProfile(active.profileId) ? (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Private · temporary profile. Website data is discarded when this tab closes.'}
              </InterfaceText>
            </Text>
          ) : active.kind === 'local' ? (
            nativeAvailable ? (
              <>
                <Choice
                  label={uiText('Local profile for this tab')}
                  value={active.profileId}
                  items={[
                    ...new Set([
                      ...localProfiles,
                      ...[...state.tabs, ...state.bookmarks, ...state.history, ...state.closed]
                        .filter((tab) => tab.kind === 'local')
                        .map((tab) => tab.profileId),
                      active.profileId,
                      ...(native.status?.profiles.map((profile) => profile.profileId) ?? []),
                    ]),
                  ]
                    .filter((id) => !isPrivateBrowserProfile(id))
                    .map((id) => ({ id, name: id }))}
                  disabled={busy || nativeOpening}
                  onChange={(id) => void act(() => localProfile(id))}
                />
                <Field
                  label={uiText('New local profile ID')}
                  value={nativeProfileId}
                  onChangeText={setNativeProfileId}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Action
                  label={uiText('Use new local profile')}
                  disabled={busy || nativeOpening || !nativeProfileId}
                  onPress={() => void act(() => localProfile(nativeProfileId))}
                />
                <Text style={styles.muted}>
                  <InterfaceText>
                    {'Native WebKit · separate website data per profile'}
                  </InterfaceText>
                </Text>
              </>
            ) : (
              <Text style={styles.muted}>
                {active.profileId === 'device'
                  ? uiText('This device · one shared device session (no separate local profiles)')
                  : uiText('Native WebKit profile {value0} is required for this tab.', {
                      value0: active.profileId,
                    })}
              </Text>
            )
          ) : (
            <Choice
              label={uiText('Profile for this tab')}
              value={active.profileId}
              items={profiles}
              disabled={busy || !owner?.connected}
              onChange={(id) =>
                void act(async () => {
                  if (!owner?.connected) throw new Error('This computer is offline.')
                  await runtime.readRuntime(
                    owner.profile,
                    '/api/previews/browser/close',
                    { taskId: STUDIO_BROWSER_SCOPE, tabId: active.id, profileId: active.profileId },
                    responses.ok,
                  )
                  change((state) => ({
                    ...state,
                    tabs: state.tabs.map((tab) =>
                      tab.id === active.id && tab.kind === 'remote'
                        ? { ...tab, profileId: id }
                        : tab,
                    ),
                  }))
                })
              }
            />
          )}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Text style={styles.title}>
            <InterfaceText>{'Engine limitations'}</InterfaceText>
          </Text>
          {active.kind === 'remote' ? (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  "Website camera, microphone and screen sharing depend on the paired browser engine. Dovo's remote stream is separate from a website call's media access."
                }
              </InterfaceText>
            </Text>
          ) : (
            <>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Website calls can request camera and microphone access with separate approval. Sharing another browser tab and its audio is unavailable in this mobile browser.'
                  }
                </InterfaceText>
              </Text>
              {native.status &&
                'websiteTabCaptureAvailable' in native.status &&
                native.status.websiteTabCaptureAvailable === false &&
                'websiteTabCaptureUnavailableReason' in native.status &&
                typeof native.status.websiteTabCaptureUnavailableReason === 'string' && (
                  <Text style={styles.muted}>
                    {native.status.websiteTabCaptureUnavailableReason}
                  </Text>
                )}
            </>
          )}
        </Sheet>
      )}
      {rowLayoutOpen && (
        <WorkspaceRowLayoutSheet
          initialKind="website"
          onClose={() => setRowLayoutOpen(false)}
          profile={tabProfile}
        />
      )}
      {library && (
        <Sheet
          ref={librarySheet}
          title={
            library === 'tabs'
              ? uiText('Browser tabs')
              : library === 'bookmarks'
                ? uiText('Bookmarks')
                : uiText('History')
          }
          onClose={() => setLibrary(null)}
        >
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Choice
            label={uiText('Computer for new tab')}
            value={source}
            items={[
              { id: 'device', name: uiText('This device') },
              ...runtime.overviews.map((entry) => ({
                id: entry.profile.id,
                name: entry.profile.name,
                disabled: !entry.connected,
              })),
            ]}
            onChange={setSource}
          />
          <Action
            label={uiText('New tab')}
            disabled={busy || state.tabs.length >= 100}
            onPress={() => void act(async () => newTab())}
          />
          <Action
            secondary
            label={uiText('New private tab')}
            disabled={busy || state.tabs.length >= 100 || (source === 'device' && !nativeAvailable)}
            onPress={() => void act(async () => newTab(undefined, true))}
          />
          {library === 'tabs' && (
            <Action
              secondary
              label={uiText('Customize workspace rows')}
              disabled={!preferences.ready}
              onPress={() => librarySheet.current?.dismiss(() => setRowLayoutOpen(true))}
            />
          )}
          <SearchField
            label={uiText('Search browser pages')}
            value={query}
            onChangeText={setQuery}
          />
          {library === 'tabs' ? (
            <>
              <Choice
                label={uiText('Tab category')}
                value={visibleTabCategory}
                items={(['active', 'snoozed', 'settled'] as const)
                  .filter((id) => id !== 'snoozed' || hasSnoozedTabs)
                  .map((id) => ({
                    id,
                    name: `${id === 'active' ? 'Active' : id === 'snoozed' ? 'Snoozed' : 'Settled'} (${recentTabs(state.tabs).filter((tab) => browserTabCategory(tab, clock) === id).length})`,
                  }))}
                onChange={(value) => {
                  if (value === 'active' || value === 'snoozed' || value === 'settled')
                    setTabCategory(value)
                }}
              />
              <Choice
                label={uiText('Tab density')}
                value={preferences.threadDensity}
                items={[
                  { id: 'minimal', name: uiText('Minimal') },
                  { id: 'compact', name: uiText('Compact') },
                  { id: 'comfortable', name: uiText('Comfortable') },
                ]}
                onChange={(value) => {
                  if (value === 'minimal' || value === 'compact' || value === 'comfortable')
                    updateMobilePreferences({ threadDensity: value })
                }}
              />
              {(() => {
                const density = preferences.threadDensity ?? 'compact'
                const minimal = density === 'minimal'
                const comfortable = density === 'comfortable'
                const filteredTabs = recentTabs(state.tabs)
                  .filter((tab) => browserTabCategory(tab, clock) === visibleTabCategory)
                  .filter(matches)
                const pinnedList =
                  visibleTabCategory === 'active' ? filteredTabs.filter((tab) => tab.pinned) : []
                const regularList =
                  visibleTabCategory === 'active'
                    ? filteredTabs.filter((tab) => !tab.pinned)
                    : filteredTabs
                const groups = [
                  ...(pinnedList.length
                    ? [
                        {
                          key: 'pinned',
                          label: uiText('Pinned'),
                          dot: colors.accent,
                          items: pinnedList,
                        },
                      ]
                    : []),
                  ...(regularList.length
                    ? [
                        {
                          key: visibleTabCategory,
                          label:
                            visibleTabCategory === 'active'
                              ? uiText('Open tabs')
                              : visibleTabCategory === 'snoozed'
                                ? uiText('Snoozed')
                                : uiText('Settled'),
                          dot:
                            visibleTabCategory === 'snoozed'
                              ? colors.warning
                              : visibleTabCategory === 'settled'
                                ? colors.success
                                : colors.muted,
                          items: regularList,
                        },
                      ]
                    : []),
                ]
                const badgeSize = minimal ? 20 : comfortable ? 28 : 26
                const badgeRadius = minimal ? 5 : comfortable ? 8 : 7
                return (
                  <View style={{ gap: 12 }}>
                    {groups.map((group) => (
                      <View key={group.key} style={{ gap: 6 }}>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingHorizontal: 4,
                          }}
                        >
                          <View
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: 3,
                              backgroundColor: group.dot,
                            }}
                          />
                          <Text
                            style={[
                              styles.muted,
                              {
                                flex: 1,
                                fontSize: 11.5,
                                fontWeight: '600',
                                letterSpacing: 0.4,
                                textTransform: 'uppercase',
                              },
                            ]}
                          >
                            {group.label}
                          </Text>
                          <Text
                            style={[
                              styles.muted,
                              { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
                            ]}
                          >
                            {group.items.length}
                          </Text>
                        </View>
                        <View
                          style={{
                            borderRadius: 16,
                            borderWidth: 1,
                            borderColor: colors.border,
                            backgroundColor: colors.surface,
                            overflow: 'hidden',
                          }}
                        >
                          {group.items.map((tab, index) => {
                            const selected = tab.id === active.id
                            const meta = tabMetadata(tab) || uiText('Search or enter address')
                            return (
                              <View
                                key={tab.id}
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  borderTopWidth: index > 0 ? 1 : 0,
                                  borderTopColor: colors.border,
                                  backgroundColor: selected ? colors.selection : colors.surface,
                                }}
                              >
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={uiText('Open {value0}', {
                                    value0: tab.title || tab.url || 'New tab',
                                  })}
                                  accessibilityHint={[describe(tab), tab.url]
                                    .filter(Boolean)
                                    .join(' · ')}
                                  accessibilityState={{ selected }}
                                  onPress={() => open(tab)}
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    minHeight: minimal ? 44 : comfortable ? 62 : 52,
                                    flexDirection: 'row',
                                    gap: minimal ? 9 : comfortable ? 11 : 10,
                                    alignItems: comfortable ? 'flex-start' : 'center',
                                    paddingLeft: comfortable ? 13 : 12,
                                    paddingRight: 12,
                                    paddingVertical: minimal ? 7 : comfortable ? 10 : 8,
                                  }}
                                >
                                  {rowLayout ? (
                                    customTabRow(tab)
                                  ) : (
                                    <>
                                      <View
                                        style={{
                                          width: badgeSize,
                                          height: badgeSize,
                                          borderRadius: badgeRadius,
                                          borderWidth: 1,
                                          borderColor: selected ? colors.accent : colors.border,
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          backgroundColor: colors.elevated,
                                          marginTop: comfortable ? 1 : 0,
                                        }}
                                      >
                                        <Icon
                                          name={tab.pinned ? 'pin' : 'web'}
                                          size={minimal ? 12 : comfortable ? 15 : 14}
                                          color={
                                            tab.pinned || selected ? colors.accent : colors.muted
                                          }
                                        />
                                      </View>
                                      {minimal ? (
                                        <View
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 6,
                                          }}
                                        >
                                          <Text
                                            numberOfLines={1}
                                            style={{
                                              flex: 1,
                                              fontSize: 14,
                                              lineHeight: 18,
                                              fontWeight: selected ? '600' : '500',
                                              color: selected ? colors.text : colors.text,
                                            }}
                                          >
                                            {tab.title || uiText('New tab')}
                                          </Text>
                                          {tab.kind === 'remote' && (
                                            <Icon name="device" size={12} color={colors.muted} />
                                          )}
                                        </View>
                                      ) : (
                                        <View
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            gap: comfortable ? 4 : 2,
                                          }}
                                        >
                                          <Text
                                            numberOfLines={comfortable ? 2 : 1}
                                            style={{
                                              fontSize: comfortable ? 16 : 15,
                                              lineHeight: comfortable ? 20 : 18,
                                              letterSpacing: comfortable ? -0.2 : 0,
                                              fontWeight: selected ? '600' : '500',
                                              color: colors.text,
                                            }}
                                          >
                                            {tab.title || uiText('New tab')}
                                          </Text>
                                          <View
                                            style={{
                                              flexDirection: 'row',
                                              alignItems: 'center',
                                              gap: 5,
                                            }}
                                          >
                                            <Text
                                              numberOfLines={1}
                                              style={[
                                                styles.muted,
                                                {
                                                  fontSize: comfortable ? 12 : 11,
                                                  lineHeight: comfortable ? 16 : 14,
                                                  flex: 1,
                                                },
                                              ]}
                                            >
                                              {meta}
                                            </Text>
                                            {tab.kind === 'remote' && (
                                              <Icon name="device" size={12} color={colors.muted} />
                                            )}
                                          </View>
                                        </View>
                                      )}
                                    </>
                                  )}
                                </Pressable>
                                <IconButton
                                  label={`${tab.pinned ? uiText('Unpin') : uiText('Close')} ${tab.title || uiText('tab')}`}
                                  icon={tab.pinned ? 'unpin' : 'close'}
                                  disabled={busy}
                                  onPress={() =>
                                    tab.pinned
                                      ? change((state) => togglePinnedTab(state, tab.id))
                                      : void act(() => close(tab))
                                  }
                                />
                              </View>
                            )
                          })}
                        </View>
                      </View>
                    ))}
                  </View>
                )
              })()}
            </>
          ) : library === 'bookmarks' ? (
            <>
              <Text style={styles.title}>
                <InterfaceText>{'Bookmarks'}</InterfaceText>
              </Text>
              {list(state.bookmarks, 'bookmarks')}
              {!state.bookmarks.length && (
                <Text style={styles.muted}>
                  <InterfaceText>{'No bookmarks yet.'}</InterfaceText>
                </Text>
              )}
            </>
          ) : (
            <>
              <Action
                secondary
                label={uiText('Reopen last closed tab')}
                disabled={!state.closed.length || state.tabs.length >= 100}
                onPress={() =>
                  void act(async () => {
                    const tab = current.current.closed[0]
                    if (tab) {
                      newTab(tab)
                      change((state) => ({ ...state, closed: state.closed.slice(1) }))
                    }
                  })
                }
              />
              <Text style={styles.title}>{uiText('History')}</Text>
              <Action
                secondary
                label={uiText('Clear history')}
                onPress={() => change((state) => ({ ...state, history: [] }))}
              />
              {list(state.history, 'saved')}
              <Text style={styles.title}>
                <InterfaceText>{'Recently closed'}</InterfaceText>
              </Text>
              {list(state.closed, 'saved')}
            </>
          )}
        </Sheet>
      )}
      {snoozingTab && (
        <BrowserSnoozeSheet
          key={snoozingTab.id}
          title={snoozingTab.title || uiText('tab')}
          until={snoozingTab.snoozedUntil}
          onClose={() => setSnoozingTab(null)}
          onSnooze={(until) => {
            const tab = current.current.tabs.find((item) => item.id === snoozingTab.id)
            if (!tab) throw new Error('This tab is no longer open.')
            if (tab.pinned) throw new Error('Unpin this tab before snoozing it.')
            change((state) => moveBrowserTab(state, tab.id, randomUUID(), until))
          }}
        />
      )}
      {selection && (
        <Sheet
          ref={draftSheet}
          title={uiText('Add to a thread draft')}
          busy={busy}
          onClose={() => setSelection(null)}
        >
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Append the page source and selected text to this phone’s draft. Review before sending.'
              }
            </InterfaceText>
          </Text>
          <SearchField label={uiText('Find a thread')} value={query} onChangeText={setQuery} />
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          {runtime.overviews.flatMap((entry) =>
            (entry.snapshot?.workspace.tasks ?? [])
              .filter(
                (task) =>
                  !task.archived &&
                  !task.example &&
                  `${task.title} ${entry.profile.name}`.toLowerCase().includes(query.toLowerCase()),
              )
              .map((task) => (
                <Action
                  key={entry.profile.id + task.id}
                  secondary
                  label={`${task.title || uiText('Untitled thread')} · ${entry.profile.name}`}
                  disabled={busy || !entry.connected}
                  onPress={() => void act(() => saveDraft(entry.profile.id, task.id))}
                />
              )),
          )}
        </Sheet>
      )}
    </KeyboardAvoidingView>
  )
}
