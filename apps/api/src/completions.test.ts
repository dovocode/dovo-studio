import { describe, expect, it } from 'vite-plus/test'
import { generateCompletions, isCompletionShell } from './completions.js'

describe('CLI shell completions', () => {
  it('validates supported shells', () => {
    expect(isCompletionShell('bash')).toBe(true)
    expect(isCompletionShell('zsh')).toBe(true)
    expect(isCompletionShell('fish')).toBe(true)
    expect(isCompletionShell('powershell')).toBe(false)
    expect(isCompletionShell(undefined)).toBe(false)
  })

  it('generates bash, zsh, and fish scripts covering thread and pair commands', () => {
    const bash = generateCompletions('bash', 'dovo-server')
    expect(bash).toContain('complete -F _dovo_server_completions dovo-server')
    expect(bash).toContain('approve deny answer wait')
    expect(bash).toContain('revoke')

    const zsh = generateCompletions('zsh', 'dovo-server')
    expect(zsh).toContain('#compdef dovo-server')
    expect(zsh).toContain("'completions'")
    expect(zsh).toContain("'revoke'")

    const fish = generateCompletions('fish', 'dovo-server')
    expect(fish).toContain('complete -c dovo-server -f')
    expect(fish).toContain('__fish_seen_subcommand_from thread')
    expect(fish).toContain('__fish_seen_subcommand_from pair')
  })
})
