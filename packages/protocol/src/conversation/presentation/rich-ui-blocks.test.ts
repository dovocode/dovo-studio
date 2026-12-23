import { describe, expect, it } from 'vite-plus/test'
import { parseRichCardList, parseSourceCitationLink, parseSvgDiagram } from './rich-ui-blocks.js'

describe('parseSvgDiagram', () => {
  it('sanitizes scripts, event handlers, foreignObject, and unsafe URLs while keeping valid SVG', () => {
    const raw = `<!-- caption: Geen fysieke netwerkverbinding tussen binnen en buiten. -->
<svg viewBox="0 0 800 500" onload="alert(1)">
  <script>alert('xss')</script>
  <foreignObject><div>nope</div></foreignObject>
  <rect x="10" y="10" width="200" height="80" rx="12" onclick="evil()" fill="#222" />
  <a xlink:href="javascript:alert(1)"><text x="40" y="50">USW Flex XG</text></a>
  <use href="#icon-ap" />
</svg>`
    const result = parseSvgDiagram(raw, 'svg')
    expect(result).not.toBeNull()
    expect(result!.caption).toBe('Geen fysieke netwerkverbinding tussen binnen en buiten.')
    expect(result!.aspectRatio).toBeCloseTo(1.6)
    expect(result!.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(result!.svg).toContain('USW Flex XG')
    expect(result!.svg).toContain('href="#icon-ap"')
    expect(result!.svg).not.toMatch(/<script|foreignObject|onload|onclick|javascript:/i)
  })

  it('blocks regex-bypass SVG XSS payloads, unquoted hrefs, entity-encoded scripts, and animations', () => {
    const raw = `<svg viewBox="0 0 100 100" onfocus=alert(1)>
  <scr<script>ipt>alert(1)</script>
  <image href=http://169.254.169.254/latest/meta-data />
  <a xlink:href="&#106;avascript:alert(1)"><text x="10" y="20">Click</text></a>
  <animate attributeName=href to="javascript:alert(1)" />
  <style>@import url("https://evil.example/a.css"); .a { fill: url("https://evil.example/b"); }</style>
  <rect x="0" y="0" width="10" height="10" fill="url(#grad)" />
</svg>`
    const result = parseSvgDiagram(raw, 'svg')
    expect(result).not.toBeNull()
    expect(result!.svg).not.toMatch(
      /script|onfocus|javascript:|169\.254|animate|@import|evil\.example|<image/i,
    )
    expect(result!.svg).toContain('fill="url(#grad)"')
    expect(result!.svg).toContain('Click')
  })

  it('rejects incomplete or non-svg code blocks', () => {
    expect(parseSvgDiagram('<svg viewBox="0 0 100 100"><rect />', 'svg')).toBeNull()
    expect(parseSvgDiagram('<svg viewBox="0 0 100 100"></svg>', 'html')).toBeNull()
  })
})

describe('parseRichCardList', () => {
  it('parses JSON product comparison lists and detailed spec cards', () => {
    const json = JSON.stringify([
      {
        title: 'Ubiquiti UniFi U7 Mesh WiFi 7 Access Point',
        url: 'https://store.ui.com/u7-mesh',
        image: 'https://cdn.example.com/u7-mesh.png',
        price: '€252.99',
        source: 'WLAN-Shop24.de + others',
        description: 'Mijn voorkeur voor een normale tuin. Compact, WiFi 7, 360° dekking.',
      },
      {
        title: 'Ubiquiti 10G PoE++ Adapter (60W)',
        url: 'https://store.ui.com/poe',
        price: '€ 35,00',
        source: 'Officiële UniFi Store',
        specs: ['Model: UACC-PoE++-10G', '10 Gbit/s Ethernet', '60 watt vermogen'],
        ctaLabel: 'Bestellen bij Ubiquiti',
      },
    ])
    const parsed = parseRichCardList(json, 'products')
    expect(parsed?.items).toHaveLength(2)
    expect(parsed!.items[0]!.price).toBe('€252.99')
    expect(parsed!.items[1]!.specs).toEqual([
      'Model: UACC-PoE++-10G',
      '10 Gbit/s Ethernet',
      '60 watt vermogen',
    ])
    expect(parsed!.items[1]!.ctaLabel).toBe('Bestellen bij Ubiquiti')
    expect(parsed!.items[1]!.ctaUrl).toBe('https://store.ui.com/poe')
  })

  it('parses key-value card blocks and drops unsafe javascript URLs', () => {
    const kv = `
title: Ubiquiti 10G PoE++ Adapter (60W)
url: javascript:alert(1)
price: € 35,00
source: Officiële UniFi Store
- Model: UACC-PoE++-10G
- 60 watt vermogen
cta: [Bestellen bij Ubiquiti](https://eu.store.ui.com/poe)
`
    const parsed = parseRichCardList(kv, 'cards')
    expect(parsed?.items).toHaveLength(1)
    expect(parsed!.items[0]!.url).toBeUndefined()
    expect(parsed!.items[0]!.ctaLabel).toBe('Bestellen bij Ubiquiti')
    expect(parsed!.items[0]!.ctaUrl).toBe('https://eu.store.ui.com/poe')
    expect(parsed!.items[0]!.specs).toEqual(['Model: UACC-PoE++-10G', '60 watt vermogen'])
  })
})

describe('parseSourceCitationLink', () => {
  it('extracts label, extra count, and host for source/cite links', () => {
    expect(
      parseSourceCitationLink('source: Ubiquiti Store +1', 'https://eu.store.ui.com/products/poe'),
    ).toEqual({
      label: 'Ubiquiti Store',
      extraCount: 1,
      host: 'eu.store.ui.com',
    })
    expect(parseSourceCitationLink('Regular link', 'https://example.com')).toBeNull()
  })
})
