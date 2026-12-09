/**
 * Synchronous zero-FOUC pre-paint hydration script generator.
 * Runs inline in `<head>` before first paint on both Desktop (Electron preload)
 * and Web (localStorage) to stamp all 4 orthogonal axes onto `<html>`.
 */

import { compiledThemes, themeIds } from './kernel/themes.js'
import { materialSkinIds } from './kernel/skins.js'
import { densityIds } from './kernel/density.js'

const canvasLookup: Record<string, readonly [string, string]> = Object.fromEntries(
  themeIds.map((id) => [
    id,
    [compiledThemes[id].dark.hex.background, compiledThemes[id].light.hex.background],
  ]),
)

/**
 * Compact, self-contained synchronous JS source intended for inline `<script>` in `<head>`.
 * Reads `window.dovo.readAppSettings()` (Electron) or `localStorage['dovo.app-preferences.v1']` (Web).
 */
export const prePaintHydrationScript = `(()=>{try{var r=document.documentElement,d=window.dovo,raw=d&&typeof d.readAppSettings==='function'?d.readAppSettings():JSON.parse(localStorage.getItem('dovo.app-preferences.v1')||'null'),p=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};var t=p.theme==='light'||p.theme==='dark'?p.theme:(matchMedia&&matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');var hc=p.highContrast===true;var pal=typeof p.themePalette==='string'&&${JSON.stringify(canvasLookup)}[p.themePalette]?p.themePalette:'dovo';var mat=${JSON.stringify([...materialSkinIds])}.indexOf(p.materialSkin)>=0?p.materialSkin:'solid';var sk=typeof p.skin==='string'&&p.skin.length?p.skin:'none';var den=${JSON.stringify([...densityIds])}.indexOf(p.density)>=0?p.density:'comfortable';var cv=p.colorVision==='blue-orange'?'blue-orange':'default';var mo=p.motion==='reduce'?'reduce':'system';var ts=p.textSize==='small'||p.textSize==='large'?p.textSize:'default';r.dataset.polarity=hc?'high-contrast':t;r.dataset.polarityBase=t;r.dataset.theme=t;r.dataset.themePalette=pal;r.dataset.material=mat;r.dataset.skin=sk==='none'?(mat==='solid'?'none':mat):(sk.indexOf('custom-')===0?'custom':sk);if(sk!=='none'&&mat!=='solid')r.dataset.materialOverride='true';r.dataset.density=den;r.dataset.highContrast=String(hc);r.dataset.colorVision=cv;r.dataset.motion=mo;r.dataset.textSize=ts;r.classList.toggle('dark',t==='dark');var c=(${JSON.stringify(canvasLookup)}[pal]||['#0c0c0e','#f5f6f8'])[t==='light'?1:0];if(hc)c=t==='light'?'#ffffff':'#000000';var m=document.querySelector('meta[name="theme-color"]:not([media])')||document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',c);}catch{}})();`
