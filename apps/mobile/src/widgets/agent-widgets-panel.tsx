import { Alert, Linking, Pressable, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Schema } from 'effect'
import {
  agentWidgetSchema,
  mutableStruct,
  resolveTerminalBrowserOpen,
  type AgentWidget,
  type AgentWidgetInteraction,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Icon } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { useTheme } from '../ui/theme'
import { userErrorMessage } from '../runtime/diagnostics/error-message'

const widgetInteractResponseSchema = mutableStruct({
  outcome: mutableStruct({
    allowed: Schema.Boolean,
    effect: Schema.optional(Schema.String),
    reason: Schema.optional(Schema.String),
  }),
  widget: agentWidgetSchema,
})

export interface AgentWidgetsPanelProps {
  supported: boolean
  widgets: readonly AgentWidget[]
  onInteract: (
    interaction: AgentWidgetInteraction,
  ) => Promise<Schema.Schema.Type<typeof widgetInteractResponseSchema>>
  onOpenThread?: (taskId: string) => void
}

/** Interactive Home Screen widget surface for mobile (buttons, toggleable checklists, counters). */
export function AgentWidgetsPanel({
  supported,
  widgets,
  onInteract,
  onOpenThread,
}: AgentWidgetsPanelProps) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  if (!supported || !widgets.length) return null

  const trigger = async (interaction: AgentWidgetInteraction, openUrl?: string) => {
    try {
      const res = await onInteract(interaction)
      if (!res.outcome.allowed) {
        if (res.outcome.reason) Alert.alert(uiText('Agent widgets'), res.outcome.reason)
        return
      }
      if (res.outcome.effect === 'open-url' && openUrl) {
        const routed = resolveTerminalBrowserOpen({ rawUrl: openUrl, hasBrowserWorkspace: false })
        if (routed.route !== 'reject' && routed.url) {
          await Linking.openURL(routed.url)
        }
      }
    } catch (cause) {
      Alert.alert(uiText('Agent widgets'), userErrorMessage(cause, uiText))
    }
  }

  const step = (widget: AgentWidget, elementId: string, delta: 1 | -1) =>
    void trigger({ kind: 'step-counter', widgetId: widget.id, elementId, delta })

  return (
    <View style={{ gap: 10 }} accessibilityLabel={uiText('Agent widgets')}>
      {widgets.map((widget) => (
        <View key={widget.id} style={styles.card}>
          <View style={[styles.row, { flexWrap: 'nowrap', justifyContent: 'space-between' }]}>
            <Text style={[styles.text, { flex: 1, minWidth: 0, fontWeight: '600' }]}>
              {widget.title}
            </Text>
            {widget.taskId && onOpenThread && (
              <Action
                variant="ghost"
                label={uiText('Open thread')}
                onPress={() => onOpenThread(widget.taskId!)}
              />
            )}
          </View>
          {!!widget.subtitle && <Text style={styles.muted}>{widget.subtitle}</Text>}
          {widget.elements.map((element) => {
            if (element.kind === 'text') {
              return (
                <Text
                  key={element.id}
                  style={[styles.text, element.emphasis === 'strong' && { fontWeight: '600' }]}
                >
                  {element.text}
                </Text>
              )
            }
            if (element.kind === 'button') {
              const url = element.action.kind === 'open-url' ? element.action.url : undefined
              return (
                <Action
                  key={element.id}
                  variant="outline"
                  compact
                  label={element.label}
                  onPress={() =>
                    void trigger(
                      { kind: 'button', widgetId: widget.id, elementId: element.id },
                      url,
                    )
                  }
                />
              )
            }
            if (element.kind === 'checklist') {
              return (
                <View key={element.id}>
                  {element.items.map((item) => (
                    <Pressable
                      key={item.id}
                      accessibilityRole="checkbox"
                      accessibilityLabel={item.label}
                      accessibilityState={{ checked: item.checked }}
                      style={({ pressed }) => [
                        styles.row,
                        {
                          minHeight: designTokens.touchTarget,
                          flexWrap: 'nowrap',
                          gap: 10,
                          borderRadius: 8,
                          backgroundColor: pressed ? colors.selection : 'transparent',
                        },
                      ]}
                      onPress={() =>
                        void trigger({
                          kind: 'toggle-checklist',
                          widgetId: widget.id,
                          elementId: element.id,
                          itemId: item.id,
                        })
                      }
                    >
                      <Icon
                        name={item.checked ? 'checkCircle' : 'circle'}
                        color={item.checked ? colors.accent : colors.muted}
                      />
                      <Text style={[styles.text, { flex: 1, minWidth: 0 }]}>{item.label}</Text>
                    </Pressable>
                  ))}
                </View>
              )
            }
            return (
              <View key={element.id} style={[styles.row, { flexWrap: 'nowrap' }]}>
                <Text style={[styles.text, { flex: 1, minWidth: 0 }]}>{element.label}</Text>
                <IconButton
                  icon="remove"
                  label={uiText('Decrease {value0}', { value0: element.label })}
                  onPress={() => step(widget, element.id, -1)}
                />
                <Text style={[styles.text, { fontVariant: ['tabular-nums'] }]}>
                  {element.value}
                </Text>
                <IconButton
                  icon="add"
                  label={uiText('Increase {value0}', { value0: element.label })}
                  onPress={() => step(widget, element.id, 1)}
                />
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}
