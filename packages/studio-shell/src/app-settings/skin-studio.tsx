import {
  customSkinAssistantStyles,
  customSkinBackdrops,
  customSkinBadgeIcons,
  customSkinBodyLineHeights,
  customSkinBodyTrackings,
  customSkinBorderStyles,
  customSkinBorderWidths,
  customSkinButtonStyles,
  customSkinChromeStyles,
  customSkinCodeBlockStyles,
  customSkinComposerTops,
  customSkinFocusStyles,
  customSkinHeaderStyles,
  customSkinHeadingTrackings,
  customSkinHeadingWeights,
  customSkinMessageStyles,
  customSkinParticleDirections,
  customSkinParticleKinds,
  customSkinPatternKinds,
  customSkinRadiusPresets,
  customSkinScrollbarStyles,
  customSkinShadowDepths,
  customSkinSidebarStyles,
  customSkinStarterPresets,
  customSkinTypographies,
  customSkinWatermarkPositions,
  customSkinWindowBottoms,
  customSkinWindowFrames,
  harmonizeLightPalette,
  maxCustomSkinFontFaceBytes,
  maxCustomSkinFontFaces,
  parseCustomStudioSkin,
  slugifyCustomSkinId,
  type CustomSkinFontFace,
  type CustomSkinPalette,
  type CustomStudioSkin,
} from '@dovo/studio-core/skins'
import {
  customSkinSvgTemplates,
  maxCustomSkinSvgBytes,
  sanitizeCustomSkinSvg,
  type CustomSkinSvgSlot,
} from '@dovo/studio-core/skin-svg'
import { Button, Input } from '@dovo/studio-ui'
import {
  Copy,
  Eye,
  EyeOff,
  Layers,
  Palette,
  Shapes,
  Shuffle,
  Sparkles,
  Trash2,
  Type,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { setSkinPreviewOverride } from '../skin-preview-store'
import { SafeSkinSvg } from '../safe-skin-svg'
import { ensureSkinsStylesheet } from '../appearance'

type EditorTab = 'palette' | 'fonts' | 'surfaces' | 'motion' | 'svgs' | 'presets'

const selectClass =
  'h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-ring'

const coreColorFields: Array<{ key: keyof CustomSkinPalette; label: string }> = [
  { key: 'accent', label: 'Accent' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'surfaceTint', label: 'Surface tint' },
  { key: 'border', label: 'Border' },
  { key: 'particle', label: 'Particle' },
  { key: 'rim', label: 'Rim highlight' },
]

const deepColorFields: Array<{ key: keyof CustomSkinPalette; label: string }> = [
  { key: 'background', label: 'Canvas background' },
  { key: 'sidebar', label: 'Sidebar' },
  { key: 'card', label: 'Card & popover' },
  { key: 'foreground', label: 'Primary text' },
  { key: 'mutedForeground', label: 'Muted text' },
  { key: 'action', label: 'Action button' },
  { key: 'actionForeground', label: 'Action label' },
  { key: 'selection', label: 'Selection highlight' },
  { key: 'codeBackground', label: 'Code surface' },
  { key: 'ring', label: 'Focus ring' },
  { key: 'link', label: 'Link color' },
]

const svgSlotMeta: Array<{
  slot: CustomSkinSvgSlot
  label: string
  hint: string
}> = [
  { slot: 'brandIcon', label: 'Titlebar emblem', hint: '24×24 icon beside "Dovo Studio".' },
  {
    slot: 'composerTop',
    label: 'Composer top cap',
    hint: 'Wide ornament perched above the prompt input (e.g. 400×18).',
  },
  {
    slot: 'corner',
    label: 'Corner ornament',
    hint: 'Rendered top-left and optionally mirrored top-right.',
  },
  {
    slot: 'topBanner',
    label: 'Top header banner',
    hint: 'Full-width fringe beneath the titlebar (e.g. 1200×28).',
  },
  {
    slot: 'windowBottom',
    label: 'Window bottom horizon',
    hint: 'Full-width skyline or wave silhouette (e.g. 1440×84).',
  },
  {
    slot: 'watermark',
    label: 'Background watermark',
    hint: 'Subtle emblem watermark positioned in center, bottom-right, or top-right.',
  },
  {
    slot: 'divider',
    label: 'Header divider rule',
    hint: 'Ornamental vector rule beneath the top bar (e.g. 600×16).',
  },
  {
    slot: 'particle',
    label: 'Custom particle shape',
    hint: '24×24 vector shape used when Particles is set to "svg".',
  },
  {
    slot: 'pattern',
    label: 'Repeating surface pattern tile',
    hint: 'Seamless tile used when Pattern is set to "custom-svg".',
  },
]

function fontMimeFromFilename(name: string): string | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.woff2')) return 'font/woff2'
  if (lower.endsWith('.woff')) return 'font/woff'
  if (lower.endsWith('.ttf')) return 'font/ttf'
  if (lower.endsWith('.otf')) return 'font/otf'
  return null
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return globalThis.btoa(binary)
}

