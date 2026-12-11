import { useState } from 'react'
import * as ReactNative from 'react-native'
import { Pressable, View, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native'
import { SvgXml } from 'react-native-svg'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { RichCardItem, RichCardList, SafeSvgDiagram } from '@dovo/protocol'
import { openAppLink } from './open-link'
import { Text } from './text'
import { useTheme } from '../theme'

export function MobileSvgDiagram({ diagram, source }: { diagram: SafeSvgDiagram; source: string }) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const [showSource, setShowSource] = useState(false)
  const [svgWidth, setSvgWidth] = useState(320)
  const ratio = diagram.aspectRatio && diagram.aspectRatio > 0 ? diagram.aspectRatio : 16 / 10
  const svgHeight = Math.max(140, Math.min(520, Math.round(svgWidth / ratio)))

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={diagram.caption ?? uiText('SVG diagram')}
      style={[
        styles.svgContainer,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: highContrast ? 1 : 0.5,
        },
      ]}
      onLayout={(event) => {
        const nextWidth = Math.max(180, Math.round(event.nativeEvent.layout.width - 24))
        if (Math.abs(nextWidth - svgWidth) > 4) setSvgWidth(nextWidth)
      }}
    >
      <View style={styles.svgHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={showSource ? uiText('Show SVG diagram') : uiText('Show SVG source')}
          onPress={() => setShowSource((prev) => !prev)}
          hitSlop={8}
        >
          <Text style={[styles.toggleText, { color: colors.muted }]}>
            {showSource ? uiText('Diagram') : uiText('Source')}
          </Text>
        </Pressable>
      </View>

      {showSource ? (
        <View
          style={[
            styles.sourceBox,
            { backgroundColor: colors.elevated, borderColor: colors.border },
          ]}
        >
          <Text selectable style={[styles.sourceText, { color: colors.muted }]}>
            {source}
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.svgCanvas}>
            <SvgXml xml={diagram.svg} width={svgWidth} height={svgHeight} />
          </View>
          {diagram.caption ? (
            <Text style={[styles.svgCaption, { color: colors.muted }]}>{diagram.caption}</Text>
          ) : null}
        </>
      )}
    </View>
  )
}

function MobileRichCardRow({ item, showDivider }: { item: RichCardItem; showDivider: boolean }) {
  const { colors } = useTheme()
  const [imageError, setImageError] = useState(false)
  const NativeImage = ReactNative.Image
  const hasImage = Boolean(item.image && !imageError && NativeImage)

  const openUrl = (url?: string) => {
    if (url) void openAppLink(url, true)
  }

  return (
    <View
      style={[
        styles.cardRow,
        showDivider && {
          borderTopColor: colors.border,
          borderTopWidth: 0.5,
        },
      ]}
    >
      <View
        style={[
          styles.thumb,
          {
            backgroundColor: hasImage ? '#ffffff' : colors.elevated,
            borderColor: colors.border,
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
          <Text style={[styles.thumbPlaceholder, { color: colors.muted }]}>□</Text>
        )}
      </View>

      <View style={styles.cardBody}>
        <Pressable disabled={!item.url} onPress={() => openUrl(item.url)}>
          <Text
            style={[
              styles.cardTitle,
              { color: colors.text },
              item.url ? styles.cardTitleLink : undefined,
            ]}
          >
            {item.title}
          </Text>
        </Pressable>

        {item.price ? (
          <Text style={[styles.cardPrice, { color: colors.text }]}>{item.price}</Text>
        ) : null}

        {item.source ? (
          <Text style={[styles.cardSource, { color: colors.muted }]}>{item.source}</Text>
        ) : null}

        {item.description ? (
          <Text style={[styles.cardDescription, { color: colors.text }]}>{item.description}</Text>
        ) : null}

        {item.specs && item.specs.length > 0 ? (
          <View style={styles.specsList}>
            {item.specs.map((spec, index) => (
              <Text key={index} style={[styles.specLine, { color: colors.text }]}>
                • {spec}
              </Text>
            ))}
          </View>
        ) : null}

        {item.ctaLabel ? (
          <Pressable
            disabled={!item.ctaUrl}
            onPress={() => openUrl(item.ctaUrl)}
            style={styles.ctaRow}
          >
            <Text
              style={[
                styles.ctaText,
                { color: colors.text },
                item.ctaUrl ? styles.cardTitleLink : undefined,
              ]}
            >
              {item.ctaLabel} ↗
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

export function MobileRichCardList({ list }: { list: RichCardList }) {
  const { colors } = useTheme()
  return (
    <View style={styles.listContainer}>
      {list.title ? (
        <Text style={[styles.listTitle, { color: colors.muted }]}>{list.title}</Text>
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
  toggleText: TextStyle
  svgCanvas: ViewStyle
  svgCaption: TextStyle
  sourceBox: ViewStyle
  sourceText: TextStyle
  listContainer: ViewStyle
  listTitle: TextStyle
  cardRow: ViewStyle
  thumb: ViewStyle
  thumbImage: ImageStyle
  thumbPlaceholder: TextStyle
  cardBody: ViewStyle
  cardTitle: TextStyle
  cardTitleLink: TextStyle
  cardPrice: TextStyle
  cardSource: TextStyle
  cardDescription: TextStyle
  specsList: ViewStyle
  specLine: TextStyle
  ctaRow: ViewStyle
  ctaText: TextStyle
} = {
  svgContainer: {
    borderRadius: 16,
    padding: 12,
    marginVertical: 8,
  },
  svgHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 4,
  },
  toggleText: {
    fontSize: 11,
    fontWeight: '500',
  },
  svgCanvas: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  svgCaption: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
  },
  sourceBox: {
    borderRadius: 10,
    borderWidth: 0.5,
    padding: 10,
  },
  sourceText: {
    fontSize: 11,
    fontFamily: 'monospace',
    lineHeight: 16,
  },
  listContainer: {
    marginVertical: 6,
  },
  listTitle: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 6,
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
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbPlaceholder: {
    fontSize: 22,
  },
  cardBody: {
    flex: 1,
    gap: 4,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  cardTitleLink: {
    textDecorationLine: 'underline',
  },
  cardPrice: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  cardSource: {
    fontSize: 12,
    lineHeight: 16,
  },
  cardDescription: {
    fontSize: 13.5,
    lineHeight: 19,
    marginTop: 2,
  },
  specsList: {
    marginTop: 4,
    gap: 2,
  },
  specLine: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  ctaRow: {
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  ctaText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
}
