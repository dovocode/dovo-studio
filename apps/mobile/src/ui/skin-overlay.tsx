import { useEffect, useRef } from 'react'
import { Animated, StyleSheet, View, useWindowDimensions } from 'react-native'
import { compiledCharacterSkins, type CharacterSkinId } from '@dovo/design'
import { useTheme } from './theme'
import { useAppActive } from '../runtime/state/app-active'
import { usePowerConstrained } from '../runtime/state/power'

const skinOverlayMotion: Record<
  CharacterSkinId,
  { direction: 'up' | 'down'; square: boolean; segmented?: 'tri' | 'signal' | 'lcars' }
> = {
  winter: { direction: 'down', square: false },
  spring: { direction: 'down', square: false },
  summer: { direction: 'up', square: false },
  autumn: { direction: 'down', square: false },
  terminal: { direction: 'down', square: true },
  synthwave: { direction: 'up', square: true, segmented: 'tri' },
  blueprint: { direction: 'down', square: true },
  paper: { direction: 'up', square: true },
  obsidian: { direction: 'up', square: false },
  oceanic: { direction: 'up', square: false },
  arcade: { direction: 'down', square: true },
  warcraft: { direction: 'up', square: false, segmented: 'signal' },
  'call-of-duty': { direction: 'down', square: true, segmented: 'signal' },
  'gta-6': { direction: 'up', square: false, segmented: 'tri' },
  'star-trek-tng': { direction: 'down', square: false, segmented: 'lcars' },
}

type MobileParticle = {
  xPercent: number
  yPercent: number
  size: number
  duration: number
  delay: number
  drift: number
  opacity: number
  livelyOnly?: boolean
}

const mobileParticles: readonly MobileParticle[] = [
  { xPercent: 8, yPercent: 14, size: 3.5, duration: 11000, delay: 0, drift: 12, opacity: 0.56 },
  {
    xPercent: 20,
    yPercent: 32,
    size: 2.5,
    duration: 14500,
    delay: 1800,
    drift: -10,
    opacity: 0.42,
  },
  { xPercent: 33, yPercent: 62, size: 4.5, duration: 12000, delay: 900, drift: 14, opacity: 0.54 },
  { xPercent: 47, yPercent: 22, size: 3, duration: 15000, delay: 2700, drift: -12, opacity: 0.46 },
  { xPercent: 60, yPercent: 48, size: 5, duration: 10500, delay: 400, drift: 16, opacity: 0.54 },
  { xPercent: 73, yPercent: 76, size: 2.5, duration: 13500, delay: 3200, drift: -10, opacity: 0.4 },
  { xPercent: 85, yPercent: 18, size: 3.5, duration: 12000, delay: 1400, drift: 12, opacity: 0.5 },
  { xPercent: 93, yPercent: 54, size: 3, duration: 14500, delay: 2200, drift: -14, opacity: 0.45 },
  {
    xPercent: 14,
    yPercent: 46,
    size: 4,
    duration: 9800,
    delay: 600,
    drift: -16,
    opacity: 0.56,
    livelyOnly: true,
  },
  {
    xPercent: 28,
    yPercent: 82,
    size: 3,
    duration: 11200,
    delay: 2400,
    drift: 18,
    opacity: 0.48,
    livelyOnly: true,
  },
  {
    xPercent: 42,
    yPercent: 12,
    size: 5,
    duration: 9500,
    delay: 1100,
    drift: -18,
    opacity: 0.58,
    livelyOnly: true,
  },
  {
    xPercent: 56,
    yPercent: 68,
    size: 3.5,
    duration: 10800,
    delay: 2900,
    drift: 16,
    opacity: 0.52,
    livelyOnly: true,
  },
  {
    xPercent: 70,
    yPercent: 28,
    size: 4.5,
    duration: 10200,
    delay: 1600,
    drift: -16,
    opacity: 0.54,
    livelyOnly: true,
  },
  {
    xPercent: 88,
    yPercent: 72,
    size: 4,
    duration: 11500,
    delay: 800,
    drift: 14,
    opacity: 0.52,
    livelyOnly: true,
  },
]

function AmbientParticle({
  particle,
  height,
  color,
  direction,
  square,
  reduceMotion,
}: {
  particle: MobileParticle
  height: number
  color: string
  direction: 'down' | 'up'
  square?: boolean
  reduceMotion: boolean
}) {
  const progress = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(0)
      return
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(particle.delay),
        Animated.timing(progress, {
          toValue: 1,
          duration: particle.duration,
          easing: (value) => value,
          useNativeDriver: true,
        }),
        Animated.timing(progress, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [particle.delay, particle.duration, progress, reduceMotion])

  const radius = square ? 1 : particle.size / 2

  if (reduceMotion) {
    return (
      <View
        style={{
          position: 'absolute',
          left: `${particle.xPercent}%`,
          top: `${particle.yPercent}%`,
          width: particle.size,
          height: particle.size,
          borderRadius: radius,
          backgroundColor: color,
          opacity: particle.opacity * 0.65,
        }}
      />
    )
  }

  const maxH = Math.max(height, 640)
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: direction === 'up' ? [maxH + 12, -12] : [-12, maxH + 12],
  })
  const translateX = progress.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, particle.drift, -particle.drift * 0.4],
  })

  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: `${particle.xPercent}%`,
        top: 0,
        width: particle.size,
        height: particle.size,
        borderRadius: radius,
        backgroundColor: color,
        opacity: particle.opacity,
        transform: [{ translateX }, { translateY }],
      }}
    />
  )
}

