import { HStack, Link, Text, VStack } from '@expo/ui/swift-ui'
import { font, foregroundStyle, lineLimit, widgetURL } from '@expo/ui/swift-ui/modifiers'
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
    const family = environment.widgetFamily
    const status = props.total > 0 ? `${props.online}/${props.total} online` : 'Tap to ask'

    if (family === 'accessoryCircular') {
      return (
        <VStack
          alignment="center"
          spacing={1}
          modifiers={[widgetURL('dovo://quick-ai'), foregroundStyle('#f5f5f5')]}
        >
          <Text modifiers={[font({ weight: 'bold', size: 12 })]}>Dovo</Text>
          <Text modifiers={[font({ weight: 'semibold', size: 11 })]}>AI</Text>
        </VStack>
      )
    }

    if (family === 'accessoryRectangular') {
      return (
        <VStack
          alignment="leading"
          spacing={2}
          modifiers={[widgetURL('dovo://quick-ai'), foregroundStyle('#f5f5f5')]}
        >
          <Text modifiers={[font({ weight: 'bold', size: 13 }), lineLimit(1)]}>Dovo Quick AI</Text>
          <Text modifiers={[font({ size: 11 }), lineLimit(1), foregroundStyle('#a3a3a3')]}>
            {status}
          </Text>
        </VStack>
      )
    }

    if (family === 'systemSmall') {
      return (
        <VStack
          alignment="leading"
          spacing={6}
          modifiers={[widgetURL('dovo://quick-ai'), foregroundStyle('#f5f5f5')]}
        >
          <Text modifiers={[font({ weight: 'bold', size: 15 })]}>Dovo</Text>
          <Text modifiers={[font({ weight: 'semibold', size: 14 })]}>Quick AI</Text>
          <Text modifiers={[font({ size: 11 }), lineLimit(1), foregroundStyle('#a3a3a3')]}>
            {status}
          </Text>
        </VStack>
      )
    }

    return (
      <VStack
        alignment="leading"
        spacing={10}
        modifiers={[widgetURL('dovo://quick-ai'), foregroundStyle('#f5f5f5')]}
      >
        <HStack spacing={6}>
          <Text modifiers={[font({ weight: 'bold', size: 15 })]}>Dovo</Text>
          <Text modifiers={[font({ size: 11 }), foregroundStyle('#a3a3a3')]}>{status}</Text>
        </HStack>
        <HStack spacing={14}>
          <Link destination="dovo://quick-ai">
            <VStack alignment="leading" spacing={2}>
              <Text
                modifiers={[font({ weight: 'semibold', size: 13 }), foregroundStyle('#93c5fd')]}
              >
                Quick AI
              </Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle('#a3a3a3')]}>Ask & review</Text>
            </VStack>
          </Link>
          <Link destination="dovo://search">
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ weight: 'semibold', size: 13 })]}>Search</Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle('#a3a3a3')]}>
                Threads & more
              </Text>
            </VStack>
          </Link>
          <Link destination="dovo://launch">
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ weight: 'semibold', size: 13 })]}>Start a task</Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle('#a3a3a3')]}>New thread</Text>
            </VStack>
          </Link>
        </HStack>
      </VStack>
    )
  },
  { online: 0, total: 0 },
)
