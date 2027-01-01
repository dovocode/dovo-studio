import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { linkTargetHref, resolveStudioRuntimeOwner, studioThreadHref } from './app-link-target'
import { openRemoteBrowserTarget } from '../../browser/browser-remote-target'
import {
  resolveLinkTargets,
  linkActions,
  useLinkController,
  type LinkAction as RouterAction,
  type LinkTarget,
} from '@dovo/studio-core/links'
import * as Clipboard from 'expo-clipboard'
import { parseStudioLink, previewUrl, randomUUID, type RuntimeProfile } from '@dovo/protocol'
import { useLinkOrigin, type LinkOrigin } from './link-origin'
import { router, usePathname } from 'expo-router'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/provider'
import {
  sameRuntimeSlice,
  useRuntimeLiveRef,
  useSelectedRuntime,
} from '../../runtime/connection/selector'
import { Sheet, useSheetNavigation, type SheetHandle } from '../layout/sheet'
import { SafeModal } from '../layout/safe-modal'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Linking, View } from 'react-native'
import { Action } from '../controls/action'
import { IconButton } from '../controls/icon-button'
import { useWebViewRecovery } from './use-webview-recovery'
import WebView from 'react-native-webview'
import { Text } from './text'
import { useTheme } from '../theme'
import {
  prepareThreadLocalPreview,
  threadLocalPreviewOrigin,
} from '../../tasks/preview/thread-local-browser-preview'
import { ThreadLinkPreview } from '../../tasks/preview/thread-link-preview'
import { userErrorMessage } from '../../runtime/diagnostics/error-message'

export type LinkAction = Omit<RouterAction, 'id' | 'kind'>
const PipelinePreview = lazy(() => import('../../scm/work/pipeline-preview'))
let openInternalLink: ((url: string, origin?: LinkOrigin) => void) | undefined
let showLink: ((url: string, origin?: LinkOrigin, actions?: LinkAction[]) => void) | undefined

export async function openAppLink(
  url: string,
  external = false,
  origin?: LinkOrigin,
  actions?: LinkAction[],
): Promise<void> {
  if (parseStudioLink(url)) {
    if (!openInternalLink) throw new Error('Studio navigation is unavailable')
    openInternalLink(url, origin)
    return
  }
  if (!/^https?:\/\//i.test(url)) {
    if (!/^(mailto|tel|sms|dovo):/i.test(url)) throw new Error('Unsupported link address')
    return Linking.openURL(url)
  }
  previewUrl(url)
  if (external) return Linking.openURL(url)
  if (!showLink) throw new Error('The link chooser is unavailable')
  showLink(url, origin, actions)
}

/** Capture the rendering owner and wait for containing native sheets before navigation. */
export function useOpenAppLink(taskId?: string, repositoryId?: string, jiraSourceId?: string) {
  const origin = useLinkOrigin(taskId, repositoryId, jiraSourceId)
  const navigateAfterSheet = useSheetNavigation()
  return useCallback(
    (url: string, external = false) =>
      new Promise<void>((resolve, reject) => {
        navigateAfterSheet(() => {
          void openAppLink(url, external, origin).then(resolve, reject)
        })
      }),
    [origin.runtimeId, origin.repositoryId, origin.jiraSourceId, origin.taskId, navigateAfterSheet],
  )
}

const selectLinkBrowserRuntime = (runtime: Runtime) => ({
  activeId: runtime.activeId,
  readRuntime: runtime.readRuntime,
})

