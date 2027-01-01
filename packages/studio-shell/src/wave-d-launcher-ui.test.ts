import { describe, expect, it } from 'vite-plus/test'
import {
  classifyClip,
  isClipboardEntryExpired,
  isExcludedClipboardSource,
  maskSecretClip,
} from './launcher-clipboard-helpers'
import { filterLauncherNotes, toggleChecklistLine } from './launcher-notes'

describe('Wave D studio-shell launcher helpers (#114, #115)', () => {
  it('filters notes across titles and bodies and toggles checklist items (#114)', () => {
    const notes = [
      { id: '1', title: 'Sprint Plan', text: '- [ ] Ship #161\n- [x] Verify Wave C', updatedAt: 1 },
      { id: '2', title: 'Meeting', text: 'Discuss Wayland support', updatedAt: 2 },
    ]
    expect(filterLauncherNotes(notes, 'wayland').map((n) => n.id)).toEqual(['2'])
    expect(filterLauncherNotes(notes, 'sprint').map((n) => n.id)).toEqual(['1'])

    const toggled = toggleChecklistLine(notes[0]!.text, 0)
    expect(toggled).toBe('- [x] Ship #161\n- [x] Verify Wave C')
    expect(toggleChecklistLine(toggled, 0)).toBe('- [ ] Ship #161\n- [x] Verify Wave C')
  })

  it('detects and masks pasted secrets, enforces auto-expire, and checks password-manager exclusions (#115)', () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234567890'
    const analysis = classifyClip(key)
    expect(analysis.secret?.provider).toBe('Anthropic')
    expect(maskSecretClip(key)).not.toContain('abcdefghijklmnopqrstuvwxyz')
    expect(maskSecretClip(key)).toContain('••••')

    expect(isExcludedClipboardSource('1Password 8', ['1Password', 'Bitwarden'])).toBe(true)
    expect(isExcludedClipboardSource('VS Code', ['1Password', 'Bitwarden'])).toBe(false)

    const now = 1_700_000_000_000
    expect(isClipboardEntryExpired(now - 20 * 60_000, false, 15, now)).toBe(true)
    expect(isClipboardEntryExpired(now - 20 * 60_000, true, 15, now)).toBe(false)
    expect(isClipboardEntryExpired(now - 10 * 60_000, false, 15, now)).toBe(false)
  })
})
