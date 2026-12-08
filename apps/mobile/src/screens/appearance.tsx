import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botLayouts, isBotLayout, moveNavItem, orderNavItems } from '@dovo/protocol'
import { SettingsScrollView } from './settings-search'
import { CircleCheck, CircleX, TriangleAlert } from 'lucide-react-native'
import { Pressable, View } from 'react-native'
import { studioThemeIds, studioThemes, type StudioThemeColors } from '@dovo/studio-core/themes'
import {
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
  useMobilePreferences,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { nerdFontFamily } from '@dovo/studio-core/fonts'
import { SettingsChoice as Choice } from './settings-controls'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useSettingsTheme as useTheme, SettingsPage } from './settings-theme'
import { SettingsGroup, SettingsSwitchRow } from './settings-group'
import { CodeThemeSettings } from './code-theme'
import { WorkspaceRowLayoutSettings } from '../workspace/row-layout-settings'

export default function AppearanceScreen() {
  const uiText = useInterfaceText()

  const { colors, styles, typography } = useTheme()
  const {
    theme,
    themePalette,
    skin,
    skinEffects,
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
  } = useMobilePreferences()
  const effectiveTerminalSize = terminalCustomFontSize
    ? terminalFontSize
    : Math.max(11, uiTextSize - 3)
  const previewFontFamily = typography?.fontFamily
  const previewMonoFamily = typography?.monospaceFontFamily
  return (
    <SettingsPage>
      <ScreenHeader title={uiText('Appearance')} />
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
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 12 }}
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
              { id: 'minimal', name: uiText('Minimal') },
              { id: 'compact', name: uiText('Compact') },
              { id: 'comfortable', name: uiText('Comfortable') },
            ]}
            onChange={(value) => {
              if (value === 'minimal' || value === 'compact' || value === 'comfortable')
                updateMobilePreferences({ threadDensity: value })
            }}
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
              [
                { id: 'tasks', label: 'Threads', alwaysVisible: true },
                { id: 'issues', label: 'Issues', alwaysVisible: false },
                { id: 'artifacts', label: 'Artifacts', alwaysVisible: false },
                { id: 'dashboards', label: 'Dashboards', alwaysVisible: false },
              ],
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
                        paddingHorizontal: 12,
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
              padding: 12,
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
                    backgroundColor: selected ? colors.selection : colors.background,
                    borderWidth: selected ? 1.5 : 1,
                    borderColor: selected ? colors.accent : colors.border,
                    opacity: pressed ? 0.78 : 1,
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
            {customSkins.map((custom) => {
              const selected = skin === custom.id
              const preview = customSkinPreview(custom)
              return (
                <View
                  key={custom.id}
                  style={{
                    width: '48%',
                    flexGrow: 1,
                    minWidth: 132,
                    borderRadius: 16,
                    padding: 12,
                    gap: 8,
                    backgroundColor: selected ? colors.selection : colors.background,
                    borderWidth: selected ? 1.5 : 1,
                    borderColor: selected ? colors.accent : colors.border,
                  }}
                >
                  <Pressable
                    testID={'Studio skin ' + custom.name}
                    accessibilityRole="radio"
                    accessibilityLabel={custom.name}
                    accessibilityHint={custom.description}
                    accessibilityState={{ checked: selected }}
                    aria-checked={selected}
                    onPress={() => updateMobilePreferences({ skin: custom.id })}
                    style={({ pressed }) => ({
                      gap: 10,
                      opacity: pressed ? 0.78 : 1,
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
                      <SkinOrb
                        id={custom.chromeStyle === 'sharp' ? 'terminal' : 'winter'}
                        colors={preview.light}
                      />
                      <SkinOrb
                        id={custom.chromeStyle === 'sharp' ? 'terminal' : 'winter'}
                        colors={preview.dark}
                      />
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
                        {custom.name}
                      </Text>
                      {selected && <Icon name="check" size={14} color={colors.accent} />}
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}
                    >
                      {custom.description}
                    </Text>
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
                    style={{ alignSelf: 'flex-end', paddingVertical: 2 }}
                  >
                    <Text style={[styles.muted, { fontSize: 12, color: colors.error }]}>
                      {uiText('Remove')}
                    </Text>
                  </Pressable>
                </View>
              )
            })}
          </View>
          {skin === 'winter' && (
            <Choice
              label={uiText('Snowfall')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Frost only') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Flurry') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
          {skin === 'summer' && (
            <Choice
              label={uiText('Sun & fireflies')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Sunlit only') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Fireflies') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
          {skin === 'terminal' && (
            <Choice
              label={uiText('CRT effects')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Clean CRT') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Matrix rain') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
          {resolveStudioSkin(skin, customSkins).kind === 'custom' && (
            <Choice
              label={uiText('Skin effects')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Chrome only') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Lively') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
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
              padding: 12,
            }}
          >
            {studioSkinIds.map((id) => {
              const option = studioSkins[id]
              const selected = skin === id
              return (
                <Pressable
                  key={id}
                  testID={'Studio skin ' + option.name}
                  accessibilityRole="radio"
                  accessibilityLabel={option.name}
                  accessibilityHint={option.description}
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  onPress={() => updateMobilePreferences({ skin: id })}
                  style={({ pressed }) => ({
                    width: '48%',
                    flexGrow: 1,
                    minWidth: 132,
                    borderRadius: 16,
                    padding: 12,
                    gap: 10,
                    backgroundColor: selected ? colors.selection : colors.background,
                    borderWidth: selected ? 1.5 : 1,
                    borderColor: selected ? colors.accent : colors.border,
                    opacity: pressed ? 0.78 : 1,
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
                    <SkinOrb id={id} colors={option.preview.light} />
                    <SkinOrb id={id} colors={option.preview.dark} />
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
                      {option.name}
                    </Text>
                    {selected && <Icon name="check" size={14} color={colors.accent} />}
                  </View>
                  <Text numberOfLines={2} style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                    {option.description}
                  </Text>
                </Pressable>
              )
            })}
            {customSkins.map((custom) => {
              const selected = skin === custom.id
              const preview = customSkinPreview(custom)
              return (
                <View
                  key={custom.id}
                  style={{
                    width: '48%',
                    flexGrow: 1,
                    minWidth: 132,
                    borderRadius: 16,
                    padding: 12,
                    gap: 8,
                    backgroundColor: selected ? colors.selection : colors.background,
                    borderWidth: selected ? 1.5 : 1,
                    borderColor: selected ? colors.accent : colors.border,
                  }}
                >
                  <Pressable
                    testID={'Studio skin ' + custom.name}
                    accessibilityRole="radio"
                    accessibilityLabel={custom.name}
                    accessibilityHint={custom.description}
                    accessibilityState={{ checked: selected }}
                    aria-checked={selected}
                    onPress={() => updateMobilePreferences({ skin: custom.id })}
                    style={({ pressed }) => ({
                      gap: 10,
                      opacity: pressed ? 0.78 : 1,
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
                      <SkinOrb
                        id={custom.chromeStyle === 'sharp' ? 'terminal' : 'winter'}
                        colors={preview.light}
                      />
                      <SkinOrb
                        id={custom.chromeStyle === 'sharp' ? 'terminal' : 'winter'}
                        colors={preview.dark}
                      />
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
                        {custom.name}
                      </Text>
                      {selected && <Icon name="check" size={14} color={colors.accent} />}
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}
                    >
                      {custom.description}
                    </Text>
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
                    style={{ alignSelf: 'flex-end', paddingVertical: 2 }}
                  >
                    <Text style={[styles.muted, { fontSize: 12, color: colors.error }]}>
                      {uiText('Remove')}
                    </Text>
                  </Pressable>
                </View>
              )
            })}
          </View>
          {skin === 'winter' && (
            <Choice
              label={uiText('Snowfall')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Frost only') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Flurry') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
          {skin === 'summer' && (
            <Choice
              label={uiText('Sun & fireflies')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Sunlit only') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Fireflies') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
          {skin === 'terminal' && (
            <Choice
              label={uiText('CRT effects')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Clean CRT') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Matrix rain') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
          )}
          {resolveStudioSkin(skin, customSkins).kind === 'custom' && (
            <Choice
              label={uiText('Skin effects')}
              value={skinEffects}
              items={[
                { id: 'minimal', name: uiText('Chrome only') },
                { id: 'gentle', name: uiText('Gentle') },
                { id: 'lively', name: uiText('Lively') },
              ]}
              onChange={(value) => {
                if (isStudioSkinEffects(value)) updateMobilePreferences({ skinEffects: value })
              }}
            />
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
              padding: 14,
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
              paddingHorizontal: 14,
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
                        height: 32,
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

function SkinOrb({ id, colors }: { id: StudioSkinId; colors: StudioSkinPreview }) {
  const isTerminal = id === 'terminal'
  return (
    <View
      accessible={false}
      style={{
        width: 34,
        height: 34,
        borderRadius: isTerminal ? 6 : 17,
        backgroundColor: colors.skyBottom,
        borderWidth: 2,
        borderColor: colors.accent,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 16,
          backgroundColor: colors.skyTop,
        }}
      />
      {id === 'winter' ? (
        <>
          <View
            style={{
              position: 'absolute',
              top: 6,
              left: 8,
              width: 5,
              height: 5,
              borderRadius: 2.5,
              backgroundColor: colors.flake,
              opacity: 0.9,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: 14,
              right: 7,
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.frost,
              opacity: 0.85,
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: 6,
              left: 12,
              width: 4,
              height: 4,
              borderRadius: 2,
              backgroundColor: colors.flake,
              opacity: 0.8,
            }}
          />
        </>
      ) : id === 'summer' ? (
        <>
          <View
            style={{
              position: 'absolute',
              top: 5,
              right: 6,
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: colors.frost,
              opacity: 0.95,
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              height: 9,
              backgroundColor: colors.ridge,
              opacity: 0.78,
            }}
          />
        </>
      ) : isTerminal ? (
        <>
          <View
            style={{
              position: 'absolute',
              top: 8,
              left: 6,
              width: 14,
              height: 2,
              backgroundColor: colors.accent,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: 14,
              left: 6,
              width: 10,
              height: 2,
              backgroundColor: colors.frost,
              opacity: 0.8,
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: 6,
              right: 6,
              width: 5,
              height: 7,
              backgroundColor: colors.accent,
            }}
          />
        </>
      ) : (
        <View
          style={{
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: colors.border,
            opacity: 0.65,
          }}
        />
      )}
    </View>
  )
}