export function SkinStudioEditor({
  initial,
  isEditing,
  onSave,
  onCancel,
}: {
  initial: CustomStudioSkin
  isEditing: boolean
  onSave: (skin: CustomStudioSkin) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<CustomStudioSkin>(() => structuredClone(initial))
  const [livePreview, setLivePreview] = useState(true)
  const [tab, setTab] = useState<EditorTab>('palette')
  const [paletteMode, setPaletteMode] = useState<'dark' | 'light'>('dark')
  const [activeSvgSlot, setActiveSvgSlot] = useState<CustomSkinSvgSlot>('brandIcon')
  useEffect(() => {
    ensureSkinsStylesheet()
  }, [])
  const [svgRawInput, setSvgRawInput] = useState<string>(initial.svg?.brandIcon ?? '')
  const [svgInputError, setSvgInputError] = useState('')
  const [fontUploadError, setFontUploadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [copiedDraftJson, setCopiedDraftJson] = useState(false)
  const fontFileInputRef = useRef<HTMLInputElement | null>(null)
  const svgFileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setSkinPreviewOverride(livePreview ? draft : null)
    return () => {
      setSkinPreviewOverride(null)
    }
  }, [livePreview, draft])

  const updateDraft = (updater: (current: CustomStudioSkin) => CustomStudioSkin) => {
    setSaveError('')
    setDraft(updater)
  }

  const updatePaletteField = (
    mode: 'dark' | 'light',
    key: keyof CustomSkinPalette,
    value: string | undefined,
  ) => {
    updateDraft((current) => {
      const nextPalette: CustomSkinPalette = { ...current[mode] }
      if (value) nextPalette[key] = value
      else delete nextPalette[key]
      return { ...current, [mode]: nextPalette }
    })
  }

  const getSlotSvg = (skin: CustomStudioSkin, slot: CustomSkinSvgSlot) =>
    slot === 'pattern' ? (skin.pattern?.svg ?? '') : (skin.svg?.[slot] ?? '')

  const activeSvgMarkup = getSlotSvg(draft, activeSvgSlot)

  const selectSvgSlot = (slot: CustomSkinSvgSlot) => {
    setActiveSvgSlot(slot)
    setSvgRawInput(getSlotSvg(draft, slot))
    setSvgInputError('')
  }

  const setSlotSvg = (slot: CustomSkinSvgSlot, markup: string, syncInput = true) => {
    if (syncInput) setSvgRawInput(markup)
    setSvgInputError('')
    const trimmed = markup.trim()
    if (!trimmed) {
      updateDraft((current) => {
        if (slot === 'pattern') {
          return {
            ...current,
            pattern: current.pattern ? { ...current.pattern, svg: undefined } : undefined,
          }
        }
        const nextSvg = { ...current.svg }
        delete nextSvg[slot]
        return { ...current, svg: nextSvg }
      })
      return
    }
    try {
      const sanitized = sanitizeCustomSkinSvg(trimmed)
      if (syncInput) setSvgRawInput(sanitized)
      updateDraft((current) => {
        if (slot === 'pattern') {
          return {
            ...current,
            pattern: {
              kind: 'custom-svg',
              scale: current.pattern?.scale ?? 40,
              opacity: current.pattern?.opacity ?? 0.14,
              svg: sanitized,
            },
          }
        }
        const next: CustomStudioSkin = {
          ...current,
          svg: { ...current.svg, [slot]: sanitized },
        }
        if (slot === 'composerTop') next.composerTop = 'custom-svg'
        if (slot === 'windowBottom') next.windowBottom = 'custom-svg'
        if (slot === 'particle') next.particles = { ...current.particles, kind: 'svg' }
        return next
      })
    } catch (cause) {
      setSvgInputError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const handleFontFileUpload = async (file: File | undefined) => {
    setFontUploadError('')
    if (!file) return
    const mime = fontMimeFromFilename(file.name)
    if (!mime) {
      setFontUploadError('Choose a .woff2, .woff, .ttf, or .otf font file.')
      return
    }
    const existingFaces = draft.fonts?.fontFaces ?? []
    if (existingFaces.length >= maxCustomSkinFontFaces) {
      setFontUploadError(
        `Up to ${maxCustomSkinFontFaces} embedded fonts per skin. Remove one first.`,
      )
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`
      if (dataUrl.length > maxCustomSkinFontFaceBytes) {
        setFontUploadError(
          'Font file is too large (max ~130 KB binary / 180 KB base64). Use a compact WOFF2 subset.',
        )
        return
      }
      const family =
        file.name
          .replace(/\.[^.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 64) || 'Custom Font'
      const nextFace: CustomSkinFontFace = { family, dataUrl, weight: '400', style: 'normal' }
      updateDraft((current) => ({
        ...current,
        fonts: {
          ...current.fonts,
          heading: current.fonts?.heading || family,
          fontFaces: [
            ...(current.fonts?.fontFaces ?? []).filter((f) => f.family !== family),
            nextFace,
          ],
        },
      }))
    } catch (cause) {
      setFontUploadError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const handleSvgFileUpload = async (file: File | undefined) => {
    setSvgInputError('')
    if (!file) return
    if (file.size > maxCustomSkinSvgBytes) {
      setSvgInputError(
        `SVG file must be smaller than ${Math.round(maxCustomSkinSvgBytes / 1024)} KB.`,
      )
      return
    }
    try {
      const text = await file.text()
      setSlotSvg(activeSvgSlot, text)
    } catch (cause) {
      setSvgInputError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const handleSave = () => {
    setSaveError('')
    try {
      const candidate: CustomStudioSkin = {
        ...draft,
        id: isEditing ? draft.id : slugifyCustomSkinId(draft.name),
      }
      const validated = parseCustomStudioSkin(candidate, 'studio')
      setSkinPreviewOverride(null)
      onSave(validated)
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const applyStarterPreset = (presetSkin: CustomStudioSkin) => {
    const cloned = structuredClone(presetSkin)
    const next: CustomStudioSkin = isEditing
      ? { ...cloned, id: draft.id, name: draft.name }
      : cloned
    setDraft(next)
    setSvgRawInput(getSlotSvg(next, activeSvgSlot))
    setSvgInputError('')
    setSaveError('')
  }

  const copyDraftJson = () => {
    void navigator.clipboard?.writeText(JSON.stringify(draft, null, 2))
    setCopiedDraftJson(true)
    window.setTimeout(() => setCopiedDraftJson(false), 1800)
  }

  const currentPalette = draft[paletteMode]
  const slotTemplates = customSkinSvgTemplates.filter((item) => item.slot === activeSvgSlot)

  return (
    <div
      className="mt-3 space-y-3 rounded-xl border border-primary/35 bg-background/80 p-3.5 shadow-sm"
      data-testid="skin-studio-editor"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          <div>
            <h4 className="text-xs font-semibold text-foreground">
              {isEditing ? `Edit skin · ${initial.name}` : 'Skin Studio'}
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Customize palettes, fonts, controls, frames, patterns, particles, and safe SVGs.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={livePreview ? 'default' : 'outline'}
            className="h-7 gap-1 px-2 text-[11px]"
            aria-pressed={livePreview}
            onClick={() => setLivePreview((enabled) => !enabled)}
          >
            {livePreview ? (
              <Eye className="size-3" aria-hidden="true" />
            ) : (
              <EyeOff className="size-3" aria-hidden="true" />
            )}
            {livePreview ? 'Live preview' : 'Preview off'}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Close Skin Studio"
            onClick={() => {
              setSkinPreviewOverride(null)
              onCancel()
            }}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Identity row */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="space-y-1 text-[11px]">
          <span className="font-medium text-foreground">Skin name</span>
          <Input
            aria-label="Skin name"
            value={draft.name}
            maxLength={64}
            onChange={(event) => updateDraft((c) => ({ ...c, name: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-[11px]">
          <span className="font-medium text-foreground">Description</span>
          <Input
            aria-label="Skin description"
            value={draft.description}
            maxLength={200}
            onChange={(event) => updateDraft((c) => ({ ...c, description: event.target.value }))}
          />
        </label>
      </div>

      {/* Editor section tabs */}
      <div
        role="tablist"
        aria-label="Skin Studio sections"
        className="flex flex-wrap gap-1 border-b border-border/60 pb-2"
      >
        {(
          [
            ['palette', 'Colors', Palette],
            ['fonts', 'Fonts', Type],
            ['surfaces', 'Surfaces & Controls', Layers],
            ['motion', 'Backdrop & Motion', Sparkles],
            ['svgs', 'Custom SVGs', Shapes],
            ['presets', 'Presets & JSON', WandSparkles],
          ] as const
        ).map(([id, label, IconComponent]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
              tab === id
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            <IconComponent className="size-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: COLORS & DEEP SURFACES */}
      {tab === 'palette' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-md border border-border p-0.5">
              {(['dark', 'light'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaletteMode(m)}
                  className={`rounded px-2.5 py-1 text-xs font-medium capitalize ${
                    paletteMode === m
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {m} mode
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-[11px]"
                onClick={() =>
                  updateDraft((c) => ({
                    ...c,
                    [paletteMode]: {
                      ...c[paletteMode],
                      accent: c[paletteMode].secondary,
                      secondary: c[paletteMode].accent,
                    },
                  }))
                }
              >
                <Shuffle className="size-3" aria-hidden="true" />
                Swap accent
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-[11px]"
                onClick={() =>
                  updateDraft((c) => ({
                    ...c,
                    light: harmonizeLightPalette(c.dark),
                  }))
                }
              >
                <WandSparkles className="size-3" aria-hidden="true" />
                Auto light from dark
              </Button>
              <label className="flex items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">Badge icon</span>
                <select
                  aria-label="Skin badge icon"
                  value={draft.badgeIcon}
                  onChange={(event) =>
                    updateDraft((c) => ({
                      ...c,
                      badgeIcon: event.target.value as CustomStudioSkin['badgeIcon'],
                    }))
                  }
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs"
                >
                  {customSkinBadgeIcons.map((icon) => (
                    <option key={icon} value={icon}>
                      {icon}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {coreColorFields.map(({ key, label }) => {
              const value = currentPalette[key] ?? '#60a5fa'
              return (
                <label
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2 py-1.5 text-[11px]"
                >
                  <span className="truncate font-medium">{label}</span>
                  <span className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label={`${paletteMode} ${label} color`}
                      value={/^#[\da-f]{6}$/i.test(value) ? value : '#60a5fa'}
                      onChange={(event) => updatePaletteField(paletteMode, key, event.target.value)}
                      className="size-5 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <code className="font-mono text-[10px] text-muted-foreground">{value}</code>
                  </span>
                </label>
              )
            })}
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-foreground">
                Deep surface overrides ({paletteMode}, optional)
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px]"
                onClick={() => {
                  updateDraft((c) => {
                    const next = { ...c[paletteMode] }
                    for (const field of deepColorFields) delete next[field.key]
                    return { ...c, [paletteMode]: next }
                  })
                }}
              >
                Clear overrides
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {deepColorFields.map(({ key, label }) => {
                const value = currentPalette[key]
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-1.5 rounded-md border border-border/60 bg-background/70 px-2 py-1 text-[11px]"
                  >
                    <span className="truncate text-muted-foreground">{label}</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="color"
                        aria-label={`${paletteMode} ${label} override`}
                        value={
                          value && /^#[\da-f]{6}$/i.test(value)
                            ? value
                            : paletteMode === 'dark'
                              ? '#0f1218'
                              : '#ffffff'
                        }
                        onChange={(event) =>
                          updatePaletteField(paletteMode, key, event.target.value)
                        }
                        className="size-4 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      {value && (
                        <button
                          type="button"
                          aria-label={`Clear ${paletteMode} ${label}`}
                          onClick={() => updatePaletteField(paletteMode, key, undefined)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <X className="size-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: FONTS & TYPOGRAPHY */}
      {tab === 'fonts' && (
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Typography preset</span>
              <select
                aria-label="Skin typography preset"
                value={draft.typography}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    typography: event.target.value as CustomStudioSkin['typography'],
                  }))
                }
                className={selectClass}
              >
                {customSkinTypographies.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Heading font family</span>
              <Input
                aria-label="Skin heading font"
                placeholder="e.g. Georgia, Palatino, Space Grotesk"
                value={draft.fonts?.heading ?? ''}
                maxLength={100}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, heading: event.target.value || undefined },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">App body font family</span>
              <Input
                aria-label="Skin app font"
                placeholder="e.g. Inter, Avenir Next, ui-rounded"
                value={draft.fonts?.app ?? ''}
                maxLength={100}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, app: event.target.value || undefined },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Code &amp; terminal font family</span>
              <Input
                aria-label="Skin code font"
                placeholder="e.g. JetBrains Mono Nerd Font, Fira Code"
                value={draft.fonts?.code ?? ''}
                maxLength={100}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, code: event.target.value || undefined },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Heading weight</span>
              <select
                aria-label="Skin heading weight"
                value={draft.fonts?.headingWeight ?? ''}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: {
                      ...c.fonts,
                      headingWeight: (event.target.value ||
                        undefined) as CustomStudioSkin['fonts'] extends infer F
                        ? F extends { headingWeight?: infer W }
                          ? W
                          : never
                        : never,
                    },
                  }))
                }
                className={selectClass}
              >
                <option value="">Default</option>
                {customSkinHeadingWeights.map((weight) => (
                  <option key={weight} value={weight}>
                    {weight}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Heading tracking</span>
              <select
                aria-label="Skin heading tracking"
                value={draft.fonts?.headingTracking ?? ''}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: {
                      ...c.fonts,
                      headingTracking: (event.target.value ||
                        undefined) as CustomStudioSkin['fonts'] extends infer F
                        ? F extends { headingTracking?: infer T }
                          ? T
                          : never
                        : never,
                    },
                  }))
                }
                className={selectClass}
              >
                <option value="">Default</option>
                {customSkinHeadingTrackings.map((tracking) => (
                  <option key={tracking} value={tracking}>
                    {tracking}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Body line height</span>
              <select
                aria-label="Skin body line height"
                value={draft.fonts?.bodyLineHeight ?? ''}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: {
                      ...c.fonts,
                      bodyLineHeight: (event.target.value || undefined) as NonNullable<
                        CustomStudioSkin['fonts']
                      >['bodyLineHeight'],
                    },
                  }))
                }
                className={selectClass}
              >
                <option value="">Default</option>
                {customSkinBodyLineHeights.map((lh) => (
                  <option key={lh} value={lh}>
                    {lh}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[11px]">
              <span className="font-medium">Body letter spacing</span>
              <select
                aria-label="Skin body tracking"
                value={draft.fonts?.bodyTracking ?? ''}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: {
                      ...c.fonts,
                      bodyTracking: (event.target.value || undefined) as NonNullable<
                        CustomStudioSkin['fonts']
                      >['bodyTracking'],
                    },
                  }))
                }
                className={selectClass}
              >
                <option value="">Default</option>
                {customSkinBodyTrackings.map((tracking) => (
                  <option key={tracking} value={tracking}>
                    {tracking}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[11px] sm:col-span-2">
              <span className="font-medium">
                UI type scale ({Math.round((draft.fonts?.scale ?? 1) * 100)}%)
              </span>
              <input
                type="range"
                aria-label="Skin UI font scale"
                min={0.9}
                max={1.15}
                step={0.01}
                value={draft.fonts?.scale ?? 1}
                onChange={(event) => {
                  const val = event.currentTarget.valueAsNumber
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, scale: Math.abs(val - 1) < 0.005 ? undefined : val },
                  }))
                }}
                className="w-full accent-primary"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={Boolean(draft.fonts?.headingUppercase)}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, headingUppercase: event.target.checked || undefined },
                  }))
                }
              />
              Uppercase headings
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={Boolean(draft.fonts?.headingItalic)}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, headingItalic: event.target.checked || undefined },
                  }))
                }
              />
              Italic headings
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={Boolean(draft.fonts?.headingGlow)}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, headingGlow: event.target.checked || undefined },
                  }))
                }
              />
              Luminous heading glow
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={draft.fonts?.codeLigatures ?? true}
                onChange={(event) =>
                  updateDraft((c) => ({
                    ...c,
                    fonts: { ...c.fonts, codeLigatures: event.target.checked },
                  }))
                }
              />
              Code ligatures
            </label>
          </div>

          {/* Embedded font faces */}
          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold">Embedded custom font files (offline)</p>
                <p className="text-[10px] text-muted-foreground">
                  Embed up to {maxCustomSkinFontFaces} WOFF2, WOFF, TTF, or OTF files (max ~130 KB
                  each).
                </p>
              </div>
              <div>
                <input
                  ref={fontFileInputRef}
                  type="file"
                  accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
                  aria-label="Upload custom font file"
                  className="sr-only"
                  onChange={(event) => {
                    void handleFontFileUpload(event.target.files?.[0])
                    event.target.value = ''
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-xs"
                  onClick={() => fontFileInputRef.current?.click()}
                >
                  <Upload className="size-3" aria-hidden="true" />
                  Upload font
                </Button>
              </div>
            </div>
            {fontUploadError && (
              <p role="alert" className="text-xs text-destructive">
                {fontUploadError}
              </p>
            )}
            {(draft.fonts?.fontFaces ?? []).length > 0 && (
              <div className="space-y-1.5">
                {(draft.fonts?.fontFaces ?? []).map((face, index) => (
                  <div
                    key={`${face.family}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-medium">{face.family}</span>
                    <div className="flex flex-wrap items-center gap-1">
                      <select
                        aria-label={`Font weight for ${face.family}`}
                        value={face.weight ?? '400'}
                        onChange={(event) =>
                          updateDraft((c) => ({
                            ...c,
                            fonts: {
                              ...c.fonts,
                              fontFaces: (c.fonts?.fontFaces ?? []).map((item, i) =>
                                i === index ? { ...item, weight: event.target.value } : item,
                              ),
                            },
                          }))
                        }
                        className="h-6 rounded border border-border bg-background px-1 text-[10px]"
                      >
                        {['100 900', '300', '400', '500', '600', '700'].map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`Font style for ${face.family}`}
                        value={face.style ?? 'normal'}
                        onChange={(event) =>
                          updateDraft((c) => ({
                            ...c,
                            fonts: {
                              ...c.fonts,
                              fontFaces: (c.fonts?.fontFaces ?? []).map((item, i) =>
                                i === index
                                  ? {
                                      ...item,
                                      style: event.target.value as 'normal' | 'italic',
                                    }
                                  : item,
                              ),
                            },
                          }))
                        }
                        className="h-6 rounded border border-border bg-background px-1 text-[10px]"
                      >
                        <option value="normal">normal</option>
                        <option value="italic">italic</option>
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() =>
                          updateDraft((c) => ({ ...c, fonts: { ...c.fonts, app: face.family } }))
                        }
                      >
                        Use as App
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() =>
                          updateDraft((c) => ({
                            ...c,
                            fonts: { ...c.fonts, heading: face.family },
                          }))
                        }
                      >
                        Use as Heading
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() =>
                          updateDraft((c) => ({ ...c, fonts: { ...c.fonts, code: face.family } }))
                        }
                      >
                        Use as Code
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-6 text-muted-foreground hover:text-destructive"
                        aria-label={`Remove font ${face.family}`}
                        onClick={() =>
                          updateDraft((c) => ({
                            ...c,
                            fonts: {
                              ...c.fonts,
                              fontFaces: (c.fonts?.fontFaces ?? []).filter((_, i) => i !== index),
                            },
                          }))
                        }
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SURFACES & GEOMETRY */}
      {tab === 'surfaces' && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Chrome style</span>
            <select
              aria-label="Skin chrome style"
              value={draft.chromeStyle}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  chromeStyle: event.target.value as CustomStudioSkin['chromeStyle'],
                }))
              }
              className={selectClass}
            >
              {customSkinChromeStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Corner radius</span>
            <select
              aria-label="Skin corner radius"
              value={draft.surfaces?.radius ?? 'rounded'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    radius: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['radius'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinRadiusPresets.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Border width</span>
            <select
              aria-label="Skin border width"
              value={draft.surfaces?.borderWidth ?? 'hairline'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    borderWidth: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['borderWidth'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinBorderWidths.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Border style</span>
            <select
              aria-label="Skin border style"
              value={draft.surfaces?.borderStyle ?? 'solid'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    borderStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['borderStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinBorderStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Shadow depth</span>
            <select
              aria-label="Skin shadow depth"
              value={draft.surfaces?.shadowDepth ?? 'soft'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    shadowDepth: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['shadowDepth'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinShadowDepths.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">User message bubble</span>
            <select
              aria-label="Skin message style"
              value={draft.surfaces?.messageStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    messageStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['messageStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinMessageStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Assistant message style</span>
            <select
              aria-label="Skin assistant style"
              value={draft.surfaces?.assistantStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    assistantStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['assistantStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinAssistantStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Button style</span>
            <select
              aria-label="Skin button style"
              value={draft.surfaces?.buttonStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    buttonStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['buttonStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinButtonStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Sidebar style</span>
            <select
              aria-label="Skin sidebar style"
              value={draft.surfaces?.sidebarStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    sidebarStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['sidebarStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinSidebarStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Header / titlebar style</span>
            <select
              aria-label="Skin header style"
              value={draft.surfaces?.headerStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    headerStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['headerStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinHeaderStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Code block style</span>
            <select
              aria-label="Skin code block style"
              value={draft.surfaces?.codeBlockStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    codeBlockStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['codeBlockStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinCodeBlockStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Window frame accent</span>
            <select
              aria-label="Skin window frame"
              value={draft.surfaces?.windowFrame ?? 'none'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    windowFrame: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['windowFrame'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinWindowFrames.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Focus ring style</span>
            <select
              aria-label="Skin focus style"
              value={draft.surfaces?.focusStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    focusStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['focusStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinFocusStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Scrollbar style</span>
            <select
              aria-label="Skin scrollbar style"
              value={draft.surfaces?.scrollbarStyle ?? 'default'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: {
                    ...c.surfaces,
                    scrollbarStyle: event.target.value as NonNullable<
                      CustomStudioSkin['surfaces']
                    >['scrollbarStyle'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinScrollbarStyles.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Glass blur ({draft.surfaces?.glassBlur ?? 0} px)</span>
            <input
              type="range"
              min={0}
              max={24}
              step={2}
              value={draft.surfaces?.glassBlur ?? 0}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: { ...c.surfaces, glassBlur: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Chrome wash opacity ({Math.round((draft.surfaces?.surfaceOpacity ?? 0.16) * 100)}%)
            </span>
            <input
              type="range"
              min={0.04}
              max={0.5}
              step={0.02}
              value={draft.surfaces?.surfaceOpacity ?? 0.16}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: { ...c.surfaces, surfaceOpacity: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Film / paper grain ({Math.round((draft.surfaces?.grain ?? 0) * 100)}%)
            </span>
            <input
              type="range"
              aria-label="Skin film grain"
              min={0}
              max={0.25}
              step={0.01}
              value={draft.surfaces?.grain ?? 0}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: { ...c.surfaces, grain: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Titlebar subtitle badge (optional)</span>
            <Input
              aria-label="Titlebar badge text"
              placeholder="e.g. ATELIER, OUTRUN, SPEC-01"
              maxLength={24}
              value={draft.surfaces?.brandText ?? ''}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: { ...c.surfaces, brandText: event.target.value || undefined },
                }))
              }
            />
          </label>
          <label className="mt-5 inline-flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={Boolean(draft.surfaces?.cursorBlink)}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: { ...c.surfaces, cursorBlink: event.target.checked },
                }))
              }
            />
            Blinking titlebar cursor
          </label>
        </div>
      )}

      {/* TAB 4: BACKDROP, PATTERNS & PARTICLES */}
      {tab === 'motion' && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Backdrop</span>
            <select
              aria-label="Skin backdrop"
              value={draft.backdrop}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  backdrop: event.target.value as CustomStudioSkin['backdrop'],
                }))
              }
              className={selectClass}
            >
              {customSkinBackdrops.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Surface pattern</span>
            <select
              aria-label="Skin surface pattern"
              value={draft.pattern?.kind ?? 'none'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  pattern: {
                    ...c.pattern,
                    kind: event.target.value as NonNullable<CustomStudioSkin['pattern']>['kind'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinPatternKinds.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Composer top ornament</span>
            <select
              aria-label="Skin composer top"
              value={draft.composerTop}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  composerTop: event.target.value as CustomStudioSkin['composerTop'],
                }))
              }
              className={selectClass}
            >
              {customSkinComposerTops.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Window bottom silhouette</span>
            <select
              aria-label="Skin window bottom"
              value={draft.windowBottom}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  windowBottom: event.target.value as CustomStudioSkin['windowBottom'],
                }))
              }
              className={selectClass}
            >
              {customSkinWindowBottoms.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Particles</span>
            <select
              aria-label="Skin particle type"
              value={draft.particles.kind}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: {
                    ...c.particles,
                    kind: event.target.value as CustomStudioSkin['particles']['kind'],
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinParticleKinds.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Particle direction</span>
            <select
              aria-label="Skin particle direction"
              value={draft.particles.direction ?? 'down'}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: {
                    ...c.particles,
                    direction: event.target.value as NonNullable<
                      CustomStudioSkin['particles']['direction']
                    >,
                  },
                }))
              }
              className={selectClass}
            >
              {customSkinParticleDirections.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Particle density ({Math.round((draft.particles.density ?? 1) * 100)}%)
            </span>
            <input
              type="range"
              min={0.25}
              max={2}
              step={0.15}
              value={draft.particles.density ?? 1}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: { ...c.particles, density: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Particle speed ({(draft.particles.speed ?? 1).toFixed(1)}×)
            </span>
            <input
              type="range"
              min={0.4}
              max={2.5}
              step={0.1}
              value={draft.particles.speed ?? 1}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: { ...c.particles, speed: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Particle size ({(draft.particles.sizeScale ?? 1).toFixed(1)}×)
            </span>
            <input
              type="range"
              aria-label="Skin particle size"
              min={0.5}
              max={2.2}
              step={0.1}
              value={draft.particles.sizeScale ?? 1}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: { ...c.particles, sizeScale: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Particle opacity ({Math.round((draft.particles.opacity ?? 1) * 100)}%)
            </span>
            <input
              type="range"
              aria-label="Skin particle opacity"
              min={0.1}
              max={1}
              step={0.05}
              value={draft.particles.opacity ?? 1}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: { ...c.particles, opacity: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">
              Backdrop intensity ({Math.round((draft.surfaces?.backdropOpacity ?? 1) * 100)}%)
            </span>
            <input
              type="range"
              aria-label="Skin backdrop intensity"
              min={0.2}
              max={1.5}
              step={0.05}
              value={draft.surfaces?.backdropOpacity ?? 1}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  surfaces: { ...c.surfaces, backdropOpacity: event.currentTarget.valueAsNumber },
                }))
              }
              className="w-full accent-primary"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="font-medium">Effects picker label (optional)</span>
            <Input
              aria-label="Skin effects label"
              placeholder="e.g. Petals, Neon pulse, Snowfall"
              maxLength={40}
              value={draft.effectsLabel ?? ''}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  effectsLabel: event.target.value || undefined,
                }))
              }
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs sm:col-span-2">
            <input
              type="checkbox"
              checked={draft.particles.glow ?? true}
              onChange={(event) =>
                updateDraft((c) => ({
                  ...c,
                  particles: { ...c.particles, glow: event.target.checked },
                }))
              }
            />
            Particle halo glow
          </label>
          {draft.pattern && draft.pattern.kind !== 'none' && (
            <>
              <label className="space-y-1 text-[11px]">
                <span className="font-medium">Pattern scale ({draft.pattern.scale ?? 32} px)</span>
                <input
                  type="range"
                  min={12}
                  max={120}
                  step={4}
                  value={draft.pattern.scale ?? 32}
                  onChange={(event) =>
                    updateDraft((c) => ({
                      ...c,
                      pattern: {
                        kind: c.pattern?.kind ?? 'dots',
                        ...c.pattern,
                        scale: event.currentTarget.valueAsNumber,
                      },
                    }))
                  }
                  className="w-full accent-primary"
                />
              </label>
              <label className="space-y-1 text-[11px]">
                <span className="font-medium">
                  Pattern opacity ({Math.round((draft.pattern.opacity ?? 0.14) * 100)}%)
                </span>
                <input
                  type="range"
                  min={0.02}
                  max={0.45}
                  step={0.02}
                  value={draft.pattern.opacity ?? 0.14}
                  onChange={(event) =>
                    updateDraft((c) => ({
                      ...c,
                      pattern: {
                        kind: c.pattern?.kind ?? 'dots',
                        ...c.pattern,
                        opacity: event.currentTarget.valueAsNumber,
                      },
                    }))
                  }
                  className="w-full accent-primary"
                />
              </label>
            </>
          )}
          {(draft.particles.kind === 'glyphs' || draft.particles.kind === 'matrix') && (
            <label className="space-y-1 text-[11px] sm:col-span-2">
              <span className="font-medium">Glyph symbols (comma-separated, max 12)</span>
              <Input
                aria-label="Custom particle glyphs"
                value={(draft.particles.glyphs ?? []).join(', ')}
                placeholder="✦, ◈, λ, 01"
                onChange={(event) => {
                  const glyphs = event.target.value
                    .split(',')
                    .map((item) => item.trim().slice(0, 4))
                    .filter(Boolean)
                    .slice(0, 12)
                  updateDraft((c) => ({
                    ...c,
                    particles: { ...c.particles, glyphs: glyphs.length ? glyphs : undefined },
                  }))
                }}
              />
            </label>
          )}
        </div>
      )}

      {/* TAB 5: CUSTOM SVGS */}
      {tab === 'svgs' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {svgSlotMeta.map(({ slot, label }) => {
              const hasSvg =
                slot === 'pattern' ? Boolean(draft.pattern?.svg) : Boolean(draft.svg?.[slot])
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => selectSvgSlot(slot)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    activeSvgSlot === slot
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border/70 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                  {hasSvg ? ' ●' : ''}
                </button>
              )
            })}
          </div>

          <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-foreground">
                  {svgSlotMeta.find((s) => s.slot === activeSvgSlot)?.label}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {svgSlotMeta.find((s) => s.slot === activeSvgSlot)?.hint}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  ref={svgFileInputRef}
                  type="file"
                  accept=".svg,image/svg+xml"
                  aria-label="Upload custom SVG file"
                  className="sr-only"
                  onChange={(event) => {
                    void handleSvgFileUpload(event.target.files?.[0])
                    event.target.value = ''
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-[11px]"
                  onClick={() => svgFileInputRef.current?.click()}
                >
                  <Upload className="size-3" aria-hidden="true" />
                  Upload .svg
                </Button>
                {activeSvgMarkup && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                    onClick={() => setSlotSvg(activeSvgSlot, '')}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>

            {slotTemplates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-medium text-muted-foreground">Templates:</span>
                {slotTemplates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => setSlotSvg(activeSvgSlot, template.svg)}
                    className="rounded border border-border/70 bg-background px-2 py-0.5 text-[11px] text-foreground hover:border-primary"
                  >
                    {template.name}
                  </button>
                ))}
              </div>
            )}

            {activeSvgMarkup && (
              <div
                className="flex h-16 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-background/80 p-2"
                style={
                  {
                    '--skin-custom-accent': draft.dark.accent,
                    '--skin-custom-secondary': draft.dark.secondary,
                    '--skin-custom-surface-tint': draft.dark.surfaceTint,
                    '--skin-custom-border': draft.dark.border,
                    '--skin-custom-particle': draft.dark.particle,
                    '--skin-custom-rim': draft.dark.rim,
                  } as React.CSSProperties
                }
              >
                <SafeSkinSvg
                  markup={activeSvgMarkup}
                  idPrefix={`studio-preview-${activeSvgSlot}`}
                  className="h-full max-w-full"
                />
              </div>
            )}

            {activeSvgSlot === 'corner' && activeSvgMarkup && (
              <div className="flex flex-wrap items-center gap-4 text-[11px]">
                <label className="flex items-center gap-2">
                  <span>Size ({draft.svg?.cornerSize ?? 116} px)</span>
                  <input
                    type="range"
                    min={48}
                    max={240}
                    step={8}
                    value={draft.svg?.cornerSize ?? 116}
                    onChange={(event) =>
                      updateDraft((c) => ({
                        ...c,
                        svg: { ...c.svg, cornerSize: event.currentTarget.valueAsNumber },
                      }))
                    }
                    className="w-28 accent-primary"
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={draft.svg?.cornerMirror ?? true}
                    onChange={(event) =>
                      updateDraft((c) => ({
                        ...c,
                        svg: { ...c.svg, cornerMirror: event.target.checked },
                      }))
                    }
                  />
                  Mirror top-right
                </label>
              </div>
            )}
            {activeSvgSlot === 'composerTop' && activeSvgMarkup && (
              <label className="flex items-center gap-2 text-[11px]">
                <span>Cap height ({draft.svg?.composerTopHeight ?? 16} px)</span>
                <input
                  type="range"
                  min={6}
                  max={36}
                  step={2}
                  value={draft.svg?.composerTopHeight ?? 16}
                  onChange={(event) =>
                    updateDraft((c) => ({
                      ...c,
                      svg: { ...c.svg, composerTopHeight: event.currentTarget.valueAsNumber },
                    }))
                  }
                  className="w-32 accent-primary"
                />
              </label>
            )}
            {activeSvgSlot === 'windowBottom' && activeSvgMarkup && (
              <label className="flex items-center gap-2 text-[11px]">
                <span>Horizon height ({draft.svg?.windowBottomHeight ?? 68} px)</span>
                <input
                  type="range"
                  min={24}
                  max={150}
                  step={4}
                  value={draft.svg?.windowBottomHeight ?? 68}
                  onChange={(event) =>
                    updateDraft((c) => ({
                      ...c,
                      svg: { ...c.svg, windowBottomHeight: event.currentTarget.valueAsNumber },
                    }))
                  }
                  className="w-32 accent-primary"
                />
              </label>
            )}
            {activeSvgSlot === 'watermark' && activeSvgMarkup && (
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <label className="flex items-center gap-1.5">
                  <span>Size ({draft.svg?.watermarkSize ?? 220} px)</span>
                  <input
                    type="range"
                    aria-label="Watermark size"
                    min={80}
                    max={420}
                    step={10}
                    value={draft.svg?.watermarkSize ?? 220}
                    onChange={(event) =>
                      updateDraft((c) => ({
                        ...c,
                        svg: { ...c.svg, watermarkSize: event.currentTarget.valueAsNumber },
                      }))
                    }
                    className="w-24 accent-primary"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span>Opacity ({Math.round((draft.svg?.watermarkOpacity ?? 0.06) * 100)}%)</span>
                  <input
                    type="range"
                    aria-label="Watermark opacity"
                    min={0.02}
                    max={0.3}
                    step={0.01}
                    value={draft.svg?.watermarkOpacity ?? 0.06}
                    onChange={(event) =>
                      updateDraft((c) => ({
                        ...c,
                        svg: { ...c.svg, watermarkOpacity: event.currentTarget.valueAsNumber },
                      }))
                    }
                    className="w-24 accent-primary"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span>Position</span>
                  <select
                    aria-label="Watermark position"
                    value={draft.svg?.watermarkPosition ?? 'bottom-right'}
                    onChange={(event) =>
                      updateDraft((c) => ({
                        ...c,
                        svg: {
                          ...c.svg,
                          watermarkPosition: event.target.value as NonNullable<
                            CustomStudioSkin['svg']
                          >['watermarkPosition'],
                        },
                      }))
                    }
                    className="h-7 rounded border border-border bg-background px-1.5 text-[11px]"
                  >
                    {customSkinWatermarkPositions.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {activeSvgSlot === 'divider' && activeSvgMarkup && (
              <label className="flex items-center gap-2 text-[11px]">
                <span>Divider height ({draft.svg?.dividerHeight ?? 14} px)</span>
                <input
                  type="range"
                  aria-label="Divider height"
                  min={8}
                  max={32}
                  step={2}
                  value={draft.svg?.dividerHeight ?? 14}
                  onChange={(event) =>
                    updateDraft((c) => ({
                      ...c,
                      svg: { ...c.svg, dividerHeight: event.currentTarget.valueAsNumber },
                    }))
                  }
                  className="w-32 accent-primary"
                />
              </label>
            )}
            <textarea
              aria-label={`Custom SVG for ${activeSvgSlot}`}
              rows={4}
              value={svgRawInput}
              onChange={(event) => {
                const raw = event.target.value
                setSvgRawInput(raw)
                setSlotSvg(activeSvgSlot, raw, false)
              }}
              placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="..." stroke="var(--skin-custom-accent)" stroke-width="1.5"/></svg>'
              className="w-full rounded-md border border-border bg-background px-2.5 py-2 font-mono text-[11px] focus-visible:outline-2 focus-visible:outline-ring"
            />
            <p className="text-[10px] text-muted-foreground">
              Safe SVG only (no scripts or external URLs). Supports <code>currentColor</code> and{' '}
              <code>var(--skin-custom-accent)</code>, <code>var(--skin-custom-secondary)</code>,{' '}
              <code>var(--skin-custom-rim)</code>, <code>var(--skin-custom-particle)</code>.
            </p>
            {svgInputError && (
              <p role="alert" className="text-xs text-destructive">
                {svgInputError}
              </p>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: STARTER PRESETS & LIVE JSON */}
      {tab === 'presets' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-foreground">
              Starter archetypes (click to load into editor)
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {customSkinStarterPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyStarterPreset(preset.skin)}
                  className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background/70 p-2.5 text-left transition-colors hover:border-primary hover:bg-muted/40"
                >
                  <span className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
                    <span>{preset.name}</span>
                    <span className="flex items-center gap-1" aria-hidden="true">
                      {[
                        preset.skin.dark.background ?? preset.skin.dark.surfaceTint,
                        preset.skin.dark.accent,
                        preset.skin.dark.secondary,
                        preset.skin.dark.rim,
                      ].map((hex, i) => (
                        <span
                          key={i}
                          className="size-2.5 rounded-full border border-border/60"
                          style={{ background: hex }}
                        />
                      ))}
                    </span>
                  </span>
                  <span className="text-[11px] leading-snug text-muted-foreground">
                    {preset.tagline}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-border/60 bg-muted/20 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-foreground">Live skin JSON</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={copyDraftJson}
              >
                <Copy className="size-3" aria-hidden="true" />
                {copiedDraftJson ? 'Copied JSON' : 'Copy JSON'}
              </Button>
            </div>
            <pre className="max-h-40 overflow-auto rounded border border-border/60 bg-background p-2 font-mono text-[10px] text-muted-foreground">
              {JSON.stringify(draft, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {saveError && (
        <p role="alert" className="text-xs text-destructive">
          {saveError}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-2.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setSkinPreviewOverride(null)
            onCancel()
          }}
        >
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!draft.name.trim() || !draft.description.trim()}
          onClick={handleSave}
        >
          Save &amp; apply custom skin
        </Button>
      </div>
    </div>
  )
}
