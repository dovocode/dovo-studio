import { expect, it } from 'vite-plus/test'
import {
  customSkinSvgTemplates,
  maxCustomSkinSvgBytes,
  parseSafeSkinSvg,
  sanitizeCustomSkinSvg,
  scopeSafeSkinSvgIds,
  serializeSafeSkinSvg,
  skinSvgToCssDataUrl,
  svgAttrsToReactProps,
} from './skin-svg'

it('validates and serializes every built-in SVG template cleanly', () => {
  expect(customSkinSvgTemplates.length).toBeGreaterThanOrEqual(24)
  const slots = new Set(customSkinSvgTemplates.map((t) => t.slot))
  expect(slots.has('watermark')).toBe(true)
  expect(slots.has('divider')).toBe(true)
  for (const template of customSkinSvgTemplates) {
    const parsed = parseSafeSkinSvg(template.svg)
    expect(parsed.tag).toBe('svg')
    expect(parsed.attrs.viewBox).toBeTruthy()
    const sanitized = sanitizeCustomSkinSvg(template.svg)
    expect(sanitized.startsWith('<svg ')).toBe(true)
    const cssUrl = skinSvgToCssDataUrl(template.svg, {
      '--skin-custom-accent': '#ff55aa',
      '--skin-custom-secondary': '#22d3ee',
      '--skin-custom-rim': '#ffffff',
      '--skin-custom-particle': '#fbcfe8',
      '--skin-custom-border': '#884466',
      '--skin-custom-surface-tint': '#1a0b24',
    })
    expect(cssUrl).toMatch(/^url\("data:image\/svg\+xml,/)
    expect(cssUrl).not.toContain('var(--skin-custom-')
  }
})

it('namespaces gradient and clipPath IDs deterministically without collisions', () => {
  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20"><defs><linearGradient id="g"><stop offset="0%" stop-color="var(--skin-custom-accent)"/></linearGradient><clipPath id="c"><rect width="100" height="20"/></clipPath></defs><path d="M0 0H100V20H0Z" fill="url(#g)" clip-path="url(#c)"/></svg>'
  const scoped = scopeSafeSkinSvgIds(parseSafeSkinSvg(raw), 'skin-1')
  const serialized = serializeSafeSkinSvg(scoped)
  expect(serialized).toContain('id="skin-1-g"')
  expect(serialized).toContain('id="skin-1-c"')
  expect(serialized).toContain('fill="url(#skin-1-g)"')
  expect(serialized).toContain('clip-path="url(#skin-1-c)"')
})

it('converts hyphenated SVG attributes to React DOM props and omits xmlns', () => {
  const props = svgAttrsToReactProps({
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'fill-opacity': '0.5',
  })
  expect(props).toEqual({
    viewBox: '0 0 24 24',
    strokeWidth: '1.5',
    strokeLinecap: 'round',
    fillOpacity: '0.5',
  })
})

it('rejects scripts, event handlers, foreignObject, inline styles, entities, and external URLs', () => {
  const maliciousPayloads = [
    '<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>',
    '<svg viewBox="0 0 24 24" onload="alert(1)"><circle cx="12" cy="12" r="5"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M0 0" onclick="alert(1)"/></svg>',
    '<svg viewBox="0 0 24 24"><foreignObject width="10" height="10"><div>xss</div></foreignObject></svg>',
    '<svg viewBox="0 0 24 24"><image href="https://evil.example/a.png"/></svg>',
    '<svg viewBox="0 0 24 24"><style>body{display:none}</style></svg>',
    '<svg viewBox="0 0 24 24"><path d="M0 0" style="fill:red"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M0 0" fill="url(https://evil.example/x#g)"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M0 0" fill="javascript:alert(1)"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M0 0" fill="var(--unknown-secret)"/></svg>',
    '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 10 10"/>',
    '<svg viewBox="0 0 24 24"><use href="#loop"/></svg>',
  ]
  for (const payload of maliciousPayloads) {
    expect(() => parseSafeSkinSvg(payload), payload).toThrow()
  }
  const oversized = `<svg viewBox="0 0 24 24"><path d="${'M0 0 '.repeat(maxCustomSkinSvgBytes)}"/></svg>`
  expect(() => parseSafeSkinSvg(oversized)).toThrow(/smaller than/)
})
