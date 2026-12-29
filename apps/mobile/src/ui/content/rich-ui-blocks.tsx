import { useMemo, useState } from 'react'
import * as ReactNative from 'react-native'
import { View, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native'
import { SvgXml } from 'react-native-svg'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { RichCardItem, RichCardList, SafeSvgDiagram } from '@dovo/protocol'
import { Icon } from '../controls/icon'
import { openAppLink } from './open-link'
import { androidSafeMarkers } from './mermaid-blocks'
import { MdxDivider, MdxPanel, MdxPressable, mdxHairline, useMdxType } from './mdx-primitives'
import { Text } from './text'
import { useTheme } from '../theme'

export function MobileSvgDiagram({ diagram, source }: { diagram: SafeSvgDiagram; source: string }) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const [showSource, setShowSource] = useState(false)
  const [svgWidth, setSvgWidth] = useState(320)
  const svg = useMemo(
    () => (ReactNative.Platform.OS === 'android' ? androidSafeMarkers(diagram.svg) : diagram.svg),
    [diagram.svg],
  )
  const ratio = diagram.aspectRatio && diagram.aspectRatio > 0 ? diagram.aspectRatio : 16 / 10
  const svgHeight = Math.max(140, Math.min(520, Math.round(svgWidth / ratio)))

  return (
    <MdxPanel padded style={styles.svgContainer}>
      <View
        accessibilityRole="image"
        accessibilityLabel={diagram.caption ?? uiText('SVG diagram')}
        onLayout={(event) => {
          const nextWidth = Math.max(180, Math.round(event.nativeEvent.layout.width))
          if (Math.abs(nextWidth - svgWidth) > 4) setSvgWidth(nextWidth)
        }}
      >
        <View style={styles.svgHeader}>
          <MdxPressable
            accessibilityRole="button"
            accessibilityLabel={showSource ? uiText('Show SVG diagram') : uiText('Show SVG source')}
            onPress={() => setShowSource((prev) => !prev)}
            style={styles.toggleButton}
          >
            <Text style={[type.label, { color: colors.accent }]}>
              {showSource ? uiText('Diagram') : uiText('Source')}
            </Text>
          </MdxPressable>
        </View>

        {showSource ? (
          <View
            style={[
              styles.sourceBox,
              {
                backgroundColor: colors.elevated,
                borderColor: colors.border,
                borderWidth: mdxHairline(highContrast),
              },
            ]}
          >
            <Text selectable style={[type.code, { color: colors.muted }]}>
              {source}
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.svgCanvas}>
              <SvgXml xml={svg} width={svgWidth} height={svgHeight} />
            </View>
            {diagram.caption ? (
              <Text style={[type.secondary, styles.svgCaption, { color: colors.muted }]}>
                {diagram.caption}
              </Text>
            ) : null}
          </>
        )}
      </View>
    </MdxPanel>
  )
}

