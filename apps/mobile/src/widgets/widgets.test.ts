import { expect, it, vi } from 'vite-plus/test'
import appConfig from '../../app.json' with { type: 'json' }

type MockModifier = { $type: string; color?: string; container?: string; url?: string }
type RegisteredWidget = {
  name: string
  render: (
    props: unknown,
    env: { widgetFamily: string; widgetRenderingMode?: string; isLuminanceReduced?: boolean },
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
  AccessoryWidgetBackground: 'AccessoryWidgetBackground',
  ZStack: 'ZStack',
  Image: 'Image',
  Label: 'Label',
  Spacer: 'Spacer',
  Link: 'Link',
  Text: 'Text',
  VStack: 'VStack',
}))

vi.mock('@expo/ui/swift-ui/modifiers', () => ({
  background: (color: string) => ({ $type: 'background', color }),
  cornerRadius: vi.fn<() => void>(),
  frame: vi.fn<() => void>(),
  padding: vi.fn<() => void>(),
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

it.each([
  ['DovoTasks', 'accessoryCircular', 'AccessoryWidgetBackground', 'need you'],
  ['DovoTasks', 'accessoryInline', 'hand.raised.fill', 'Dovo · 2 need you'],
  ['DovoTasks', 'accessoryRectangular', '2 need you', 'Studio · Mac'],
  ['DovoTasks', 'systemSmall', '2 need you', 'Build'],
  ['DovoTasks', 'systemMedium', 'dovo://quick-ai', 'dovo://search'],
  ['DovoTasks', 'systemLarge', 'hand.raised.fill', 'Studio · Mac'],
  ['DovoLauncher', 'accessoryCircular', 'AccessoryWidgetBackground', 'sparkles'],
  ['DovoLauncher', 'accessoryRectangular', 'Dovo Quick AI', '1/2 online'],
  ['DovoLauncher', 'systemSmall', 'Quick AI', 'Ask & review'],
  ['DovoLauncher', 'systemMedium', 'dovo://search', 'dovo://launch'],
] as const)('renders %s %s in full color and system modes', (name, widgetFamily, first, second) => {
  const props =
    name === 'DovoLauncher'
      ? { online: 1, total: 2 }
      : {
          running: 1,
          waiting: 2,
          items: [
            {
              title: 'Build',
              status: 'Needs input',
              project: 'Studio',
              computer: 'Mac',
              url: 'dovo://thread/mac/1',
            },
          ],
        }
  const widget = registered.get(name)!
  const render = (env = {}) => JSON.stringify(widget.render(props, { widgetFamily, ...env }))
  const full = render()
  expect(full).toContain(first)
  expect(full).toContain(second)
  expect(full.includes('"$type":"background"')).toBe(widgetFamily.startsWith('system'))
  for (const env of [
    { widgetRenderingMode: 'vibrant' },
    { widgetRenderingMode: 'accented' },
    { isLuminanceReduced: true },
  ]) {
    const plain = render(env)
    expect(plain).toContain(first)
    expect(plain).not.toContain('"$type":"background"')
    expect(plain).toContain('"color":"transparent"')
  }
})

it('distinguishes working threads from the idle launch shortcut', () => {
  const widget = registered.get('DovoTasks')!
  const env = { widgetFamily: 'systemSmall' }
  expect(JSON.stringify(widget.render({ running: 3, waiting: 0, items: [] }, env))).toContain(
    '3 working',
  )
  const idle = JSON.stringify(widget.render(widget.initialProps, env))
  expect(idle).toContain('All clear')
  expect(idle).toContain('New thread')
  const medium = JSON.stringify(
    widget.render(widget.initialProps, { widgetFamily: 'systemMedium' }),
  )
  expect(medium).toContain('dovo://launch?dictate=1')
  expect(medium).toContain('Dictate')
})
