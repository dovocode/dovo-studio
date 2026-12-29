import * as ExpoLinking from 'expo-linking'

type LaunchUrlSource = Pick<
  typeof ExpoLinking,
  'getLinkingURL' | 'getInitialURL' | 'clearInitialURL'
>

/**
 * The link that started the app stays readable for the life of the process. A reader that mounts
 * again, for example after the app was in the background, would follow it a second time.
 */
export function createLaunchUrlReader(source: LaunchUrlSource) {
  let launch: Promise<string | null> | undefined
  const served = new Set<string>()
  const read = async () => {
    const url = source.getLinkingURL() ?? (await source.getInitialURL().catch(() => null))
    // The process can also outlive a JavaScript reload, so clear the system's copy too.
    source.clearInitialURL()
    return url
  }
  /** Gives each reader the launch link once. Later links arrive through the `url` event. */
  return (reader: string, handle: (url: string) => void) => {
    let mounted = true
    void (launch ??= read()).then((url) => {
      if (!mounted || served.has(reader)) return
      served.add(reader)
      if (url) handle(url)
    })
    return () => {
      mounted = false
    }
  }
}

export const followLaunchUrl = createLaunchUrlReader(ExpoLinking)
