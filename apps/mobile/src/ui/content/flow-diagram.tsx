import { Fragment, useState } from 'react'
import { Pressable, View, type TextStyle, type ViewStyle } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { FlowCard, FlowDiagram, FlowNodeTone } from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { CodeText, CodeWell } from './code-well'
import { Text } from './text'
import { useTheme, type MobileColors } from '../theme'

function toneColor(tone: FlowNodeTone, colors: MobileColors): string {
  switch (tone) {
    case 'green':
      return colors.success
    case 'red':
      return colors.error
    case 'amber':
      return colors.warning
    case 'blue':
      return colors.accent
    case 'purple':
      return colors.done
    case 'muted':
      return colors.muted
    default:
      return colors.text
  }
}

function FlowStepCard({ card }: { card: FlowCard }) {
  const { colors, highContrast } = useTheme()
  const accented = card.tone !== 'default'
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.background,
          borderColor: colors.border,
          borderWidth: highContrast ? 1 : 0,
        },
      ]}
    >
      {card.badge ? (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: highContrast ? 1 : 0,
            },
          ]}
        >
          <Text style={[styles.badgeText, { color: colors.muted }]}>{card.badge}</Text>
        </View>
      ) : null}
      <Text style={[styles.cardTitle, { color: toneColor(card.tone, colors) }]}>{card.title}</Text>
      {card.subtitle ? (
        <Text style={[styles.cardSubtitle, { color: accented ? colors.text : colors.muted }]}>
          {card.subtitle}
        </Text>
      ) : null}
    </View>
  )
}

export function MobileFlowDiagram({ diagram, source }: { diagram: FlowDiagram; source: string }) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const [showSource, setShowSource] = useState(false)

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={diagram.title ?? uiText('Flow diagram')}
      style={[
        styles.container,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: highContrast ? 1 : 0,
        },
      ]}
    >
      <View style={styles.headerRow}>
        {diagram.title ? (
          <Text style={[styles.diagramTitle, { color: colors.muted }]}>{diagram.title}</Text>
        ) : (
          <View />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={showSource ? uiText('Show diagram') : uiText('Show diagram source')}
          onPress={() => setShowSource((prev) => !prev)}
          style={({ pressed }) => [
            styles.toggleBtn,
            { backgroundColor: pressed ? colors.selection : 'transparent' },
          ]}
        >
          <Text style={[styles.toggleText, { color: colors.muted }]}>
            {showSource ? uiText('Diagram') : uiText('Source')}
          </Text>
        </Pressable>
      </View>

      {showSource ? (
        <CodeWell on="card">
          <CodeText color={colors.muted}>{source}</CodeText>
        </CodeWell>
      ) : (
        <View style={styles.steps}>
          {diagram.steps.map((step, index) => (
            <Fragment key={index}>
              {index > 0 ? (
                <View style={styles.connector}>
                  <Text style={[styles.arrow, { color: colors.muted }]}>↓</Text>
                  {step.connectorLabel ? (
                    <Text
                      style={[
                        styles.connectorLabel,
                        {
                          color: colors.muted,
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                          borderWidth: highContrast ? 1 : 0,
                        },
                      ]}
                    >
                      {step.connectorLabel}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {step.cards.length === 1 ? (
                <FlowStepCard card={step.cards[0]!} />
              ) : (
                <View style={styles.branchRow}>
                  {step.cards.map((card, cardIndex) => (
                    <View key={cardIndex} style={styles.branchCell}>
                      <FlowStepCard card={card} />
                    </View>
                  ))}
                </View>
              )}
            </Fragment>
          ))}
        </View>
      )}
    </View>
  )
}

const styles: {
  container: ViewStyle
  headerRow: ViewStyle
  diagramTitle: TextStyle
  toggleBtn: ViewStyle
  toggleText: TextStyle
  steps: ViewStyle
  connector: ViewStyle
  arrow: TextStyle
  connectorLabel: TextStyle
  branchRow: ViewStyle
  branchCell: ViewStyle
  card: ViewStyle
  badge: ViewStyle
  badgeText: TextStyle
  cardTitle: TextStyle
  cardSubtitle: TextStyle
} = {
  container: {
    borderRadius: designTokens.radius.card,
    padding: 12,
    marginVertical: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  diagramTitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  toggleBtn: {
    minWidth: designTokens.touchTarget,
    minHeight: designTokens.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: designTokens.radius.control,
  },
  toggleText: {
    fontSize: 12,
    fontWeight: '500',
  },
  steps: {
    gap: 0,
  },
  connector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginVertical: 6,
  },
  arrow: {
    fontSize: 15,
    fontWeight: '500',
  },
  connectorLabel: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  branchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  branchCell: {
    flexGrow: 1,
    flexBasis: 130,
  },
  card: {
    borderRadius: designTokens.radius.control,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 1,
    marginBottom: 4,
  },
  badgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 20,
  },
  cardSubtitle: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 3,
  },
}
