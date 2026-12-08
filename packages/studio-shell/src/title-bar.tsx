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
import {
  Anchor,
  Atom,
  Bot,
  Cloud,
  Code2,
  Coffee,
  Compass,
  Cpu,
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
  WandSparkles,
  Zap,
} from 'lucide-react'
import { HeaderMainSlot, Button, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'
import { SafeSkinSvg } from './safe-skin-svg'
import { useSkinPreviewOverride } from './skin-preview-store'

export type DesktopPlatform = 'darwin' | 'win32' | 'linux'

export function TitleBar({
  platform,
  sidebar = false,
  section,
  online,
  devices,
  onDevices,
  onSearch,
}: {
  sidebar?: boolean
  platform?: DesktopPlatform
  section?: string
  online: number
  devices: number
  onDevices: () => void
  onSearch: () => void
}) {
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
        {showCursor && <span className="studio-terminal-brand-cursor" aria-hidden="true" />}
        {appInfo && appInfo.channel !== 'stable' && (
          <span className="rounded border px-1.5 text-[10px] text-muted-foreground">
            {appInfo.channel === 'nightly' ? 'Nightly' : 'Dev'}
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
                  <span className="studio-titlebar-status" data-online={online > 0} />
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
                    <kbd>{applicationShortcutLabel('palette', shortcutOverrides)}</kbd>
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
