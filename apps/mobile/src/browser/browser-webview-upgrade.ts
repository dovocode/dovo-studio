import { Linking } from 'react-native'
import { DovoWebKitBrowser, type BrowserId } from '../../modules/dovo-webkit-browser'
import {
  ANDROID_WEBVIEW_MARKET_URL,
  ANDROID_WEBVIEW_PLAY_STORE_URL,
} from './browser-profiles-support'

/** Open Android System WebView on Google Play (falls back to web URL if Play Store URI is unavailable). */
export async function openAndroidWebViewUpgrade(): Promise<void> {
  try {
    const canOpenMarket = await Linking.canOpenURL(ANDROID_WEBVIEW_MARKET_URL)
    if (canOpenMarket) {
      await Linking.openURL(ANDROID_WEBVIEW_MARKET_URL)
      return
    }
  } catch {
    // Fall back to HTTPS Play Store listing below.
  }
  await Linking.openURL(ANDROID_WEBVIEW_PLAY_STORE_URL)
}

/** Capture a scaled JPEG thumbnail data URL from the native browser engine when supported. */
export async function captureNativeBrowserThumbnail(
  tabId: BrowserId,
  options?: { maxWidth?: number; quality?: number },
): Promise<string | null> {
  if (!DovoWebKitBrowser?.captureThumbnail) return null
  try {
    return await DovoWebKitBrowser.captureThumbnail(
      tabId,
      options?.maxWidth ?? 480,
      options?.quality ?? 75,
    )
  } catch {
    return null
  }
}
