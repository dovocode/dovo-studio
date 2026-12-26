# Surface materials

Desktop and web use solid palette fills for navigation, menus, dialogs, reading surfaces and browser
controls. The fills are defined in `packages/web-ui/src/theme.css` and
`packages/studio-ui/src/styles.css`. The Gradients and Glow preferences still apply to the
appearance effects that use them.

On mobile, controls that float over content use the glass that iOS 26 draws. Examples are the
composer, the activity card, the search field, the browser bar and round buttons such as Close.
Older iOS versions, Android, Reduce Transparency, high contrast and Low Power Mode get a solid fill.
Do not imitate glass with a see-through color, a blur or a drawn highlight.

Use these parts for floating controls:

- `Surface` with `glass` for bars and cards.
- `IconButton` with `variant="bordered"` for round buttons. Close is always this button with the
  **X** icon, never a text button.
- `useLiquidGlass()` when a component must know which of the two it gets.

## Local checks

```sh
pnpm exec playwright install chromium
pnpm test:solid-surfaces:browser
node scripts/check-mobile-appearance-browser.mjs
node scripts/check-mobile-composer-actions-browser.mjs
node scripts/check-mobile-sheet-layout-browser.mjs
pnpm exec vp test run apps/mobile/src/ui/layout/liquid-glass.test.ts
```

The desktop and web check covers both themes, draft identity, and keyboard interactions. It writes
screenshots to `/tmp/dovo-solid-surfaces`. The mobile checks use browser adapters.

Use a Debug build from this checkout to verify native rendering. Inspect the composer, tab bar, a
sheet, and the settings save bar in both themes. Check larger text and Reduce Transparency.
[Native review setup](design/browser-and-devices.md#reviewing-this-checkout-on-an-ios-simulator)
