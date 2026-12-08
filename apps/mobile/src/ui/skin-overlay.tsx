import { useEffect, useRef } from 'react'
import { Animated, StyleSheet, View, useWindowDimensions } from 'react-native'
import { useTheme } from './theme'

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
  const { height } = useWindowDimensions()

  if (skin === 'none' || highContrast) return null

  const activeParticles =
    skinEffects === 'minimal' || customSkin?.particles.kind === 'none'
      ? []
      : skinEffects === 'lively'
        ? mobileParticles
        : mobileParticles.filter((particle) => !particle.livelyOnly)

  const dark = mode === 'dark'
  const palette = customSkin
    ? {
        particleColor: customSkin[mode].particle,
        topRim: customSkin[mode].accent,
        topTint: customSkin[mode].surfaceTint,
        bottomFill: customSkin[mode].secondary,
        bottomRim: customSkin[mode].rim,
        direction:
          customSkin.particles.direction === 'up' ||
          customSkin.particles.kind === 'fireflies' ||
          customSkin.particles.kind === 'embers'
            ? ('up' as const)
            : ('down' as const),
        square: customSkin.chromeStyle === 'sharp',
        roundedBottom: customSkin.chromeStyle === 'sharp' ? 0 : 22,
      }
    : skin === 'winter'
      ? {
          particleColor: dark ? '#f0f9ff' : '#38bdf8',
          topRim: dark ? 'rgba(186, 230, 253, 0.28)' : 'rgba(56, 189, 248, 0.32)',
          topTint: dark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(186, 230, 253, 0.26)',
          bottomFill: dark ? 'rgba(224, 242, 254, 0.2)' : 'rgba(255, 255, 255, 0.85)',
          bottomRim: dark ? 'rgba(240, 249, 255, 0.45)' : 'rgba(56, 189, 248, 0.42)',
          direction: 'down' as const,
          square: false,
          roundedBottom: 24,
        }
      : skin === 'summer'
        ? {
            particleColor: dark ? '#fef08a' : '#f59e0b',
            topRim: dark ? 'rgba(251, 191, 36, 0.34)' : 'rgba(245, 158, 11, 0.36)',
            topTint: dark ? 'rgba(251, 146, 60, 0.09)' : 'rgba(254, 243, 199, 0.36)',
            bottomFill: dark ? 'rgba(20, 184, 166, 0.18)' : 'rgba(56, 189, 248, 0.2)',
            bottomRim: dark ? 'rgba(254, 240, 138, 0.44)' : 'rgba(245, 158, 11, 0.38)',
            direction: 'up' as const,
            square: false,
            roundedBottom: 22,
          }
        : {
            particleColor: dark ? '#4ade80' : '#15803d',
            topRim: dark ? 'rgba(74, 222, 128, 0.42)' : 'rgba(22, 163, 74, 0.38)',
            topTint: dark ? 'rgba(34, 197, 94, 0.07)' : 'rgba(220, 252, 231, 0.32)',
            bottomFill: dark ? 'rgba(34, 197, 94, 0.12)' : 'rgba(220, 252, 231, 0.4)',
            bottomRim: dark ? 'rgba(74, 222, 128, 0.45)' : 'rgba(22, 163, 74, 0.4)',
            direction: 'down' as const,
            square: true,
            roundedBottom: 0,
          }

  const bottomHeight = skinEffects === 'lively' ? 16 : skinEffects === 'minimal' ? 8 : 12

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
          height: 36,
          backgroundColor: palette.topTint,
          opacity: customSkin ? (dark ? 0.14 : 0.24) : 1,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          backgroundColor: palette.topRim,
          opacity: customSkin ? 0.42 : 1,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: palette.roundedBottom > 0 ? -12 : 0,
          right: palette.roundedBottom > 0 ? -12 : 0,
          height: bottomHeight,
          borderTopLeftRadius: palette.roundedBottom,
          borderTopRightRadius: palette.roundedBottom,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: palette.bottomRim,
          backgroundColor: palette.bottomFill,
          opacity: customSkin ? (dark ? 0.22 : 0.3) : 1,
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
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  )
}
