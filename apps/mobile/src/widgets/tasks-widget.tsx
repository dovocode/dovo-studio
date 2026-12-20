import { HStack, Link, Text, VStack } from '@expo/ui/swift-ui'
import {
  containerBackground,
  font,
  foregroundStyle,
  lineLimit,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers'
import { createWidget, type WidgetEnvironment } from 'expo-widgets'

type Item = {
  title: string
  status: string
  url: string
  project?: string
  computer?: string
}
type Props = { running: number; waiting: number; updatedLabel?: string; items: Item[] }
export default createWidget<Props>(
  'DovoTasks',
  (props: Props, environment: WidgetEnvironment) => {
    'widget'
    const family = environment.widgetFamily
    // Lock Screen accessory widgets showing waiting count (#47).
    if (family === 'accessoryCircular') {
      return (
        <VStack
          alignment="center"
          spacing={1}
          modifiers={[widgetURL('dovo://agents'), foregroundStyle('#f5f5f5')]}
        >
          <Text modifiers={[font({ weight: 'bold', size: 18 })]}>
            {props.waiting > 0 ? String(props.waiting) : String(props.running)}
          </Text>
          <Text modifiers={[font({ size: 9 })]}>{props.waiting > 0 ? 'need you' : 'working'}</Text>
        </VStack>
      )
    }
    if (family === 'accessoryInline') {
      return (
        <Text modifiers={[widgetURL('dovo://agents')]}>
          {props.waiting > 0
            ? `Dovo · ${props.waiting} need you`
            : props.running > 0
              ? `Dovo · ${props.running} working`
              : 'Dovo · All clear'}
        </Text>
      )
    }
    if (family === 'accessoryRectangular') {
      const top = props.items[0]
      return (
        <VStack
          alignment="leading"
          spacing={2}
          modifiers={[widgetURL(top?.url ?? 'dovo://agents'), foregroundStyle('#f5f5f5')]}
        >
          <Text modifiers={[font({ weight: 'bold', size: 12 })]}>
            {props.waiting > 0 ? `${props.waiting} need you` : `${props.running} working`}
          </Text>
          <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>
            {top ? top.title : 'Open Dovo Studio'}
          </Text>
          {top && (top.project || top.computer) && (
            <Text modifiers={[font({ size: 10 }), lineLimit(1)]}>
              {[top.project, top.computer].filter(Boolean).join(' · ')}
            </Text>
          )}
        </VStack>
      )
    }
    const small = family === 'systemSmall'
    const rows = props.items.slice(0, small ? 1 : family === 'systemLarge' ? 5 : 2)
    return (
      <VStack
        alignment="leading"
        spacing={7}
        modifiers={[
          widgetURL(rows[0]?.url ?? 'dovo://launch'),
          foregroundStyle('#f5f5f5'),
          containerBackground('#171717', 'widget'),
        ]}
      >
        <HStack spacing={6}>
          <Text modifiers={[font({ weight: 'bold', size: 15 })]}>Dovo</Text>
          {!!props.updatedLabel && (
            <Text modifiers={[font({ size: 10 }), foregroundStyle('#a3a3a3')]}>
              {props.updatedLabel}
            </Text>
          )}
        </HStack>
        <HStack spacing={9}>
          <Text modifiers={[font({ size: 12 })]}>{props.running} working</Text>
          <Text modifiers={[font({ size: 12 })]}>{props.waiting} waiting</Text>
          {!small && (
            <Link destination="dovo://quick-ai">
              <Text
                modifiers={[font({ weight: 'semibold', size: 12 }), foregroundStyle('#93c5fd')]}
              >
                Quick AI
              </Text>
            </Link>
          )}
          {!small && (
            <Link destination="dovo://search">
              <Text
                modifiers={[font({ weight: 'semibold', size: 12 }), foregroundStyle('#d4d4d8')]}
              >
                Search
              </Text>
            </Link>
          )}
        </HStack>
        {rows.map((item) => (
          <Link key={item.url} destination={item.url}>
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ weight: 'semibold', size: 13 }), lineLimit(1)]}>
                {item.title}
              </Text>
              <Text modifiers={[font({ size: 11 }), foregroundStyle('#a3a3a3'), lineLimit(1)]}>
                {[item.status, item.project, item.computer].filter(Boolean).join(' · ')}
              </Text>
            </VStack>
          </Link>
        ))}
        {!rows.length && (
          <Link destination="dovo://launch">
            <Text modifiers={[font({ size: 12 }), foregroundStyle('#a3a3a3')]}>
              Open Dovo · New thread
            </Text>
          </Link>
        )}
      </VStack>
    )
  },
  { running: 0, waiting: 0, items: [] },
)
