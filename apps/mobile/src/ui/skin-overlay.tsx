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
    : skin === 'winter'
      ? {
          particleColor: dark ? '#f0f9ff' : '#0ea5e9',
          topRim: dark ? 'rgba(125, 211, 252, 0.42)' : 'rgba(2, 132, 199, 0.38)',
          topTint: dark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(186, 230, 253, 0.22)',
          bottomRim: dark ? 'rgba(186, 230, 253, 0.38)' : 'rgba(56, 189, 248, 0.38)',
          segments: undefined,
          direction: 'down' as const,
          square: false,
        }
      : skin === 'spring'
        ? {
            particleColor: dark ? '#fbcfe8' : '#ec4899',
            topRim: dark ? 'rgba(244, 114, 182, 0.36)' : 'rgba(219, 39, 119, 0.34)',
            topTint: dark ? 'rgba(244, 114, 182, 0.09)' : 'rgba(253, 242, 248, 0.42)',
            bottomRim: dark ? 'rgba(252, 231, 243, 0.44)' : 'rgba(219, 39, 119, 0.38)',
            segments: undefined,
            direction: 'down' as const,
            square: false,
          }
        : skin === 'summer'
          ? {
              particleColor: dark ? '#fef08a' : '#f59e0b',
              topRim: dark ? 'rgba(251, 191, 36, 0.44)' : 'rgba(217, 119, 6, 0.4)',
              topTint: dark ? 'rgba(251, 146, 60, 0.08)' : 'rgba(254, 243, 199, 0.32)',
              bottomRim: dark ? 'rgba(45, 212, 191, 0.36)' : 'rgba(14, 165, 233, 0.36)',
              segments: undefined,
              direction: 'up' as const,
              square: false,
            }
          : skin === 'autumn'
            ? {
                particleColor: dark ? '#fb923c' : '#c2410c',
                topRim: dark ? 'rgba(251, 146, 60, 0.36)' : 'rgba(194, 65, 12, 0.34)',
                topTint: dark ? 'rgba(234, 88, 12, 0.09)' : 'rgba(255, 237, 213, 0.4)',
                bottomRim: dark ? 'rgba(254, 215, 170, 0.44)' : 'rgba(194, 65, 12, 0.38)',
                segments: undefined,
                direction: 'down' as const,
                square: false,
              }
            : skin === 'synthwave'
              ? {
                  particleColor: dark ? '#22d3ee' : '#be185d',
                  topRim: dark ? 'rgba(244, 63, 94, 0.46)' : 'rgba(190, 24, 93, 0.4)',
                  topTint: dark ? 'rgba(168, 85, 247, 0.11)' : 'rgba(252, 231, 243, 0.38)',
                  bottomRim: dark ? 'rgba(34, 211, 238, 0.48)' : 'rgba(8, 145, 178, 0.4)',
                  segments: [
                    dark ? '#f43f5e' : '#be185d',
                    dark ? '#a855f7' : '#7e22ce',
                    dark ? '#22d3ee' : '#0891b2',
                  ] as const,
                  direction: 'up' as const,
                  square: true,
                }
              : skin === 'blueprint'
                ? {
                    particleColor: dark ? '#93c5fd' : '#1d4ed8',
                    topRim: dark ? 'rgba(96, 165, 250, 0.42)' : 'rgba(29, 78, 216, 0.38)',
                    topTint: dark ? 'rgba(37, 99, 235, 0.09)' : 'rgba(219, 234, 254, 0.38)',
                    bottomRim: dark ? 'rgba(56, 189, 248, 0.45)' : 'rgba(29, 78, 216, 0.4)',
                    segments: undefined,
                    direction: 'down' as const,
                    square: true,
                  }
                : skin === 'paper'
                  ? {
                      particleColor: dark ? '#eab308' : '#b45309',
                      topRim: dark ? 'rgba(239, 68, 68, 0.34)' : 'rgba(185, 28, 28, 0.34)',
                      topTint: dark ? 'rgba(168, 152, 126, 0.08)' : 'rgba(246, 240, 228, 0.44)',
                      bottomRim: dark ? 'rgba(245, 230, 204, 0.38)' : 'rgba(184, 166, 141, 0.46)',
                      segments: undefined,
                      direction: 'up' as const,
                      square: true,
                    }
                  : skin === 'obsidian'
                    ? {
                        particleColor: dark ? '#fde68a' : '#ca8a04',
                        topRim: dark ? 'rgba(245, 158, 11, 0.42)' : 'rgba(161, 98, 7, 0.36)',
                        topTint: dark ? 'rgba(217, 119, 6, 0.08)' : 'rgba(254, 243, 199, 0.36)',
                        bottomRim: dark ? 'rgba(254, 243, 199, 0.4)' : 'rgba(161, 98, 7, 0.36)',
                        segments: undefined,
                        direction: 'up' as const,
                        square: false,
                      }
                    : skin === 'oceanic'
                      ? {
                          particleColor: dark ? '#67e8f9' : '#0891b2',
                          topRim: dark ? 'rgba(6, 182, 212, 0.44)' : 'rgba(8, 145, 178, 0.38)',
                          topTint: dark ? 'rgba(6, 182, 212, 0.1)' : 'rgba(207, 250, 254, 0.42)',
                          bottomRim: dark ? 'rgba(165, 243, 252, 0.44)' : 'rgba(8, 145, 178, 0.4)',
                          segments: undefined,
                          direction: 'up' as const,
                          square: false,
                        }
                      : skin === 'arcade'
                        ? {
                            particleColor: dark ? '#fbbf24' : '#b45309',
                            topRim: dark ? 'rgba(251, 191, 36, 0.46)' : 'rgba(180, 83, 9, 0.38)',
                            topTint: dark
                              ? 'rgba(245, 158, 11, 0.09)'
                              : 'rgba(254, 243, 199, 0.36)',
                            bottomRim: dark ? 'rgba(251, 191, 36, 0.48)' : 'rgba(180, 83, 9, 0.4)',
                            segments: undefined,
                            direction: 'down' as const,
                            square: true,
                          }
                        : skin === 'warcraft'
                          ? {
                              particleColor: dark ? '#fbbf24' : '#b45309',
                              topRim: dark
                                ? 'rgba(212, 162, 76, 0.56)'
                                : 'rgba(154, 107, 31, 0.48)',
                              topTint: dark
                                ? 'rgba(212, 162, 76, 0.08)'
                                : 'rgba(245, 232, 200, 0.32)',
                              bottomRim: dark
                                ? 'rgba(212, 162, 76, 0.46)'
                                : 'rgba(154, 107, 31, 0.4)',
                              segments: [
                                dark ? '#d4a24c' : '#9a6b1f',
                                dark ? '#38bdf8' : '#2563eb',
                                dark ? '#d4a24c' : '#9a6b1f',
                              ] as const,
                              direction: 'up' as const,
                              square: false,
                            }
                          : skin === 'call-of-duty'
                            ? {
                                particleColor: dark ? '#a3e635' : '#4d7c0f',
                                topRim: dark
                                  ? 'rgba(245, 158, 11, 0.52)'
                                  : 'rgba(180, 83, 9, 0.46)',
                                topTint: dark
                                  ? 'rgba(132, 204, 22, 0.05)'
                                  : 'rgba(228, 231, 220, 0.3)',
                                bottomRim: dark
                                  ? 'rgba(132, 204, 22, 0.4)'
                                  : 'rgba(77, 124, 15, 0.38)',
                                segments: [
                                  dark ? '#f59e0b' : '#b45309',
                                  dark ? '#84cc16' : '#4d7c0f',
                                  dark ? '#f59e0b' : '#b45309',
                                ] as const,
                                direction: 'down' as const,
                                square: true,
                              }
                            : skin === 'gta-6'
                              ? {
                                  particleColor: dark ? '#ff5eb8' : '#db2777',
                                  topRim: dark
                                    ? 'rgba(255, 62, 165, 0.54)'
                                    : 'rgba(219, 39, 119, 0.46)',
                                  topTint: dark
                                    ? 'rgba(255, 62, 165, 0.08)'
                                    : 'rgba(255, 224, 239, 0.28)',
                                  bottomRim: dark
                                    ? 'rgba(34, 211, 238, 0.52)'
                                    : 'rgba(8, 145, 178, 0.44)',
                                  segments: [
                                    dark ? '#ff3ea5' : '#db2777',
                                    dark ? '#ff7a45' : '#ea580c',
                                    dark ? '#22d3ee' : '#0891b2',
                                  ] as const,
                                  direction: 'up' as const,
                                  square: false,
                                }
                              : skin === 'star-trek-tng'
                                ? {
                                    particleColor: dark ? '#e2e8f0' : '#6366f1',
                                    topRim: dark ? '#ff9933' : '#d97706',
                                    topTint: dark
                                      ? 'rgba(255, 153, 51, 0.07)'
                                      : 'rgba(254, 243, 199, 0.26)',
                                    bottomRim: dark ? '#cc99cc' : '#8b5cf6',
                                    segments: dark
                                      ? (['#ff9933', '#ffcc99', '#cc99cc', '#9999ff'] as const)
                                      : (['#d97706', '#f59e0b', '#8b5cf6', '#4f46e5'] as const),
                                    direction: 'down' as const,
                                    square: false,
                                  }
                                : {
                                    particleColor: dark ? '#39ff7a' : '#15803d',
                                    topRim: dark ? '#39ff7a' : '#15803d',
                                    topTint: dark
                                      ? 'rgba(57, 255, 122, 0.08)'
                                      : 'rgba(220, 252, 231, 0.34)',
                                    bottomRim: dark
                                      ? 'rgba(57, 255, 122, 0.52)'
                                      : 'rgba(21, 128, 61, 0.44)',
                                    segments: undefined,
                                    direction: 'down' as const,
                                    square: true,
                                  }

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
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  )
}
