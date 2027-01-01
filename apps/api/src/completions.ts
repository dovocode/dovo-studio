export type CompletionShell = 'bash' | 'zsh' | 'fish'

const TOP_COMMANDS = [
  'setup',
  'start',
  'status',
  'stop',
  'restart',
  'pair',
  'connect',
  'terminal',
  'thread',
  'threads',
  'inbox',
  'attach',
  'studio-tools',
  'brief-mcp',
  'doctor',
  'policy',
  'backup',
  'backups',
  'restore-check',
  'restore',
  'recovery-export',
  'update',
  'service',
  'completions',
] as const

const THREAD_SUBCOMMANDS = [
  'list',
  'ls',
  'inbox',
  'start',
  'send',
  'stop',
  'approve',
  'deny',
  'answer',
  'wait',
  'diff',
  'attach',
  'show',
  'settle',
  'unsettle',
] as const

const TERMINAL_SUBCOMMANDS = [
  'start',
  'list',
  'read',
  'send',
  'attach',
  'wait',
  'events',
  'close',
] as const

const PAIR_SUBCOMMANDS = [
  'code',
  'devices',
  'internet',
  'relay-key',
  'approve',
  'deny',
  'revoke',
] as const
const SERVICE_SUBCOMMANDS = ['install', 'status', 'restart', 'update', 'remove', 'protect'] as const
const POLICY_SUBCOMMANDS = ['show', 'check'] as const
const CONNECT_SUBCOMMANDS = ['on', 'off', 'status'] as const
const SHELLS: readonly CompletionShell[] = ['bash', 'zsh', 'fish']

const COMMON_FLAGS = [
  '--data-dir',
  '--json',
  '--help',
  '--host',
  '--port',
  '--database',
  '--public-address',
  '--network',
  '--manual',
  '--yes',
  '--check-updates',
  '--project',
  '--all',
  '--worktree',
  '--main',
  '--local',
  '--stat',
  '--remember',
  '--reason',
  '--choice',
  '--input',
  '--timeout',
  '--poll',
  '--backup',
  '--output',
] as const

export function isCompletionShell(value: string | undefined): value is CompletionShell {
  return value === 'bash' || value === 'zsh' || value === 'fish'
}

export function generateCompletions(shell: CompletionShell, commandName = 'dovo-server'): string {
  const safeName = commandName.replace(/[^A-Za-z0-9_-]/g, '') || 'dovo-server'
  const fnName = `_${safeName.replace(/-/g, '_')}_completions`

  if (shell === 'bash') {
    return `# Bash completion for ${safeName}
${fnName}() {
  local cur prev cmd
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  cmd="\${COMP_WORDS[1]}"

  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "${TOP_COMMANDS.join(' ')}" -- "\${cur}") )
    return 0
  fi

  if [[ "\${cur}" == -* ]]; then
    COMPREPLY=( $(compgen -W "${COMMON_FLAGS.join(' ')}" -- "\${cur}") )
    return 0
  fi

  if [[ \${COMP_CWORD} -eq 2 ]]; then
    case "\${cmd}" in
      thread) COMPREPLY=( $(compgen -W "${THREAD_SUBCOMMANDS.join(' ')}" -- "\${cur}") ); return 0 ;;
      terminal) COMPREPLY=( $(compgen -W "${TERMINAL_SUBCOMMANDS.join(' ')}" -- "\${cur}") ); return 0 ;;
      pair) COMPREPLY=( $(compgen -W "${PAIR_SUBCOMMANDS.join(' ')}" -- "\${cur}") ); return 0 ;;
      connect) COMPREPLY=( $(compgen -W "${CONNECT_SUBCOMMANDS.join(' ')}" -- "\${cur}") ); return 0 ;;
      service) COMPREPLY=( $(compgen -W "${SERVICE_SUBCOMMANDS.join(' ')}" -- "\${cur}") ); return 0 ;;
      policy) COMPREPLY=( $(compgen -W "${POLICY_SUBCOMMANDS.join(' ')}" -- "\${cur}") ); return 0 ;;
      completions) COMPREPLY=( $(compgen -W "${SHELLS.join(' ')}" -- "\${cur}") ); return 0 ;;
    esac
  fi
}
complete -F ${fnName} ${safeName}
`
  }

  if (shell === 'zsh') {
    return `#compdef ${safeName}
${fnName}() {
  local -a commands subcommands
  commands=(
${TOP_COMMANDS.map((cmd) => `    '${cmd}'`).join('\n')}
  )
  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi
  case "$words[2]" in
    thread)
      subcommands=(${THREAD_SUBCOMMANDS.map((cmd) => `'${cmd}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'thread command' subcommands && return
      ;;
    terminal)
      subcommands=(${TERMINAL_SUBCOMMANDS.map((cmd) => `'${cmd}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'terminal command' subcommands && return
      ;;
    pair)
      subcommands=(${PAIR_SUBCOMMANDS.map((cmd) => `'${cmd}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'pair command' subcommands && return
      ;;
    connect)
      subcommands=(${CONNECT_SUBCOMMANDS.map((cmd) => `'${cmd}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'connect command' subcommands && return
      ;;
    service)
      subcommands=(${SERVICE_SUBCOMMANDS.map((cmd) => `'${cmd}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'service command' subcommands && return
      ;;
    policy)
      subcommands=(${POLICY_SUBCOMMANDS.map((cmd) => `'${cmd}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'policy command' subcommands && return
      ;;
    completions)
      subcommands=(${SHELLS.map((item) => `'${item}'`).join(' ')})
      (( CURRENT == 3 )) && _describe 'shell' subcommands && return
      ;;
  esac
  _arguments ${COMMON_FLAGS.map((flag) => `'${flag}'`).join(' ')}
}
compdef ${fnName} ${safeName}
`
  }

  return `# Fish completion for ${safeName}
complete -c ${safeName} -f
complete -c ${safeName} -n "__fish_use_subcommand" -a "${TOP_COMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from thread" -a "${THREAD_SUBCOMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from terminal" -a "${TERMINAL_SUBCOMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from pair" -a "${PAIR_SUBCOMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from connect" -a "${CONNECT_SUBCOMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from service" -a "${SERVICE_SUBCOMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from policy" -a "${POLICY_SUBCOMMANDS.join(' ')}"
complete -c ${safeName} -n "__fish_seen_subcommand_from completions" -a "${SHELLS.join(' ')}"
${COMMON_FLAGS.map((flag) => `complete -c ${safeName} -l ${flag.slice(2)}`).join('\n')}
`
}
