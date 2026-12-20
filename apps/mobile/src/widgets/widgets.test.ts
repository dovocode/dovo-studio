import { expect, it, vi } from 'vite-plus/test'
import appConfig from '../../app.json' with { type: 'json' }

type MockModifier = { $type: string; color?: string; container?: string; url?: string }
type RegisteredWidget = {
  name: string
  render: (
    props: unknown,
    env: { widgetFamily: string },
  ) => { props?: { modifiers?: MockModifier[] } }
  initialProps: unknown
}

const registered = vi.hoisted(() => new Map<string, RegisteredWidget>())

vi.mock('expo-widgets', () => ({
  createWidget: (name: string, render: RegisteredWidget['render'], initialProps: unknown) => {
    registered.set(name, { name, render, initialProps })
    return { name }
  },
}))

vi.mock('@expo/ui/swift-ui', () => ({
  HStack: 'HStack',
  Link: 'Link',
  Text: 'Text',
  VStack: 'VStack',
}))

vi.mock('@expo/ui/swift-ui/modifiers', () => ({
  containerBackground: (color: string, container: string) => ({
    $type: 'containerBackground',
    color,
    container,
  }),
  font: () => ({ $type: 'font' }),
  foregroundStyle: () => ({ $type: 'foregroundStyle' }),
  lineLimit: () => ({ $type: 'lineLimit' }),
  widgetURL: (url: string) => ({ $type: 'widgetURL', url }),
}))

import './tasks-widget'
import './launcher-widget'

type ExpoWidgetsPluginOptions = {
  widgets: Array<{ name: string; ios: { supportedFamilies: string[] } }>
}

it('declares WidgetKit containerBackground and valid widgetURL for every configured family', () => {
  const pluginEntry = appConfig.expo.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === 'expo-widgets',
  )
  expect(pluginEntry).toBeDefined()
  const pluginOptions = (Array.isArray(pluginEntry) ? pluginEntry[1] : undefined) as
    | ExpoWidgetsPluginOptions
    | undefined
  expect(pluginOptions?.widgets.length).toBeGreaterThan(0)

  const threadUrl = 'dovo://thread/computer/123'
  const examples: Record<string, unknown> = {
    DovoTasks: {
      running: 1,
      waiting: 2,
      items: [{ url: threadUrl, title: 'Build', status: 'Working' }],
    },
    DovoLauncher: { online: 1, total: 2 },
  }

  for (const { name, ios } of pluginOptions!.widgets) {
    const widget = registered.get(name)
    expect(widget, `missing widget registration for ${name}`).toBeDefined()
    for (const widgetFamily of ios.supportedFamilies) {
      for (const props of [examples[name], widget!.initialProps]) {
        const element = widget!.render(props, { widgetFamily })
        const modifiers = element?.props?.modifiers ?? []
        const background = modifiers.find((m) => m.$type === 'containerBackground')
        expect(background?.container, `${name} ${widgetFamily} containerBackground`).toBe('widget')

        const url = modifiers.find((m) => m.$type === 'widgetURL')?.url
        const expectedUrl =
          name === 'DovoLauncher'
            ? 'dovo://quick-ai'
            : ((props as { items?: Array<{ url?: string }> }).items?.[0]?.url ?? 'dovo://launch')
        expect(url, `${name} ${widgetFamily} widgetURL`).toBe(expectedUrl)
      }
    }
  }
})
