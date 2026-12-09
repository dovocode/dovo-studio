import { type ReactNode } from 'react'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import {
  densityIds,
  materialSkinIds,
  materialSkins,
  type DensityId,
  type MaterialSkinId,
} from '@dovo/studio-core/skins'
import { studioThemeIds, studioThemes } from '@dovo/studio-core/themes'
import { Button, Popover, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'
import { Check, Contrast, Layers, Moon, Palette, RotateCcw, Sun } from 'lucide-react'

type PolarityChoice = 'dark' | 'light' | 'high-contrast'

const materialMeta: Partial<Record<MaterialSkinId, { label: string; tagline: string }>> = {
  solid: { label: 'Solid Matte', tagline: 'Opaque quiet planes' },
  'liquid-glass': { label: 'Liquid Glass', tagline: 'Refractive frosted blur' },
  machined: { label: 'Machined', tagline: 'Anodized bevels & sheen' },
  'swiss-editorial': { label: 'Swiss Editorial', tagline: 'Sharp 0px grid lines' },
}

const densityLabels: Record<DensityId, string> = {
  compact: 'Compact',
  comfortable: 'Comfortable',
  spacious: 'Spacious',
}

function SegmentedAxis<T extends string>({
  label,
  value,
  options,
  onValueChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string; icon?: ReactNode }[]
  onValueChange: (next: T) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-slot="segmented-control"
      data-size="sm"
      className="flex h-[var(--control-h-sm)] w-full items-center gap-0.5 rounded-[var(--radius-control)] [--radius-outer:var(--radius-control)] [--pad-container:2px] border border-border-default bg-surface-inset p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-slot="segmented-control-item"
            data-state={active ? 'active' : 'inactive'}
            onClick={() => onValueChange(option.value)}
            className={`inline-flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs font-medium transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus ${
              active
                ? 'bg-surface-l3 text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary'
            }`}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Compact 4-Axis Appearance Switcher allowing instant live exploration of
 * Polarity × Chromatic Theme × Physical Material Skin × Spatial Density. */
export function AppearanceSwitcher({ compact = false }: { compact?: boolean }) {
  const preferences = useAppPreferences()
  const themePalette = preferences.themePalette ?? 'dovo'
  const materialSkin = preferences.materialSkin ?? 'solid'
  const density = preferences.density ?? 'comfortable'
  const highContrast = !!preferences.highContrast
  const skin = preferences.skin ?? 'none'
  const mode: 'dark' | 'light' =
    preferences.theme === 'light'
      ? 'light'
      : preferences.theme === 'system' &&
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'

  const activePolarity: PolarityChoice = highContrast ? 'high-contrast' : mode
  const isDefault =
    !highContrast &&
    mode === 'dark' &&
    themePalette === 'dovo' &&
    materialSkin === 'solid' &&
    density === 'comfortable' &&
    skin === 'none'

  function selectPolarity(next: PolarityChoice) {
    if (next === 'high-contrast') {
      updateAppPreferences({ highContrast: true })
      return
    }
    updateAppPreferences({ theme: next, highContrast: false })
  }

  return (
    <Popover.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <Popover.Trigger asChild>
            <Button
              type="button"
              variant="ghost"
              size={compact ? 'icon-sm' : 'sm'}
              className="studio-titlebar-button gap-1.5"
              aria-label="Appearance matrix switcher"
              data-testid="appearance-matrix-trigger"
            >
              <Palette className="size-3.5" aria-hidden="true" />
              {!compact && (
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full ring-1 ring-inset ring-border-default"
                  style={{ backgroundColor: 'var(--ink-accent)' }}
                />
              )}
            </Button>
          </Popover.Trigger>
        </TooltipTrigger>
        <TooltipContent>Theme, material skin & density</TooltipContent>
      </Tooltip>

      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          data-slot="appearance-switcher"
          className="studio-menu-surface z-[var(--z-popover)] w-[340px] max-w-[calc(100vw-1.5rem)] rounded-[var(--radius-overlay)] [--radius-outer:var(--radius-overlay)] [--pad-container:var(--space-3)] border border-border-default bg-[var(--surface-overlay-effective)] p-3 text-ink-primary shadow-[var(--skin-shadow-elevation-4)] outline-none"
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-border-hairline">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="size-3.5 shrink-0 text-ink-accent" aria-hidden="true" />
              <span className="text-xs font-semibold tracking-tight text-ink-primary truncate">
                Appearance Engine
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span
                data-slot="badge"
                data-variant="secondary"
                className="inline-flex items-center gap-1 rounded-full border border-border-default bg-surface-l3 px-2 py-0.5 font-mono text-[10px] font-medium text-ink-primary"
              >
                {activePolarity === 'high-contrast' ? 'HC' : mode} · {materialSkin}
              </span>
              {!isDefault && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Reset appearance defaults"
                  onClick={() =>
                    updateAppPreferences({
                      theme: 'dark',
                      themePalette: 'dovo',
                      materialSkin: 'solid',
                      density: 'comfortable',
                      highContrast: false,
                      skin: 'none',
                    })
                  }
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-3">
            {/* Axis A: Photometric Polarity */}
            <section className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-ink-secondary">Polarity</span>
              <SegmentedAxis
                label="Photometric polarity"
                value={activePolarity}
                onValueChange={selectPolarity}
                options={[
                  { value: 'dark', label: 'Dark', icon: <Moon className="size-3" aria-hidden /> },
                  { value: 'light', label: 'Light', icon: <Sun className="size-3" aria-hidden /> },
                  {
                    value: 'high-contrast',
                    label: 'Contrast',
                    icon: <Contrast className="size-3" aria-hidden />,
                  },
                ]}
              />
            </section>

            {/* Axis C: Physical Material Skin */}
            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-ink-secondary">Material Skin</span>
                <span className="text-[10px] text-ink-tertiary font-mono">
                  {materialSkins[materialSkin].blur === '0px'
                    ? '0px blur'
                    : `${materialSkins[materialSkin].blur} blur`}
                </span>
              </div>
              <div
                className="grid grid-cols-2 gap-1.5"
                role="radiogroup"
                aria-label="Material skin"
              >
                {materialSkinIds.map((id) => {
                  const active = materialSkin === id
                  const physics = materialSkins[id]
                  const meta = materialMeta[id] ?? {
                    label: physics.name,
                    tagline: physics.description,
                  }
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateAppPreferences({ materialSkin: id })}
                      className={`flex flex-col items-start gap-0.5 rounded-[var(--radius-control)] border px-2.5 py-2 text-left transition-[background-color,border-color,box-shadow] duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus ${
                        active
                          ? 'border-border-focus bg-surface-selection text-ink-primary'
                          : 'border-border-hairline bg-surface-l2 text-ink-primary hover:border-border-default hover:bg-control-hover'
                      }`}
                    >
                      <span className="flex w-full items-center justify-between gap-1 text-xs font-medium">
                        <span className="truncate">{meta.label}</span>
                        {active && (
                          <Check className="size-3 shrink-0 text-ink-accent" aria-hidden />
                        )}
                      </span>
                      <span className="text-[10px] text-ink-secondary truncate w-full">
                        {meta.tagline}
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* Axis B: OKLCH Chromatic Theme */}
            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-ink-secondary">OKLCH Theme</span>
                <span className="text-[10px] text-ink-tertiary">
                  {studioThemes[themePalette].name}
                </span>
              </div>
              <div
                className="grid grid-cols-6 gap-1.5"
                role="radiogroup"
                aria-label="Chromatic theme"
              >
                {studioThemeIds.map((id) => {
                  const palette = studioThemes[id]
                  const colors = palette[mode]
                  const active = themePalette === id
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={palette.name}
                      title={`${palette.name} — ${palette.description}`}
                      onClick={() => updateAppPreferences({ themePalette: id })}
                      className={`group relative flex h-7 items-center justify-center overflow-hidden rounded-[var(--radius-control)] border transition-transform duration-[var(--motion-instant)] motion-safe:active:scale-[var(--skin-press-scale)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus ${
                        active
                          ? 'border-border-focus ring-2 ring-border-focus/30'
                          : 'border-border-default hover:border-border-strong'
                      }`}
                      style={{ backgroundColor: colors.background }}
                    >
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-3.5 rounded-full border"
                        style={{
                          backgroundColor: colors.action,
                          borderColor: colors.border,
                        }}
                      />
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 flex items-center justify-center"
                          style={{ color: colors['action-foreground'] }}
                        >
                          <Check className="size-2.5 stroke-[3]" />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </section>

            {/* Axis D: Spatial Density */}
            <section className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-ink-secondary">Spatial Density</span>
              <SegmentedAxis
                label="Spatial density"
                value={density}
                onValueChange={(next) => updateAppPreferences({ density: next })}
                options={densityIds.map((id) => ({ value: id, label: densityLabels[id] }))}
              />
            </section>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
