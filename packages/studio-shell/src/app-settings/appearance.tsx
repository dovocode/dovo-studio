import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botLayouts, moveNavItem, orderNavItems } from '@dovo/protocol'
import {
  buildAgentSkinPrompt,
  createCustomSkinFromBuiltin,
  customSkinEffectsCopy,
  customSkinPreview,
  fontStack,
  parseCustomStudioSkin,
  readAppPreferences,
  removeCustomStudioSkin,
  resolveStudioSkin,
  slugifyCustomSkinId,
  systemAppFont,
  systemMonoFont,
  nerdFontFamily,
  studioSkinIds,
  studioSkins,
  studioThemeIds,
  studioThemes,
  updateAppPreferences,
  upsertCustomStudioSkin,
  useAppPreferences,
  type BuiltinStudioSkinId,
  type CustomSkinBadgeIcon,
  type CustomStudioSkin,
  type StudioSkinPreview,
  type StudioThemeColors,
} from '@dovo/studio-core'
import {
  Anchor,
  ArrowDown,
  ArrowUp,
  Check,
  CircleCheck,
  CircleX,
  Compass,
  Copy,
  Cpu,
  Crosshair,
  Crown,
  Download,
  Feather,
  Flower2,
  Leaf,
  MessageCircleQuestion,
  Minus,
  Moon,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react'
import {
  playSkinSound,
  resolveSkinSoundPack,
  skinAudioCredits,
  skinSoundPackLabel,
  type SkinSoundEvent,
} from '@dovo/studio-core/skin-audio'
import { useEffect, useId, useRef, useState } from 'react'
import { Button, Disclosure, Input } from '@dovo/studio-ui'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { SettingsSelect } from './settings-select'
import { CodeThemeSettings } from './code-theme'
import { SkinStudioEditor } from './skin-studio'
import { SafeSkinSvg } from '../safe-skin-svg'
import { customSkinBadgeIconMap } from '../title-bar'
import { WorkspaceRowLayoutSettings } from '@dovo/studio-ui/workspace-row-layout'

export default function AppearanceSettings() {
  const uiText = useInterfaceText()

  const {
    botLayout,
    botsInThreads,
    botsOverviewEnabled,
    hiddenNavSections,
    navSectionOrder,
    threadDensity,
    theme,
    themePalette,
    materialSkin,
    density,
    skin,
    skinEffects,
    skinAudio,
    skinAudioVolume,
    customSkins,
    themeGlow,
    themeGradients,
    textSize,
    motion,
    highContrast,
    syncAppearanceAcrossDevices,
    colorVision,
    chatWidth,
    appFontFamily,
    codeFontFamily,
    terminalFontFamily,
    terminalFontSize,
  } = useAppPreferences()
  const terminalSizeId = useId()
  const [terminalSizeInput, setTerminalSizeInput] = useState<string | null>(null)
  const [skinIdea, setSkinIdea] = useState('')
  const [sectionFilter, setSectionFilter] = useState<
    'all' | 'theme' | 'layout' | 'typography' | 'accessibility' | 'skins'
  >('all')
  const [skinFilter, setSkinFilter] = useState<
    'all' | 'seasonal' | 'gaming' | 'scifi' | 'stylistic' | 'custom'
  >('all')
  const [skinPreviewMode, setSkinPreviewMode] = useState<'dark' | 'light' | null>(null)
  const systemDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  const effectiveSkinPreviewMode: 'dark' | 'light' =
    skinPreviewMode ??
    (theme === 'light' ? 'light' : theme === 'dark' ? 'dark' : systemDark ? 'dark' : 'light')
  const [importOpen, setImportOpen] = useState(false)
  const [skinJsonInput, setSkinJsonInput] = useState('')
  const [skinImportError, setSkinImportError] = useState('')
  const [copiedSkinId, setCopiedSkinId] = useState<string | null>(null)
  const [studioDraft, setStudioDraft] = useState<{
    skin: CustomStudioSkin
    isEditing: boolean
  } | null>(null)
  const skinJsonFileRef = useRef<HTMLInputElement | null>(null)
  const [auditionCue, setAuditionCue] = useState<SkinSoundEvent | null>(null)
  const suiteTimersRef = useRef<number[]>([])

  function stopAudioSuite() {
    for (const timer of suiteTimersRef.current) window.clearTimeout(timer)
    suiteTimersRef.current = []
    setAuditionCue(null)
  }

  useEffect(() => stopAudioSuite, [skin])

  function toggleAudioSuite() {
    if (auditionCue !== null) {
      stopAudioSuite()
      return
    }
    const sequence: readonly (readonly [SkinSoundEvent, number])[] = [
      ['activate', 0],
      ['click', 720],
      ['send', 1120],
      ['done', 1840],
      ['input', 2680],
      ['error', 3420],
    ]
    const volume = skinAudioVolume > 0 ? skinAudioVolume : 0.5
    const pack = activeSoundPack
    for (const [cue, delayMs] of sequence) {
      const id = window.setTimeout(() => {
        setAuditionCue(cue)
        playSkinSound(cue, { pack, volume, minIntervalMs: 0 })
      }, delayMs)
      suiteTimersRef.current.push(id)
    }
    suiteTimersRef.current.push(
      window.setTimeout(() => {
        suiteTimersRef.current = []
        setAuditionCue(null)
      }, 4150),
    )
  }
  const invalidTerminalSize =
    terminalSizeInput !== null &&
    (!/^\d+$/.test(terminalSizeInput) ||
      Number(terminalSizeInput) < 8 ||
      Number(terminalSizeInput) > 32)
  function stepTerminalFontSize(step: number) {
    setTerminalSizeInput(null)
    updateAppPreferences({ terminalFontSize: terminalFontSize + step })
  }
  const selectedPalette = studioThemes[themePalette]
  const resolvedSkin = resolveStudioSkin(skin, customSkins)
  const activeSoundPack = resolveSkinSoundPack(skin, customSkins)
  const activeSkinEffects =
    resolvedSkin.kind === 'custom'
      ? customSkinEffectsCopy(resolvedSkin.skin)
      : resolvedSkin.skin.effects

  function selectSkin(nextSkin: typeof skin) {
    stopAudioSuite()
    updateAppPreferences({ skin: nextSkin })
  }

  function launchSkinAgent(ideaOverride?: string) {
    const prompt = buildAgentSkinPrompt(ideaOverride ?? skinIdea)
    window.dispatchEvent(new CustomEvent('dovo:start-agent-prompt', { detail: { prompt } }))
  }

  function importSkinJson(overrideText?: string) {
    setSkinImportError('')
    try {
      const parsed = parseCustomStudioSkin(overrideText ?? skinJsonInput, 'import')
      const nextCustomSkins = upsertCustomStudioSkin(readAppPreferences().customSkins, parsed)
      updateAppPreferences({ customSkins: nextCustomSkins, skin: parsed.id })
      setSkinJsonInput('')
      setImportOpen(false)
    } catch (cause) {
      setSkinImportError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  function saveStudioSkin(saved: CustomStudioSkin) {
    const nextCustomSkins = upsertCustomStudioSkin(readAppPreferences().customSkins, saved)
    updateAppPreferences({ customSkins: nextCustomSkins, skin: saved.id })
    setStudioDraft(null)
  }

  function removeCustomSkin(id: string) {
    const current = readAppPreferences()
    updateAppPreferences({
      customSkins: removeCustomStudioSkin(current.customSkins, id),
      ...(current.skin === id ? { skin: 'none' } : {}),
    })
    if (studioDraft?.skin.id === id) setStudioDraft(null)
  }

  function copyCustomSkinJson(custom: CustomStudioSkin) {
    void navigator.clipboard?.writeText(JSON.stringify(custom, null, 2))
    setCopiedSkinId(custom.id)
    setTimeout(() => setCopiedSkinId((current) => (current === custom.id ? null : current)), 1800)
  }

  function exportCustomSkinJson(custom: CustomStudioSkin) {
    const blob = new Blob([JSON.stringify(custom, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${custom.id}.dovo-skin.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <SettingsPage local title={uiText('Appearance')} description="How Dovo looks on this device.">
      <div
        role="tablist"
        aria-label="Appearance sections"
        className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3"
      >
        {(
          [
            ['all', 'All'],
            ['theme', 'Theme & colors'],
            ['layout', 'Layout & navigation'],
            ['typography', 'Fonts & terminal'],
            ['accessibility', 'Accessibility'],
            ['skins', 'Skins & effects'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={sectionFilter === id}
            onClick={() => setSectionFilter(id)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              sectionFilter === id
                ? 'bg-surface-selection text-foreground'
                : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className={sectionFilter === 'all' || sectionFilter === 'theme' ? 'space-y-6' : 'hidden'}
      >
        <SettingsGroup
          title={uiText('Theme')}
          description="Choose your scheme and palette, then fine-tune the highlights."
        >
          <SettingRow
            label="Color scheme"
            description="System follows your computer’s light or dark mode."
          >
            <SettingsSelect
              label="Color scheme"
              value={theme}
              options={[
                ['dark', 'Dark'],
                ['light', 'Light'],
                ['system', 'System'],
              ]}
              onChange={(theme) => updateAppPreferences({ theme })}
            />
          </SettingRow>
          <SettingRow
            label="Surface material"
            description="Control physical surface optics, refraction, bevels, and corner geometry independently of color."
          >
            <SettingsSelect
              label="Surface material"
              value={materialSkin}
              options={[
                ['solid', 'Solid Matte'],
                ['liquid-glass', 'Liquid Glass'],
                ['machined', 'Tactile Machined'],
                ['swiss-editorial', 'Swiss Editorial'],
              ]}
              onChange={(materialSkin) => updateAppPreferences({ materialSkin })}
            />
          </SettingRow>
          <SettingRow
            label="Spatial density"
            description="Scale control heights, module padding, and table row rhythm together."
          >
            <SettingsSelect
              label="Spatial density"
              value={density}
              options={[
                ['compact', 'Compact'],
                ['comfortable', 'Comfortable'],
                ['spacious', 'Spacious'],
              ]}
              onChange={(density) => updateAppPreferences({ density })}
            />
          </SettingRow>
          <SettingRow
            label="Sync appearance across devices"
            description="Opt in to sync color scheme and density with your paired phone and computers."
          >
            <Toggle
              label="Sync appearance across devices"
              checked={syncAppearanceAcrossDevices}
              onChange={(checked) => updateAppPreferences({ syncAppearanceAcrossDevices: checked })}
            />
          </SettingRow>
          <SettingRow
            label="Color palette"
            description={`${selectedPalette.name} · ${selectedPalette.description}`}
          >
            <span
              role="img"
              aria-label={`Current color palette: ${selectedPalette.name}`}
              className="flex w-full overflow-hidden rounded-md border"
            >
              <PalettePreview colors={selectedPalette.dark} />
              <PalettePreview colors={selectedPalette.light} />
            </span>
          </SettingRow>
          <Disclosure
            title="Browse palettes"
            data-setting-label="Color palette choices"
            className="pb-3"
          >
            <fieldset className="min-w-0">
              <legend className="sr-only">Color palette</legend>
              <p className="mb-3 text-xs text-muted-foreground">
                Each palette includes light and dark colors.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {studioThemeIds.map((id) => {
                  const palette = studioThemes[id]
                  return (
                    <label
                      key={id}
                      className={`relative min-w-0 cursor-pointer rounded-lg border p-2.5 focus-within:ring-2 focus-within:ring-ring ${themePalette === id ? 'border-primary outline-1 outline-offset-1 outline-primary/60 bg-[var(--studio-selected-fill)] [background-image:var(--studio-selected-gradient)] [box-shadow:var(--studio-glow)]' : 'border-border/60 bg-background/60 hover:border-muted-foreground/60 hover:bg-muted/50'}`}
                    >
                      <input
                        type="radio"
                        name="theme-palette"
                        value={id}
                        aria-label={palette.name}
                        checked={themePalette === id}
                        onChange={() => updateAppPreferences({ themePalette: id })}
                        className="sr-only"
                      />
                      <span
                        className="mb-2 flex overflow-hidden rounded-md border"
                        aria-hidden="true"
                      >
                        <PalettePreview colors={palette.dark} />
                        <PalettePreview colors={palette.light} />
                      </span>
                      <span className="flex items-center justify-between gap-1 text-xs font-medium">
                        {palette.name}
                        <span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
                          {themePalette === id && (
                            <>
                              <span className="text-[10px] font-normal">Selected</span>
                              <Check className="size-3.5" aria-hidden="true" />
                            </>
                          )}
                        </span>
                      </span>
                      <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                        {palette.description}
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          </Disclosure>
          <SettingRow
            label="Glow"
            description="A soft theme-colored glow around highlighted controls. Off removes the glow."
          >
            <div className="flex w-full items-center gap-3">
              <input
                type="range"
                aria-label="Glow intensity"
                min={0}
                max={1}
                step={0.05}
                value={themeGlow}
                aria-valuetext={themeGlow === 0 ? 'Off' : `${Math.round(themeGlow * 100)} percent`}
                onChange={(event) =>
                  updateAppPreferences({ themeGlow: event.currentTarget.valueAsNumber })
                }
                className="h-5 min-w-0 flex-1 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              />
              <output className="w-10 shrink-0 text-right text-xs tabular-nums" aria-hidden="true">
                {themeGlow === 0 ? 'Off' : `${Math.round(themeGlow * 100)}%`}
              </output>
            </div>
          </SettingRow>
          <SettingRow
            label="Gradients"
            description="Use gradient highlights on buttons and surfaces."
          >
            <Toggle
              label="Gradients"
              checked={themeGradients}
              onChange={(themeGradients) => updateAppPreferences({ themeGradients })}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div
        className={sectionFilter === 'all' || sectionFilter === 'layout' ? 'space-y-6' : 'hidden'}
      >
        <SettingsGroup title="Layout">
          <SettingRow label={uiText('Workspace rows')}>
            <WorkspaceRowLayoutSettings />
          </SettingRow>
          <SettingRow
            label="Bots in thread overview"
            description="Show Bots above thread groups in Threads and Unified."
          >
            <Toggle
              label="Bots in thread overview"
              checked={botsInThreads}
              onChange={(botsInThreads) => updateAppPreferences({ botsInThreads })}
            />
          </SettingRow>
          <SettingRow
            label="Separate Bots overview"
            description="Show Bots as a separate item in the navigation sidebar."
          >
            <Toggle
              label="Separate Bots overview"
              checked={botsOverviewEnabled}
              onChange={(botsOverviewEnabled) => updateAppPreferences({ botsOverviewEnabled })}
            />
          </SettingRow>
          <SettingRow
            label="Bot layout"
            description="Show Bots as a horizontal row, a grid, or a list."
          >
            <SettingsSelect
              label="Bot layout"
              value={botLayout}
              options={botLayouts.map(({ id, name }) => [id, name] as const)}
              onChange={(botLayout) => updateAppPreferences({ botLayout })}
            />
          </SettingRow>
          <SettingRow
            label="Thread density"
            description="Minimal uses single-line rows. Compact uses balanced two-line rows. Comfortable adds breathing room and extra context."
          >
            <SettingsSelect
              label="Thread density"
              value={threadDensity}
              options={[
                ['minimal', 'Minimal'],
                ['compact', 'Compact'],
                ['comfortable', 'Comfortable'],
              ]}
              onChange={(threadDensity) => updateAppPreferences({ threadDensity })}
            />
          </SettingRow>
        </SettingsGroup>
        <datalist id="app-fonts">
          {['system-ui', 'Arial', 'Helvetica Neue', 'Georgia', 'serif'].map((font) => (
            <option key={font} value={font} />
          ))}
        </datalist>
        <datalist id="mono-fonts">
          {[
            nerdFontFamily,
            'SF Mono',
            'Menlo',
            'Consolas',
            'Cascadia Code',
            'Fira Code',
            'monospace',
          ].map((font) => (
            <option key={font} value={font} />
          ))}
        </datalist>
      </div>
      <div
        className={
          sectionFilter === 'all' || sectionFilter === 'typography' ? 'space-y-6' : 'hidden'
        }
      >
        <SettingsGroup title="Text">
          <SettingRow
            label="App font"
            description="Enter an installed font’s family name, or choose a suggestion. Empty uses the default."
          >
            <Input
              aria-label="App font"
              className="w-full"
              list="app-fonts"
              placeholder="Default"
              value={appFontFamily}
              maxLength={100}
              onChange={(event) => updateAppPreferences({ appFontFamily: event.target.value })}
            />
          </SettingRow>
          <SettingRow
            label="Code font"
            description="For code blocks and diffs. JetBrains Mono Nerd Font is included; other fonts must be installed."
          >
            <Input
              aria-label="Code font"
              className="w-full"
              list="mono-fonts"
              placeholder="System monospace"
              value={codeFontFamily}
              maxLength={100}
              onChange={(event) => updateAppPreferences({ codeFontFamily: event.target.value })}
            />
          </SettingRow>
          <SettingRow label="Text size" description="Scales text and spacing across the app.">
            <SettingsSelect
              label="Text size"
              value={textSize}
              options={[
                ['small', 'Small'],
                ['default', 'Default'],
                ['large', 'Large'],
              ]}
              onChange={(textSize) => updateAppPreferences({ textSize })}
            />
          </SettingRow>
          <div
            role="group"
            aria-label="Font previews"
            className="grid min-w-0 gap-3 py-3 sm:grid-cols-2"
          >
            <div className="min-w-0 rounded-lg border bg-background/50 p-3">
              <p className="mb-2 text-[11px] font-medium text-muted-foreground">App font preview</p>
              <p
                className="break-words text-sm leading-relaxed"
                style={{ fontFamily: fontStack(appFontFamily, systemAppFont) }}
              >
                A clear view of your next idea.
              </p>
            </div>
            <div className="min-w-0 rounded-lg border bg-background/50 p-3">
              <p className="mb-2 text-[11px] font-medium text-muted-foreground">
                Code font preview
              </p>
              <code
                className="block break-words text-xs leading-relaxed"
                style={{ fontFamily: fontStack(codeFontFamily, systemMonoFont) }}
              >
                {'const message = "Hello, Dovo";'}
              </code>
            </div>
          </div>
        </SettingsGroup>
        <SettingsGroup
          title={uiText('Terminal')}
          description="Changes apply to open terminals without restarting them."
        >
          <SettingRow
            label="Terminal font"
            description="JetBrains Mono Nerd Font includes developer icons. Empty uses system monospace."
          >
            <Input
              aria-label="Terminal font"
              className="w-full"
              list="mono-fonts"
              placeholder="System monospace"
              value={terminalFontFamily}
              maxLength={100}
              onChange={(event) => updateAppPreferences({ terminalFontFamily: event.target.value })}
            />
          </SettingRow>
          <SettingRow
            label="Terminal font size"
            description="Whole pixels, from 8 to 32. Invalid or empty entries revert when you leave the field."
          >
            <div className="w-full space-y-1.5">
              <div className="flex w-full items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label="Decrease terminal font size"
                  disabled={terminalFontSize <= 8}
                  onClick={() => stepTerminalFontSize(-1)}
                >
                  <Minus className="size-4" aria-hidden="true" />
                </Button>
                <Input
                  aria-label="Terminal font size"
                  aria-invalid={invalidTerminalSize}
                  aria-describedby={invalidTerminalSize ? `${terminalSizeId}-error` : undefined}
                  type="number"
                  min={8}
                  max={32}
                  step={1}
                  className="studio-terminal-size-input min-w-0 flex-1 text-center tabular-nums"
                  value={terminalSizeInput ?? String(terminalFontSize)}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setTerminalSizeInput(value)
                    const size = Number(value)
                    if (/^\d+$/.test(value) && size >= 8 && size <= 32)
                      updateAppPreferences({ terminalFontSize: size })
                  }}
                  onBlur={() => setTerminalSizeInput(null)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault()
                      setTerminalSizeInput(null)
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label="Increase terminal font size"
                  disabled={terminalFontSize >= 32}
                  onClick={() => stepTerminalFontSize(1)}
                >
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              </div>
              {invalidTerminalSize && (
                <p id={`${terminalSizeId}-error`} className="text-xs text-destructive">
                  Enter a whole number from 8 to 32.
                </p>
              )}
            </div>
          </SettingRow>
          <div
            className="my-3 overflow-x-auto rounded-lg border bg-background/50 px-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            role="region"
            tabIndex={0}
            aria-label="Terminal font preview"
          >
            <p className="mb-2 text-[11px] font-medium text-muted-foreground">
              Terminal preview · {terminalFontSize} px
            </p>
            <p
              className="w-max leading-relaxed"
              style={{
                fontFamily: fontStack(terminalFontFamily, systemMonoFont),
                fontSize: terminalFontSize,
              }}
              aria-hidden="true"
            >
              {terminalFontFamily === nerdFontFamily
                ? '❯ ~ git status  \ue0a0 main  \uf07b src  \uf121 code'
                : '$ git status · main · src · code'}
            </p>
          </div>
        </SettingsGroup>
      </div>
      <div
        className={sectionFilter === 'all' || sectionFilter === 'layout' ? 'space-y-6' : 'hidden'}
      >
        <SettingsGroup title="Conversation">
          <SettingRow
            label="Chat width"
            description="How wide conversations grow on large screens."
          >
            <SettingsSelect
              label="Chat width"
              value={chatWidth}
              options={[
                ['standard', 'Standard'],
                ['wide', 'Wide'],
                ['full', 'Full width'],
              ]}
              onChange={(chatWidth) => updateAppPreferences({ chatWidth })}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div
        className={
          sectionFilter === 'all' || sectionFilter === 'accessibility' ? 'space-y-6' : 'hidden'
        }
      >
        <SettingsGroup
          title={uiText('Accessibility')}
          description="Status icons and labels remain visible in every color mode."
        >
          <SettingRow
            label="Status colors"
            description={
              <>
                Normal colors or GitHub’s colorblind palette for statuses and diffs.
                <span
                  role="group"
                  className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-xs"
                  aria-label="Status color preview"
                >
                  <span className="inline-flex items-center gap-1 text-status-success">
                    <CircleCheck className="size-3.5" aria-hidden="true" />
                    Finished
                  </span>
                  <span className="inline-flex items-center gap-1 text-status-error">
                    <CircleX className="size-3.5" aria-hidden="true" />
                    Failed
                  </span>
                  <span className="inline-flex items-center gap-1 text-status-warning">
                    <MessageCircleQuestion className="size-3.5" aria-hidden="true" />
                    Needs input
                  </span>
                </span>
              </>
            }
          >
            <SettingsSelect
              label="Status colors"
              value={colorVision}
              options={[
                ['default', 'Normal'],
                ['blue-orange', 'GitHub colorblind'],
              ]}
              onChange={(colorVision) => updateAppPreferences({ colorVision })}
            />
          </SettingRow>
          <SettingRow
            label="Higher contrast"
            description="Stronger text, borders, controls and status colors with neutral surfaces."
          >
            <Toggle
              label="Higher contrast"
              checked={highContrast}
              onChange={(highContrast) => updateAppPreferences({ highContrast })}
            />
          </SettingRow>
          <SettingRow
            label="Animations"
            description="System follows your computer’s Reduce motion setting, including conversation scrolling."
          >
            <SettingsSelect
              label="Animations"
              value={motion}
              options={[
                ['system', 'System'],
                ['reduce', 'Reduce'],
              ]}
              onChange={(motion) => updateAppPreferences({ motion })}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div
        className={sectionFilter === 'all' || sectionFilter === 'theme' ? 'space-y-6' : 'hidden'}
      >
        <CodeThemeSettings />
      </div>
      <div
        className={sectionFilter === 'all' || sectionFilter === 'layout' ? 'space-y-6' : 'hidden'}
      >
        <SettingsGroup
          advanced
          title="Navigation entries"
          description="Hide or reorder navigation entries on this device and restore defaults anytime."
        >
          {(() => {
            const allEntries = orderNavItems(
              [
                { id: 'tasks', label: 'Threads', alwaysVisible: true },
                { id: 'browser', label: 'Browser', alwaysVisible: false },
                { id: 'terminals', label: 'Terminals', alwaysVisible: false },
                { id: 'pulls', label: 'Pull requests', alwaysVisible: false },
                { id: 'issues', label: 'Issues', alwaysVisible: false },
                { id: 'pipelines', label: 'Pipelines', alwaysVisible: false },
                { id: 'jobs', label: 'Automations', alwaysVisible: false },
                { id: 'artifacts', label: 'Artifacts', alwaysVisible: false },
                { id: 'dashboards', label: 'Dashboards', alwaysVisible: false },
              ],
              navSectionOrder,
            )
            const currentIds = allEntries.map((entry) => entry.id)
            return (
              <>
                {allEntries.map((entry, index) => {
                  const visible = entry.alwaysVisible || !hiddenNavSections.includes(entry.id)
                  return (
                    <SettingRow key={entry.id} label={entry.label}>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={`Move ${entry.label} up`}
                          disabled={index === 0}
                          onClick={() =>
                            updateAppPreferences({
                              navSectionOrder: moveNavItem(currentIds, entry.id, 'up'),
                            })
                          }
                        >
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={`Move ${entry.label} down`}
                          disabled={index === allEntries.length - 1}
                          onClick={() =>
                            updateAppPreferences({
                              navSectionOrder: moveNavItem(currentIds, entry.id, 'down'),
                            })
                          }
                        >
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        </Button>
                        {!entry.alwaysVisible && (
                          <Toggle
                            label={`Show ${entry.label}`}
                            checked={visible}
                            onChange={(checked) =>
                              updateAppPreferences({
                                hiddenNavSections: checked
                                  ? hiddenNavSections.filter((item) => item !== entry.id)
                                  : [...new Set([...hiddenNavSections, entry.id])],
                              })
                            }
                          />
                        )}
                      </div>
                    </SettingRow>
                  )
                })}
                {(navSectionOrder.length > 0 || hiddenNavSections.length > 0) && (
                  <SettingRow label="Reset navigation">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        updateAppPreferences({ navSectionOrder: [], hiddenNavSections: [] })
                      }
                    >
                      Reset defaults
                    </Button>
                  </SettingRow>
                )}
              </>
            )
          })()}
        </SettingsGroup>
      </div>
      <div
        className={sectionFilter === 'all' || sectionFilter === 'skins' ? 'space-y-6' : 'hidden'}
      >
        <SettingsGroup
          title="Skin"
          description="Full-app themes with bespoke chrome, atmosphere, motion, optional CC0 sound packs, and deep custom skins with fonts, surfaces, and SVGs. Off by default."
        >
          {resolvedSkin.id !== 'none' && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--studio-selected-fill)] px-4 py-3">
              <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-card shadow-xs">
                  {resolvedSkin.kind === 'custom' ? (
                    resolvedSkin.skin.svg?.brandIcon ? (
                      <SafeSkinSvg
                        markup={resolvedSkin.skin.svg.brandIcon}
                        idPrefix={`active-${resolvedSkin.skin.id}`}
                        className="size-4"
                      />
                    ) : (
                      <CustomSkinIcon
                        icon={resolvedSkin.skin.badgeIcon}
                        color={resolvedSkin.skin.dark.accent}
                        className="size-4"
                      />
                    )
                  ) : (
                    <BuiltinSkinBadgeIcon id={resolvedSkin.id} />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                    <span>{resolvedSkin.skin.name}</span>
                    <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      Active
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {resolvedSkin.skin.description}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[11px]"
                  data-skin-audio-audition="true"
                  aria-label={`Audition active ${resolvedSkin.skin.name} sound`}
                  onClick={() =>
                    playSkinSound('activate', {
                      pack: activeSoundPack,
                      volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                      minIntervalMs: 0,
                    })
                  }
                >
                  <Volume2 className="mr-1 size-3" aria-hidden="true" />
                  Sound
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => updateAppPreferences({ skin: 'none' })}
                >
                  <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                  Reset
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div
              data-skin-segmented="true"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border/60 bg-background/60 p-0.5"
              role="group"
              aria-label="Filter skins"
            >
              {(
                [
                  ['all', 'All', studioSkinIds.length + customSkins.length],
                  [
                    'seasonal',
                    'Seasonal',
                    studioSkinIds.filter((id) => studioSkins[id].category === 'seasonal').length,
                  ],
                  [
                    'gaming',
                    'Gaming',
                    studioSkinIds.filter((id) => studioSkins[id].category === 'gaming').length,
                  ],
                  [
                    'scifi',
                    'Sci-Fi',
                    studioSkinIds.filter((id) => studioSkins[id].category === 'scifi').length,
                  ],
                  [
                    'stylistic',
                    'Stylistic',
                    studioSkinIds.filter((id) => studioSkins[id].category === 'stylistic').length,
                  ],
                  ...(customSkins.length > 0
                    ? ([['custom', 'Custom', customSkins.length]] as const)
                    : []),
                ] as const
              ).map(([filterId, label, count]) => {
                const active = skinFilter === filterId
                return (
                  <button
                    key={filterId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSkinFilter(filterId)}
                    className={`inline-flex items-center gap-1.5 rounded-md border border-transparent px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-primary/15 text-foreground shadow-xs'
                        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`rounded-full px-1 text-[9.5px] tabular-nums ${
                        active
                          ? 'bg-primary/20 text-foreground'
                          : 'bg-muted/80 text-muted-foreground'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                )
              })}
            </div>
            <div
              data-skin-segmented="true"
              className="inline-flex items-center gap-0.5 rounded-lg border border-border/60 bg-background/60 p-0.5"
              role="group"
              aria-label="Skin preview mode"
            >
              {(
                [
                  ['dark', 'Dark', Moon],
                  ['light', 'Light', Sun],
                ] as const
              ).map(([modeId, label, ModeIcon]) => {
                const active = effectiveSkinPreviewMode === modeId
                return (
                  <button
                    key={modeId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSkinPreviewMode(modeId)}
                    className={`inline-flex items-center gap-1 rounded-md border border-transparent px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-primary/15 text-foreground shadow-xs'
                        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                    }`}
                  >
                    <ModeIcon className="size-3" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <fieldset className="min-w-0 px-4 py-3.5" data-setting-label="Skin">
            <legend className="sr-only">Skin</legend>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,236px),1fr))] gap-3.5">
              {studioSkinIds
                .filter((id) => {
                  if (skinFilter === 'all') return true
                  if (skinFilter === 'custom') return false
                  return studioSkins[id].category === skinFilter || id === 'none'
                })
                .map((id) => {
                  const option = studioSkins[id]
                  const selected = skin === id
                  const categoryLabel = skinCategoryLabel(option.category)
                  const stageColors = option.preview[effectiveSkinPreviewMode]
                  const cardAccent = stageColors.accent
                  return (
                    <div
                      key={id}
                      className={`group relative flex min-w-0 flex-col overflow-hidden rounded-xl border transition-all duration-150 focus-within:ring-2 focus-within:ring-ring ${
                        selected
                          ? 'bg-[var(--studio-selected-fill)] shadow-sm'
                          : 'border-border/70 bg-background/50 hover:-translate-y-0.5 hover:border-muted-foreground/60 hover:shadow-sm'
                      }`}
                      style={
                        selected
                          ? {
                              borderColor: cardAccent,
                              boxShadow: `0 0 0 1px ${cardAccent}, 0 10px 24px -16px ${cardAccent}`,
                            }
                          : undefined
                      }
                    >
                      <label className="flex flex-1 cursor-pointer flex-col">
                        <input
                          type="radio"
                          name="studio-skin"
                          value={id}
                          aria-label={option.name}
                          checked={selected}
                          onChange={() => selectSkin(id)}
                          className="sr-only"
                        />
                        <span
                          className="relative block border-b border-border/50"
                          aria-hidden="true"
                        >
                          <SkinStagePreview
                            id={id}
                            colors={stageColors}
                            mode={effectiveSkinPreviewMode}
                          />
                          <span className="pointer-events-none absolute top-2 right-2 z-20 flex items-center gap-1">
                            {selected ? (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-sm"
                                style={{
                                  backgroundColor: cardAccent,
                                  color:
                                    id === 'gta-6' ||
                                    (effectiveSkinPreviewMode === 'light' && id !== 'none')
                                      ? 'var(--ink-on-accent)'
                                      : stageColors.skyTop,
                                }}
                              >
                                <Check className="size-2.5" aria-hidden="true" />
                                Active
                              </span>
                            ) : (
                              categoryLabel && (
                                <span
                                  className="rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur-sm"
                                  style={{
                                    borderColor:
                                      'color-mix(in oklch, var(--ink-primary) 18%, transparent)',
                                    backgroundColor:
                                      'color-mix(in oklch, var(--surface-l0-canvas) 68%, transparent)',
                                    color: 'var(--ink-primary)',
                                  }}
                                >
                                  {categoryLabel}
                                </span>
                              )
                            )}
                          </span>
                        </span>
                        <span className="flex flex-1 flex-col p-3">
                          <span className="flex items-center justify-between gap-2">
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border/60 bg-card">
                                <BuiltinSkinBadgeIcon id={id} />
                              </span>
                              <span
                                className={`truncate text-xs font-semibold ${skinTitleClass(id)}`}
                              >
                                {option.name}
                              </span>
                            </span>
                            <span
                              className={`flex shrink-0 items-center gap-1 ${id !== 'none' ? 'pr-7' : ''}`}
                              aria-hidden="true"
                            >
                              {[
                                stageColors.skyTop,
                                stageColors.accent,
                                stageColors.aurora,
                                stageColors.frost,
                              ].map((swatch, idx) => (
                                <span
                                  key={idx}
                                  className="size-2 rounded-full border border-border-strong"
                                  style={{ backgroundColor: swatch }}
                                />
                              ))}
                            </span>
                          </span>
                          <span className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                            {option.description}
                          </span>
                        </span>
                      </label>
                      {id !== 'none' && (
                        <>
                          <button
                            type="button"
                            data-skin-audio-audition="true"
                            aria-label={`Audition ${option.name} sound`}
                            title={`Play ${option.name} audio preview`}
                            onClick={() =>
                              playSkinSound('activate', {
                                pack: resolveSkinSoundPack(id, customSkins),
                                volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                                minIntervalMs: 0,
                              })
                            }
                            className="absolute top-[125px] right-2.5 z-20 flex size-6 items-center justify-center rounded-md border border-border/60 bg-card/90 text-muted-foreground transition-colors hover:border-primary/60 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <Volume2 className="size-3" aria-hidden="true" />
                          </button>
                          <div className="flex items-center justify-end border-t border-border/40 px-2.5 py-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                              aria-label={`Customize ${option.name}`}
                              onClick={() => {
                                setImportOpen(false)
                                setStudioDraft({
                                  skin: createCustomSkinFromBuiltin(id),
                                  isEditing: false,
                                })
                              }}
                            >
                              <SlidersHorizontal className="mr-1 size-3" aria-hidden="true" />
                              Customize
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  )
                })}
              {(skinFilter === 'all' || skinFilter === 'custom') &&
                customSkins.map((custom) => {
                  const selected = resolvedSkin.kind === 'custom' && resolvedSkin.id === custom.id
                  const preview = customSkinPreview(custom)
                  const stageColors = preview[effectiveSkinPreviewMode]
                  const cardAccent = custom[effectiveSkinPreviewMode].accent
                  return (
                    <div
                      key={custom.id}
                      className={`group relative flex min-w-0 flex-col overflow-hidden rounded-xl border transition-all duration-150 focus-within:ring-2 focus-within:ring-ring ${
                        selected
                          ? 'bg-[var(--studio-selected-fill)] [background-image:var(--studio-selected-gradient)] shadow-md'
                          : 'border-border/70 bg-background/65 hover:-translate-y-0.5 hover:border-muted-foreground/70 hover:shadow-md'
                      }`}
                      style={
                        selected
                          ? {
                              borderColor: cardAccent,
                              boxShadow: `0 0 0 1px ${cardAccent}, 0 10px 26px -14px ${cardAccent}`,
                            }
                          : undefined
                      }
                    >
                      <label className="flex flex-1 cursor-pointer flex-col">
                        <input
                          type="radio"
                          name="studio-skin"
                          value={custom.id}
                          aria-label={custom.name}
                          checked={selected}
                          onChange={() => selectSkin(custom.id)}
                          className="sr-only"
                        />
                        <span
                          className="relative block border-b border-border/60"
                          aria-hidden="true"
                        >
                          <SkinStagePreview
                            id={custom.chromeStyle === 'sharp' ? 'terminal' : 'custom'}
                            colors={stageColors}
                            mode={effectiveSkinPreviewMode}
                            custom={custom}
                          />
                          <span className="pointer-events-none absolute top-2 right-2 z-20 flex items-center gap-1">
                            {selected ? (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-on-accent)] shadow-sm"
                                style={{ backgroundColor: cardAccent }}
                              >
                                <Check className="size-2.5" aria-hidden="true" />
                                Active
                              </span>
                            ) : (
                              <span
                                className="rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur-sm"
                                style={{
                                  borderColor:
                                    'color-mix(in oklch, var(--ink-primary) 18%, transparent)',
                                  backgroundColor:
                                    'color-mix(in oklch, var(--surface-l0-canvas) 68%, transparent)',
                                  color: 'var(--ink-primary)',
                                }}
                              >
                                {custom.createdBy === 'agent' ? 'Agent' : 'Custom'}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex flex-1 flex-col p-3 pb-2">
                          <span className="flex items-center justify-between gap-2">
                            <span
                              className="inline-flex min-w-0 items-center gap-2"
                              style={
                                {
                                  '--skin-custom-accent': custom.dark.accent,
                                  '--skin-custom-secondary': custom.dark.secondary,
                                  '--skin-custom-rim': custom.dark.rim,
                                  '--skin-custom-particle': custom.dark.particle,
                                  '--skin-custom-border': custom.dark.border,
                                } as React.CSSProperties
                              }
                            >
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border/70 bg-card/90">
                                {custom.svg?.brandIcon ? (
                                  <SafeSkinSvg
                                    markup={custom.svg.brandIcon}
                                    idPrefix={`card-${custom.id}`}
                                    className="size-3.5 shrink-0"
                                  />
                                ) : (
                                  <CustomSkinIcon
                                    icon={custom.badgeIcon}
                                    color={custom.dark.accent}
                                    className="size-3.5"
                                  />
                                )}
                              </span>
                              <span className="truncate text-xs font-semibold">{custom.name}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                              {[
                                stageColors.skyTop,
                                stageColors.accent,
                                stageColors.aurora,
                                stageColors.frost,
                              ].map((swatch, idx) => (
                                <span
                                  key={idx}
                                  className="size-2 rounded-full border border-border-strong"
                                  style={{ backgroundColor: swatch }}
                                />
                              ))}
                            </span>
                          </span>
                          <span className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                            {custom.description}
                          </span>
                          {(custom.fonts?.app ||
                            custom.fonts?.heading ||
                            custom.fonts?.fontFaces?.length ||
                            custom.svg ||
                            custom.dark.background ||
                            custom.light.background ||
                            custom.surfaces?.windowFrame ||
                            custom.surfaces?.buttonStyle) && (
                            <span className="mt-1.5 flex flex-wrap gap-1">
                              {(custom.fonts?.app ||
                                custom.fonts?.heading ||
                                custom.fonts?.fontFaces?.length) && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  Custom font
                                </span>
                              )}
                              {custom.svg && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  Custom SVG
                                </span>
                              )}
                              {(custom.dark.background || custom.light.background) && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  Full palette
                                </span>
                              )}
                              {(custom.surfaces?.buttonStyle &&
                                custom.surfaces.buttonStyle !== 'default') ||
                              (custom.surfaces?.windowFrame &&
                                custom.surfaces.windowFrame !== 'none') ? (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  Custom chrome
                                </span>
                              ) : null}
                            </span>
                          )}
                        </span>
                      </label>
                      <div className="flex flex-wrap items-center justify-end gap-1 border-t border-border/40 px-2.5 py-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          data-skin-audio-audition="true"
                          aria-label={`Audition ${custom.name} sound`}
                          onClick={() =>
                            playSkinSound('activate', {
                              pack: resolveSkinSoundPack(custom.id, customSkins),
                              volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                              minIntervalMs: 0,
                            })
                          }
                        >
                          <Volume2 className="size-3" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          aria-label={`Edit ${custom.name}`}
                          onClick={() => {
                            setImportOpen(false)
                            setStudioDraft({ skin: custom, isEditing: true })
                          }}
                        >
                          <Pencil className="mr-1 size-3" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          aria-label={`Duplicate ${custom.name}`}
                          onClick={() => {
                            setImportOpen(false)
                            const copyName = `${custom.name.slice(0, 58)} Copy`
                            setStudioDraft({
                              skin: {
                                ...structuredClone(custom),
                                id: slugifyCustomSkinId(copyName),
                                name: copyName,
                              },
                              isEditing: false,
                            })
                          }}
                        >
                          <Plus className="mr-1 size-3" aria-hidden="true" />
                          Duplicate
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          aria-label={`Copy ${custom.name} JSON`}
                          onClick={() => copyCustomSkinJson(custom)}
                        >
                          <Copy className="mr-1 size-3" aria-hidden="true" />
                          {copiedSkinId === custom.id ? 'Copied' : 'JSON'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          aria-label={`Export ${custom.name}`}
                          onClick={() => exportCustomSkinJson(custom)}
                        >
                          <Download className="mr-1 size-3" aria-hidden="true" />
                          Export
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                          aria-label={`Remove ${custom.name}`}
                          onClick={() => removeCustomSkin(custom.id)}
                        >
                          <Trash2 className="mr-1 size-3" aria-hidden="true" />
                          Remove
                        </Button>
                      </div>
                    </div>
                  )
                })}
            </div>
          </fieldset>
          {activeSkinEffects && (
            <SettingRow label={activeSkinEffects.label} description={activeSkinEffects.description}>
              <SettingsSelect
                label={activeSkinEffects.label}
                value={skinEffects}
                options={[
                  ['minimal', activeSkinEffects.options.minimal],
                  ['gentle', activeSkinEffects.options.gentle],
                  ['lively', activeSkinEffects.options.lively],
                ]}
                onChange={(skinEffects) => updateAppPreferences({ skinEffects })}
              />
            </SettingRow>
          )}
          <SettingRow
            label="Sound effects"
            description={`Themed interaction, send, and completion sounds (${skinSoundPackLabel(activeSoundPack)}). Quiet by default.`}
          >
            <Toggle
              label="Sound effects"
              checked={skinAudio}
              onChange={(nextEnabled) => {
                updateAppPreferences({ skinAudio: nextEnabled })
                if (nextEnabled) {
                  playSkinSound('activate', {
                    pack: activeSoundPack,
                    volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                  })
                }
              }}
            />
          </SettingRow>
          {skinAudio && (
            <>
              <SettingRow
                label="Sound volume"
                description="Master level for skin sound effects on this device."
              >
                <div className="flex w-full items-center gap-3">
                  {skinAudioVolume === 0 ? (
                    <VolumeX
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  ) : (
                    <Volume2
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <input
                    type="range"
                    aria-label="Sound effects volume"
                    min={0}
                    max={1}
                    step={0.05}
                    value={skinAudioVolume}
                    aria-valuetext={
                      skinAudioVolume === 0
                        ? 'Muted'
                        : `${Math.round(skinAudioVolume * 100)} percent`
                    }
                    onChange={(event) =>
                      updateAppPreferences({ skinAudioVolume: event.currentTarget.valueAsNumber })
                    }
                    onPointerUp={() => {
                      if (skinAudioVolume > 0) {
                        playSkinSound('click', {
                          pack: activeSoundPack,
                          volume: skinAudioVolume,
                          minIntervalMs: 0,
                        })
                      }
                    }}
                    onKeyUp={(event) => {
                      if (
                        skinAudioVolume > 0 &&
                        (event.key === 'ArrowLeft' ||
                          event.key === 'ArrowRight' ||
                          event.key === 'ArrowUp' ||
                          event.key === 'ArrowDown')
                      ) {
                        playSkinSound('click', {
                          pack: activeSoundPack,
                          volume: skinAudioVolume,
                          minIntervalMs: 0,
                        })
                      }
                    }}
                    className="h-5 min-w-0 flex-1 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  />
                  <output
                    className="w-11 shrink-0 text-right text-xs tabular-nums"
                    aria-hidden="true"
                  >
                    {skinAudioVolume === 0 ? 'Muted' : `${Math.round(skinAudioVolume * 100)}%`}
                  </output>
                </div>
              </SettingRow>
              <div
                className="px-4 py-3"
                data-skin-audio-preview="true"
                data-setting-label="Preview skin sounds"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Preview {skinSoundPackLabel(activeSoundPack)}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={auditionCue ? 'default' : 'secondary'}
                      className="h-6 px-2 text-[11px]"
                      aria-label={auditionCue ? 'Stop sound suite' : 'Play full sound suite'}
                      onClick={toggleAudioSuite}
                    >
                      {auditionCue ? (
                        <>
                          <Square className="mr-1 size-2.5 fill-current" aria-hidden="true" />
                          Stop
                        </>
                      ) : (
                        <>
                          <Play className="mr-1 size-2.5 fill-current" aria-hidden="true" />
                          Play suite
                        </>
                      )}
                    </Button>
                    {(
                      [
                        ['activate', 'Activate'],
                        ['click', 'Click'],
                        ['send', 'Send'],
                        ['done', 'Done'],
                        ['input', 'Alert'],
                        ['error', 'Error'],
                      ] as const satisfies readonly (readonly [SkinSoundEvent, string])[]
                    ).map(([cue, label]) => (
                      <Button
                        key={cue}
                        type="button"
                        size="sm"
                        variant={auditionCue === cue ? 'default' : 'outline'}
                        className="h-6 px-2 text-[11px]"
                        aria-label={`Preview ${label} sound`}
                        onClick={() => {
                          stopAudioSuite()
                          playSkinSound(cue, {
                            pack: activeSoundPack,
                            volume: skinAudioVolume > 0 ? skinAudioVolume : 0.5,
                            minIntervalMs: 0,
                          })
                        }}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                  Audio credits: {skinAudioCredits.title} · {skinAudioCredits.license}.{' '}
                  {skinAudioCredits.summary}
                </p>
              </div>
            </>
          )}
          <div className="px-4 py-3.5" data-setting-label="Create skin with an agent">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  Create your own custom skin
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Build a skin visually in Skin Studio (custom fonts, embedded WOFF2/TTF, safe SVG
                  artwork, deep surfaces, patterns), ask an agent to design one live via Studio UI
                  tools, or import JSON.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setImportOpen(false)
                  setStudioDraft({
                    skin: createCustomSkinFromBuiltin('none'),
                    isEditing: false,
                  })
                }}
              >
                <SlidersHorizontal className="mr-1.5 size-3.5" aria-hidden="true" />
                Create custom skin
              </Button>
            </div>
            <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
              <Input
                aria-label="Describe a custom skin"
                placeholder="e.g. Sakura petals at twilight, Cyberpunk Tokyo rain, Architectural blueprint…"
                value={skinIdea}
                maxLength={200}
                onChange={(event) => setSkinIdea(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    launchSkinAgent()
                  }
                }}
                className="min-w-0 flex-1"
              />
              <div className="flex shrink-0 items-center gap-1.5">
                <Button type="button" size="sm" onClick={() => launchSkinAgent()}>
                  <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  Design with agent
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-expanded={importOpen}
                  onClick={() => {
                    setStudioDraft(null)
                    setImportOpen((open) => !open)
                    setSkinImportError('')
                  }}
                >
                  Import JSON
                </Button>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {[
                'Sakura twilight with custom petal SVGs',
                'Cyberpunk Tokyo',
                'Architectural blueprint',
                'Japanese paper atelier with serif font',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  data-skin-chip="true"
                  onClick={() => setSkinIdea(preset)}
                  className="rounded-full border border-border/70 bg-background/70 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                >
                  {preset}
                </button>
              ))}
            </div>
            {studioDraft && (
              <SkinStudioEditor
                key={`${studioDraft.isEditing ? 'edit' : 'new'}:${studioDraft.skin.id}`}
                initial={studioDraft.skin}
                isEditing={studioDraft.isEditing}
                onSave={saveStudioSkin}
                onCancel={() => setStudioDraft(null)}
              />
            )}
            {importOpen && (
              <div className="mt-3 space-y-2 rounded-lg border border-border/70 bg-background/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-medium" htmlFor="custom-skin-json-input">
                    Paste custom skin JSON or upload a .json file
                  </label>
                  <div>
                    <input
                      ref={skinJsonFileRef}
                      type="file"
                      accept=".json,.jsonc,application/json"
                      aria-label="Import custom skin JSON file"
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (!file) return
                        void file.text().then((text) => {
                          setSkinJsonInput(text)
                          importSkinJson(text)
                        })
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2 text-[11px]"
                      onClick={() => skinJsonFileRef.current?.click()}
                    >
                      <Upload className="size-3" aria-hidden="true" />
                      Choose file
                    </Button>
                  </div>
                </div>
                <textarea
                  id="custom-skin-json-input"
                  aria-label="Custom skin JSON"
                  rows={5}
                  value={skinJsonInput}
                  onChange={(event) => setSkinJsonInput(event.target.value)}
                  placeholder='{"name":"Sakura Twilight","description":"Soft petals and dusk mist","badgeIcon":"sparkles","dark":{...},"light":{...}}'
                  className="w-full rounded-md border border-border bg-background px-2.5 py-2 font-mono text-xs focus-visible:outline-2 focus-visible:outline-ring"
                />
                {skinImportError && (
                  <p role="alert" className="text-xs text-destructive">
                    {skinImportError}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setImportOpen(false)
                      setSkinImportError('')
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!skinJsonInput.trim()}
                    onClick={() => importSkinJson()}
                  >
                    Save &amp; apply skin
                  </Button>
                </div>
              </div>
            )}
          </div>
        </SettingsGroup>
      </div>
    </SettingsPage>
  )
}

function PalettePreview({ colors }: { colors: StudioThemeColors }) {
  return (
    <span className="flex h-8 w-1/2 gap-1.5 p-1.5" style={{ background: colors.background }}>
      <span
        className="w-3 rounded-sm"
        style={{ background: colors.sidebar, border: `1px solid ${colors.border}` }}
      />
      <span className="flex flex-1 flex-col justify-center gap-1">
        <span className="h-1 w-3/4 rounded-full" style={{ background: colors.foreground }} />
        <span className="h-1 w-1/2 rounded-full" style={{ background: colors.primary }} />
        <span className="h-1 w-2/3 rounded-full" style={{ background: colors.signal }} />
      </span>
      <span className="mt-auto size-2 rounded-full" style={{ background: colors.action }} />
    </span>
  )
}

function skinCategoryLabel(category: (typeof studioSkins)[BuiltinStudioSkinId]['category']) {
  if (category === 'seasonal') return 'Seasonal'
  if (category === 'gaming') return 'Gaming'
  if (category === 'scifi') return 'Sci-Fi'
  if (category === 'stylistic') return 'Stylistic'
  return null
}

function skinTitleClass(id: BuiltinStudioSkinId) {
  if (id === 'terminal' || id === 'blueprint' || id === 'arcade') return 'font-mono tracking-tight'
  if (id === 'warcraft' || id === 'paper' || id === 'obsidian') return 'font-serif tracking-wide'
  if (id === 'call-of-duty') return 'font-mono uppercase tracking-wider text-[11px]'
  if (id === 'gta-6' || id === 'synthwave') return 'italic font-bold tracking-tight'
  if (id === 'star-trek-tng') return 'uppercase tracking-widest text-[11px]'
  return ''
}

function BuiltinSkinBadgeIcon({ id }: { id: BuiltinStudioSkinId }) {
  if (id === 'none') return <Minus className="size-3.5 text-ink-secondary" aria-hidden="true" />
  const toneStyle = { color: studioSkins[id].preview.dark.accent }
  if (id === 'winter')
    return <Snowflake className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'spring') return <Flower2 className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'summer') return <Sun className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'autumn') return <Leaf className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'terminal')
    return <Terminal className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'synthwave') return <Zap className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'blueprint')
    return <Compass className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'paper') return <Feather className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'obsidian') return <Crown className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'oceanic') return <Anchor className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'arcade') return <Cpu className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'warcraft') return <Shield className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'call-of-duty')
    return <Crosshair className="size-3.5" style={toneStyle} aria-hidden="true" />
  if (id === 'gta-6') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        className="size-3.5"
        style={toneStyle}
        aria-hidden="true"
      >
        <path d="M8 2.5a5 5 0 0 1 4.7 3.3H3.3A5 5 0 0 1 8 2.5Z" fill="currentColor" />
        <path
          d="M3.2 8.2h9.6M4.2 10.4h7.6M5.5 12.4h5"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (id === 'star-trek-tng') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        className="size-3.5"
        style={toneStyle}
        aria-hidden="true"
      >
        <ellipse
          cx="8"
          cy="9.2"
          rx="6.2"
          ry="3.4"
          stroke="currentColor"
          strokeWidth="1.2"
          opacity="0.55"
        />
        <path
          d="M8 1.5L12.6 13.8C10.8 11.7 9.4 10.9 8 10.9C6.6 10.9 5.2 11.7 3.4 13.8L8 1.5Z"
          fill="currentColor"
        />
      </svg>
    )
  }
  return null
}

function CustomSkinIcon({
  icon,
  color,
  className,
}: {
  icon: CustomSkinBadgeIcon
  color?: string
  className?: string
}) {
  const Icon = customSkinBadgeIconMap[icon] ?? Sparkles
  return <Icon className={className} style={color ? { color } : undefined} aria-hidden="true" />
}

function SkinStagePreview({
  id,
  colors,
  mode,
  custom,
}: {
  id: BuiltinStudioSkinId | 'custom'
  colors: StudioSkinPreview
  mode: 'dark' | 'light'
  custom?: CustomStudioSkin
}) {
  const isSharp =
    id === 'terminal' ||
    id === 'call-of-duty' ||
    id === 'blueprint' ||
    id === 'synthwave' ||
    id === 'arcade' ||
    custom?.chromeStyle === 'sharp' ||
    custom?.chromeStyle === 'retro' ||
    custom?.surfaces?.radius === 'sharp'
  const isLcars = id === 'star-trek-tng'
  const isWarcraft = id === 'warcraft'
  const isCod = id === 'call-of-duty'
  const isGta6 = id === 'gta-6'
  const isTerminal = id === 'terminal'
  const showAurora =
    id === 'winter' ||
    id === 'spring' ||
    id === 'autumn' ||
    id === 'obsidian' ||
    (custom &&
      (custom.backdrop === 'aurora' ||
        custom.backdrop === 'mist' ||
        custom.backdrop === 'radial-glow' ||
        custom.backdrop === 'mesh-gradient' ||
        custom.backdrop === 'nebula' ||
        custom.backdrop === 'spotlight'))
  const showSun =
    id === 'summer' ||
    id === 'synthwave' ||
    id === 'oceanic' ||
    custom?.backdrop === 'sunbeam' ||
    custom?.backdrop === 'sunset' ||
    custom?.backdrop === 'prism'
  const showScanlines = isTerminal || id === 'arcade' || custom?.backdrop === 'scanlines'
  const showGrid =
    id === 'blueprint' ||
    id === 'synthwave' ||
    custom?.backdrop === 'grid' ||
    custom?.pattern?.kind === 'grid' ||
    custom?.pattern?.kind === 'blueprint' ||
    custom?.pattern?.kind === 'isometric'
  const dark = mode === 'dark'

  return (
    <span
      className="relative flex h-[112px] w-full flex-col overflow-hidden"
      style={{
        background: `linear-gradient(180deg, ${colors.skyTop} 0%, ${colors.skyMid} 54%, ${colors.skyBottom} 100%)`,
      }}
    >
      {/* Atmospheric layers */}
      {showGrid && (
        <span
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage: `linear-gradient(to right, ${colors.border} 1px, transparent 1px), linear-gradient(to bottom, ${colors.border} 1px, transparent 1px)`,
            backgroundSize: '10px 10px',
          }}
        />
      )}
      {id === 'paper' && (
        <span
          className="pointer-events-none absolute inset-1 border opacity-50"
          style={{ borderColor: colors.border }}
        />
      )}
      {showAurora && (
        <>
          <span
            className="pointer-events-none absolute -top-4 -left-4 h-14 w-full rounded-full opacity-60"
            style={{
              background: `radial-gradient(ellipse at 32% 40%, ${colors.aurora}, ${colors.accent} 46%, transparent 74%)`,
            }}
          />
          <span
            className="pointer-events-none absolute inset-x-0 bottom-0 h-3"
            style={{
              background: `linear-gradient(to top, ${colors.ridge}, transparent)`,
              borderBottom: `1.5px solid ${colors.frost}`,
            }}
          />
        </>
      )}
      {showSun && (
        <>
          <span
            className="pointer-events-none absolute -top-4 right-2 size-16 rounded-full opacity-85"
            style={{
              background: `radial-gradient(circle, ${colors.frost} 0%, ${colors.aurora} 46%, transparent 72%)`,
            }}
          />
          <span
            className="pointer-events-none absolute inset-x-0 bottom-0 h-3"
            style={{
              background: `linear-gradient(to top, ${colors.ridge}, transparent)`,
              borderBottom: `1.5px solid ${colors.accent}`,
            }}
          />
        </>
      )}
      {showScanlines && (
        <span
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage: `repeating-linear-gradient(to bottom, transparent 0px, transparent 2px, ${colors.ridge} 2px, ${colors.ridge} 3px)`,
          }}
        />
      )}
      {isWarcraft && (
        <>
          <span
            className="pointer-events-none absolute inset-1 rounded-[3px]"
            style={{ border: `1px solid ${colors.accent}`, opacity: 0.42 }}
          />
          <span
            className="pointer-events-none absolute top-0 left-0 h-10 w-full opacity-40"
            style={{
              background: `radial-gradient(ellipse at 25% 0%, ${colors.aurora}, transparent 72%)`,
            }}
          />
        </>
      )}
      {isCod && (
        <>
          <span
            className="pointer-events-none absolute inset-0 opacity-32"
            style={{
              backgroundImage: `linear-gradient(to right, ${colors.ridge} 1px, transparent 1px), linear-gradient(to bottom, ${colors.ridge} 1px, transparent 1px)`,
              backgroundSize: '12px 12px',
            }}
          />
          <span
            className="pointer-events-none absolute top-1.5 left-1.5 size-2.5 border-t border-l"
            style={{ borderColor: colors.accent }}
          />
          <span
            className="pointer-events-none absolute right-2 bottom-2 size-7 rounded-full border opacity-35"
            style={{
              borderColor: colors.aurora,
              background: `conic-gradient(from 0deg, transparent 250deg, ${colors.aurora} 360deg)`,
            }}
          />
          <span
            className="pointer-events-none absolute right-1.5 bottom-1.5 size-2.5 border-r border-b"
            style={{ borderColor: colors.aurora }}
          />
        </>
      )}
      {isGta6 && (
        <>
          <span
            className="pointer-events-none absolute inset-x-0 bottom-0 h-6 opacity-35"
            style={{
              backgroundImage: `linear-gradient(to right, ${colors.frost} 1px, transparent 1px), linear-gradient(to bottom, ${colors.aurora} 1px, transparent 1px)`,
              backgroundSize: '12px 6px',
              WebkitMaskImage: 'linear-gradient(to top, black 0%, transparent 100%)',
              maskImage: 'linear-gradient(to top, black 0%, transparent 100%)',
            }}
          />
          <span
            className="pointer-events-none absolute top-3.5 right-3 size-12 rounded-full opacity-90"
            style={{
              background: `linear-gradient(180deg, ${colors.accent} 0%, ${colors.ridge} 46%, ${colors.aurora} 100%)`,
              WebkitMaskImage:
                'repeating-linear-gradient(to bottom, black 0px, black 3px, transparent 3px, transparent 4.5px)',
              maskImage:
                'repeating-linear-gradient(to bottom, black 0px, black 3px, transparent 3px, transparent 4.5px)',
            }}
          />
          <span
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px]"
            style={{
              background: `linear-gradient(90deg, ${colors.frost}, ${colors.aurora}, ${colors.ridge})`,
            }}
          />
        </>
      )}

      {/* Miniature Studio Titlebar */}
      <span
        className="relative z-10 flex h-4.5 shrink-0 items-center justify-between px-2"
        style={{
          background: isLcars
            ? colors.skyTop
            : dark
              ? `color-mix(in oklch, ${colors.skyTop} 72%, transparent)`
              : `color-mix(in oklch, ${colors.surface} 72%, transparent)`,
          borderBottom: isLcars
            ? `2px solid ${colors.accent}`
            : isGta6
              ? `1.5px solid ${colors.aurora}`
              : `1px solid ${colors.border}`,
        }}
      >
        <span className="flex items-center gap-1">
          <span
            className={`size-1.5 ${isSharp ? 'rounded-none' : 'rounded-full'}`}
            style={{ backgroundColor: colors.accent }}
          />
          <span
            className="text-[7px] leading-none font-bold tracking-wider"
            style={{
              color: isTerminal || isLcars || isCod || isWarcraft ? colors.accent : colors.frost,
              fontFamily:
                isTerminal || isCod || id === 'blueprint' || id === 'arcade'
                  ? 'var(--code-font-family, monospace)'
                  : isWarcraft || id === 'paper' || id === 'obsidian'
                    ? 'Georgia, serif'
                    : undefined,
              fontStyle: isGta6 || id === 'synthwave' ? 'italic' : undefined,
            }}
          >
            {isTerminal
              ? '>_ DOVO'
              : isWarcraft
                ? 'AZEROTH'
                : isCod
                  ? 'HUD // OPS'
                  : isGta6
                    ? 'VICE'
                    : isLcars
                      ? 'LCARS 47634'
                      : id === 'arcade'
                        ? 'CRT-84'
                        : id === 'blueprint'
                          ? 'CAD // 01'
                          : 'DOVO'}
          </span>
        </span>
      </span>

      {/* Miniature Studio Workspace */}
      <span className="relative z-10 flex min-h-0 flex-1 gap-2 p-2">
        {isLcars ? (
          <>
            {/* Authentic LCARS color-blocked elbow rail */}
            <span className="flex w-5 shrink-0 flex-col gap-0.5">
              <span
                className="h-5 w-full rounded-tl-lg rounded-br-xs"
                style={{ background: colors.accent }}
              />
              <span className="h-3 w-full rounded-xs" style={{ background: colors.frost }} />
              <span className="flex-1 w-full rounded-bl-lg" style={{ background: colors.aurora }} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
              {/* Tiny flying Federation starship silhouette in stage */}
              <svg
                viewBox="0 0 64 18"
                className="pointer-events-none absolute top-2 right-4 h-3.5 w-12 opacity-80"
                fill="none"
                aria-hidden="true"
              >
                <ellipse cx="44" cy="9" rx="11" ry="4.5" fill={colors.frost} />
                <rect x="20" y="7.5" width="16" height="3" rx="1.5" fill={colors.frost} />
                <rect x="8" y="3" width="18" height="2" rx="1" fill={colors.flake} />
                <rect x="8" y="13" width="18" height="2" rx="1" fill={colors.flake} />
                <path d="M22 8L18 4.5M22 10L18 13.5" stroke={colors.frost} strokeWidth="1.4" />
                <line
                  x1="0"
                  y1="4"
                  x2="8"
                  y2="4"
                  stroke={colors.accent}
                  strokeWidth="1.2"
                  opacity="0.7"
                />
                <line
                  x1="0"
                  y1="14"
                  x2="8"
                  y2="14"
                  stroke={colors.accent}
                  strokeWidth="1.2"
                  opacity="0.7"
                />
              </svg>
              <span
                className="flex flex-col gap-1 rounded-r-md rounded-l-[2px] px-2 py-1"
                style={{
                  background: colors.surface,
                  border: `1px solid ${colors.border}`,
                  borderLeft: `3px solid ${colors.aurora}`,
                }}
              >
                <span
                  className="h-1 w-2/3 rounded-full"
                  style={{ background: colors.frost, opacity: 0.9 }}
                />
                <span
                  className="h-1 w-1/2 rounded-full"
                  style={{ background: colors.flake, opacity: 0.7 }}
                />
              </span>
              <span
                className="relative flex h-5 items-center justify-between overflow-hidden rounded-md px-2"
                style={{
                  background: colors.surface,
                  border: `1px solid ${colors.accent}`,
                }}
              >
                <span
                  className="absolute inset-x-1 top-0 h-[1.5px] rounded-full"
                  style={{
                    background: `linear-gradient(90deg, ${colors.accent} 45%, ${colors.aurora} 75%, ${colors.flake} 100%)`,
                  }}
                />
                <span
                  className="h-1 w-1/2 rounded-full"
                  style={{ background: colors.frost, opacity: 0.45 }}
                />
                <span
                  className="rounded-full px-1.5 py-[1px] text-[6px] font-bold tracking-wider"
                  style={{ background: colors.accent, color: colors.skyTop }}
                >
                  SEND
                </span>
              </span>
            </span>
          </>
        ) : (
          <>
            {/* Miniature Sidebar */}
            <span
              className={`flex w-9 shrink-0 flex-col gap-1 p-1 ${isSharp ? 'rounded-[1px]' : 'rounded-md'}`}
              style={{
                background: colors.surface,
                border: `1px solid ${colors.border}`,
              }}
            >
              <span
                className={`h-1.5 w-full ${isSharp ? 'rounded-none' : 'rounded-full'}`}
                style={{ background: colors.accent }}
              />
              <span
                className={`h-1 w-4/5 ${isSharp ? 'rounded-none' : 'rounded-full'}`}
                style={{ background: colors.frost, opacity: 0.45 }}
              />
              <span
                className={`h-1 w-3/5 ${isSharp ? 'rounded-none' : 'rounded-full'}`}
                style={{ background: colors.frost, opacity: 0.3 }}
              />
            </span>
            {/* Miniature Main Chat + Composer */}
            <span className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
              <span
                className={`flex flex-col gap-0.5 px-1.5 py-1 ${isSharp ? 'rounded-none' : 'rounded-md'}`}
                style={{
                  background: colors.surface,
                  border: `1px solid ${colors.border}`,
                  borderLeft: `2.5px solid ${isGta6 ? colors.frost : colors.accent}`,
                }}
              >
                {isTerminal && (
                  <span
                    className="font-mono text-[6px] leading-none font-bold"
                    style={{ color: colors.accent }}
                  >
                    user@dovo:~$
                  </span>
                )}
                {isWarcraft && (
                  <span
                    className="text-[5.5px] leading-none font-bold tracking-wider"
                    style={{ color: colors.accent, fontFamily: 'Georgia, serif' }}
                  >
                    ✦ DISPATCH
                  </span>
                )}
                {isCod && (
                  <span
                    className="font-mono text-[5.5px] leading-none font-bold tracking-wider"
                    style={{ color: colors.accent }}
                  >
                    // COMMS
                  </span>
                )}
                <span
                  className={`h-1 w-4/5 ${isSharp ? 'rounded-none' : 'rounded-full'}`}
                  style={{ background: colors.frost, opacity: 0.85 }}
                />
                <span
                  className={`h-1 w-1/2 ${isSharp ? 'rounded-none' : 'rounded-full'}`}
                  style={{ background: colors.accent, opacity: 0.55 }}
                />
              </span>
              <span
                className={`relative flex h-5 items-center justify-between overflow-hidden px-1.5 ${isSharp ? 'rounded-[1px]' : 'rounded-md'}`}
                style={{
                  background: colors.surface,
                  border: `1px solid ${colors.border}`,
                }}
              >
                {id !== 'none' && (
                  <span
                    className="absolute inset-x-0 top-0 h-[1.5px]"
                    style={{
                      background: isWarcraft
                        ? `linear-gradient(90deg, ${colors.accent}, ${colors.aurora}, ${colors.accent})`
                        : isGta6
                          ? `linear-gradient(90deg, ${colors.aurora}, ${colors.ridge}, ${colors.frost})`
                          : colors.accent,
                    }}
                  />
                )}
                <span
                  className={`h-1 w-1/2 ${isSharp ? 'rounded-none' : 'rounded-full'}`}
                  style={{ background: colors.frost, opacity: 0.35 }}
                />
                <span
                  className={`h-2.5 w-4 ${isSharp ? 'rounded-[1px]' : 'rounded-full'}`}
                  style={{
                    background: isWarcraft
                      ? 'var(--status-danger-surface-solid)'
                      : isGta6
                        ? `linear-gradient(90deg, ${colors.aurora}, ${colors.ridge})`
                        : colors.accent,
                    border: isWarcraft ? `1px solid ${colors.accent}` : undefined,
                  }}
                />
              </span>
            </span>
          </>
        )}
      </span>

      {/* Ambient sparkle accents */}
      {(id === 'winter' ||
        id === 'spring' ||
        id === 'autumn' ||
        id === 'paper' ||
        id === 'obsidian' ||
        id === 'oceanic' ||
        (custom && custom.particles.kind !== 'none')) && (
        <>
          <span
            className="pointer-events-none absolute top-6 left-14 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.9 }}
          />
          <span
            className="pointer-events-none absolute top-9 right-8 z-20 size-1.5 rounded-full"
            style={{ background: colors.flake, opacity: 0.8 }}
          />
          <span
            className="pointer-events-none absolute bottom-5 left-20 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.72 }}
          />
        </>
      )}
      {id === 'summer' && (
        <>
          <span
            className="pointer-events-none absolute bottom-6 left-12 z-20 size-1.5 rounded-full"
            style={{ background: colors.flake, boxShadow: `0 0 6px ${colors.aurora}` }}
          />
          <span
            className="pointer-events-none absolute top-8 right-12 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.85 }}
          />
        </>
      )}
      {(isWarcraft || id === 'arcade') && (
        <>
          <span
            className="pointer-events-none absolute bottom-4 right-10 z-20 size-1.5 rounded-full"
            style={{ background: colors.flake, boxShadow: `0 0 6px ${colors.accent}` }}
          />
          <span
            className="pointer-events-none absolute top-8 left-12 z-20 size-1 rounded-full"
            style={{ background: colors.aurora, boxShadow: `0 0 5px ${colors.aurora}` }}
          />
        </>
      )}
      {id === 'blueprint' && (
        <span
          className="pointer-events-none absolute top-1 right-1.5 z-20 font-mono text-[8px] leading-none font-bold"
          style={{ color: colors.accent }}
        >
          ⌖
        </span>
      )}
      {id === 'synthwave' && (
        <span
          className="pointer-events-none absolute bottom-1 right-2 z-20 h-0.5 w-6 rounded-full"
          style={{ background: `linear-gradient(90deg, ${colors.flake}, ${colors.accent})` }}
        />
      )}
    </span>
  )
}