export function LinkBrowser() {
  const uiText = useInterfaceText()

  const { colors } = useTheme()

  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const { activeId, readRuntime } = useSelectedRuntime(
    runtimeProvider,
    selectLinkBrowserRuntime,
    sameRuntimeSlice,
  )
  const pathname = usePathname()
  const { controller, pending } = useLinkController()
  const [pipeline, setPipeline] = useState<LinkTarget | null>(null)
  const [localPreview, setLocalPreview] = useState<{
    url: string
    taskId: string
    profile: RuntimeProfile
  } | null>(null)
  useEffect(() => {
    controller.cancel()
    setPipeline(null)
    setLocalPreview(null)
  }, [controller, activeId, pathname])
  const picker = useRef<SheetHandle>(null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const show = (url: string, origin?: LinkOrigin, actions?: LinkAction[]) => {
      const overviews = runtimeRef.current.overviews
      if (pipeline || localPreview || controller.getSnapshot()) return
      if (
        ThreadLinkPreview &&
        origin?.taskId &&
        !actions?.length &&
        threadLocalPreviewOrigin(url)
      ) {
        const computer = overviews.find((entry) => entry.profile.id === origin.runtimeId)
        if (computer?.connected && computer.snapshot?.localBrowserPreviewSupported) {
          setLocalPreview({ url, taskId: origin.taskId, profile: computer.profile })
          return
        }
      }
      const targets = resolveLinkTargets(url, overviews, origin)
      if (targets.length === 1 && targets[0].kind === 'pipeline' && !actions?.length) {
        setPipeline(targets[0])
        return
      }
      controller.open({
        url,
        origin,
        onError: (cause) =>
          Alert.alert(uiText('Could not open link'), userErrorMessage(cause, uiText)),
        actions: linkActions(
          url,
          targets,
          {
            details: (target) =>
              target.kind === 'pipeline'
                ? setPipeline(target)
                : router.push(linkTargetHref(target)),
            browser: setUrl,
            external: (target) => Linking.openURL(target),
            copy: (target) => Clipboard.setStringAsync(target),
          },
          actions?.map((action, index) => ({
            ...action,
            id: `thread:${index}`,
            kind: 'thread',
            keepOpen: true,
          })),
        ),
      })
    }
    const internal = (value: string, origin?: LinkOrigin) => {
      const target = parseStudioLink(value)
      if (!target) return
      const localId = origin?.runtimeId ?? activeId
      if (target.kind === 'settings') {
        router.push({
          pathname: '/settings/[section]',
          params: {
            section: target.mobilePath.split('/').at(-1)!,
            ...(target.field ? { setting: target.field } : {}),
          },
        })
      } else if (target.kind === 'browser') {
        const owner = resolveStudioRuntimeOwner(
          target.runtimeId,
          runtimeRef.current.overviews,
          localId,
        )
        if (!owner) throw new Error('This browser tab’s computer is no longer paired.')
        openRemoteBrowserTarget({ runtimeId: owner.profile.id, browserId: target.browserId })
        router.navigate('/browser')
      } else if (target.kind === 'runtime') {
        const owner = resolveStudioRuntimeOwner(
          target.runtimeId,
          runtimeRef.current.overviews,
          localId,
        )
        if (!owner) throw new Error('This computer is no longer paired.')
        void runtimeRef.current.selectRuntime(owner.profile.id)
      } else {
        const href = studioThreadHref(target, runtimeRef.current.overviews, localId)
        if (!href) throw new Error('This thread’s computer is no longer paired.')
        router.push(href)
      }
    }
    openInternalLink = internal
    showLink = show
    return () => {
      if (showLink === show) showLink = undefined
      if (openInternalLink === internal) openInternalLink = undefined
    }
  }, [activeId, controller, localPreview, pipeline, uiText])
  useEffect(() => {
    if (pending?.closing) picker.current?.dismiss()
  }, [pending])
  return (
    <>
      {localPreview && ThreadLinkPreview && (
        <Suspense fallback={null}>
          <ThreadLinkPreview
            page={localPreview.url}
            prepare={(signal) =>
              prepareThreadLocalPreview(
                readRuntime,
                localPreview.profile,
                localPreview.taskId,
                randomUUID(),
                localPreview.url,
                signal,
              )
            }
            onClose={() => setLocalPreview(null)}
          />
        </Suspense>
      )}
      {pipeline && (
        <Suspense
          fallback={
            <Text>
              <InterfaceText>{'Loading pipeline…'}</InterfaceText>
            </Text>
          }
        >
          <PipelinePreview
            key={JSON.stringify(pipeline)}
            target={pipeline}
            onClose={() => setPipeline(null)}
          />
        </Suspense>
      )}
      {pending && (
        <Sheet
          ref={picker}
          title={uiText('Open link')}
          presentation="dialog"
          busy={pending.busy}
          onClose={() => controller.dismissed(pending.request)}
        >
          <View style={{ backgroundColor: colors.surface, borderRadius: 12, padding: 12 }}>
            <Text selectable style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              {pending.request.url}
            </Text>
          </View>
          {pending.request.actions.map((action) => (
            <Action
              key={action.id}
              label={action.label}
              secondary
              wide
              disabled={pending.busy || action.disabled}
              onPress={() =>
                controller.select(pending.request, action.id, () => picker.current?.dismiss())
              }
            />
          ))}
          {!!pending.error && (
            <Text
              accessibilityRole="alert"
              style={{ color: colors.error, fontSize: 14, lineHeight: 20 }}
            >
              {pending.error}
            </Text>
          )}
        </Sheet>
      )}
      <SafeModal visible={url !== null} animationType="slide" onRequestClose={() => setUrl(null)}>
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 16,
              paddingVertical: 8,
            }}
          >
            <Text
              numberOfLines={1}
              style={{ flex: 1, minWidth: 0, color: colors.text, fontSize: 14, lineHeight: 20 }}
            >
              {url}
            </Text>
            <IconButton
              label={uiText('Close')}
              icon="close"
              variant="bordered"
              onPress={() => setUrl(null)}
            />
          </View>
          {url && <LinkModalWebView url={url} />}
        </View>
      </SafeModal>
    </>
  )
}

function LinkModalWebView({ url }: { url: string }) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const recovery = useWebViewRecovery(url)
  if (recovery.failed) {
    return (
      <View
        style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 }}
      >
        <Text accessibilityRole="alert" style={styles.error}>
          {uiText('This page stopped unexpectedly. Reload to try again.')}
        </Text>
        <Action label={uiText('Retry')} onPress={recovery.retry} />
      </View>
    )
  }
  return (
    <WebView
      key={recovery.generation}
      source={{ uri: url }}
      originWhitelist={['http://*', 'https://*']}
      onShouldStartLoadWithRequest={(request) => /^https?:\/\//i.test(request.url)}
      {...recovery.webViewProps}
    />
  )
}
