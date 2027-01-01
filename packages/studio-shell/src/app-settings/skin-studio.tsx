import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { studioThemes } from '@dovo/studio-core'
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
import {
  Button,
  Checkbox,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  Copy,
  Download,
  Eye,
  EyeOff,
  Layers,
  Palette,
  Redo2,
  Shapes,
  Shuffle,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { setSkinPreviewModeOverride, setSkinPreviewOverride } from '../skin-preview-store'
import { SafeSkinSvg } from '../safe-skin-svg'
import { ensureSkinsStylesheet } from '../appearance'
import {
  autoFixSkinPaletteContrast,
  createSkinHistory,
  CVD_COLOR_MATRICES,
  evaluateSkinPaletteContrast,
  pushSkinHistory,
  redoSkinHistory,
  undoSkinHistory,
  type CvdSimulationMode,
} from './skin-contrast'

type EditorTab = 'palette' | 'fonts' | 'surfaces' | 'motion' | 'svgs' | 'presets'

const EMPTY_SELECT_VALUE = '__default__'

function StudioSelect<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  allowDefaultLabel,
  triggerClassName = 'w-full',
}: {
  ariaLabel: string
  value: T | ''
  options: readonly T[]
  onChange: (value: T | '') => void
  allowDefaultLabel?: string
  triggerClassName?: string
}) {
  const resolvedValue = value === '' ? EMPTY_SELECT_VALUE : value
  return (
    <Select
      value={resolvedValue}
      onValueChange={(next) => {
        if (allowDefaultLabel && next === EMPTY_SELECT_VALUE) {
          onChange('')
          return
        }
        const matched = options.find((item) => item === next)
        if (matched !== undefined) onChange(matched)
      }}
    >
      <SelectTrigger aria-label={ariaLabel} className={triggerClassName}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-[min(18rem,var(--available-height))]">
        {allowDefaultLabel && (
          <SelectItem value={EMPTY_SELECT_VALUE}>{allowDefaultLabel}</SelectItem>
        )}
        {options.map((item) => (
          <SelectItem key={item} value={item}>
            {item}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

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
  const uiText = useInterfaceText()

  const [history, setHistory] = useState(() => createSkinHistory(initial))
  const draft = history.present
  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0
  const [livePreview, setLivePreview] = useState(true)
  const [previewMode, setPreviewMode] = useState<'dark' | 'light' | null>(null)
  const [cvdMode, setCvdMode] = useState<CvdSimulationMode>('none')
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
  const [jsonTransferError, setJsonTransferError] = useState('')
  const [copiedDraftJson, setCopiedDraftJson] = useState(false)
  const fontFileInputRef = useRef<HTMLInputElement | null>(null)
  const svgFileInputRef = useRef<HTMLInputElement | null>(null)
  const skinJsonFileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setSkinPreviewOverride(livePreview ? draft : null)
    setSkinPreviewModeOverride(livePreview ? previewMode : null)
    return () => {
      setSkinPreviewOverride(null)
      setSkinPreviewModeOverride(null)
    }
  }, [livePreview, previewMode, draft])

  const updateDraft = (updater: (current: CustomStudioSkin) => CustomStudioSkin) => {
    setSaveError('')
    setJsonTransferError('')
    setHistory((current) => pushSkinHistory(current, updater(current.present)))
  }

  const handleUndo = () => {
    setSaveError('')
    setJsonTransferError('')
    setHistory((current) => {
      const next = undoSkinHistory(current)
      setSvgRawInput(getSlotSvg(next.present, activeSvgSlot))
      return next
    })
  }

  const handleRedo = () => {
    setSaveError('')
    setJsonTransferError('')
    setHistory((current) => {
      const next = redoSkinHistory(current)
      setSvgRawInput(getSlotSvg(next.present, activeSvgSlot))
      return next
    })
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
      setSkinPreviewModeOverride(null)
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
    setHistory((current) => pushSkinHistory(current, next))
    setSvgRawInput(getSlotSvg(next, activeSvgSlot))
    setSvgInputError('')
    setSaveError('')
    setJsonTransferError('')
  }

  const exportDraftJsonFile = () => {
    const slug = slugifyCustomSkinId(draft.name || draft.id || 'custom-skin')
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${slug}.skin.json`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const importDraftJsonFile = async (file: File | undefined) => {
    setJsonTransferError('')
    if (!file) return
    if (file.size > 512 * 1024) {
      setJsonTransferError('Choose a skin JSON file smaller than 512 KB.')
      return
    }
    try {
      const parsed: unknown = JSON.parse(await file.text())
      const validated = parseCustomStudioSkin(parsed, 'studio')
      const next: CustomStudioSkin = isEditing ? { ...validated, id: draft.id } : validated
      setHistory((current) => pushSkinHistory(current, next))
      setSvgRawInput(getSlotSvg(next, activeSvgSlot))
      setSvgInputError('')
      setSaveError('')
    } catch (cause) {
      setJsonTransferError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const copyDraftJson = () => {
    void copyTextToClipboard(JSON.stringify(draft, null, 2)).then(() => {
      setCopiedDraftJson(true)
      window.setTimeout(() => setCopiedDraftJson(false), 1800)
    })
  }

  const currentPalette = draft[paletteMode]
  const contrastChecks = useMemo(
    () => evaluateSkinPaletteContrast(currentPalette, paletteMode),
    [currentPalette, paletteMode],
  )
  const hasFailingContrast = contrastChecks.some((check) => check.ratio < 4.5)
  const slotTemplates = customSkinSvgTemplates.filter((item) => item.slot === activeSvgSlot)

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3"
      data-testid="skin-studio-editor"
      onKeyDown={(event) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return
        const target = event.target as HTMLElement | null
        const tag = target?.tagName
        if (
          tag === 'TEXTAREA' ||
          (tag === 'INPUT' &&
            (target as HTMLInputElement).type !== 'color' &&
            (target as HTMLInputElement).type !== 'range')
        ) {
          return
        }
        const key = event.key.toLowerCase()
        if (key === 'z' && !event.shiftKey) {
          if (canUndo) {
            event.preventDefault()
            handleUndo()
          }
        } else if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.metaKey)) {
          if (canRedo) {
            event.preventDefault()
            handleRedo()
          }
        }
      }}
    >
      {/* Identity + live preview row */}
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-2.5 border-t border-border-hairline pt-3">
        <div className="grid min-w-0 flex-1 gap-2.5 sm:grid-cols-2">
          <label className="space-y-1 text-micro">
            <span className="font-medium text-foreground">Skin name</span>
            <Input
              aria-label="Skin name"
              value={draft.name}
              maxLength={64}
              onChange={(event) => updateDraft((c) => ({ ...c, name: event.target.value }))}
            />
          </label>
          <label className="space-y-1 text-micro">
            <span className="font-medium text-foreground">{uiText('Description')}</span>
            <Input
              aria-label="Skin description"
              value={draft.description}
              maxLength={200}
              onChange={(event) => updateDraft((c) => ({ ...c, description: event.target.value }))}
            />
          </label>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1 px-2 text-xs"
            disabled={!canUndo}
            aria-label="Undo skin edit"
            onClick={handleUndo}
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            {uiText('Undo')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1 px-2 text-xs"
            disabled={!canRedo}
            aria-label="Redo skin edit"
            onClick={handleRedo}
          >
            <Redo2 className="size-3.5" aria-hidden="true" />
            Redo
          </Button>
          <div
            role="group"
            aria-label="Preview light or dark mode"
            className="studio-segmented inline-flex items-center gap-0.5 border border-border-hairline p-0.5"
          >
            {(['light', 'dark'] as const).map((modeOption) => {
              const active = previewMode === modeOption
              return (
                <button
                  key={modeOption}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const next = active ? null : modeOption
                    setPreviewMode(next)
                    if (next) setPaletteMode(next)
                  }}
                  className={`inline-flex h-6.5 items-center rounded-[var(--radius-sm)] border border-transparent px-2 text-xs capitalize ${
                    active
                      ? 'bg-surface-l3 font-medium text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {modeOption}
                </button>
              )
            })}
          </div>
          <Button
            type="button"
            size="sm"
            variant={livePreview ? 'secondary' : 'outline'}
            className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
            aria-pressed={livePreview}
            onClick={() => setLivePreview((enabled) => !enabled)}
          >
            {livePreview ? (
              <Eye className="size-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="size-3.5" aria-hidden="true" />
            )}
            {livePreview ? uiText('Live preview') : 'Preview off'}
          </Button>
        </div>
      </div>

      {/* Editor section tabs */}
      <div
        role="tablist"
        aria-label="Skin Studio sections"
        className="flex shrink-0 flex-wrap gap-1 border-y border-border-hairline py-1.5"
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
            data-active={tab === id || undefined}
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className="studio-pane-tab inline-flex h-7.5 items-center gap-1.5 px-2.5 text-xs text-muted-foreground transition-colors data-[active]:text-foreground"
          >
            <IconComponent className="size-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
        {/* TAB 1: COLORS & DEEP SURFACES */}
        {tab === 'palette' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="studio-segmented inline-flex items-center gap-0.5 border border-border-hairline p-0.5">
                {(['dark', 'light'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={paletteMode === m}
                    onClick={() => setPaletteMode(m)}
                    className={`inline-flex h-6.5 items-center rounded-[var(--radius-sm)] border border-transparent px-2.5 text-xs capitalize ${
                      paletteMode === m
                        ? 'font-medium text-foreground'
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
                  className="h-7 gap-1 px-2 text-micro"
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
                  className="h-7 gap-1 px-2 text-micro"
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
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">Badge icon</span>
                  <StudioSelect
                    ariaLabel="Skin badge icon"
                    value={draft.badgeIcon}
                    options={customSkinBadgeIcons}
                    triggerClassName="h-7 w-28 text-xs"
                    onChange={(badgeIcon) => {
                      if (badgeIcon) updateDraft((c) => ({ ...c, badgeIcon }))
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {coreColorFields.map(({ key, label }) => {
                const fallbackHex = studioThemes.dovo[paletteMode].primary
                const value = currentPalette[key] ?? fallbackHex
                return (
                  <label
                    key={key}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset px-2.5 py-1.5 text-micro"
                  >
                    <span className="truncate font-medium">{label}</span>
                    <span className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label={`${paletteMode} ${label} color`}
                        value={/^#[\da-f]{6}$/i.test(value) ? value : fallbackHex}
                        onChange={(event) =>
                          updatePaletteField(paletteMode, key, event.target.value)
                        }
                        className="size-5 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      <code className="font-mono text-micro text-muted-foreground tabular-nums">
                        {value}
                      </code>
                    </span>
                  </label>
                )
              })}
            </div>

            <div className="space-y-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-micro font-semibold text-foreground">
                  WCAG contrast check ({paletteMode})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-micro text-muted-foreground">AA 4.5:1 · AAA 7.0:1</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-micro"
                    disabled={!hasFailingContrast}
                    onClick={() =>
                      updateDraft((c) => ({
                        ...c,
                        [paletteMode]: autoFixSkinPaletteContrast(c[paletteMode], paletteMode, 4.5),
                      }))
                    }
                  >
                    <WandSparkles className="size-3" aria-hidden="true" />
                    Auto-fix failing contrast
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-micro">
                <span className="text-muted-foreground">CVD simulation:</span>
                {(['none', 'deuteranopia', 'protanopia', 'tritanopia'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={cvdMode === mode}
                    onClick={() => setCvdMode(mode)}
                    className={`rounded border px-1.5 py-0.5 text-micro capitalize ${
                      cvdMode === mode
                        ? 'border-border-default bg-surface-l3 font-medium text-foreground'
                        : 'border-border-hairline text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              {cvdMode !== 'none' && (
                <svg className="sr-only" aria-hidden="true">
                  <defs>
                    <filter id={`dovo-cvd-${cvdMode}`}>
                      <feColorMatrix type="matrix" values={CVD_COLOR_MATRICES[cvdMode]} />
                    </filter>
                  </defs>
                </svg>
              )}
              <div
                className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
                style={cvdMode !== 'none' ? { filter: `url(#dovo-cvd-${cvdMode})` } : undefined}
              >
                {contrastChecks.map((check) => {
                  const badgeTone =
                    check.grade === 'AAA' || check.grade === 'AA'
                      ? 'border-status-success/40 bg-status-success/15 text-status-success'
                      : check.grade === 'AA Large'
                        ? 'border-status-warning/40 bg-status-warning/15 text-status-warning'
                        : 'border-destructive/40 bg-destructive/15 text-destructive'
                  return (
                    <div
                      key={check.id}
                      className="flex items-center justify-between gap-2 rounded border border-border-hairline bg-surface-l2 px-2 py-1 text-micro"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="inline-flex size-4 shrink-0 items-center justify-center rounded border border-border-hairline text-micro font-bold"
                          style={{ background: check.bg, color: check.fg }}
                          aria-hidden="true"
                        >
                          Aa
                        </span>
                        <span className="truncate text-foreground">{check.label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                        <span className="font-mono text-muted-foreground">
                          {check.ratio.toFixed(2)}:1
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-micro font-semibold ${badgeTone}`}
                        >
                          {check.grade}
                        </span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="space-y-2 border-t border-border-hairline pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-micro font-semibold text-foreground">
                  Deep surface overrides ({paletteMode}, optional)
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-micro"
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
                      className="flex items-center justify-between gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset px-2.5 py-1 text-micro"
                    >
                      <span className="truncate text-muted-foreground">{label}</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="color"
                          aria-label={`${paletteMode} ${label} override`}
                          value={
                            value && /^#[\da-f]{6}$/i.test(value)
                              ? value
                              : studioThemes.dovo[paletteMode].background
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
              <div className="space-y-1 text-micro">
                <span className="block font-medium">Typography preset</span>
                <StudioSelect
                  ariaLabel="Skin typography preset"
                  value={draft.typography}
                  options={customSkinTypographies}
                  onChange={(typography) => {
                    if (typography) updateDraft((c) => ({ ...c, typography }))
                  }}
                />
              </div>
              <label className="space-y-1 text-micro">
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
              <label className="space-y-1 text-micro">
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
              <label className="space-y-1 text-micro">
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
              <div className="space-y-1 text-micro">
                <span className="block font-medium">Heading weight</span>
                <StudioSelect
                  ariaLabel="Skin heading weight"
                  value={draft.fonts?.headingWeight ?? ''}
                  options={customSkinHeadingWeights}
                  allowDefaultLabel="Default"
                  onChange={(headingWeight) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, headingWeight: headingWeight || undefined },
                    }))
                  }
                />
              </div>
              <div className="space-y-1 text-micro">
                <span className="block font-medium">Heading tracking</span>
                <StudioSelect
                  ariaLabel="Skin heading tracking"
                  value={draft.fonts?.headingTracking ?? ''}
                  options={customSkinHeadingTrackings}
                  allowDefaultLabel="Default"
                  onChange={(headingTracking) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, headingTracking: headingTracking || undefined },
                    }))
                  }
                />
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1 text-micro">
                <span className="block font-medium">Body line height</span>
                <StudioSelect
                  ariaLabel="Skin body line height"
                  value={draft.fonts?.bodyLineHeight ?? ''}
                  options={customSkinBodyLineHeights}
                  allowDefaultLabel="Default"
                  onChange={(bodyLineHeight) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, bodyLineHeight: bodyLineHeight || undefined },
                    }))
                  }
                />
              </div>
              <div className="space-y-1 text-micro">
                <span className="block font-medium">Body letter spacing</span>
                <StudioSelect
                  ariaLabel="Skin body tracking"
                  value={draft.fonts?.bodyTracking ?? ''}
                  options={customSkinBodyTrackings}
                  allowDefaultLabel="Default"
                  onChange={(bodyTracking) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, bodyTracking: bodyTracking || undefined },
                    }))
                  }
                />
              </div>
              <label className="space-y-1 text-micro sm:col-span-2">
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
                <Checkbox
                  checked={Boolean(draft.fonts?.headingUppercase)}
                  onCheckedChange={(checked) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, headingUppercase: checked === true || undefined },
                    }))
                  }
                />
                Uppercase headings
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={Boolean(draft.fonts?.headingItalic)}
                  onCheckedChange={(checked) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, headingItalic: checked === true || undefined },
                    }))
                  }
                />
                Italic headings
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={Boolean(draft.fonts?.headingGlow)}
                  onCheckedChange={(checked) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, headingGlow: checked === true || undefined },
                    }))
                  }
                />
                Luminous heading glow
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.fonts?.codeLigatures ?? true}
                  onCheckedChange={(checked) =>
                    updateDraft((c) => ({
                      ...c,
                      fonts: { ...c.fonts, codeLigatures: checked === true },
                    }))
                  }
                />
                Code ligatures
              </label>
            </div>

            {/* Embedded font faces */}
            <div className="space-y-2 border-t border-border-hairline pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-micro font-semibold">Embedded custom font files (offline)</p>
                  <p className="text-micro text-muted-foreground">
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
                <div className="divide-y divide-border-hairline rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset">
                  {(draft.fonts?.fontFaces ?? []).map((face, index) => (
                    <div
                      key={`${face.family}-${index}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-medium">{face.family}</span>
                      <div className="flex flex-wrap items-center gap-1">
                        <StudioSelect
                          ariaLabel={`Font weight for ${face.family}`}
                          value={face.weight ?? '400'}
                          options={['100 900', '300', '400', '500', '600', '700'] as const}
                          triggerClassName="h-6 w-20 px-1.5 text-micro"
                          onChange={(weight) => {
                            if (!weight) return
                            updateDraft((c) => ({
                              ...c,
                              fonts: {
                                ...c.fonts,
                                fontFaces: (c.fonts?.fontFaces ?? []).map((item, i) =>
                                  i === index ? { ...item, weight } : item,
                                ),
                              },
                            }))
                          }}
                        />
                        <StudioSelect
                          ariaLabel={`Font style for ${face.family}`}
                          value={face.style ?? 'normal'}
                          options={['normal', 'italic'] as const}
                          triggerClassName="h-6 w-20 px-1.5 text-micro"
                          onChange={(style) => {
                            if (!style) return
                            updateDraft((c) => ({
                              ...c,
                              fonts: {
                                ...c.fonts,
                                fontFaces: (c.fonts?.fontFaces ?? []).map((item, i) =>
                                  i === index ? { ...item, style } : item,
                                ),
                              },
                            }))
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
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
                          className="h-6 px-2 text-micro"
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
                          className="h-6 px-2 text-micro"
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
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Chrome style</span>
              <StudioSelect
                ariaLabel="Skin chrome style"
                value={draft.chromeStyle}
                options={customSkinChromeStyles}
                onChange={(chromeStyle) => {
                  if (chromeStyle) updateDraft((c) => ({ ...c, chromeStyle }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Corner radius</span>
              <StudioSelect
                ariaLabel="Skin corner radius"
                value={draft.surfaces?.radius ?? 'rounded'}
                options={customSkinRadiusPresets}
                onChange={(radius) => {
                  if (radius) updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, radius } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Border width</span>
              <StudioSelect
                ariaLabel="Skin border width"
                value={draft.surfaces?.borderWidth ?? 'hairline'}
                options={customSkinBorderWidths}
                onChange={(borderWidth) => {
                  if (borderWidth)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, borderWidth } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Border style</span>
              <StudioSelect
                ariaLabel="Skin border style"
                value={draft.surfaces?.borderStyle ?? 'solid'}
                options={customSkinBorderStyles}
                onChange={(borderStyle) => {
                  if (borderStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, borderStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Shadow depth</span>
              <StudioSelect
                ariaLabel="Skin shadow depth"
                value={draft.surfaces?.shadowDepth ?? 'soft'}
                options={customSkinShadowDepths}
                onChange={(shadowDepth) => {
                  if (shadowDepth)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, shadowDepth } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">User message bubble</span>
              <StudioSelect
                ariaLabel="Skin message style"
                value={draft.surfaces?.messageStyle ?? 'default'}
                options={customSkinMessageStyles}
                onChange={(messageStyle) => {
                  if (messageStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, messageStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Assistant message style</span>
              <StudioSelect
                ariaLabel="Skin assistant style"
                value={draft.surfaces?.assistantStyle ?? 'default'}
                options={customSkinAssistantStyles}
                onChange={(assistantStyle) => {
                  if (assistantStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, assistantStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Button style</span>
              <StudioSelect
                ariaLabel="Skin button style"
                value={draft.surfaces?.buttonStyle ?? 'default'}
                options={customSkinButtonStyles}
                onChange={(buttonStyle) => {
                  if (buttonStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, buttonStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Sidebar style</span>
              <StudioSelect
                ariaLabel="Skin sidebar style"
                value={draft.surfaces?.sidebarStyle ?? 'default'}
                options={customSkinSidebarStyles}
                onChange={(sidebarStyle) => {
                  if (sidebarStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, sidebarStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Header / titlebar style</span>
              <StudioSelect
                ariaLabel="Skin header style"
                value={draft.surfaces?.headerStyle ?? 'default'}
                options={customSkinHeaderStyles}
                onChange={(headerStyle) => {
                  if (headerStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, headerStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Code block style</span>
              <StudioSelect
                ariaLabel="Skin code block style"
                value={draft.surfaces?.codeBlockStyle ?? 'default'}
                options={customSkinCodeBlockStyles}
                onChange={(codeBlockStyle) => {
                  if (codeBlockStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, codeBlockStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Window frame accent</span>
              <StudioSelect
                ariaLabel="Skin window frame"
                value={draft.surfaces?.windowFrame ?? 'none'}
                options={customSkinWindowFrames}
                onChange={(windowFrame) => {
                  if (windowFrame)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, windowFrame } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Focus ring style</span>
              <StudioSelect
                ariaLabel="Skin focus style"
                value={draft.surfaces?.focusStyle ?? 'default'}
                options={customSkinFocusStyles}
                onChange={(focusStyle) => {
                  if (focusStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, focusStyle } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Scrollbar style</span>
              <StudioSelect
                ariaLabel="Skin scrollbar style"
                value={draft.surfaces?.scrollbarStyle ?? 'default'}
                options={customSkinScrollbarStyles}
                onChange={(scrollbarStyle) => {
                  if (scrollbarStyle)
                    updateDraft((c) => ({ ...c, surfaces: { ...c.surfaces, scrollbarStyle } }))
                }}
              />
            </div>
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
              <Checkbox
                checked={Boolean(draft.surfaces?.cursorBlink)}
                onCheckedChange={(checked) =>
                  updateDraft((c) => ({
                    ...c,
                    surfaces: { ...c.surfaces, cursorBlink: checked === true },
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
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Backdrop</span>
              <StudioSelect
                ariaLabel="Skin backdrop"
                value={draft.backdrop}
                options={customSkinBackdrops}
                onChange={(backdrop) => {
                  if (backdrop) updateDraft((c) => ({ ...c, backdrop }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Surface pattern</span>
              <StudioSelect
                ariaLabel="Skin surface pattern"
                value={draft.pattern?.kind ?? 'none'}
                options={customSkinPatternKinds}
                onChange={(kind) => {
                  if (kind) updateDraft((c) => ({ ...c, pattern: { ...c.pattern, kind } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Composer top ornament</span>
              <StudioSelect
                ariaLabel="Skin composer top"
                value={draft.composerTop}
                options={customSkinComposerTops}
                onChange={(composerTop) => {
                  if (composerTop) updateDraft((c) => ({ ...c, composerTop }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Window bottom silhouette</span>
              <StudioSelect
                ariaLabel="Skin window bottom"
                value={draft.windowBottom}
                options={customSkinWindowBottoms}
                onChange={(windowBottom) => {
                  if (windowBottom) updateDraft((c) => ({ ...c, windowBottom }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Particles</span>
              <StudioSelect
                ariaLabel="Skin particle type"
                value={draft.particles.kind}
                options={customSkinParticleKinds}
                onChange={(kind) => {
                  if (kind) updateDraft((c) => ({ ...c, particles: { ...c.particles, kind } }))
                }}
              />
            </div>
            <div className="space-y-1 text-micro">
              <span className="block font-medium">Particle direction</span>
              <StudioSelect
                ariaLabel="Skin particle direction"
                value={draft.particles.direction ?? 'down'}
                options={customSkinParticleDirections}
                onChange={(direction) => {
                  if (direction)
                    updateDraft((c) => ({ ...c, particles: { ...c.particles, direction } }))
                }}
              />
            </div>
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
            <label className="space-y-1 text-micro">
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
              <Checkbox
                checked={draft.particles.glow ?? true}
                onCheckedChange={(checked) =>
                  updateDraft((c) => ({
                    ...c,
                    particles: { ...c.particles, glow: checked === true },
                  }))
                }
              />
              Particle halo glow
            </label>
            {draft.pattern && draft.pattern.kind !== 'none' && (
              <>
                <label className="space-y-1 text-micro">
                  <span className="font-medium">
                    Pattern scale ({draft.pattern.scale ?? 32} px)
                  </span>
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
                <label className="space-y-1 text-micro">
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
              <label className="space-y-1 text-micro sm:col-span-2">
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
            <div className="flex flex-wrap gap-1">
              {svgSlotMeta.map(({ slot, label }) => {
                const hasSvg =
                  slot === 'pattern' ? Boolean(draft.pattern?.svg) : Boolean(draft.svg?.[slot])
                return (
                  <button
                    key={slot}
                    type="button"
                    data-active={activeSvgSlot === slot || undefined}
                    onClick={() => selectSvgSlot(slot)}
                    className="studio-pane-tab inline-flex h-7 items-center px-2.5 text-micro text-muted-foreground transition-colors data-[active]:text-foreground"
                  >
                    {label}
                    {hasSvg ? ' ●' : ''}
                  </button>
                )
              })}
            </div>

            <div className="space-y-2 border-t border-border-hairline pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-foreground">
                    {svgSlotMeta.find((s) => s.slot === activeSvgSlot)?.label}
                  </p>
                  <p className="text-micro text-muted-foreground">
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
                    className="h-7 gap-1 px-2 text-micro"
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
                      className="h-7 px-2 text-micro text-muted-foreground hover:text-destructive"
                      onClick={() => setSlotSvg(activeSvgSlot, '')}
                    >
                      {uiText('Clear')}
                    </Button>
                  )}
                </div>
              </div>

              {slotTemplates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-micro font-medium text-muted-foreground">Templates:</span>
                  {slotTemplates.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => setSlotSvg(activeSvgSlot, template.svg)}
                      className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset px-2 py-0.5 text-micro text-foreground hover:border-border-default hover:bg-control-hover"
                    >
                      {template.name}
                    </button>
                  ))}
                </div>
              )}

              {activeSvgMarkup && (
                <div
                  className="flex h-16 items-center justify-center overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2"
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
                <div className="flex flex-wrap items-center gap-4 text-micro">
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
                    <Checkbox
                      checked={draft.svg?.cornerMirror ?? true}
                      onCheckedChange={(checked) =>
                        updateDraft((c) => ({
                          ...c,
                          svg: { ...c.svg, cornerMirror: checked === true },
                        }))
                      }
                    />
                    Mirror top-right
                  </label>
                </div>
              )}
              {activeSvgSlot === 'composerTop' && activeSvgMarkup && (
                <label className="flex items-center gap-2 text-micro">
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
                <label className="flex items-center gap-2 text-micro">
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
                <div className="flex flex-wrap items-center gap-3 text-micro">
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
                    <span>
                      Opacity ({Math.round((draft.svg?.watermarkOpacity ?? 0.06) * 100)}%)
                    </span>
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
                  <div className="flex items-center gap-1.5">
                    <span>Position</span>
                    <StudioSelect
                      ariaLabel="Watermark position"
                      value={draft.svg?.watermarkPosition ?? 'bottom-right'}
                      options={customSkinWatermarkPositions}
                      triggerClassName="h-7 w-28 px-1.5 text-micro"
                      onChange={(watermarkPosition) => {
                        if (watermarkPosition)
                          updateDraft((c) => ({ ...c, svg: { ...c.svg, watermarkPosition } }))
                      }}
                    />
                  </div>
                </div>
              )}
              {activeSvgSlot === 'divider' && activeSvgMarkup && (
                <label className="flex items-center gap-2 text-micro">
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
              <Textarea
                aria-label={`Custom SVG for ${activeSvgSlot}`}
                rows={4}
                value={svgRawInput}
                onChange={(event) => {
                  const raw = event.target.value
                  setSvgRawInput(raw)
                  setSlotSvg(activeSvgSlot, raw, false)
                }}
                placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="..." stroke="var(--skin-custom-accent)" stroke-width="1.5"/></svg>'
                className="font-mono text-micro"
              />
              <p className="text-micro text-muted-foreground">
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
              <p className="text-micro font-semibold text-foreground">
                Starter archetypes (click to load into editor)
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {customSkinStarterPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyStarterPreset(preset.skin)}
                    className="flex flex-col gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 p-2.5 text-left transition-colors hover:border-border-default hover:bg-surface-l3"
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
                            className="size-2.5 rounded-full border border-border-hairline"
                            style={{ background: hex }}
                          />
                        ))}
                      </span>
                    </span>
                    <span className="text-micro leading-snug text-muted-foreground">
                      {preset.tagline}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 border-t border-border-hairline pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-micro font-semibold text-foreground">Live skin JSON</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={skinJsonFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    aria-label="Import skin JSON file"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      void importDraftJsonFile(file)
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-micro"
                    onClick={() => skinJsonFileInputRef.current?.click()}
                  >
                    <Upload className="size-3" aria-hidden="true" />
                    Import .json
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-micro"
                    onClick={exportDraftJsonFile}
                  >
                    <Download className="size-3" aria-hidden="true" />
                    Export .json
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-micro"
                    onClick={copyDraftJson}
                  >
                    <Copy className="size-3" aria-hidden="true" />
                    {copiedDraftJson ? 'Copied JSON' : 'Copy JSON'}
                  </Button>
                </div>
              </div>
              {jsonTransferError && (
                <p role="alert" className="text-xs text-destructive">
                  {jsonTransferError}
                </p>
              )}
              <pre className="overflow-x-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2 font-mono text-micro text-muted-foreground">
                {JSON.stringify(draft, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>

      {saveError && (
        <p role="alert" className="shrink-0 text-xs text-destructive">
          {saveError}
        </p>
      )}

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border-hairline pt-2.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setSkinPreviewOverride(null)
            setSkinPreviewModeOverride(null)
            onCancel()
          }}
        >
          {uiText('Cancel')}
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
