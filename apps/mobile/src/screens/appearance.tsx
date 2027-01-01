import { useEffect, useRef } from 'react'
import { compiledCharacterSkins } from '@dovo/design'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  THREAD_DENSITY_LABELS,
  appearanceSyncPayloadSchema,
  botLayouts,
  isBotLayout,
  moveNavItem,
  mutableStruct,
  orderNavItems,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { useRuntime } from '../runtime/connection/context'
import { SettingsScrollView } from './settings-search'
import { CircleCheck, CircleX, TriangleAlert } from 'lucide-react-native'
import { Pressable, View } from 'react-native'
import {
  studioThemeIds,
  studioThemes,
  type StudioThemeColors,
  type StudioThemeId,
} from '@dovo/studio-core/themes'
import {
  customSkinEffectsCopy,
  customSkinPreview,
  isStudioSkinEffects,
  removeCustomStudioSkin,
  resolveStudioSkin,
  studioSkinIds,
  studioSkins,
  type StudioSkinId,
  type StudioSkinPreview,
} from '@dovo/studio-core/skins'
import {
  resolveSkinSoundPack,
  skinAudioCredits,
  skinSoundPackLabel,
} from '@dovo/studio-core/skin-audio'
import { playMobileSkinSound } from '../ui/skin-audio'
import {
  useMobilePreferences,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { nerdFontFamily } from '@dovo/studio-core/fonts'
import { SettingsChoice as Choice } from './settings-controls'
import { Icon } from '../ui/controls/icon'
import { designTokens } from '@dovo/design'
import { Text } from '../ui/content/text'
import { touchTarget } from '../ui/touch-target'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useSettingsTheme as useTheme, SettingsPage } from './settings-theme'
import { SettingsGroup, SettingsSwitchRow, settingsInset } from './settings-group'
import { CodeThemeSettings } from './code-theme'
import { WorkspaceRowLayoutSettings } from '../workspace/row-layout-settings'
import { navDestinations } from '../shell/nav-destinations'