/** Non-interactive ambient overlay for opt-in skins on mobile. */
export function MobileSkinOverlay() {
  const { skin, customSkin, skinEffects, mode, highContrast, reduceMotion } = useTheme()
  const appActive = useAppActive()
  const powerConstrained = usePowerConstrained()
  const { height } = useWindowDimensions()

  if (skin === 'none' || highContrast) return null

  const density = customSkin?.particles.density ?? 1
  const speed = customSkin?.particles.speed ?? 1
  const sizeScale = customSkin?.particles.sizeScale ?? 1
  const opacityScale = customSkin?.particles.opacity ?? 1
  const baseParticles =
    skinEffects === 'minimal' || customSkin?.particles.kind === 'none'
      ? []
      : skinEffects === 'lively'
        ? mobileParticles
        : mobileParticles.filter((particle) => !particle.livelyOnly)
  const activeParticles = customSkin
    ? baseParticles
        .slice(
          0,
          Math.max(0, Math.min(mobileParticles.length, Math.round(baseParticles.length * density))),
        )
        .map((particle) => ({
          ...particle,
          size: Math.max(2, particle.size * sizeScale),
          duration: Math.max(3000, Math.round(particle.duration / speed)),
          opacity: Math.min(0.95, Math.max(0.1, particle.opacity * opacityScale)),
        }))
    : baseParticles

  const dark = mode === 'dark'
  const resolveBuiltinPalette = () => {
    const id: CharacterSkinId = Object.hasOwn(compiledCharacterSkins, skin)
      ? (skin as CharacterSkinId)
      : 'terminal'
    const hex = compiledCharacterSkins[id][mode].hex
    const motion = skinOverlayMotion[id]
    const segments: readonly string[] | undefined =
      motion.segmented === 'lcars'
        ? [hex.primary, hex.signal, hex.pink, hex['syntax-function']]
        : motion.segmented === 'tri'
          ? [hex.primary, hex.pink, hex.signal]
          : motion.segmented === 'signal'
            ? [hex.primary, hex.signal, hex.primary]
            : undefined
    return {
      particleColor:
        id === 'winter' || id === 'star-trek-tng'
          ? dark
            ? hex.foreground
            : hex.primary
          : hex.primary,
      topRim: `${hex.primary}70`,
      topTint: `${hex.primary}${dark ? '16' : '38'}`,
      bottomRim: `${hex.signal}66`,
      segments,
      direction: motion.direction,
      square: motion.square,
    }
  }
  const palette = customSkin
    ? {
        particleColor: customSkin[mode].particle,
        topRim: customSkin[mode].accent,
        topTint: customSkin[mode].surfaceTint,
        bottomRim: customSkin[mode].rim,
        segments: undefined as readonly string[] | undefined,
        direction:
          customSkin.particles.direction === 'up' ||
          customSkin.particles.kind === 'fireflies' ||
          customSkin.particles.kind === 'embers' ||
          customSkin.particles.kind === 'bubbles' ||
          customSkin.particles.kind === 'sparks'
            ? ('up' as const)
            : ('down' as const),
        square:
          customSkin.chromeStyle === 'sharp' ||
          customSkin.chromeStyle === 'retro' ||
          customSkin.particles.kind === 'diamonds' ||
          customSkin.particles.kind === 'confetti' ||
          customSkin.particles.kind === 'matrix',
      }
    : resolveBuiltinPalette()

  return (
    <View
      testID={`Mobile skin overlay ${skin}`}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessible={false}
      style={StyleSheet.absoluteFill}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 28,
          backgroundColor: palette.topTint,
          opacity: customSkin ? (dark ? 0.14 : 0.22) : 1,
        }}
      />
      {palette.segments ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 2.5,
            flexDirection: 'row',
            gap: 3,
          }}
        >
          {palette.segments.map((segmentColor, index) => (
            <View key={index} style={{ flex: 1, backgroundColor: segmentColor, opacity: 0.85 }} />
          ))}
        </View>
      ) : (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 2,
            backgroundColor: palette.topRim,
            opacity: customSkin ? 0.48 : 1,
          }}
        />
      )}
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: 2.5,
          backgroundColor: palette.bottomRim,
          opacity: customSkin ? (dark ? 0.35 : 0.4) : 0.72,
        }}
      />
      {activeParticles.map((particle, index) => (
        <AmbientParticle
          key={index}
          particle={particle}
          height={height}
          color={palette.particleColor}
          direction={palette.direction}
          square={palette.square}
          reduceMotion={reduceMotion || powerConstrained || !appActive}
        />
      ))}
    </View>
  )
}
