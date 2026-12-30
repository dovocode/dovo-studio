import { router } from 'expo-router'

export function openSovereignApp(appId: string, runtimeId?: string) {
  router.navigate(
    {
      pathname: '/sovereign-app',
      params: runtimeId ? { appId, runtimeId } : { appId },
    },
    { withAnchor: true },
  )
}