export default function AppearanceScreen() {
  const uiText = useInterfaceText()

  const { colors, styles, typography, mode } = useTheme()
  const {
    theme,
    themePalette,
    skin,
    skinEffects,
    skinAudio,
    skinAudioVolume,
    customSkins,
    uiFontFamily,
    uiTextSize,
    threadDensity,
    botLayout,
    botsInThreads,
    botsOverviewEnabled,
    hiddenNavSections,
    navSectionOrder,
    terminalFontFamily,
    terminalFontSize,
    terminalCustomFontSize,
    highContrast,
    colorVision,
    motion,
    syncAppearanceAcrossDevices,
    codeTheme,
  } = useMobilePreferences()
  const { connected, snapshot, call, profile } = useRuntime()
  const lastSyncedAppearance = useRef('')
  const lastSyncedRuntime = useRef<string | null>(null)
  useEffect(() => {
    if (!syncAppearanceAcrossDevices) {
      lastSyncedAppearance.current = ''
      lastSyncedRuntime.current = null
      return
    }
    const runtimeKey = profile?.id ?? null
    if (lastSyncedRuntime.current !== runtimeKey) {
      lastSyncedRuntime.current = runtimeKey
      lastSyncedAppearance.current = ''
    }
    if (!connected || !snapshot?.appearanceSyncSupported) return
    const key = `${theme}:${themePalette}:${threadDensity}:${codeTheme}`
    if (lastSyncedAppearance.current === key) return
    let cancelled = false
    const responseSchema = mutableStruct({
      appearance: Schema.NullOr(appearanceSyncPayloadSchema),
    })
    const payload =
      lastSyncedAppearance.current === ''
        ? {}
        : {
            theme,
            themePalette,
            threadDensity,
            codeTheme,
            updatedAt: new Date().toISOString(),
          }
    void call('/api/preferences/appearance-sync', payload, responseSchema)
      .then((res) => {
        if (cancelled) return
        if (res.appearance && lastSyncedAppearance.current === '') {
          const syncedPalette = (studioThemeIds as readonly string[]).includes(
            res.appearance.themePalette,
          )
            ? (res.appearance.themePalette as StudioThemeId)
            : themePalette
          const syncedCodeTheme = res.appearance.codeTheme || codeTheme
          lastSyncedAppearance.current = `${res.appearance.theme}:${syncedPalette}:${res.appearance.threadDensity}:${syncedCodeTheme}`
          if (
            res.appearance.theme !== theme ||
            syncedPalette !== themePalette ||
            res.appearance.threadDensity !== threadDensity ||
            syncedCodeTheme !== codeTheme
          ) {
            updateMobilePreferences({
              theme: res.appearance.theme,
              themePalette: syncedPalette,
              threadDensity: res.appearance.threadDensity,
              ...(res.appearance.codeTheme ? { codeTheme: res.appearance.codeTheme } : {}),
            })
          }
        } else {
          lastSyncedAppearance.current = key
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [
    syncAppearanceAcrossDevices,
    profile?.id,
    connected,
    snapshot?.appearanceSyncSupported,
    theme,
    themePalette,
    threadDensity,
    codeTheme,
    call,
  ])
  const syncAppearanceNow = (enabled: boolean) => {
    updateMobilePreferences({ syncAppearanceAcrossDevices: enabled })
    if (!enabled) {
      lastSyncedAppearance.current = ''
      lastSyncedRuntime.current = null
    }
  }
  const effectiveTerminalSize = terminalCustomFontSize
    ? terminalFontSize
    : Math.max(11, uiTextSize - 3)
  const previewFontFamily = typography?.fontFamily
  const previewMonoFamily = typography?.monospaceFontFamily
  return (
    <SettingsPage>
      <ScreenHeader title={uiText('Appearance')} scrollUnder />
      <SettingsScrollView contentContainerStyle={[styles.content, { paddingTop: 8, gap: 24 }]}>
        <Text style={[styles.muted, { fontSize: 13 }]}>
          <InterfaceText>{'This device · saved automatically'}</InterfaceText>
        </Text>
        <SettingsGroup
          title={uiText('Accessibility')}
          footer={uiText(
            'Status icons and labels work without color. Text follows your phone’s text size setting.',
          )}
        >
          <Choice
            label={uiText('Status colors')}
            value={colorVision}
            items={[
              { id: 'default', name: uiText('Normal') },
              { id: 'blue-orange', name: uiText('GitHub colorblind') },
            ]}
            onChange={(value) => {
              if (value === 'default' || value === 'blue-orange')
                updateMobilePreferences({ colorVision: value })
            }}
          />
          <View
            accessibilityLabel={uiText('Status color preview')}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: settingsInset }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <CircleCheck size={16} color={colors.success} accessible={false} />
              <Text style={[styles.muted, { color: colors.success }]}>
                <InterfaceText>{'Finished'}</InterfaceText>
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <CircleX size={16} color={colors.error} accessible={false} />
              <Text style={[styles.muted, { color: colors.error }]}>
                <InterfaceText>{'Failed'}</InterfaceText>
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <TriangleAlert size={16} color={colors.warning} accessible={false} />
              <Text style={[styles.muted, { color: colors.warning }]}>
                <InterfaceText>{'Needs input'}</InterfaceText>
              </Text>
            </View>
          </View>
          <SettingsSwitchRow
            label={uiText('Higher contrast')}
            value={highContrast}
            onValueChange={(highContrast) => updateMobilePreferences({ highContrast })}
          />
          <Choice
            label={uiText('Animations')}
            value={motion}
            items={[
              { id: 'system', name: uiText('System') },
              { id: 'reduce', name: uiText('Reduce') },
            ]}
            onChange={(value) => {
              if (value === 'system' || value === 'reduce')
                updateMobilePreferences({ motion: value })
            }}
          />
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Layout')}
          footer={uiText(
            'Minimal uses single-line rows. Compact uses uniform two-line rows. Comfortable adds extra room for titles and context.',
          )}
        >
          <WorkspaceRowLayoutSettings />
          <SettingsSwitchRow
            label={uiText('Bots in thread overview')}
            value={botsInThreads}
            onValueChange={(botsInThreads) => updateMobilePreferences({ botsInThreads })}
          />
          <SettingsSwitchRow
            label={uiText('Separate Bots overview')}
            value={botsOverviewEnabled}
            onValueChange={(botsOverviewEnabled) =>
              updateMobilePreferences({ botsOverviewEnabled })
            }
          />
          <Choice
            label={uiText('Bot layout')}
            value={botLayout}
            items={botLayouts.map((item) => ({ ...item, name: uiText(item.name) }))}
            onChange={(value) => {
              if (isBotLayout(value)) updateMobilePreferences({ botLayout: value })
            }}
          />
          <Choice
            label={uiText('Thread density')}
            value={threadDensity}
            items={[
              { id: 'minimal', name: uiText(THREAD_DENSITY_LABELS.minimal) },
              { id: 'compact', name: uiText(THREAD_DENSITY_LABELS.compact) },
              { id: 'comfortable', name: uiText(THREAD_DENSITY_LABELS.comfortable) },
            ]}
            onChange={(value) => {
              if (value === 'minimal' || value === 'compact' || value === 'comfortable')
                updateMobilePreferences({ threadDensity: value })
            }}
          />
          <SettingsSwitchRow
            label={uiText('Appearance')}
            value={syncAppearanceAcrossDevices}
            onValueChange={syncAppearanceNow}
          />
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Navigation entries')}
          footer={uiText(
            'Hide or reorder navigation entries on this device and restore defaults anytime.',
          )}
        >
          {(() => {
            const entries = orderNavItems(
              navDestinations
                .filter(({ id }) => id !== 'bots' || botsOverviewEnabled)
                .map(({ id, label }) => ({
                  id,
                  label: uiText(label),
                  alwaysVisible: id === 'tasks',
                })),
              navSectionOrder,
            )
            const currentIds = entries.map((entry) => entry.id)
            return (
              <>
                {entries.map((entry, index) => {
                  const visible = entry.alwaysVisible || !hiddenNavSections.includes(entry.id)
                  return (
                    <View
                      key={entry.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: settingsInset,
                        minHeight: 44,
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={uiText('Move {value0} up', { value0: entry.label })}
                        disabled={index === 0}
                        onPress={() =>
                          updateMobilePreferences({
                            navSectionOrder: moveNavItem(currentIds, entry.id, 'up'),
                          })
                        }
                        style={{
                          minWidth: 36,
                          minHeight: 44,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: index === 0 ? 0.3 : 1,
                        }}
                      >
                        <Icon name="moveUp" size={16} color={colors.muted} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={uiText('Move {value0} down', { value0: entry.label })}
                        disabled={index === entries.length - 1}
                        onPress={() =>
                          updateMobilePreferences({
                            navSectionOrder: moveNavItem(currentIds, entry.id, 'down'),
                          })
                        }
                        style={{
                          minWidth: 36,
                          minHeight: 44,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: index === entries.length - 1 ? 0.3 : 1,
                        }}
                      >
                        <Icon name="moveDown" size={16} color={colors.muted} />
                      </Pressable>
                      <View style={{ flex: 1 }}>
                        {entry.alwaysVisible ? (
                          <Text style={styles.text}>{entry.label}</Text>
                        ) : (
                          <SettingsSwitchRow
                            label={entry.label}
                            value={visible}
                            onValueChange={(checked) =>
                              updateMobilePreferences({
                                hiddenNavSections: checked
                                  ? hiddenNavSections.filter((item) => item !== entry.id)
                                  : [...new Set([...hiddenNavSections, entry.id])],
                              })
                            }
                          />
                        )}
                      </View>
                    </View>
                  )
                })}
                {(navSectionOrder.length > 0 || hiddenNavSections.length > 0) && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      updateMobilePreferences({ navSectionOrder: [], hiddenNavSections: [] })
                    }
                    style={{
                      minHeight: 44,
                      paddingHorizontal: 16,
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={[styles.muted, { color: colors.accent }]}>
                      {uiText('Reset defaults')}
                    </Text>
                  </Pressable>
                )}
              </>
            )
          })()}
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Theme')}
          footer={uiText('System follows your phone’s light or dark mode.')}
        >
          <Choice
            label={uiText('Color scheme')}
            value={theme}
            items={[
              { id: 'system', name: uiText('System') },
              { id: 'light', name: uiText('Light') },
              { id: 'dark', name: uiText('Dark') },
            ]}
            onChange={(value) => {
              if (value === 'system' || value === 'light' || value === 'dark')
                updateMobilePreferences({ theme: value })
            }}
          />
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Color palette')}
          footer={uiText('The same palettes as desktop, with both light and dark previews.')}
        >
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 10,
              padding: settingsInset,
            }}
          >
            {studioThemeIds.map((id) => {
              const palette = studioThemes[id]
              const selected = themePalette === id
              return (
                <Pressable
                  key={id}
                  testID={'Theme palette ' + palette.name}
                  accessibilityRole="radio"
                  accessibilityLabel={palette.name}
                  accessibilityHint={palette.description}
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  onPress={() => updateMobilePreferences({ themePalette: id })}
                  style={({ pressed }) => ({
                    width: '48%',
                    flexGrow: 1,
                    minWidth: 132,
                    borderRadius: 16,
                    padding: 12,
                    gap: 10,
                    backgroundColor: pressed || selected ? colors.selection : colors.background,
                    borderWidth: 1,
                    borderColor: selected
                      ? colors.accent
                      : highContrast
                        ? colors.border
                        : 'transparent',
                  })}
                >
                  <View
                    accessible={false}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'center',
                      alignItems: 'center',
                      gap: 12,
                      paddingVertical: 6,
                    }}
                  >
                    <PaletteOrb colors={palette.light} />
                    <PaletteOrb colors={palette.dark} />
                  </View>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.text, { fontSize: 14, fontWeight: '600', flex: 1 }]}
                    >
                      {palette.name}
                    </Text>
                    {selected && <Icon name="check" size={14} color={colors.accent} />}
                  </View>
                </Pressable>
              )
            })}
          </View>
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Skin')}
          footer={uiText(
            'Optional seasonal and stylistic layers on top of your color palette. Off by default.',
          )}
        >
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 10,
              padding: settingsInset,
            }}
          >
            {studioSkinIds.map((id) => {
              const option = studioSkins[id]
              const selected = skin === id
              const stageColors = option.preview[mode]
              return (
                <Pressable
                  key={id}
                  testID={'Studio skin ' + option.name}
                  accessibilityRole="radio"
                  accessibilityLabel={option.name}
                  accessibilityHint={option.description}
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  onPress={() => {
                    updateMobilePreferences({ skin: id })
                    if (skinAudio && skinAudioVolume > 0) {
                      void playMobileSkinSound('activate', {
                        pack: resolveSkinSoundPack(id, customSkins),
                        volume: skinAudioVolume,
                      })
                    }
                  }}
                  style={({ pressed }) => ({
                    width: '48%',
                    flexGrow: 1,
                    minWidth: 140,
                    borderRadius: 16,
                    overflow: 'hidden',
                    backgroundColor: pressed || selected ? colors.selection : colors.background,
                    borderWidth: 1,
                    borderColor: selected
                      ? stageColors.accent
                      : highContrast
                        ? colors.border
                        : 'transparent',
                  })}
                >
                  <SkinCardBanner id={id} colors={stageColors} />
                  <View style={{ padding: 10, gap: 6 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.text, { fontSize: 14, fontWeight: '600', flex: 1 }]}
                      >
                        {option.name}
                      </Text>
                      {selected ? (
                        <Icon name="check" size={14} color={stageColors.accent} />
                      ) : (
                        <View accessible={false} style={{ flexDirection: 'row', gap: 3 }}>
                          {[stageColors.accent, stageColors.aurora, stageColors.frost].map(
                            (swatch, idx) => (
                              <View
                                key={idx}
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 3,
                                  backgroundColor: swatch,
                                }}
                              />
                            ),
                          )}
                        </View>
                      )}
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}
                    >
                      {option.description}
                    </Text>
                  </View>
                </Pressable>
              )
            })}
            {customSkins.map((custom) => {
              const selected = skin === custom.id
              const preview = customSkinPreview(custom)
              const stageColors = preview[mode]
              return (
                <View
                  key={custom.id}
                  style={{
                    width: '48%',
                    flexGrow: 1,
                    minWidth: 140,
                    borderRadius: 16,
                    overflow: 'hidden',
                    backgroundColor: selected ? colors.selection : colors.background,
                    borderWidth: 1,
                    borderColor: selected
                      ? stageColors.accent
                      : highContrast
                        ? colors.border
                        : 'transparent',
                  }}
                >
                  <Pressable
                    testID={'Studio skin ' + custom.name}
                    accessibilityRole="radio"
                    accessibilityLabel={custom.name}
                    accessibilityHint={custom.description}
                    accessibilityState={{ checked: selected }}
                    aria-checked={selected}
                    onPress={() => {
                      updateMobilePreferences({ skin: custom.id })
                      if (skinAudio && skinAudioVolume > 0) {
                        void playMobileSkinSound('activate', {
                          pack: resolveSkinSoundPack(custom.id, customSkins),
                          volume: skinAudioVolume,
                        })
                      }
                    }}
                    style={({ pressed }) => ({
                      backgroundColor: pressed ? colors.selection : 'transparent',
                    })}
                  >
                    <SkinCardBanner
                      id={custom.chromeStyle === 'sharp' ? 'terminal' : 'winter'}
                      colors={stageColors}
                    />
                    <View style={{ padding: 10, paddingBottom: 4, gap: 6 }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.text, { fontSize: 14, fontWeight: '600', flex: 1 }]}
                        >
                          {custom.name}
                        </Text>
                        {selected && <Icon name="check" size={14} color={stageColors.accent} />}
                      </View>
                      <Text
                        numberOfLines={2}
                        style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}
                      >
                        {custom.description}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Remove')}
                    onPress={() =>
                      updateMobilePreferences({
                        customSkins: removeCustomStudioSkin(customSkins, custom.id),
                        ...(skin === custom.id ? { skin: 'none' } : {}),
                      })
                    }
                    style={({ pressed }) => ({
                      alignSelf: 'flex-end',
                      minWidth: designTokens.touchTarget,
                      minHeight: designTokens.touchTarget,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingHorizontal: 10,
                      borderRadius: designTokens.radius.control,
                      backgroundColor: pressed ? colors.selection : 'transparent',
                    })}
                  >
                    <Text style={[styles.muted, { fontSize: 12, color: colors.error }]}>
                      {uiText('Remove')}
                    </Text>
                  </Pressable>
                </View>
              )
            })}
          </View>
          {(() => {
            const resolved = resolveStudioSkin(skin, customSkins)
            const activeEffects =
              resolved.kind === 'custom'
                ? customSkinEffectsCopy(resolved.skin)
                : resolved.skin.effects
            if (!activeEffects) return null
            return (
              <Choice
                label={uiText(activeEffects.label)}
                value={skinEffects}
                items={[
                  { id: 'minimal', name: uiText(activeEffects.options.minimal) },
                  { id: 'gentle', name: uiText(activeEffects.options.gentle) },
                  { id: 'lively', name: uiText(activeEffects.options.lively) },
                ]}
                onChange={(value) => {
                  if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
                }}
              />
            )
          })()}
          <SettingsSwitchRow
            label={uiText('Sound effects')}
            value={skinAudio}
            onValueChange={(nextEnabled) => {
              updateMobilePreferences({ skinAudio: nextEnabled })
              if (nextEnabled) {
                void playMobileSkinSound('activate', {
                  pack: resolveSkinSoundPack(skin, customSkins),
                  volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                })
              }
            }}
          />
          {skinAudio && (
            <>
              <Choice
                label={uiText('Sound volume')}
                value={String(Math.round(skinAudioVolume * 100))}
                items={[
                  { id: '25', name: '25%' },
                  { id: '50', name: '50%' },
                  { id: '75', name: '75%' },
                  { id: '100', name: '100%' },
                ]}
                onChange={(value) => {
                  const pct = Number(value)
                  if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
                    const nextVolume = pct / 100
                    updateMobilePreferences({ skinAudioVolume: nextVolume })
                    if (nextVolume > 0) {
                      void playMobileSkinSound('click', {
                        pack: resolveSkinSoundPack(skin, customSkins),
                        volume: nextVolume,
                      })
                    }
                  }
                }}
              />
              <View style={{ paddingHorizontal: settingsInset, paddingBottom: 12, gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Preview sound')}
                  onPress={() =>
                    void playMobileSkinSound('done', {
                      pack: resolveSkinSoundPack(skin, customSkins),
                      volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                    })
                  }
                  style={({ pressed }) => ({
                    alignSelf: 'flex-start',
                    minHeight: designTokens.touchTarget,
                    paddingHorizontal: 12,
                    borderRadius: designTokens.radius.control,
                    borderWidth: highContrast ? 1 : 0,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.selection : colors.background,
                    justifyContent: 'center',
                  })}
                >
                  <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                    {`${uiText('Preview sound')} · ${skinSoundPackLabel(resolveSkinSoundPack(skin, customSkins))}`}
                  </Text>
                </Pressable>
                <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                  {`${skinAudioCredits.title} · ${skinAudioCredits.license}`}
                </Text>
              </View>
            </>
          )}
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Text')}
          footer={uiText(
            'Choose the system font or an alternate style for the app, and a monospace font for code, diffs, and the terminal.',
          )}
        >
          <View
            style={{
              padding: settingsInset,
              gap: 4,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            }}
          >
            <Text
              style={{
                color: colors.text,
                fontSize: uiTextSize,
                lineHeight: Math.round(uiTextSize * 1.38),
                fontFamily: previewFontFamily,
              }}
            >
              <InterfaceText>{'The quick brown fox jumps over the lazy dog.'}</InterfaceText>
            </Text>
            <Text
              style={{
                color: colors.muted,
                fontSize: Math.max(12, uiTextSize - 3),
                lineHeight: Math.round(Math.max(12, uiTextSize - 3) * 1.35),
                fontFamily: previewFontFamily,
              }}
            >
              <InterfaceText>
                {'Messages, labels, and headings scale with this size.'}
              </InterfaceText>
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: settingsInset,
              paddingVertical: 12,
              gap: 10,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={[styles.text, { fontSize: 15, fontWeight: '500' }]}>
                {uiText('Text size')}
              </Text>
              <Text style={styles.muted}>{`${uiTextSize} pt`}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>A</Text>
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {[13, 14, 15, 16, 17, 18, 19, 20].map((size) => {
                  const active = size <= uiTextSize
                  const current = size === uiTextSize
                  return (
                    <Pressable
                      key={size}
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Text size {value0} pt', { value0: String(size) })}
                      accessibilityState={{ selected: current }}
                      onPress={() => updateMobilePreferences({ uiTextSize: size })}
                      style={{
                        flex: 1,
                        height: touchTarget,
                        justifyContent: 'center',
                        alignItems: 'center',
                      }}
                    >
                      <View
                        style={{
                          width: current ? 18 : '100%',
                          height: current ? 18 : 4,
                          borderRadius: 999,
                          backgroundColor: current
                            ? colors.text
                            : active
                              ? colors.accent
                              : colors.border,
                        }}
                      />
                    </Pressable>
                  )
                })}
              </View>
              <Text style={[styles.muted, { fontSize: 18, fontWeight: '600' }]}>A</Text>
            </View>
          </View>
          <Choice
            label={uiText('Font')}
            value={uiFontFamily}
            items={[
              { id: '', name: uiText('System') },
              { id: 'rounded', name: uiText('Rounded') },
              { id: 'serif', name: uiText('Serif') },
              { id: 'mono', name: uiText('Monospace') },
            ]}
            onChange={(value) => {
              if (value === '' || value === 'rounded' || value === 'serif' || value === 'mono')
                updateMobilePreferences({ uiFontFamily: value })
            }}
          />
          <Choice
            label={uiText('Monospace font')}
            value={terminalFontFamily}
            items={[
              { id: '', name: uiText('System monospace') },
              { id: nerdFontFamily, name: nerdFontFamily },
            ]}
            onChange={(value) => {
              if (value === '' || value === nerdFontFamily)
                updateMobilePreferences({ terminalFontFamily: value })
            }}
          />
        </SettingsGroup>
        <CodeThemeSettings />
        <SettingsGroup
          title={uiText('Terminal')}
          footer={uiText(
            'JetBrains Mono Nerd Font is bundled for offline shell and developer icons. Changes apply to open terminals.',
          )}
        >
          <View
            accessible={false}
            style={{
              margin: 12,
              borderRadius: 12,
              padding: 12,
              gap: 3,
              backgroundColor: colors.background,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontFamily: previewMonoFamily,
                fontSize: effectiveTerminalSize,
                lineHeight: Math.round(effectiveTerminalSize * 1.4),
                color: colors.accent,
              }}
            >
              {'~/dovo git:(main) ✗ vp dev'}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: previewMonoFamily,
                fontSize: effectiveTerminalSize,
                lineHeight: Math.round(effectiveTerminalSize * 1.4),
                color: colors.success,
              }}
            >
              {'VITE ready in 1.24s'}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: previewMonoFamily,
                fontSize: effectiveTerminalSize,
                lineHeight: Math.round(effectiveTerminalSize * 1.4),
                color: colors.muted,
              }}
            >
              {'➜ Local: http://127.0.0.1:5173/'}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: previewMonoFamily,
                fontSize: effectiveTerminalSize,
                lineHeight: Math.round(effectiveTerminalSize * 1.4),
                color: colors.warning,
              }}
            >
              {'✓ 85 passed · 2 warnings · 0 failed'}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: previewMonoFamily,
                fontSize: effectiveTerminalSize,
                lineHeight: Math.round(effectiveTerminalSize * 1.4),
                color: colors.text,
              }}
            >
              {'READY watching for changes'}
            </Text>
          </View>
          <SettingsSwitchRow
            label={uiText('Custom font size')}
            value={terminalCustomFontSize}
            onValueChange={(value) => updateMobilePreferences({ terminalCustomFontSize: value })}
          />
          {terminalCustomFontSize && (
            <Choice
              label={uiText('Terminal font size')}
              value={String(terminalFontSize)}
              items={Array.from({ length: 25 }, (_, index) => ({
                id: String(index + 8),
                name: `${index + 8} px`,
              }))}
              onChange={(value) => {
                const size = Number(value)
                if (Number.isInteger(size) && size >= 8 && size <= 32)
                  updateMobilePreferences({ terminalFontSize: size })
              }}
            />
          )}
        </SettingsGroup>
      </SettingsScrollView>
    </SettingsPage>
  )
}
function PaletteOrb({ colors }: { colors: StudioThemeColors }) {
  return (
    <View
      accessible={false}
      style={{
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: colors.background,
        borderWidth: 2,
        borderColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          backgroundColor: colors.primary,
          opacity: 0.72,
          transform: [{ translateX: -4 }, { translateY: -4 }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: 14,
          height: 14,
          borderRadius: 7,
          backgroundColor: colors.signal,
          opacity: 0.65,
          right: 3,
          bottom: 3,
        }}
      />
    </View>
  )
}

function SkinCardBanner({ id, colors }: { id: StudioSkinId; colors: StudioSkinPreview }) {
  const isSharp =
    id === 'terminal' ||
    id === 'call-of-duty' ||
    id === 'blueprint' ||
    id === 'synthwave' ||
    id === 'arcade'
  const isLcars = id === 'star-trek-tng'
  const isGta6 = id === 'gta-6' || id === 'synthwave'
  const isWarcraft = id === 'warcraft'
  return (
    <View
      accessible={false}
      style={{
        height: 68,
        backgroundColor: colors.skyBottom,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        overflow: 'hidden',
      }}
    >
      {/* Top atmospheric sky wash */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 36,
          backgroundColor: colors.skyTop,
        }}
      />
      {/* Mini header strip */}
      <View
        style={{
          height: 14,
          backgroundColor: colors.surface,
          borderBottomWidth: isLcars || isGta6 ? 2 : 1,
          borderBottomColor: isGta6 ? colors.aurora : isLcars ? colors.accent : colors.border,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 8,
          gap: 4,
        }}
      >
        <View
          style={{
            width: 24,
            height: 3,
            borderRadius: isSharp ? 0 : 2,
            backgroundColor: colors.accent,
          }}
        />
        {isLcars && (
          <View
            style={{
              width: 14,
              height: 3,
              borderRadius: 2,
              backgroundColor: colors.aurora,
            }}
          />
        )}
      </View>
      {/* Mini workspace row */}
      <View style={{ flex: 1, flexDirection: 'row', gap: 6, padding: 6 }}>
        {isLcars ? (
          <View style={{ width: 12, gap: 2 }}>
            <View
              style={{
                flex: 1.8,
                borderTopLeftRadius: 6,
                borderBottomRightRadius: 2,
                backgroundColor: colors.accent,
              }}
            />
            <View style={{ flex: 1, backgroundColor: colors.frost }} />
            <View
              style={{
                flex: 1.4,
                borderBottomLeftRadius: 6,
                backgroundColor: colors.aurora,
              }}
            />
          </View>
        ) : (
          <View
            style={{
              width: 16,
              borderRadius: isSharp ? 0 : 4,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 2,
              gap: 2,
            }}
          >
            <View
              style={{
                height: 4,
                backgroundColor: colors.accent,
                opacity: 0.75,
                borderRadius: isSharp ? 0 : 2,
              }}
            />
            <View
              style={{
                height: 2,
                width: '75%',
                backgroundColor: colors.frost,
                opacity: 0.45,
              }}
            />
          </View>
        )}
        <View style={{ flex: 1, justifyContent: 'space-between', gap: 4 }}>
          <View
            style={{
              height: 15,
              borderRadius: isLcars ? 7 : isSharp ? 0 : 4,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              borderLeftWidth: isLcars ? 4 : 2.5,
              borderLeftColor: isLcars ? colors.aurora : isGta6 ? colors.frost : colors.accent,
              justifyContent: 'center',
              paddingHorizontal: 5,
            }}
          >
            <View
              style={{
                height: 2.5,
                width: '72%',
                borderRadius: isSharp ? 0 : 2,
                backgroundColor: colors.frost,
                opacity: 0.8,
              }}
            />
          </View>
          <View
            style={{
              height: 16,
              borderRadius: isLcars ? 8 : isSharp ? 0 : 5,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              borderTopWidth: id === 'none' ? 1 : 2,
              borderTopColor: id === 'none' ? colors.border : colors.accent,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 5,
            }}
          >
            <View
              style={{
                height: 2,
                width: '48%',
                backgroundColor: colors.frost,
                opacity: 0.4,
              }}
            />
            <View
              style={{
                width: 14,
                height: 7,
                borderRadius: isSharp || isWarcraft ? 2 : 4,
                backgroundColor: isWarcraft
                  ? compiledCharacterSkins.warcraft.dark.hex.action
                  : colors.accent,
              }}
            />
          </View>
        </View>
      </View>
      {isGta6 && (
        <View
          style={{
            position: 'absolute',
            top: 16,
            right: 8,
            width: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: colors.ridge,
            opacity: 0.72,
          }}
        />
      )}
    </View>
  )
}
