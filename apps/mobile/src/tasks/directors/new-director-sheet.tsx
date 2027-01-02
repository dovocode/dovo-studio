import { useRef } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  DIRECTOR_MAX_DESCRIPTION_CHARS,
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  directorV2Supported,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { Switch } from '../../ui/controls/switch'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import {
  DIRECTOR_PRESETS,
  applyDirectorPresetToDraft,
  clearMobileDirectorDraft,
  setMobileDirectorDraft,
  useMobileDirectorDraft,
} from './director-draft'

/**
 * New Director creation sheet with editable Feature / Triage / Janitor templates,
 * Crew defaults, separate Director instructions vs Crew rules, and Coordinates-only toggle.
 * Backed by persisted draft storage so setup survives reload or sheet dismissal.
 */
export function NewDirectorSheet({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const sheetRef = useRef<SheetHandle>(null)
  const draft = useMobileDirectorDraft(taskId)
  const v2 = directorV2Supported(runtime.snapshot)
  const hairline = highContrast ? 1 : 0.5

  const presetLabel = (id: 'feature' | 'triage' | 'janitor') => {
    switch (id) {
      case 'feature':
        return uiText('Feature')
      case 'triage':
        return uiText('Triage')
      case 'janitor':
        return uiText('Janitor')
    }
  }
  const presetSummary = (id: 'feature' | 'triage' | 'janitor') => {
    switch (id) {
      case 'feature':
        return uiText('Break down a feature into focused crew tasks and verify before reporting.')
      case 'triage':
        return uiText('Investigate issues, isolate causes, and coordinate fixes across threads.')
      case 'janitor':
        return uiText('Clean up flaky tests, lint debt, and stale branches in small safe batches.')
    }
  }

  return (
    <Sheet ref={sheetRef} size="full" title={uiText('Director setup')} onClose={onClose}>
      <View style={{ padding: 16, gap: 14 }}>
        <View style={{ gap: 8 }}>
          <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Templates')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {DIRECTOR_PRESETS.map((preset) => {
              const selected = draft.preset === preset.id
              const label = presetLabel(preset.id)
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={label}
                  onPress={() => applyDirectorPresetToDraft(taskId, preset.id)}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    paddingHorizontal: 12,
                    borderRadius: designTokens.radius.control,
                    borderWidth: hairline,
                    borderColor: selected ? colors.accent : colors.border,
                    backgroundColor: pressed
                      ? colors.selection
                      : selected
                        ? colors.selection
                        : colors.surface,
                    alignItems: 'center',
                    justifyContent: 'center',
                  })}
                >
                  <Text
                    style={[
                      styles.text,
                      {
                        fontSize: 13,
                        fontWeight: selected ? '600' : '500',
                        color: selected ? colors.accent : colors.text,
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          {draft.preset && (
            <Text style={[styles.muted, { fontSize: 12 }]}>{presetSummary(draft.preset)}</Text>
          )}
        </View>

        {v2 && (
          <>
            <Field
              label={uiText('Description')}
              value={draft.description}
              onChangeText={(value) =>
                setMobileDirectorDraft(taskId, {
                  enabled: true,
                  description: value.slice(0, DIRECTOR_MAX_DESCRIPTION_CHARS),
                })
              }
              placeholder={uiText('What this Director coordinates')}
              multiline
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('Coordinates only')}
                </Text>
                <Text style={styles.muted}>
                  {uiText('Delegate edits to crew threads instead of editing files directly.')}
                </Text>
              </View>
              <Switch
                accessibilityLabel={uiText('Coordinates only')}
                value={draft.executionMode === 'coordinator'}
                onValueChange={(next) => {
                  setMobileDirectorDraft(taskId, {
                    enabled: true,
                    executionMode: next ? 'coordinator' : 'hybrid',
                  })
                }}
              />
            </View>
            <View style={{ gap: 4 }}>
              <Field
                label={uiText('Director instructions')}
                value={draft.instructions}
                onChangeText={(value) =>
                  setMobileDirectorDraft(taskId, {
                    enabled: true,
                    instructions: value.slice(0, DIRECTOR_MAX_INSTRUCTIONS_CHARS),
                  })
                }
                placeholder={uiText('How the Director plans, delegates, and reports back.')}
                multiline
              />
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText('Only the Director sees these instructions.')}
              </Text>
            </View>
          </>
        )}

        <View style={{ gap: 4 }}>
          <Field
            label={uiText('Crew rules')}
            value={draft.rules}
            onChangeText={(value) =>
              setMobileDirectorDraft(taskId, {
                enabled: true,
                rules: value.slice(0, DIRECTOR_MAX_RULES_CHARS),
              })
            }
            placeholder={uiText('Keep diffs small, run tests before reporting back.')}
            multiline
          />
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {uiText('Inherited by crew threads spawned by this Director.')}
          </Text>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.text, { fontWeight: '600' }]}>
              {uiText('Wake on watched finish')}
            </Text>
            <Text style={styles.muted}>
              {uiText('Automatically wake this Director when a watched thread finishes.')}
            </Text>
          </View>
          <Switch
            accessibilityLabel={uiText('Wake on watched finish')}
            value={draft.wake === 'on-finish'}
            onValueChange={(next) => {
              setMobileDirectorDraft(taskId, {
                enabled: true,
                wake: next ? 'on-finish' : 'manual',
              })
            }}
          />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action
            label={uiText('Done')}
            onPress={() => {
              setMobileDirectorDraft(taskId, { enabled: true })
              sheetRef.current?.dismiss()
            }}
          />
          <Action
            secondary
            label={uiText('Clear setup')}
            onPress={() => {
              clearMobileDirectorDraft(taskId)
              sheetRef.current?.dismiss()
            }}
          />
        </View>
      </View>
    </Sheet>
  )
}
