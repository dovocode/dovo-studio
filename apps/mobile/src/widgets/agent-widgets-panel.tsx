import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Schema } from 'effect'
import {
  agentWidgetSchema,
  mutableStruct,
  resolveTerminalBrowserOpen,
  type AgentWidget,
  type AgentWidgetInteraction,
} from '@dovo/protocol'
import { Text } from '../ui/content/text'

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
      Alert.alert(uiText('Agent widgets'), cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <View style={styles.container} accessibilityLabel={uiText('Agent widgets')}>
      {widgets.map((widget) => (
        <View key={widget.id} style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>{widget.title}</Text>
            {widget.taskId && onOpenThread && (
              <Pressable onPress={() => onOpenThread(widget.taskId!)}>
                <Text style={styles.link}>{uiText('Open thread')}</Text>
              </Pressable>
            )}
          </View>
          {!!widget.subtitle && <Text style={styles.subtitle}>{widget.subtitle}</Text>}
          {widget.elements.map((element) => {
            if (element.kind === 'text') {
              return (
                <Text
                  key={element.id}
                  style={element.emphasis === 'strong' ? styles.strong : styles.body}
                >
                  {element.text}
                </Text>
              )
            }
            if (element.kind === 'button') {
              const url = element.action.kind === 'open-url' ? element.action.url : undefined
              return (
                <Pressable
                  key={element.id}
                  style={styles.button}
                  onPress={() =>
                    void trigger(
                      { kind: 'button', widgetId: widget.id, elementId: element.id },
                      url,
                    )
                  }
                >
                  <Text style={styles.buttonLabel}>{element.label}</Text>
                </Pressable>
              )
            }
            if (element.kind === 'checklist') {
              return (
                <View key={element.id} style={styles.checklist}>
                  {element.items.map((item) => (
                    <Pressable
                      key={item.id}
                      style={styles.checkRow}
                      onPress={() =>
                        void trigger({
                          kind: 'toggle-checklist',
                          widgetId: widget.id,
                          elementId: element.id,
                          itemId: item.id,
                        })
                      }
                    >
                      <Text style={styles.checkMark}>{item.checked ? '[x]' : '[ ]'}</Text>
                      <Text style={styles.body}>{item.label}</Text>
                    </Pressable>
                  ))}
                </View>
              )
            }
            return (
              <View key={element.id} style={styles.counterRow}>
                <Text style={styles.body}>
                  {element.label}: {element.value}
                </Text>
                <View style={styles.counterButtons}>
                  <Pressable
                    style={styles.stepButton}
                    onPress={() =>
                      void trigger({
                        kind: 'step-counter',
                        widgetId: widget.id,
                        elementId: element.id,
                        delta: -1,
                      })
                    }
                  >
                    <Text style={styles.buttonLabel}>-</Text>
                  </Pressable>
                  <Pressable
                    style={styles.stepButton}
                    onPress={() =>
                      void trigger({
                        kind: 'step-counter',
                        widgetId: widget.id,
                        elementId: element.id,
                        delta: 1,
                      })
                    }
                  >
                    <Text style={styles.buttonLabel}>+</Text>
                  </Pressable>
                </View>
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 10 },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.25)',
    padding: 12,
    gap: 8,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 15, fontWeight: '600' },
  subtitle: { fontSize: 12, opacity: 0.7 },
  link: { fontSize: 12, fontWeight: '500' },
  strong: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 13 },
  button: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.35)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
  },
  buttonLabel: { fontSize: 13, fontWeight: '500' },
  checklist: { gap: 4 },
  checkRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  checkMark: { fontSize: 13, fontVariant: ['tabular-nums'] },
  counterRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  counterButtons: { flexDirection: 'row', gap: 6 },
  stepButton: {
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.35)',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
})
