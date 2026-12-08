import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botLayouts, moveNavItem, orderNavItems } from '@dovo/protocol'
import {
  buildAgentSkinPrompt,
  customSkinEffectsCopy,
  customSkinPreview,
  fontStack,
  parseCustomStudioSkin,
  readAppPreferences,
  removeCustomStudioSkin,
  resolveStudioSkin,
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
  ArrowDown,
  ArrowUp,
  Check,
  CircleCheck,
  CircleX,
  Copy,
  Flame,
  Heart,
  Leaf,
  MessageCircleQuestion,
  Minus,
  Moon,
  Plus,
  Snowflake,
  Sparkles,
  Star,
  Sun,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react'
import { useId, useState } from 'react'
import { Button, Disclosure, Input } from '@dovo/studio-ui'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { SettingsSelect } from './settings-select'
import { CodeThemeSettings } from './code-theme'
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
    skin = 'none',
    skinEffects = 'gentle',
    customSkins = [],
    themeGlow,
    themeGradients,
    textSize,
    motion,
    highContrast,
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
  const [importOpen, setImportOpen] = useState(false)
  const [skinJsonInput, setSkinJsonInput] = useState('')
  const [skinImportError, setSkinImportError] = useState('')
  const [copiedSkinId, setCopiedSkinId] = useState<string | null>(null)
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
  const activeSkinEffects =
    resolvedSkin.kind === 'custom'
      ? customSkinEffectsCopy(resolvedSkin.skin)
      : resolvedSkin.skin.effects

  function launchSkinAgent(ideaOverride?: string) {
    const prompt = buildAgentSkinPrompt(ideaOverride ?? skinIdea)
    window.dispatchEvent(new CustomEvent('dovo:start-agent-prompt', { detail: { prompt } }))
  }

  function importSkinJson() {
    setSkinImportError('')
    try {
      const parsed = parseCustomStudioSkin(skinJsonInput, 'import')
      const nextCustomSkins = upsertCustomStudioSkin(readAppPreferences().customSkins, parsed)
      updateAppPreferences({ customSkins: nextCustomSkins, skin: parsed.id })
      setSkinJsonInput('')
      setImportOpen(false)
    } catch (cause) {
      setSkinImportError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  function removeCustomSkin(id: string) {
    const current = readAppPreferences()
    updateAppPreferences({
      customSkins: removeCustomStudioSkin(current.customSkins, id),
      ...(current.skin === id ? { skin: 'none' } : {}),
    })
  }

  function copyCustomSkinJson(custom: CustomStudioSkin) {
    void navigator.clipboard?.writeText(JSON.stringify(custom, null, 2))
    setCopiedSkinId(custom.id)
    setTimeout(() => setCopiedSkinId((current) => (current === custom.id ? null : current)), 1800)
  }
  return (
    <SettingsPage local title={uiText('Appearance')} description="How Dovo looks on this device.">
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
      <SettingsGroup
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
      <SettingsGroup
        title="Skin"
        description="Optional seasonal and stylistic layers on top of your color palette. Off by default."
      >
        <fieldset className="min-w-0 py-3" data-setting-label="Skin">
          <legend className="sr-only">Skin</legend>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {studioSkinIds.map((id) => {
              const option = studioSkins[id]
              const selected = skin === id
              return (
                <label
                  key={id}
                  className={`relative min-w-0 cursor-pointer rounded-lg border p-3 focus-within:ring-2 focus-within:ring-ring ${selected ? 'border-primary outline-1 outline-offset-1 outline-primary/60 bg-[var(--studio-selected-fill)] [background-image:var(--studio-selected-gradient)] [box-shadow:var(--studio-glow)]' : 'border-border/60 bg-background/60 hover:border-muted-foreground/60 hover:bg-muted/50'}`}
                >
                  <input
                    type="radio"
                    name="studio-skin"
                    value={id}
                    aria-label={option.name}
                    checked={selected}
                    onChange={() => updateAppPreferences({ skin: id })}
                    className="sr-only"
                  />
                  <span
                    className="mb-2.5 flex overflow-hidden rounded-md border"
                    aria-hidden="true"
                  >
                    <SkinPreview id={id} colors={option.preview.dark} />
                    <SkinPreview id={id} colors={option.preview.light} />
                  </span>
                  <span className="flex items-center justify-between gap-2 text-xs font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      {id === 'winter' && (
                        <Snowflake className="size-3.5 text-sky-400" aria-hidden="true" />
                      )}
                      {id === 'summer' && (
                        <Sun className="size-3.5 text-amber-400" aria-hidden="true" />
                      )}
                      {id === 'terminal' && (
                        <Terminal className="size-3.5 text-emerald-400" aria-hidden="true" />
                      )}
                      {option.name}
                    </span>
                    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
                      {selected ? (
                        <>
                          <span className="text-[10px] font-normal">Selected</span>
                          <Check className="size-3.5" aria-hidden="true" />
                        </>
                      ) : (
                        option.category !== 'default' && (
                          <span className="rounded border border-border/80 px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                            Opt-in
                          </span>
                        )
                      )}
                    </span>
                  </span>
                  <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                    {option.description}
                  </span>
                </label>
              )
            })}
            {customSkins.map((custom) => {
              const selected = resolvedSkin.kind === 'custom' && resolvedSkin.id === custom.id
              const preview = customSkinPreview(custom)
              return (
                <div
                  key={custom.id}
                  className={`relative min-w-0 rounded-lg border p-3 focus-within:ring-2 focus-within:ring-ring ${selected ? 'border-primary outline-1 outline-offset-1 outline-primary/60 bg-[var(--studio-selected-fill)] [background-image:var(--studio-selected-gradient)] [box-shadow:var(--studio-glow)]' : 'border-border/60 bg-background/60 hover:border-muted-foreground/60 hover:bg-muted/50'}`}
                >
                  <label className="block cursor-pointer">
                    <input
                      type="radio"
                      name="studio-skin"
                      value={custom.id}
                      aria-label={custom.name}
                      checked={selected}
                      onChange={() => updateAppPreferences({ skin: custom.id })}
                      className="sr-only"
                    />
                    <span
                      className="mb-2.5 flex overflow-hidden rounded-md border"
                      aria-hidden="true"
                    >
                      <SkinPreview
                        id={custom.chromeStyle === 'sharp' ? 'terminal' : 'custom'}
                        colors={preview.dark}
                        custom={custom}
                      />
                      <SkinPreview
                        id={custom.chromeStyle === 'sharp' ? 'terminal' : 'custom'}
                        colors={preview.light}
                        custom={custom}
                      />
                    </span>
                    <span className="flex items-center justify-between gap-2 text-xs font-medium">
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                        <CustomSkinIcon
                          icon={custom.badgeIcon}
                          color={custom.dark.accent}
                          className="size-3.5 shrink-0"
                        />
                        <span className="truncate">{custom.name}</span>
                      </span>
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
                        {selected ? (
                          <>
                            <span className="text-[10px] font-normal">Selected</span>
                            <Check className="size-3.5" aria-hidden="true" />
                          </>
                        ) : (
                          <span className="rounded border border-border/80 px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                            {custom.createdBy === 'agent' ? 'Agent' : 'Custom'}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                      {custom.description}
                    </span>
                  </label>
                  <div className="mt-2 flex items-center justify-end gap-1 border-t border-border/40 pt-2">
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
        <div
          className="border-t border-border/60 py-3"
          data-setting-label="Create skin with an agent"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                Create your own skin with an agent
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Describe a mood or aesthetic and start a thread. Agents can save and activate skins
                live via Studio UI tools, or generate skin JSON to import here.
              </p>
            </div>
          </div>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
            <Input
              aria-label="Describe a custom skin"
              placeholder="e.g. Sakura petals at twilight, Synthwave neon rain, Cozy autumn cabin…"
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
                  setImportOpen((open) => !open)
                  setSkinImportError('')
                }}
              >
                Import JSON
              </Button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {['Sakura twilight', 'Synthwave neon', 'Autumn cabin'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setSkinIdea(preset)}
                className="rounded-full border border-border/70 bg-background/70 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
              >
                {preset}
              </button>
            ))}
          </div>
          {importOpen && (
            <div className="mt-3 space-y-2 rounded-lg border border-border/70 bg-background/60 p-3">
              <label className="block text-xs font-medium" htmlFor="custom-skin-json-input">
                Paste custom skin JSON
              </label>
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
                  onClick={importSkinJson}
                >
                  Save &amp; apply skin
                </Button>
              </div>
            </div>
          )}
        </div>
      </SettingsGroup>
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
      <CodeThemeSettings />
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
            <p className="mb-2 text-[11px] font-medium text-muted-foreground">Code font preview</p>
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
      <SettingsGroup title="Conversation">
        <SettingRow label="Chat width" description="How wide conversations grow on large screens.">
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

function CustomSkinIcon({
  icon,
  color,
  className,
}: {
  icon: CustomSkinBadgeIcon
  color?: string
  className?: string
}) {
  const icons: Record<CustomSkinBadgeIcon, typeof Sparkles> = {
    sparkles: Sparkles,
    snowflake: Snowflake,
    sun: Sun,
    terminal: Terminal,
    flame: Flame,
    leaf: Leaf,
    moon: Moon,
    star: Star,
    zap: Zap,
    heart: Heart,
  }
  const Icon = icons[icon]
  return <Icon className={className} style={color ? { color } : undefined} aria-hidden="true" />
}

function SkinPreview({
  id,
  colors,
  custom,
}: {
  id: BuiltinStudioSkinId | 'custom'
  colors: StudioSkinPreview
  custom?: CustomStudioSkin
}) {
  const isTerminal = id === 'terminal' || custom?.chromeStyle === 'sharp'
  const showAurora =
    id === 'winter' || (custom && (custom.backdrop === 'aurora' || custom.backdrop === 'mist'))
  const showSun = id === 'summer' || custom?.backdrop === 'sunbeam'
  const showScanlines = id === 'terminal' || custom?.backdrop === 'scanlines'
  return (
    <span
      className="relative flex h-14 w-1/2 gap-1.5 overflow-hidden p-1.5"
      style={{
        background: `linear-gradient(180deg, ${colors.skyTop} 0%, ${colors.skyMid} 52%, ${colors.skyBottom} 100%)`,
      }}
    >
      {showAurora && (
        <>
          <span
            className="pointer-events-none absolute -top-2 -left-2 h-7 w-full rounded-full opacity-45 blur-md"
            style={{
              background: `linear-gradient(95deg, ${colors.aurora}, ${colors.accent}, transparent)`,
            }}
          />
          <svg
            viewBox="0 0 120 28"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-5 w-full"
            aria-hidden="true"
          >
            <path
              d="M0 28V20L18 11L34 19L54 7L76 18L98 10L120 19V28H0Z"
              fill={colors.ridge}
              opacity="0.85"
            />
          </svg>
        </>
      )}
      {showSun && (
        <>
          <span
            className="pointer-events-none absolute -top-3 -right-2 size-10 rounded-full opacity-75 blur-[3px]"
            style={{
              background: `radial-gradient(circle, ${colors.frost} 0%, ${colors.aurora} 48%, transparent 72%)`,
            }}
          />
          <svg
            viewBox="0 0 120 28"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-4 w-full"
            aria-hidden="true"
          >
            <path
              d="M0 28V16C18 10 38 20 58 16C78 12 98 20 120 14V28H0Z"
              fill={colors.ridge}
              opacity="0.72"
            />
          </svg>
        </>
      )}
      {showScanlines && (
        <span
          className="pointer-events-none absolute inset-0 opacity-45"
          style={{
            backgroundImage: `repeating-linear-gradient(to bottom, transparent 0px, transparent 2px, ${colors.ridge} 2px, ${colors.ridge} 3px)`,
          }}
        />
      )}
      <span
        className={`relative z-10 w-3.5 ${isTerminal ? 'rounded-[2px]' : 'rounded-sm'}`}
        style={{
          background: colors.surface,
          border: `1px solid ${colors.border}`,
          boxShadow: id !== 'none' ? `inset 0 1px 0 ${colors.frost}` : undefined,
        }}
      />
      <span className="relative z-10 flex flex-1 flex-col justify-center gap-1">
        <span
          className={`h-1 w-3/4 ${isTerminal ? 'rounded-none' : 'rounded-full'}`}
          style={{ background: colors.accent, opacity: 0.92 }}
        />
        <span
          className={`h-1 w-1/2 ${isTerminal ? 'rounded-none' : 'rounded-full'}`}
          style={{ background: colors.frost, opacity: 0.85 }}
        />
        <span
          className={`mt-0.5 h-3 w-full ${isTerminal ? 'rounded-[2px]' : 'rounded-sm'}`}
          style={{
            background: colors.surface,
            border: `1px solid ${colors.border}`,
            boxShadow: id !== 'none' ? `inset 0 1px 0 ${colors.frost}` : undefined,
          }}
        />
      </span>
      {(id === 'winter' || (custom && custom.particles.kind !== 'none')) && (
        <>
          <span
            className="pointer-events-none absolute top-1.5 left-5 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.9 }}
          />
          <span
            className="pointer-events-none absolute top-3.5 right-3.5 z-20 size-1.5 rounded-full"
            style={{ background: colors.flake, opacity: 0.78 }}
          />
          <span
            className="pointer-events-none absolute bottom-2.5 left-10 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.7 }}
          />
          <span
            className="pointer-events-none absolute top-2 right-8 z-20 size-0.5 rounded-full"
            style={{ background: colors.frost, opacity: 0.85 }}
          />
        </>
      )}
      {id === 'summer' && (
        <>
          <span
            className="pointer-events-none absolute top-2 right-2.5 z-20 size-2 rounded-full"
            style={{ background: colors.frost, boxShadow: `0 0 6px ${colors.aurora}` }}
          />
          <span
            className="pointer-events-none absolute bottom-3 left-6 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.9 }}
          />
          <span
            className="pointer-events-none absolute top-4 left-12 z-20 size-1 rounded-full"
            style={{ background: colors.flake, opacity: 0.75 }}
          />
        </>
      )}
      {id === 'terminal' && (
        <>
          <span
            className="pointer-events-none absolute top-1 right-1.5 z-20 font-mono text-[8px] leading-none font-bold"
            style={{ color: colors.accent }}
          >
            &gt;_
          </span>
          <span
            className="pointer-events-none absolute bottom-1 right-2 z-20 h-0.5 w-3"
            style={{ background: colors.accent, opacity: 0.8 }}
          />
        </>
      )}
    </span>
  )
}
