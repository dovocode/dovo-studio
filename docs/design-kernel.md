# Dovo Design Kernel — Multi-Axis OKLCH Theme & Material Skin Authoring Specification

Dovo Studio compiles every surface, control, typography role, motion curve, and palette from a
single deterministic compiler in `packages/design`. Desktop, web, embedded A2UI workspaces,
`apps/site`, and React Native mobile consume the same compiled OKLCH scales and physical material
rules with zero hardcoded component colors.

## 1. The 4 Immutable Aesthetic Axioms

1. **Stratified Atmospheric Quiet:** Five Z-stratified surfaces (`--surface-l0-canvas` through
   `--surface-l4-overlay`) govern depth. Dark polarity steps upward in perceptual OKLCH lightness
   (`L0 < L1 < L2 < L3 < L4`); light polarity pairs a softly tinted `L0` tray with pure-white
   elevated `L2`–`L4` planes and hue-tinted shadows. Every neutral ramp carries a micro-chroma
   (`C ∈ [0.004, 0.018]`) phase-locked to the active theme hue.
2. **Concentric Geometry & 4px Rhythm:** Nested surfaces compute corner radii via
   `R_inner = max(R_floor * min(1, --skin-radius-scalar), R_outer - P_gap)`. Interactive controls
   (`Button`, `Input`, `SelectTrigger`, `NumberInput`, `SegmentedControl`) lock to identical
   density-scaled heights (`--control-h-xs..xl`). All typography snaps to the 4px vertical rhythm
   grid and enables `tabular-nums lining-nums` on tables, metrics, badges, `<time>`, and `<kbd>`.
3. **Physical Material Orthogonality:** Physical Material Skins (`solid`, `liquid-glass`,
   `machined`, `swiss-editorial`) govern optics—blur, saturation, translucency, Fresnel specular
   catchlights, directional gradients, micro-noise grain, shadow stacks, press scale, and radius
   scaling—without hardcoding any color. Every optical highlight derives from the active chromatic
   theme via `oklch(... var(--theme-hue) / ...)` and `color-mix(in oklch, ...)`.
4. **Perceptual Contrast & Accessibility Invariance:** Every foreground/background pair is solved at
   compile time against APCA-W3 and WCAG 2.1 contrast floors (`CONTRAST_FLOORS` in
   `packages/design/src/kernel/constants.ts`). Disabled controls use opaque perceptual surface
   tokens (`--control-bg-disabled` + `--ink-disabled`) rather than alpha opacity hacks, and Windows
   Forced Colors, High Contrast, Reduced Motion, and Reduced Transparency degrade deterministically
   without `!important`.

## 2. The 4-Axis Orthogonal DOM Contract

Root DOM attributes on `<html>` control the entire visual system independently with zero layout
reflow on switch:

| Axis                              | Root Attribute                         | Values                                                                           | Controls                                                                                        |
| --------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **A. Photometric Polarity**       | `data-polarity` (`data-polarity-base`) | `dark \| light \| high-contrast` (`dark \| light`)                               | Luminance inversion, shadow vs. surface-step elevation, deterministic HC borders                |
| **B. Perceptual Chromatic Theme** | `data-theme-palette`                   | 17 OKLCH palettes (`dovo`, `iris`, `lagoon`, …)                                  | 12-step neutral + accent scales, surfaces, inks, charts, syntax, harmonized status              |
| **C. Physical Material Skin**     | `data-material` (`data-skin`)          | `solid \| liquid-glass \| machined \| swiss-editorial` (optional character skin) | Radius scalar, backdrop blur/saturation, surface alpha, specular rim, gradients, grain, shadows |
| **D. Spatial Density**            | `data-density`                         | `compact \| comfortable \| spacious`                                             | Control heights (`20px`–`48px`), module padding, gaps, table row heights, header height         |

Accessibility overlays (`data-color-vision="default | blue-orange"`,
`data-motion="system | reduce"`, `data-text-size="small | default | large"`) compose orthogonally on
the same `<html>` element.

### Synchronous Pre-Paint Hydration (Zero FOUC)

`packages/design/src/pre-paint.ts` exports `prePaintHydrationScript`, injected inline into `<head>`
in both `apps/desktop/vite.config.ts` and `apps/web/vite.config.ts`. Before first paint, it reads
Electron preload preferences (`window.dovo.readAppSettings()`) or `localStorage`, stamps every root
axis attribute, and updates `<meta name="theme-color">`.

During live axis switches, `packages/studio-shell/src/appearance.ts` sets
`data-switching-theme="true"` for a single animation frame so CSS transitions suppress intermediate
color interpolation (`transition-duration: 0ms`) and every pane flips synchronously.

## 3. 4-Tier Token Compiler & CSS Cascade Layers

The compiler enforces a strict unidirectional dependency chain:

- **Tier 0 — Private Constants** (`packages/design/src/kernel/constants.ts`): Base 4px unit, closed
  Z-index strata (`--z-base: 0` through `--z-tooltip: 90`), APCA/WCAG contrast floors, typographic
  role metrics, asymmetric motion curves (`25–35%` faster exits), and base radii. _Unexported to UI
  components._
- **Tier 1 — Reference Primitives**
  (`packages/design/src/kernel/{oklch,themes,skins,character-skins,density}.ts`): 12-step OKLCH
  neutral/accent scales (`--neutral-1..12`, `--accent-1..12`), material physics definitions, and
  density tables. _Not referenced directly in component styles._
