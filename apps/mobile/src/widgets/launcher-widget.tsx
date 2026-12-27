import {
  AccessoryWidgetBackground,
  HStack,
  Image,
  Label,
  Link,
  Spacer,
  Text,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui'
import {
  background,
  cornerRadius,
  frame,
  padding,
  containerBackground,
  font,
  foregroundStyle,
  lineLimit,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers'
import { createWidget, type WidgetEnvironment } from 'expo-widgets'

export type LauncherWidgetProps = {
  online: number
  total: number
  updatedLabel?: string
}

export default createWidget<LauncherWidgetProps>(
  'DovoLauncher',
  (props: LauncherWidgetProps, environment: WidgetEnvironment) => {
    'widget'
    // Babel ships this function to the widget as source text, so imports are not available here.
    // `design-tokens-guard.test.ts` keeps these values equal to the Dovo dark theme.
    const palette = {
      background: '#131518',
      text: '#e7eaec',
      muted: '#b5b8bc',
      accent: '#76bee9',
      surface: '#1a1c20',
      selection: '#152c39',
      success: '#71d29d',
    }
    const family = environment.widgetFamily
    const plain =
      environment.isLuminanceReduced ||
      environment.widgetRenderingMode === 'accented' ||
      environment.widgetRenderingMode === 'vibrant'
    const card = (color: string, radius = 12) =>
      plain ? [] : [background(color), cornerRadius(radius)]
    const caption = [font({ size: 11 }), foregroundStyle(palette.muted), lineLimit(1)]
    const brand = <Text modifiers={[font({ weight: 'bold', size: 15 })]}>Dovo</Text>
    const modifiers = [
      widgetURL('dovo://quick-ai'),
      foregroundStyle(palette.text),
      containerBackground(plain ? 'transparent' : palette.background, 'widget'),
    ]
    const status = props.total > 0 ? `${props.online}/${props.total} online` : 'Tap to ask'
    if (family === 'accessoryCircular')
      return (
        <ZStack modifiers={modifiers}>
          <AccessoryWidgetBackground />
          <VStack spacing={2}>
            <Image
              systemName="sparkles"
              modifiers={[font({ size: 18 }), foregroundStyle(palette.accent)]}
            />
            <Text modifiers={[font({ size: 11, weight: 'bold' })]}>Dovo</Text>
          </VStack>
        </ZStack>
      )
    if (family === 'accessoryRectangular')
      return (
        <VStack alignment="leading" spacing={3} modifiers={modifiers}>
          <Label
            title="Dovo Quick AI"
            systemImage="sparkles"
            modifiers={[font({ size: 13, weight: 'bold' }), lineLimit(1)]}
          />
          <Text modifiers={caption}>{status}</Text>
        </VStack>
      )
    const small = family === 'systemSmall'
    const header = (
      <HStack spacing={4}>
        {brand}
        <Spacer />
        <HStack
          spacing={4}
          modifiers={
            small ? [] : [padding({ horizontal: 8, vertical: 4 }), ...card(palette.surface)]
          }
        >
          <Image
            systemName="circle.fill"
            modifiers={[
              font({ size: 7 }),
              foregroundStyle(props.online ? palette.success : palette.muted),
            ]}
          />
          <Text modifiers={caption}>
            {small && props.total ? `${props.online}/${props.total}` : status}
          </Text>
        </HStack>
      </HStack>
    )
    if (small)
      return (
        <VStack alignment="leading" spacing={9} modifiers={modifiers}>
          {header}
          <VStack
            alignment="leading"
            spacing={4}
            modifiers={[
              frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'leading' }),
              padding({ all: 10 }),
              ...card(palette.surface),
            ]}
          >
            <Image
              systemName="sparkles"
              modifiers={[font({ size: 23 }), foregroundStyle(palette.accent)]}
            />
            <Text modifiers={[font({ size: 17, weight: 'bold' })]}>Quick AI</Text>
            <Text modifiers={caption}>Ask &amp; review</Text>
          </VStack>
        </VStack>
      )
    const tiles = [
      { title: 'Quick AI', icon: 'sparkles', url: 'dovo://quick-ai' },
      { title: 'Search', icon: 'magnifyingglass', url: 'dovo://search' },
      { title: 'Start a task', icon: 'square.and.pencil', url: 'dovo://launch' },
    ] as const
    return (
      <VStack alignment="leading" spacing={10} modifiers={modifiers}>
        {header}
        <HStack spacing={7}>
          {tiles.map((tile) => {
            const primary = tile.icon === 'sparkles'
            return (
              <Link key={tile.url} destination={tile.url}>
                <VStack
                  spacing={7}
                  modifiers={[
                    frame({ maxWidth: Infinity }),
                    padding({ vertical: 14 }),
                    foregroundStyle(primary ? palette.accent : palette.text),
                    ...card(primary ? palette.selection : palette.surface),
                  ]}
                >
                  <Image systemName={tile.icon} modifiers={[font({ size: 19 })]} />
                  <Text modifiers={[font({ size: 12, weight: 'semibold' }), lineLimit(1)]}>
                    {tile.title}
                  </Text>
                </VStack>
              </Link>
            )
          })}
        </HStack>
      </VStack>
    )
  },
  { online: 0, total: 0 },
)
