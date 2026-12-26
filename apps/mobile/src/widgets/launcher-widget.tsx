import { HStack, Link, Text, VStack } from '@expo/ui/swift-ui'
import {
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
    }
    const family = environment.widgetFamily
    const modifiers = [
      widgetURL('dovo://quick-ai'),
      foregroundStyle(palette.text),
      containerBackground(palette.background, 'widget'),
    ]
    const status = props.total > 0 ? `${props.online}/${props.total} online` : 'Tap to ask'

    if (family === 'accessoryCircular') {
      return (
        <VStack alignment="center" spacing={1} modifiers={modifiers}>
          <Text modifiers={[font({ weight: 'bold', size: 12 })]}>Dovo</Text>
          <Text modifiers={[font({ weight: 'semibold', size: 11 })]}>AI</Text>
        </VStack>
      )
    }

    if (family === 'accessoryRectangular') {
      return (
        <VStack alignment="leading" spacing={2} modifiers={modifiers}>
          <Text modifiers={[font({ weight: 'bold', size: 13 }), lineLimit(1)]}>Dovo Quick AI</Text>
          <Text modifiers={[font({ size: 11 }), lineLimit(1), foregroundStyle(palette.muted)]}>
            {status}
          </Text>
        </VStack>
      )
    }

    if (family === 'systemSmall') {
      return (
        <VStack alignment="leading" spacing={6} modifiers={modifiers}>
          <Text modifiers={[font({ weight: 'bold', size: 15 })]}>Dovo</Text>
          <Text modifiers={[font({ weight: 'semibold', size: 14 })]}>Quick AI</Text>
          <Text modifiers={[font({ size: 11 }), lineLimit(1), foregroundStyle(palette.muted)]}>
            {status}
          </Text>
        </VStack>
      )
    }

    return (
      <VStack alignment="leading" spacing={10} modifiers={modifiers}>
        <HStack spacing={6}>
          <Text modifiers={[font({ weight: 'bold', size: 15 })]}>Dovo</Text>
          <Text modifiers={[font({ size: 11 }), foregroundStyle(palette.muted)]}>{status}</Text>
        </HStack>
        <HStack spacing={14}>
          <Link destination="dovo://quick-ai">
            <VStack alignment="leading" spacing={2}>
              <Text
                modifiers={[
                  font({ weight: 'semibold', size: 13 }),
                  foregroundStyle(palette.accent),
                ]}
              >
                Quick AI
              </Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle(palette.muted)]}>
                Ask & review
              </Text>
            </VStack>
          </Link>
          <Link destination="dovo://search">
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ weight: 'semibold', size: 13 })]}>Search</Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle(palette.muted)]}>
                Threads & more
              </Text>
            </VStack>
          </Link>
          <Link destination="dovo://launch">
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ weight: 'semibold', size: 13 })]}>Start a task</Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle(palette.muted)]}>
                New thread
              </Text>
            </VStack>
          </Link>
        </HStack>
      </VStack>
    )
  },
  { online: 0, total: 0 },
)