- **Tier 2 — Public Semantic Contract** (`packages/design/src/kernel/compile-css.ts`,
  `packages/web-ui/src/theme.css`): Role-based tokens valid across every polarity, theme, skin, and
  density (`--surface-l0-canvas..--surface-l4-overlay`, `--control-bg*`, `--border-*`, `--ink-*`,
  `--status-{info,success,warning,danger,done}-*`, `--chart-1..6`, `--skin-*`, `--control-h-*`).
- **Tier 3 — Closed Primitives** (`packages/web-ui/src/*`): `Module`, `Card`, `Button`,
  `ButtonGroup`, `Input`, `Textarea`, `Select`, `SegmentedControl`, `SearchInput`, `NumberInput`,
  `Slider`, `Badge`, `Switch`, `Checkbox`, `Dialog`, `Drawer`, `DataTable`, `Kbd`, `Skeleton`, and
  `EmptyState`.

All stylesheets obey a single global cascade layer declaration (zero `!important`, zero
`:root:root`):

```css
@layer reset, tokens, themes, skins, theme, base, layouts, components, primitives, patterns, utilities;
```

## 4. Authoring a New OKLCH Chromatic Theme (1 File, 0 Component Edits)

1. Open `packages/design/src/kernel/themes.ts`.
2. Add the new lowercase ID to `themeIds`.
3. Add its declarative `ThemeSeed` entry to `themeSeeds`:

```ts
emerald: {
  id: 'emerald',
  name: 'Emerald',
  description: 'Slate & botanical emerald',
  source: 'Original OKLCH emerald palette.',
  neutralHue: 162,
  neutralChromaDark: 0.009,
  neutralChromaLight: 0.008,
  darkLift: -0.004,
  primaryHue: 158,
  primaryChromaDark: 0.14,
  primaryChromaLight: 0.155,
  signalHue: 196,
  signalChroma: 0.11,
  tertiaryHue: 280,
  tertiaryChroma: 0.11,
},
```

4. Rebuild `@dovo/design` and verify invariants:

```sh
pnpm --filter @dovo/design build
pnpm exec vp test run packages/design/src/kernel/kernel.test.ts
```

What happens automatically with zero additional edits:

- The compiler generates dark, light, high-contrast dark, and high-contrast light OKLCH + hex
  palettes, solving every foreground ink against `CONTRAST_FLOORS`.
- `packages/design/dist/kernel.css`, `tokens.css`, `pre-paint.js`, and embedded A2UI CSS update
  automatically.
- `packages/studio-core/src/themes.ts` and `preferences.ts` register the theme, Shiki syntax theme,
  and preference validation schema automatically.
- Desktop, web, the live titlebar Appearance Engine
  (`packages/studio-shell/src/appearance-switcher.tsx`), Settings → Appearance, and React Native
  mobile (`apps/mobile/src/ui/theme.ts`) immediately expose the new theme.

## 5. Authoring a New Physical Material Skin (1 File, 0 Component Edits)

1. Open `packages/design/src/kernel/skins.ts`.
2. Add the new ID to `materialSkinIds`.
3. Add its `MaterialSkinPhysics` declaration to `materialSkins` specifying `radiusScalar`, `blur`,
   `saturate`, `surfaceAlpha`, `overlayAlpha`, `borderStyle`, `borderWidth`, `grainOpacity`,
   `pressScale`, and dark/light `specularHighlight`, `surfaceGradient`, `controlGradient`,
   `shadowElevation1..4`, and `borderMix`. Use `var(--theme-hue)` and `color-mix(in oklch, ...)` so
   the skin remains 100% chromatic-theme agnostic.
4. Rebuild and verify:

```sh
pnpm --filter @dovo/design build
pnpm exec vp test run packages/design/src/kernel/kernel.test.ts
```

The preference schema, pre-paint hydration script, compiled CSS `@layer skins` rules, and the
titlebar Appearance Engine pick up the new material automatically. (Optionally add a shorter tagline
override in `packages/studio-shell/src/appearance-switcher.tsx`.)

### Authoring a Character Skin

Built-in atmospheric character skins (such as `winter`, `terminal`, `blueprint`, or `star-trek-tng`)
live in `packages/design/src/kernel/character-skins.ts`. Each entry composes a base `material`,
`radiusScalar`, `typography`, and OKLCH `seed`, compiling through the same APCA/WCAG solver for
desktop, web, and React Native mobile (`apps/mobile/src/ui/theme.ts` and `skin-overlay.tsx`).

## 6. Automated Zero-Entropy Verification

Two automated test suites prevent visual and CSS entropy regressions in CI:

- **Psychophysical & compiler invariants:**
  `pnpm exec vp test run packages/design/src/kernel/kernel.test.ts` verifies OKLCH contrast floors,
  monotonic elevation ladders, high-contrast overrides, and valid compiled CSS across all themes,
  polarities, material skins, character skins, and densities.
- **Zero-entropy stylesheet guard:** `node --test scripts/ci/ui-consistency.test.mjs` asserts `0`
  hardcoded `#hex`, `rgb()`/`hsl()`, `!important`, `:root:root`, and sRGB `color-mix()` across all
  13 core web, desktop, A2UI, and site stylesheets.
