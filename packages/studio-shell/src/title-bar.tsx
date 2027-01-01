import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  applicationShortcutLabel,
  resolveStudioSkin,
  shortcutBinding,
  useAppPreferences,
  useStudioHost,
  type CustomSkinBadgeIcon,
} from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect } from 'react'
import { formatCountdown, useBackgroundFocusTimer } from './launcher-timer'
import {
  Anchor,
  Atom,
  Bot,
  Cloud,
  Code2,
  Coffee,
  Compass,
  Cpu,
  Crosshair,
  Crown,
  Eye,
  Feather,
  Flame,
  Flower2,
  Gem,
  Ghost,
  Globe,
  Heart,
  Layers,
  Leaf,
  Monitor,
  Moon,
  Music,
  Orbit,
  Palette,
  Rocket,
  Search,
  Shield,
  Snowflake,
  Sparkles,
  Star,
  Sun,
  Terminal,
  Timer,
  WandSparkles,
  Zap,
} from 'lucide-react'
import { HeaderMainSlot, Button, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'
import { AppearanceSwitcher } from './appearance-switcher'
import { SafeSkinSvg } from './safe-skin-svg'
import { useSkinPreviewOverride } from './skin-preview-store'

export type DesktopPlatform = 'darwin' | 'win32' | 'linux'

export function TitleBar({
  platform,
  sidebar = false,
  section,
  online,
  devices,
  pendingSavedActions = 0,
  degradedSyncCount = 0,
  localOffline = false,
  onRecoverLocalRuntime,
  onDevices,
  onSearch,
}: {
  sidebar?: boolean
  platform?: DesktopPlatform
  section?: string
  online: number
  devices: number
  pendingSavedActions?: number
  degradedSyncCount?: number
  localOffline?: boolean
  onRecoverLocalRuntime?: () => Promise<void>
  onDevices: () => void
  onSearch: () => void
}) {
  const uiText = useInterfaceText()

  const [recoveringRuntime, setRecoveringRuntime] = useApplicationState(false)
  const focusTimer = useBackgroundFocusTimer()
  const { appInfo } = useStudioHost()
  const { shortcutOverrides, skin, customSkins } = useAppPreferences()
  const previewSkin = useSkinPreviewOverride()
  const resolvedSkin = previewSkin
    ? ({ kind: 'custom', id: previewSkin.id, skin: previewSkin } as const)
    : resolveStudioSkin(skin, customSkins)
  const [focused, setFocused] = useApplicationState(
    () => typeof document === 'undefined' || document.hasFocus(),
  )
  useEffect(() => {
    const focus = () => setFocused(true)
    const blur = () => setFocused(false)
    window.addEventListener('focus', focus)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('focus', focus)
      window.removeEventListener('blur', blur)
    }
  }, [])
  const showCursor =
    (resolvedSkin.kind === 'builtin' &&
      (resolvedSkin.id === 'terminal' || resolvedSkin.id === 'arcade')) ||
    (resolvedSkin.kind === 'custom' &&
      (resolvedSkin.skin.surfaces?.cursorBlink === true ||
        (resolvedSkin.skin.surfaces?.cursorBlink !== false &&
          resolvedSkin.skin.typography === 'mono' &&
          resolvedSkin.skin.chromeStyle === 'sharp')))
  return (
    <header
      className="studio-titlebar"
      data-platform={platform}
      data-sidebar-brand={sidebar}
      data-window-focused={!platform || focused}
    >
      <div className="studio-titlebar-brand">
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'winter' && (
          <Snowflake size={14} className="studio-winter-brand-flake" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'spring' && (
          <Flower2 size={14} className="studio-spring-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'summer' && (
          <Sun size={14} className="studio-summer-brand-sun" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'autumn' && (
          <Leaf size={14} className="studio-autumn-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'terminal' && (
          <Terminal size={14} className="studio-terminal-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'synthwave' && (
          <Zap size={14} className="studio-synth-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'warcraft' && (
          <Shield size={14} className="studio-warcraft-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'call-of-duty' && (
          <Crosshair size={14} className="studio-cod-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'gta-6' && (
          <Gta6BrandBadge className="studio-gta6-brand-icon" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'star-trek-tng' && (
          <StarfleetDeltaBadge className="studio-startrek-brand-icon" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'blueprint' && (
          <Compass size={14} className="studio-blueprint-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'paper' && (
          <Feather size={14} className="studio-paper-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'obsidian' && (
          <Crown size={14} className="studio-obsidian-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'oceanic' && (
          <Anchor size={14} className="studio-oceanic-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'arcade' && (
          <Cpu size={14} className="studio-arcade-brand-icon" aria-hidden="true" />
        )}
        {resolvedSkin.kind === 'custom' &&
          (resolvedSkin.skin.svg?.brandIcon ? (
            <SafeSkinSvg
              markup={resolvedSkin.skin.svg.brandIcon}
              idPrefix={`${resolvedSkin.id}-brand`}
              className="studio-custom-brand-icon"
            />
          ) : (
            <CustomBrandIcon
              icon={resolvedSkin.skin.badgeIcon}
              className="studio-custom-brand-icon"
            />
          ))}
        <span className="studio-titlebar-name">Dovo Studio</span>
        {resolvedSkin.kind === 'custom' && resolvedSkin.skin.surfaces?.brandText && (
          <span className="studio-custom-brand-badge">{resolvedSkin.skin.surfaces.brandText}</span>
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'warcraft' && (
          <span className="studio-skin-hud-badge studio-warcraft-hud-badge" aria-hidden="true">
            AZEROTH
          </span>
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'call-of-duty' && (
          <span className="studio-skin-hud-badge studio-cod-hud-badge" aria-hidden="true">
            TAC-OPS
          </span>
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'gta-6' && (
          <span className="studio-skin-hud-badge studio-gta6-hud-badge" aria-hidden="true">
            VICE
          </span>
        )}
        {resolvedSkin.kind === 'builtin' && resolvedSkin.id === 'star-trek-tng' && (
          <span className="studio-skin-hud-badge studio-startrek-hud-badge" aria-hidden="true">
            LCARS
          </span>
        )}
        {showCursor && <span className="studio-terminal-brand-cursor" aria-hidden="true" />}
        {appInfo && appInfo.channel !== 'stable' && (
          <span className="rounded border px-1.5 text-micro text-muted-foreground">
            {appInfo.channel === 'nightly' ? uiText('Nightly') : 'Dev'}
          </span>
        )}
      </div>
      {!sidebar && (
        <>
          <div className="studio-titlebar-identity">
            {section && <span className="studio-titlebar-section">{section}</span>}
            <HeaderMainSlot />
          </div>
          <div className="studio-titlebar-actions">
            {(focusTimer.running || focusTimer.finished) && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={focusTimer.finished ? 'secondary' : 'ghost'}
                    size="sm"
                    className="studio-titlebar-button h-6 gap-1 px-2 font-mono text-micro tabular-nums"
                    onClick={() => {
                      if (focusTimer.finished) focusTimer.clearFinished()
                      else onSearch()
                    }}
                  >
                    <Timer size={12} aria-hidden="true" />
                    <span className="truncate">
                      {focusTimer.finished
                        ? `${focusTimer.timer.label} done`
                        : formatCountdown(focusTimer.remainingMs)}
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {focusTimer.finished
                    ? `${focusTimer.timer.label} finished. Click to clear.`
                    : `${focusTimer.timer.label} timer running. Click to open launcher.`}
                </TooltipContent>
              </Tooltip>
            )}
            {localOffline && onRecoverLocalRuntime && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={recoveringRuntime}
                    className="studio-titlebar-button h-6 border-status-warning/50 px-2 text-micro text-status-warning"
                    onClick={() => {
                      setRecoveringRuntime(true)
                      void onRecoverLocalRuntime().finally(() => setRecoveringRuntime(false))
                    }}
                  >
                    {recoveringRuntime ? 'Restarting…' : 'Restart local runtime'}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Restart the local Dovo runtime in place without closing Studio
                </TooltipContent>
              </Tooltip>
            )}
            {pendingSavedActions > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="studio-titlebar-button h-6 px-1.5 text-micro text-status-warning"
                    onClick={onDevices}
                  >
                    {pendingSavedActions} saved
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {pendingSavedActions} offline {pendingSavedActions === 1 ? 'action' : 'actions'}{' '}
                  waiting to sync
                </TooltipContent>
              </Tooltip>
            )}
            {degradedSyncCount > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="studio-titlebar-button h-6 px-1.5 text-micro text-muted-foreground"
                    onClick={onDevices}
                  >
                    HTTP sync
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {degradedSyncCount} {degradedSyncCount === 1 ? 'computer is' : 'computers are'}{' '}
                  using HTTP polling fallback instead of live WebSocket updates
                </TooltipContent>
              </Tooltip>
            )}
            <AppearanceSwitcher />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="studio-titlebar-button"
                  onClick={onDevices}
                  aria-label={`Manage devices · ${online} of ${devices} online`}
                >
                  <Monitor size={14} aria-hidden="true" />
                  <span className="studio-titlebar-device-count">
                    {online}/{devices}
                  </span>
                  <span
                    className="studio-titlebar-status"
                    data-status={
                      !devices || online === devices ? 'online' : online ? 'partial' : 'offline'
                    }
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {online} of {devices} devices online
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="studio-titlebar-button"
                  aria-label="Search commands"
                  onClick={onSearch}
                >
                  <Search size={14} aria-hidden="true" />
                  <span className="sr-only">Search commands</span>
                  {shortcutBinding('palette', shortcutOverrides) && (
                    <kbd data-slot="kbd">
                      {applicationShortcutLabel('palette', shortcutOverrides)}
                    </kbd>
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>Search commands</TooltipContent>
            </Tooltip>
          </div>
        </>
      )}
    </header>
  )
}

function Gta6BrandBadge({ className }: { className: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="8" cy="7.5" r="5" fill="currentColor" opacity="0.28" />
      <path
        d="M3.2 8.2h9.6M4.2 10.4h7.6M5.5 12.4h5"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <path d="M8 2.5a5 5 0 0 1 4.7 3.3H3.3A5 5 0 0 1 8 2.5Z" fill="currentColor" opacity="0.92" />
    </svg>
  )
}

function StarfleetDeltaBadge({ className }: { className: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      className={className}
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

export const customSkinBadgeIconMap: Record<CustomSkinBadgeIcon, typeof Sparkles> = {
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
  flower: Flower2,
  compass: Compass,
  crosshair: Crosshair,
  feather: Feather,
  gem: Gem,
  cloud: Cloud,
  music: Music,
  cpu: Cpu,
  eye: Eye,
  anchor: Anchor,
  crown: Crown,
  rocket: Rocket,
  ghost: Ghost,
  bot: Bot,
  code: Code2,
  palette: Palette,
  globe: Globe,
  coffee: Coffee,
  shield: Shield,
  atom: Atom,
  layers: Layers,
  wand: WandSparkles,
  orbit: Orbit,
}

function CustomBrandIcon({ icon, className }: { icon: CustomSkinBadgeIcon; className: string }) {
  const IconComponent = customSkinBadgeIconMap[icon] ?? Sparkles
  return <IconComponent size={14} className={className} aria-hidden="true" />
}
