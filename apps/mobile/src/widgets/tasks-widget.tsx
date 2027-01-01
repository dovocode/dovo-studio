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
    // Babel ships this function to the widget as source text, so imports are not available here.
    // `design-tokens-guard.test.ts` keeps these values equal to the Dovo dark theme.
    const palette = {
      background: '#131518',
      text: '#e7eaec',
      muted: '#b5b8bc',
      accent: '#76bee9',
      surface: '#1a1c20',
      elevated: '#1e2124',
      warning: '#e2b254',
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
    const top = props.items[0]
    const rootModifiers = [
      widgetURL(top?.url ?? 'dovo://launch'),
      foregroundStyle(palette.text),
      containerBackground(plain ? 'transparent' : palette.background, 'widget'),
    ]
    const waiting = props.waiting > 0
    const working = props.running > 0
    const count = waiting ? props.waiting : props.running
    const label = waiting ? 'need you' : working ? 'working' : 'clear'
    const summary = count ? `${count} ${label}` : 'All clear'
    const symbol = waiting
      ? 'hand.raised.fill'
      : working
        ? 'terminal.fill'
        : 'checkmark.circle.fill'
    const color = waiting ? palette.warning : working ? palette.accent : palette.success
    const metadata = (item: Item) => [item.project, item.computer].filter(Boolean).join(' · ')
    if (family === 'accessoryCircular') {
      return (
        <ZStack modifiers={rootModifiers}>
          <AccessoryWidgetBackground />
          <VStack spacing={0}>
            <Image systemName={symbol} modifiers={[font({ size: 11 }), foregroundStyle(color)]} />
            <Text modifiers={[font({ weight: 'bold', size: 17 })]}>{String(count)}</Text>
            <Text modifiers={[font({ size: 9 })]}>{label}</Text>
          </VStack>
        </ZStack>
      )
    }
    if (family === 'accessoryInline')
      return <Label systemImage={symbol} title={`Dovo · ${summary}`} modifiers={rootModifiers} />
    if (family === 'accessoryRectangular') {
      return (
        <VStack alignment="leading" spacing={2} modifiers={rootModifiers}>
          <Label
            systemImage={symbol}
            title={summary}
            modifiers={[font({ weight: 'bold', size: 12 }), foregroundStyle(color)]}
          />
          <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>{top?.title ?? 'New thread'}</Text>
          {top && !!metadata(top) && <Text modifiers={caption}>{metadata(top)}</Text>}
        </VStack>
      )
    }
    const small = family === 'systemSmall'
    const large = family === 'systemLarge'
    const rows = props.items.slice(0, small ? 1 : large ? 5 : 2)
    const rowStyle = [
      frame({ maxWidth: Infinity, alignment: 'leading' }),
      padding({ horizontal: 8, vertical: small || large ? 7 : 2 }),
      ...card(palette.surface),
    ]
    const threads = rows.length ? (
      rows.map((item) => {
        const needsInput = item.status === 'Needs input'
        return (
          <Link key={item.url} destination={item.url}>
            <HStack spacing={7} modifiers={rowStyle}>
              {!small && (
                <Image
                  systemName={needsInput ? 'hand.raised.fill' : 'terminal.fill'}
                  modifiers={[
                    font({ size: 13 }),
                    foregroundStyle(needsInput ? palette.warning : palette.accent),
                  ]}
                />
              )}
              <VStack alignment="leading" spacing={1}>
                <Text
                  modifiers={[font({ size: 13, weight: 'semibold' }), lineLimit(small ? 2 : 1)]}
                >
                  {item.title}
                </Text>
                {!!metadata(item) && <Text modifiers={caption}>{metadata(item)}</Text>}
              </VStack>
            </HStack>
          </Link>
        )
      })
    ) : (
      <Link destination="dovo://launch">
        <Label
          title="New thread"
          systemImage="square.and.pencil"
          modifiers={[
            font({ size: 13, weight: 'semibold' }),
            foregroundStyle(palette.accent),
            ...rowStyle,
          ]}
        />
      </Link>
    )
    if (small)
      return (
        <VStack alignment="leading" spacing={6} modifiers={rootModifiers}>
          <HStack>
            {brand}
            <Spacer />
            <Image systemName={symbol} modifiers={[foregroundStyle(color)]} />
          </HStack>
          <Text
            modifiers={[font({ size: 18, weight: 'bold' }), foregroundStyle(color), lineLimit(1)]}
          >
            {summary}
          </Text>
          <Spacer />
          {threads}
        </VStack>
      )
    const pill = [
      font({ size: 11, weight: 'semibold' }),
      lineLimit(1),
      padding({ horizontal: 6, vertical: 2 }),
      ...card(palette.surface),
    ]
    const action = [
      font({ size: 12, weight: 'semibold' }),
      lineLimit(1),
      frame({ maxWidth: Infinity }),
      padding({ vertical: 5 }),
    ]
    return (
      <VStack alignment="leading" spacing={large ? 8 : 4} modifiers={rootModifiers}>
        <HStack spacing={5}>
          {brand}
          <Text
            modifiers={[...pill, foregroundStyle(working ? palette.accent : palette.muted)]}
          >{`${props.running} working`}</Text>
          <Text
            modifiers={[...pill, foregroundStyle(waiting ? palette.warning : palette.muted)]}
          >{`${props.waiting} waiting`}</Text>
          <Spacer />
          {!!props.updatedLabel && <Text modifiers={caption}>{props.updatedLabel}</Text>}
        </HStack>
        {threads}
        {(large || rows.length < 2) && <Spacer />}
        <HStack spacing={8}>
          <Link destination="dovo://quick-ai">
            <Label
              title="Quick AI"
              systemImage="sparkles"
              modifiers={[
                ...action,
                foregroundStyle(palette.accent),
                ...card(palette.selection, 16),
              ]}
            />
          </Link>
          <Link destination="dovo://launch?dictate=1">
            <Label
              title="Dictate"
              systemImage="mic.fill"
              modifiers={[...action, ...card(palette.elevated, 16)]}
            />
          </Link>
          <Link destination="dovo://search">
            <Label
              title="Search"
              systemImage="magnifyingglass"
              modifiers={[...action, ...card(palette.elevated, 16)]}
            />
          </Link>
        </HStack>
      </VStack>
    )
  },
  { running: 0, waiting: 0, items: [] },
)
