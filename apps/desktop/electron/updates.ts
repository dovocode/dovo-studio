import { studioContents } from './studio-window.js'
import { readLocalSettingsSection, writeLocalSettingsSection } from '@dovo/protocol/local-settings'
import { ManagedPolicy } from '@dovo/runtime/managed-policy'
import { activeWork } from './active-work.js'
import { decode, fetchRuntimeReleases } from '@dovo/protocol'
import { fetchGitHubRelease } from '@dovo/protocol/github-release-auth'
import { app, dialog, Menu, BrowserWindow, shell, type MenuItemConstructorOptions } from 'electron'
import updater from 'electron-updater'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { snapshotSchema, type DesktopUpdateChannel, type DesktopUpdateState } from '@dovo/protocol'
import { buildCookieFreeMainFetchInit } from './browser-webmcp.js'
import { startLocalRuntime } from './local-runtime.js'
const { autoUpdater } = updater
export function registerUpdates(
  directory: string,
  prepareQuit: (beforeStop: () => Promise<void>) => Promise<() => Promise<void>>,
) {
  const policy = ManagedPolicy.load()
  const managedUpdates = policy.document?.limits?.updates
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  const nightly = app.isPackaged && /-nightly\.\d+$/.test(app.getVersion())
  const appName = !app.isPackaged
    ? 'Dovo Studio (Dev)'
    : nightly
      ? 'Dovo Studio (Nightly)'
      : 'Dovo Studio'
  const savedChannel = readLocalSettingsSection('updates')
  let channel: DesktopUpdateChannel =
    managedUpdates?.allowNightly === false
      ? 'stable'
      : savedChannel === 'stable' || savedChannel === 'nightly'
        ? savedChannel
        : nightly
          ? 'nightly'
          : 'stable'
  const configureChannel = () => {
    const feed = channel === 'nightly' ? 'nightly' : 'latest'
    autoUpdater.channel =
      process.platform === 'win32' && process.arch === 'arm64' ? `${feed}-arm64` : feed
    autoUpdater.allowPrerelease = channel === 'nightly'
    autoUpdater.allowDowngrade = channel !== (nightly ? 'nightly' : 'stable')
  }
  configureChannel()
  autoUpdater.autoDownload = false
  let busy = false
  const record = readLocalSettingsSection('installedRelease')
  let installed: DesktopUpdateState['installed'] =
    record &&
    typeof record === 'object' &&
    'version' in record &&
    record.version === app.getVersion() &&
    typeof record.version === 'string' &&
    'previous' in record &&
    typeof record.previous === 'string' &&
    'notes' in record &&
    typeof record.notes === 'string'
      ? {
          version: record.version,
          previous: record.previous,
          notes: record.notes,
          dismissed: 'dismissed' in record && record.dismissed === true,
        }
      : undefined
  let state: DesktopUpdateState = { status: 'idle', channel, ...(installed ? { installed } : {}) }
  let pending:
    | { version: string; timer?: ReturnType<typeof setTimeout>; work: string[] }
    | undefined
  function cancelIdle() {
    if (!pending) return
    clearTimeout(pending.timer)
    pending = undefined
    publish({ ...state })
  }
  function waitUntilIdle(version: string, work: string[]) {
    if (pending) clearTimeout(pending.timer)
    const request: NonNullable<typeof pending> = { version, work }
    pending = request
    const wake = () => {
      if (pending !== request) return
      if (busy || checking) {
        waitUntilIdle(version, work)
        return
      }
      void check(true, undefined, request).catch(cancelIdle)
    }
    request.timer = setTimeout(wake, 5000)
    request.timer.unref()
    publish({ ...state })
  }
  let downloadedFiles: string[] = []
  const downloadAvailable = () =>
    Promise.all(downloadedFiles.map((file) => access(file, constants.R_OK))).then(
      () => downloadedFiles.length > 0,
      () => false,
    )
  let checking: Promise<boolean> | undefined
  const setAllProgressBars = (value: number) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed?.()) window.setProgressBar(value)
    }
  }
  const publish = (next: DesktopUpdateState) => {
    if (pending && (next.status !== 'downloaded' || next.version !== pending.version)) {
      clearTimeout(pending.timer)
      pending = undefined
    }
    state = { ...next, channel }
    if (installed) state.installed = installed
    if (pending) state.waitingFor = pending.work
    else delete state.waitingFor
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed?.()) continue
      const contents = studioContents(window)
      if (!contents.isDestroyed?.()) contents.send('updates:state', state)
    }
  }
  const notesText = (notes: unknown): string | undefined => {
    const text =
      typeof notes === 'string'
        ? notes
        : Array.isArray(notes)
          ? notes.map((entry) => (typeof entry?.note === 'string' ? entry.note : '')).join('\n\n')
          : ''
    return text.trim() || undefined
  }
  const fetchReleaseNotes = async (version: string) => {
    try {
      const response = await fetchGitHubRelease(
        `https://api.github.com/repos/dovocode/dovo-studio/releases/tags/v${encodeURIComponent(version)}`,
        {
          headers: { Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(10000),
        },
      )
      if (!response.ok) return
      const release: unknown = await response.json()
      const notes =
        release && typeof release === 'object' && 'body' in release
          ? notesText(release.body)
          : undefined
      if (notes && state.version === version && !state.notes) publish({ ...state, notes })
    } catch {
      // The update remains available when GitHub's release notes cannot be fetched.
    }
  }
  const refresh = () => {
    if (managedUpdates?.mode === 'off') return Promise.resolve(false)
    if (!app.isPackaged || (process.platform === 'linux' && !process.env.APPIMAGE))
      return Promise.resolve(false)
    if (state.status === 'downloading' || state.status === 'restarting')
      return Promise.resolve(true)
    if (checking) return checking
    checking = (async () => {
      if (managedUpdates?.feedUrl) {
        autoUpdater.setFeedURL({ provider: 'generic', url: managedUpdates.feedUrl })
        return autoUpdater.checkForUpdates()
      }
      // Resolve the chosen published channel for every check, with or without a GitHub login.
      // Keep tokens out of updater logs and downloads, and avoid GitHub's prerelease selector.
      // Match this platform's update feed so daytime macOS/Linux nightlies without Windows assets
      // never cause Windows clients to fail on a missing nightly.yml.
      const feedPrefix = channel === 'nightly' ? 'nightly' : 'latest'
      const requiredAsset =
        process.platform === 'darwin'
          ? `${feedPrefix}-mac.yml`
          : process.platform === 'linux'
            ? `${feedPrefix}-linux${process.arch === 'arm64' ? '-arm64' : ''}.yml`
            : process.platform === 'win32'
              ? `${feedPrefix}${process.arch === 'arm64' ? '-arm64' : ''}.yml`
              : undefined
      const release = (
        await fetchRuntimeReleases(
          requiredAsset ? { requiredAssets: { [channel]: requiredAsset } } : undefined,
        )
      )[channel]
      if (!release)
        throw new Error(
          `No published ${channel} desktop update was found. Try again later or check the releases page.`,
        )
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: `https://github.com/dovocode/dovo-studio/releases/download/v${release.version}/`,
      })
      return autoUpdater.checkForUpdates()
    })()
      .then((result) => {
        if (result?.isUpdateAvailable) {
          const notes = notesText(result.updateInfo.releaseNotes)
          const downloaded =
            state.status === 'downloaded' && state.version === result.updateInfo.version
          publish({
            status: downloaded ? 'downloaded' : 'available',
            version: result.updateInfo.version,
            ...(downloaded ? { progress: 100 } : {}),
            notes,
          })
          if (!notes && !managedUpdates?.feedUrl) void fetchReleaseNotes(result.updateInfo.version)
          return true
        }
        publish({ status: 'idle' })
        return false
      })
      .catch((error: unknown) => {
        if (state.status !== 'available' && state.status !== 'downloaded')
          publish({ status: 'error' })
        throw error
      })
      .finally(() => {
        checking = undefined
      })
    return checking
  }
  let restoreRuntime: (() => Promise<void>) | undefined
  const recover = async () => {
    const restore = restoreRuntime
    restoreRuntime = undefined
    if (restore) await restore()
  }
  autoUpdater.on('error', (error) => {
    console.error('Desktop update failed:', error.message)
    if (state.status !== 'downloaded') publish({ ...state, status: 'error', error: error.message })
    void recover().catch((cause) =>
      console.error('Could not restore runtime after failed update:', cause),
    )
  })
  const check = async (
    direct = false,
    remote?: {
      action: 'download' | 'restart' | 'install'
      version: string
      resumeInterrupted?: boolean
    },
    idle?: NonNullable<typeof pending>,
  ) => {
    policy.require('updates')
    if (remote?.version.includes('-nightly.')) policy.require('nightlyUpdates')
    if (busy) {
      if (remote) throw new Error('A desktop update is already running')
      return
    }
    if (remote && (!app.isPackaged || (process.platform === 'linux' && !process.env.APPIMAGE)))
      throw new Error('Update this desktop installation on its host')
    if (!app.isPackaged) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Development build',
        message:
          'Update this checkout with git pull --ff-only, then pnpm install --frozen-lockfile and pnpm build.',
        detail:
          'Signed desktop releases can check, download and install updates from the Dovo Studio menu.',
      })
      return
    }
    if (process.platform === 'linux' && !process.env.APPIMAGE) {
      const answer = await dialog.showMessageBox({
        type: 'info',
        message: 'Update your Linux package',
        detail:
          'Install the Debian/RPM package for your architecture over the existing app. Your workspace and pairing data are preserved.',
        buttons: ['Open releases', 'Cancel'],
        cancelId: 1,
      })
      if (answer.response === 0)
        await shell.openExternal(
          channel === 'nightly'
            ? 'https://github.com/dovocode/dovo-studio/releases?q=nightly'
            : 'https://github.com/dovocode/dovo-studio/releases/latest',
        )
      return
    }
    if (pending && !idle) {
      if (remote) throw new Error('Cancel the local idle update before starting another update.')
      cancelIdle()
    }
    busy = true
    let resumeInterrupted = remote?.resumeInterrupted
    let restartPreparation: { address: string; token: string; id: string } | undefined
    try {
      if (
        remote?.action === 'restart' &&
        (state.status !== 'downloaded' || state.version !== remote.version)
      )
        throw new Error('Download this desktop update before restarting')
      if (state.status === 'downloaded' && !(await downloadAvailable()))
        publish({ status: 'available', version: state.version, notes: state.notes })
      if (idle && pending !== idle) return
      if (
        remote?.action !== 'restart' &&
        (!direct || remote?.action === 'download' || state.status !== 'downloaded')
      ) {
        await refresh()
      }
      if (state.status !== 'available' && state.status !== 'downloaded') {
        if (remote) throw new Error('No desktop update is available. Check updates again.')
        await dialog.showMessageBox({
          type: 'info',
          message: `${appName} is up to date.`,
          detail: `Installed version: ${app.getVersion()}`,
        })
        return
      }
      if (remote && state.version !== remote.version)
        throw new Error('The available desktop release changed. Check updates again.')
      if (remote?.action === 'download' && state.status === 'downloaded') return
      if (!direct) {
        const answer = await dialog.showMessageBox({
          type: 'info',
          message: `${appName} ${state.version ?? ''} is available`,
          detail:
            'Download now. You can decide when to restart after the download finishes. Your projects, conversations and paired devices are kept.',
          buttons: [state.status === 'downloaded' ? 'Restart and install' : 'Download', 'Later'],
          cancelId: 1,
          defaultId: 0,
        })
        if (answer.response !== 0) return
      }
      if (state.status !== 'downloaded') {
        publish({ ...state, status: 'downloading', progress: 0, error: undefined })
        setAllProgressBars(0)
        let lastProgress = 0
        const progress = (info: {
          percent: number
          transferred: number
          total: number
          bytesPerSecond: number
        }) => {
          if (info.percent < 100 && Date.now() - lastProgress < 200) return
          lastProgress = Date.now()
          publish({
            ...state,
            status: 'downloading',
            progress: info.percent,
            transferred: info.transferred,
            total: info.total,
            bytesPerSecond: info.bytesPerSecond,
          })
          setAllProgressBars(info.percent / 100)
        }
        autoUpdater.on('download-progress', progress)
        try {
          downloadedFiles = await autoUpdater.downloadUpdate()
          if (!(await downloadAvailable())) {
            publish({ status: 'available', version: state.version, notes: state.notes })
            throw new Error('The downloaded desktop update is missing. Download it again.')
          }
          publish({ ...state, status: 'downloaded', progress: 100 })
        } finally {
          autoUpdater.removeListener('download-progress', progress)
          setAllProgressBars(-1)
        }
        if (remote && remote.action !== 'install') return
        if (!remote) {
          const answer = await dialog.showMessageBox({
            type: 'info',
            message: `${appName} ${state.version ?? ''} is ready`,
            detail:
              process.platform === 'win32'
                ? 'Dovo will close and open the Windows installer with installation progress. Follow the installer to finish and reopen Dovo. Your projects, conversations and paired devices are kept. Choose Later to keep working.'
                : 'The update is downloaded. Restart now to install it, or keep working and restart later.',
            buttons: ['Restart and install', 'Later'],
            cancelId: 1,
            defaultId: 1,
          })
          if (answer.response !== 0) return
        }
      }
      const connection = await startLocalRuntime(directory, { allowIncompatible: true })
      const response = await fetch(
        `${connection.address}/api/snapshot?scope=overview`,
        buildCookieFreeMainFetchInit({
          headers: {
            Authorization: `Bearer ${connection.token}`,
          },
          signal: AbortSignal.timeout(5000),
        }),
      )
      if (!response.ok)
        throw new Error(
          'Could not verify active work. Reconnect the local runtime before installing.',
        )
      const snapshot = decode(snapshotSchema, await response.json())
      const work = activeWork(snapshot)
      if (idle && idle !== pending) return
      if (resumeInterrupted === undefined && work.length) {
        if (idle) {
          waitUntilIdle(idle.version, work)
          return
        }
        if (remote)
          throw new Error('Finish running tasks and automations before restarting this desktop')
        const answer = await dialog.showMessageBox({
          type: 'question',
          message: 'Restart with work in progress?',
          detail:
            'The update is ready. Restarting interrupts local tasks and automations. Dovo saves their progress and resumes supported tasks after restart. You can also keep working and install later.',
          buttons: ['Restart and resume', 'Later', 'Install when idle'],
          cancelId: 1,
          defaultId: 1,
        })
        if (answer.response === 2 && state.version) waitUntilIdle(state.version, work)
        if (answer.response !== 0) return
        resumeInterrupted = true
      }
      restoreRuntime = await prepareQuit(async () => {
        if (idle && (pending !== idle || !(await downloadAvailable()) || pending !== idle))
          throw new Error('Idle update cancelled or installer unavailable.')
        // Hold the runtime restart lease for local and remote installs. The earlier
        // snapshot alone cannot stop another device from starting work during shutdown.
        const prepared = await fetch(
          `${connection.address}/api/runtime/prepare-restart`,
          buildCookieFreeMainFetchInit({
            method: 'POST',
            headers: {
              Authorization: `Bearer ${connection.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ resumeInterrupted }),
            signal: AbortSignal.timeout(5000),
          }),
        )
        if (!prepared.ok) throw new Error('Could not prepare interrupted threads for restart')
        const result: unknown = await prepared.json()
        if (
          !result ||
          typeof result !== 'object' ||
          !('id' in result) ||
          typeof result.id !== 'string'
        )
          throw new Error('Invalid restart preparation')
        restartPreparation = { ...connection, id: result.id }
        if (idle && pending !== idle) throw new Error('Idle update cancelled.')
        cancelIdle()
      })
      publish({ ...state, status: 'restarting' })
      if (state.version && state.version !== app.getVersion()) {
        try {
          writeLocalSettingsSection('installedRelease', () => ({
            previous: app.getVersion(),
            version: state.version,
            notes: state.notes ?? '',
            dismissed: false,
          }))
        } catch (error) {
          console.warn('Could not save update notes', error)
        }
      }
      // Show local Windows installation progress. Remote updates must finish unattended
      // so paired devices can reconnect without someone clicking Finish on this computer.
      autoUpdater.quitAndInstall(process.platform === 'win32' && remote !== undefined, true)
    } catch (error) {
      cancelIdle()
      let message = error instanceof Error ? error.message : String(error)
      try {
        await recover()
      } catch (cause) {
        message += ` Runtime recovery failed: ${cause instanceof Error ? cause.message : String(cause)}`
      }
      try {
        if (restartPreparation) {
          const cancelled = await fetch(
            `${restartPreparation.address}/api/runtime/cancel-restart`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${restartPreparation.token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ id: restartPreparation.id }),
              signal: AbortSignal.timeout(5000),
            },
          )
          if (!cancelled.ok) throw new Error('Could not cancel restart preparation')
        }
      } catch (cause) {
        message += ` Restart cancellation failed: ${cause instanceof Error ? cause.message : String(cause)}`
      }
      publish({
        ...state,
        status:
          state.progress === 100
            ? 'downloaded'
            : state.status === 'available'
              ? 'available'
              : 'error',
        error: message,
      })
      if (remote) throw new Error(message)
      await dialog.showMessageBox({
        type: 'error',
        message: `Could not update ${appName}`,
        detail: message,
      })
    } finally {
      busy = false
    }
  }
  const updateItem: MenuItemConstructorOptions = {
    label:
      managedUpdates?.mode === 'off'
        ? `Updates managed by ${policy.document!.organization}`
        : 'Check for Updates…',
    enabled: managedUpdates?.mode !== 'off',
    click: () => {
      void check()
    },
  }
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: appName,
            submenu: [
              {
                role: 'about' as const,
              },
              updateItem,
              {
                type: 'separator' as const,
              },
              {
                role: 'services' as const,
              },
              {
                role: 'hide' as const,
              },
              {
                role: 'hideOthers' as const,
              },
              {
                type: 'separator' as const,
              },
              {
                role: 'quit' as const,
              },
            ],
          },
        ]
      : []),
    {
      role: 'fileMenu',
    },
    {
      role: 'editMenu',
    },
    {
      role: 'viewMenu',
    },
    {
      role: 'windowMenu',
    },
    {
      role: 'help',
      submenu: [updateItem],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  return {
    check,
    setChannel: async (next: unknown) => {
      policy.require('updates')
      if (next === 'nightly') policy.require('nightlyUpdates')
      if (next !== 'stable' && next !== 'nightly') throw new Error('Invalid update channel')
      if (next === channel) return
      if (busy || checking || ['downloading', 'downloaded', 'restarting'].includes(state.status))
        throw new Error('Finish the current update before switching channels')
      writeLocalSettingsSection('updates', () => next)
      channel = next
      configureChannel()
      publish({ status: 'idle' })
      await refresh()
    },
    cancelIdle,
    dismissNotes: () => {
      if (!installed) return
      const next = { ...installed, dismissed: true }
      writeLocalSettingsSection('installedRelease', (previous) =>
        previous &&
        typeof previous === 'object' &&
        'version' in previous &&
        previous.version === next.version
          ? next
          : previous,
      )
      installed = next
      publish({ ...state })
    },
    state: () => state,
    refresh,
    install: () => check(true),
    remote: (
      action: 'download' | 'restart' | 'install',
      version: string,
      resumeInterrupted?: boolean,
    ) => check(true, { action, version, resumeInterrupted }),
    installedVersion: app.getVersion(),
    supported:
      managedUpdates?.mode !== 'off' &&
      app.isPackaged &&
      (process.platform !== 'linux' || !!process.env.APPIMAGE),
  }
}
