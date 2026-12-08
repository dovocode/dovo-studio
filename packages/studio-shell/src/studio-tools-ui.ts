import { readAppPreferences, updateAppPreferences } from '@dovo/studio-core/preferences'
import { studioThemes, studioThemeIds, type StudioThemeId } from '@dovo/studio-core/themes'
import {
  customSkinSchemaGuide,
  isBuiltinStudioSkinId,
  parseCustomStudioSkin,
  removeCustomStudioSkin,
  studioSkinEffects,
  studioSkinIds,
  studioSkins,
  upsertCustomStudioSkin,
  type StudioSkinEffects,
  type StudioSkinId,
} from '@dovo/studio-core/skins'
import { customSkinSvgTemplates } from '@dovo/studio-core/skin-svg'
import { skinAudioCredits, skinSoundPacks } from '@dovo/studio-core/skin-audio'
import type { StudioUICommand } from '@dovo/protocol'

/** DOM-only operations; no page scripts, runtime credentials or native APIs are exposed. */
function studioUISnapshot(document: Document) {
  const controls = [
    ...document.querySelectorAll(
      'button,a,input,textarea,select,[role="button"],[role="tab"],[contenteditable="true"]',
    ),
  ]
    .filter((element) => element.getClientRects().length)
    .slice(0, 200)
    .map((element, index) => {
      const id = `studio-control-${index}`
      element.setAttribute('data-studio-tool-id', id)
      return {
        selector: `[data-studio-tool-id="${id}"]`,
        role: element.getAttribute('role') ?? element.tagName.toLowerCase(),
        label: (
          element.getAttribute('aria-label') ??
          element.getAttribute('placeholder') ??
          element.textContent ??
          ''
        ).slice(0, 300),
        disabled: element.matches(':disabled'),
        humanOnly: !!element.closest('[data-studio-human-only]'),
      }
    })
  return {
    title: document.title,
    path: document.location.pathname,
    text: document.body.innerText.slice(0, 24000),
    controls,
  }
}
export function executeStudioUI(document: Document, command: StudioUICommand) {
  const view = document.defaultView
  if (!view) throw new Error('Studio window is unavailable')
  if (command.action === 'list') throw new Error('List sessions through the runtime')
  if (command.action === 'theme-read' || command.action === 'theme-set') {
    if (command.action === 'theme-set') {
      const palette = studioThemeIds.find((id) => id === command.palette)
      if (command.palette !== undefined && !palette)
        throw new Error('Unknown theme palette. Use theme-read to list palettes.')
      if (command.mode === undefined && palette === undefined)
        throw new Error('Choose a mode or palette.')
      const changes: { theme?: 'dark' | 'light' | 'system'; themePalette?: StudioThemeId } = {}
      if (command.mode !== undefined) changes.theme = command.mode
      if (palette !== undefined) changes.themePalette = palette
      if (!updateAppPreferences(changes))
        throw new Error(
          'Theme changed in this window but could not be saved. Open Settings to retry.',
        )
    }
    const current = readAppPreferences()
    return {
      mode: current.theme,
      palette: current.themePalette,
      palettes: studioThemeIds.map((id) => ({ id, name: studioThemes[id].name })),
      scope: 'This app device. Other computers and phones keep their own appearance.',
    }
  }
  if (
    command.action === 'skin-read' ||
    command.action === 'skin-set' ||
    command.action === 'skin-save' ||
    command.action === 'skin-delete'
  ) {
    if (command.action === 'skin-set') {
      if (
        command.skin === undefined &&
        command.effects === undefined &&
        command.audio === undefined &&
        command.audioVolume === undefined
      )
        throw new Error('Choose a skin, effects level, or audio setting.')
      const current = readAppPreferences()
      const changes: {
        skin?: StudioSkinId
        skinEffects?: StudioSkinEffects
        skinAudio?: boolean
        skinAudioVolume?: number
      } = {}
      if (command.skin !== undefined) {
        const builtin = isBuiltinStudioSkinId(command.skin) ? command.skin : undefined
        const custom = current.customSkins.find((item) => item.id === command.skin)
        if (!builtin && !custom)
          throw new Error('Unknown skin. Use skin-read to list built-in and custom skins.')
        changes.skin = builtin ?? custom!.id
      }
      if (command.effects !== undefined) changes.skinEffects = command.effects
      if (command.audio !== undefined) changes.skinAudio = command.audio
      if (command.audioVolume !== undefined) changes.skinAudioVolume = command.audioVolume
      if (!updateAppPreferences(changes))
        throw new Error(
          'Skin changed in this window but could not be saved. Open Settings to retry.',
        )
    } else if (command.action === 'skin-save') {
      const current = readAppPreferences()
      const savedSkin = parseCustomStudioSkin(command.skin, 'agent')
      const nextCustomSkins = upsertCustomStudioSkin(current.customSkins, savedSkin)
      const activate = command.activate ?? true
      const changes: {
        customSkins: typeof nextCustomSkins
        skin?: StudioSkinId
        skinEffects?: StudioSkinEffects
      } = { customSkins: nextCustomSkins }
      if (activate) changes.skin = savedSkin.id
      if (command.effects !== undefined) changes.skinEffects = command.effects
      if (!updateAppPreferences(changes))
        throw new Error(
          'Custom skin changed in this window but could not be saved. Open Settings to retry.',
        )
    } else if (command.action === 'skin-delete') {
      const current = readAppPreferences()
      if (!current.customSkins.some((item) => item.id === command.skinId))
        throw new Error('Custom skin not found. Use skin-read to list saved custom skins.')
      const nextCustomSkins = removeCustomStudioSkin(current.customSkins, command.skinId)
      const changes: { customSkins: typeof nextCustomSkins; skin?: StudioSkinId } = {
        customSkins: nextCustomSkins,
      }
      if (current.skin === command.skinId) changes.skin = 'none'
      if (!updateAppPreferences(changes))
        throw new Error(
          'Custom skin removed in this window but could not be saved. Open Settings to retry.',
        )
    }
    const current = readAppPreferences()
    return {
      skin: current.skin,
      effects: current.skinEffects,
      audio: current.skinAudio,
      audioVolume: current.skinAudioVolume,
      soundPacks: [...skinSoundPacks],
      audioCredits: skinAudioCredits,
      effectLevels: [...studioSkinEffects],
      builtins: studioSkinIds.map((id) => ({
        id,
        name: studioSkins[id].name,
        description: studioSkins[id].description,
      })),
      customSkins: current.customSkins,
      schema: customSkinSchemaGuide(),
      svgTemplates: customSkinSvgTemplates.map(({ id, name, slot }) => ({ id, name, slot })),
      scope: 'This app device. Other computers and phones keep their own appearance.',
    }
  }
  if (command.action === 'snapshot') return studioUISnapshot(document)
  if (command.action === 'scroll') {
    const element = command.selector
      ? document.querySelector(command.selector)
      : document.scrollingElement
    if (!element) throw new Error('Scroll target not found')
    element.scrollBy({ top: command.deltaY })
  } else if (command.action === 'key') {
    const target = document.activeElement ?? document.body
    if (target.closest('[data-studio-human-only]'))
      throw new Error('This control requires human review')
    if (command.key === 'Tab') {
      const controls = [
        ...document.querySelectorAll<HTMLElement>(
          'button,a[href],input,textarea,select,[tabindex="0"]',
        ),
      ].filter(
        (element) =>
          element.getClientRects().length &&
          !element.matches(':disabled') &&
          !element.closest('[data-studio-human-only]'),
      )
      const next =
        controls[
          (controls.indexOf(target instanceof HTMLElement ? target : document.body) + 1) %
            controls.length
        ]
      next?.focus()
    } else {
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: command.key,
          code: command.key,
          bubbles: true,
          cancelable: true,
        }),
      )
      target.dispatchEvent(
        new KeyboardEvent('keyup', { key: command.key, code: command.key, bubbles: true }),
      )
    }
  } else if (command.action === 'click' || command.action === 'fill') {
    const matches = document.querySelectorAll(command.selector)
    if (matches.length !== 1)
      throw new Error(`Expected one control; found ${matches.length}. Take a new snapshot.`)
    const element = matches[0]
    if (!(element instanceof HTMLElement)) throw new Error('Control is unavailable')
    if (element.closest('[data-studio-human-only]'))
      throw new Error('This control requires human review')
    if (element.matches(':disabled')) throw new Error('Control is disabled')
    if (command.action === 'click') element.click()
    else {
      if (
        !(
          element instanceof HTMLInputElement ||
          element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement
        )
      )
        throw new Error('Choose an input, textarea or select')
      if (element instanceof HTMLInputElement && ['password', 'file'].includes(element.type))
        throw new Error('Use Studio directly for passwords and file uploads')
      if (element instanceof HTMLSelectElement) element.value = command.text
      else {
        const prototype =
          element instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, command.text)
      }
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
    }
  } else throw new Error('Unsupported Studio UI action')
  return { ok: true }
}
