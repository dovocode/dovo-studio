export type RemoteBrowserTargetRequest = {
  runtimeId: string
  browserId: string
  title?: string
}

let opener: ((target: RemoteBrowserTargetRequest) => void) | undefined

export function registerRemoteBrowserTargetOpener(
  fn: ((target: RemoteBrowserTargetRequest) => void) | undefined,
) {
  opener = fn
  return () => {
    if (opener === fn) opener = undefined
  }
}

export function openRemoteBrowserTarget(target: RemoteBrowserTargetRequest) {
  if (!opener) throw new Error('Browser workspace is unavailable.')
  opener(target)
}