function MobileRichCardRow({ item, showDivider }: { item: RichCardItem; showDivider: boolean }) {
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const [imageError, setImageError] = useState(false)
  const NativeImage = ReactNative.Image
  const hasImage = Boolean(item.image && !imageError && NativeImage)

  const openUrl = (url?: string) => {
    if (url) void openAppLink(url, true)
  }

  return (
    <View>
      {showDivider ? <MdxDivider /> : null}
      <View style={styles.cardRow}>
        <View
          style={[
            styles.thumb,
            {
              backgroundColor: hasImage ? colors.onSaturated : colors.elevated,
              borderColor: colors.border,
              borderWidth: mdxHairline(highContrast),
            },
          ]}
        >
          {hasImage && NativeImage ? (
            <NativeImage
              source={{ uri: item.image }}
              accessibilityLabel={item.title}
              resizeMode="contain"
              style={styles.thumbImage}
              onError={() => setImageError(true)}
            />
          ) : (
            <Icon name="fileImage" size={22} color={colors.muted} />
          )}
        </View>

        <View style={styles.cardBody}>
          {item.url ? (
            <MdxPressable
              accessibilityRole="link"
              accessibilityLabel={item.title}
              onPress={() => openUrl(item.url)}
              minHeight={36}
              style={styles.inlineLinkButton}
            >
              <Text style={[type.rowTitle, { color: colors.accent }]}>{item.title}</Text>
            </MdxPressable>
          ) : (
            <Text style={[type.rowTitle, { color: colors.text }]}>{item.title}</Text>
          )}

          {item.price ? (
            <Text style={[type.rowTitle, type.tabular, { color: colors.text }]}>{item.price}</Text>
          ) : null}

          {item.source ? (
            <Text style={[type.label, { color: colors.muted }]}>{item.source}</Text>
          ) : null}

          {item.description ? (
            <Text style={[type.body, styles.cardDescription, { color: colors.text }]}>
              {item.description}
            </Text>
          ) : null}

          {item.specs && item.specs.length > 0 ? (
            <View style={styles.specsList}>
              {item.specs.map((spec, index) => (
                <Text key={index} style={[type.secondary, { color: colors.text }]}>
                  • {spec}
                </Text>
              ))}
            </View>
          ) : null}

          {item.ctaLabel ? (
            <MdxPressable
              accessibilityRole="link"
              accessibilityLabel={item.ctaLabel}
              disabled={!item.ctaUrl}
              onPress={() => openUrl(item.ctaUrl)}
              style={styles.ctaRow}
            >
              <View style={styles.ctaInner}>
                <Text style={[type.secondary, { color: colors.accent, fontWeight: '600' }]}>
                  {item.ctaLabel}
                </Text>
                <Icon name="external" size={14} color={colors.accent} />
              </View>
            </MdxPressable>
          ) : null}
        </View>
      </View>
    </View>
  )
}

export function MobileRichCardList({ list }: { list: RichCardList }) {
  const { colors } = useTheme()
  const type = useMdxType()
  return (
    <View style={styles.listContainer}>
      {list.title ? (
        <Text style={[type.label, styles.listTitle, { color: colors.muted }]}>{list.title}</Text>
      ) : null}
      {list.items.map((item, index) => (
        <MobileRichCardRow key={`${item.title}-${index}`} item={item} showDivider={index > 0} />
      ))}
    </View>
  )
}

const styles: {
  svgContainer: ViewStyle
  svgHeader: ViewStyle
  toggleButton: ViewStyle
  svgCanvas: ViewStyle
  svgCaption: TextStyle
  sourceBox: ViewStyle
  listContainer: ViewStyle
  listTitle: TextStyle
  cardRow: ViewStyle
  thumb: ViewStyle
  thumbImage: ImageStyle
  cardBody: ViewStyle
  inlineLinkButton: ViewStyle
  cardDescription: TextStyle
  specsList: ViewStyle
  ctaRow: ViewStyle
  ctaInner: ViewStyle
} = {
  svgContainer: {
    marginVertical: 8,
  },
  svgHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: -6,
    marginBottom: 4,
  },
  toggleButton: {
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  svgCanvas: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  svgCaption: {
    marginTop: 10,
  },
  sourceBox: {
    borderRadius: 10,
    padding: 12,
  },
  listContainer: {
    marginVertical: 8,
  },
  listTitle: {
    marginBottom: 8,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    paddingVertical: 14,
  },
  thumb: {
    width: 84,
    height: 84,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  cardBody: {
    flex: 1,
    gap: 4,
  },
  inlineLinkButton: {
    alignSelf: 'flex-start',
    borderRadius: 6,
    marginHorizontal: -4,
    paddingHorizontal: 4,
  },
  cardDescription: {
    marginTop: 2,
  },
  specsList: {
    marginTop: 4,
    gap: 3,
  },
  ctaRow: {
    marginTop: 4,
    alignSelf: 'flex-start',
    borderRadius: 8,
    marginHorizontal: -6,
    paddingHorizontal: 6,
  },
  ctaInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
}
