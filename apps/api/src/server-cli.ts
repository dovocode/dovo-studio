import {
  RuntimeBackups,
  prepareDatabaseDirectory,
  restoreRuntimeBackup,
  rehearseRuntimeRestore,
  exportRuntimeRecovery,
} from '@dovo/runtime/server-maintenance'
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { readServerConfig, serverDirectory, setupServer } from './server-config.js'
import { serverStatus, startServer, stopServer } from './server-manager.js'
import { acquireProcessLock } from './process-lock.js'
import { existsSync, mkdirSync } from 'node:fs'
import { selectedEntrypoint, sourceEntrypoint, updateServer } from './server-update.js'
import { recoverServerUpdate, packagedServiceWarning } from './server-update-recovery.js'
import { protectionReportText } from './server-service-protection.js'
import { ManagedPolicy } from '@dovo/runtime/managed-policy'
import { runRemoteServerUpdate } from './server-remote-update.js'
import { runTerminalCommand, terminalCliOptions, terminalHelp } from './terminal-cli.js'
import {
  runThreadCommand,
  threadCliHelp,
  threadCliOptions,
  type ThreadCommand,
} from './thread-cli.js'
import { generateCompletions, isCompletionShell } from './completions.js'
import { briefMcpCliOptions, briefMcpHelp, runBriefMcpCli } from './brief-mcp-cli.js'
import {
  installService,
  removeService,
  restartService,
  runService,
  serviceProtection,
  serviceStatus,
  updateService,
} from './server-service.js'

async function forwardNode(args: string[]) {
  const child = spawn(process.execPath, args, { stdio: 'inherit' })
  process.exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    // Terminal options include --no-remember.
    allowNegative: true,
    options: {
      ...terminalCliOptions,
      ...threadCliOptions,
      ...briefMcpCliOptions,
      'data-dir': { type: 'string' },
      host: { type: 'string' },
      port: { type: 'string' },
      database: { type: 'string' },
      backup: { type: 'string' },
      output: { type: 'string' },
      'public-address': { type: 'string' },
      launcher: { type: 'string' },
      'memory-low': { type: 'string' },
      version: { type: 'string' },
      network: { type: 'string' },
      manual: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      'check-updates': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const packaged = process.env.DOVO_SERVER_DISTRIBUTION === 'archive'
  const cliName = packaged ? 'dovo-server' : 'pnpm server'
  const [command = 'status', ...args] = positionals
  if (
    !values.help &&
    (command === 'update' ||
      command === 'remote-update' ||
      (command === 'service' && args[0] === 'update'))
  ) {
    const policy = ManagedPolicy.load()
    policy.require('updates')
    if (values.version?.includes('-') || process.env.DOVO_RELEASE_CHANNEL === 'nightly')
      policy.require('nightlyUpdates')
    if (policy.document?.limits?.updates?.feedUrl)
      throw new Error(
        'This server cannot use the managed desktop update feed. Ask your administrator to update its distribution.',
      )
  }
  if (command === 'update' && packaged && !values.help)
    throw new Error(
      'This server is managed by Homebrew, mise or an archive install. Finish active work, stop the server, upgrade with your package manager, then run dovo-server start. Your data directory is preserved.',
    )
  if (values.help && command === 'terminal') {
    console.log(terminalHelp(cliName))
    return
  }
  if (values.help && ['thread', 'threads', 'inbox', 'attach'].includes(command)) {
    console.log(threadCliHelp(cliName))
    return
  }
  if (values.help && command === 'brief-mcp') {
    console.log(briefMcpHelp(`${cliName} brief-mcp`))
    return
  }
  if (values.help) {
    console.log(`Usage: ${cliName} <setup | start | status | stop | restart | pair | connect | terminal | thread | threads | inbox | studio-tools | brief-mcp | doctor | completions bash|zsh|fish | policy show|check <file> | backup | backups | restore-check | restore | recovery-export | update | service install|status|restart|update|remove | service protect preview|status|enable|disable> [options]
  --data-dir <directory>    Workspace data directory (default: ~/.dovo)
  --host <host>             Setup: 0.0.0.0, an IP, local, tailscale, or netbird
  --port <number>           Setup: fixed port (default: 51464)
  --database <path>         Setup: database in the selected data directory
  --public-address <url>    Setup/pair: reachable LAN/VPN or HTTPS proxy origin; setup with "" clears it
  --launcher <path>         Service update: new mise/archive bin/dovo-server path
  --memory-low <size>       Service protect enable/preview: optional systemd MemoryLow, e.g. 512M
  --backup <path>          Backup for restore-check or restore (stop the runtime before restore)
  --output <directory>     Recovery export: new private output directory
  --json                   Print status/configuration as JSON, never owner tokens
  --check-updates           Doctor: compare installed adapters with npm registry versions

Setup preserves the existing database and saved listening address. Start runs in the
background, independently of the terminal or desktop app. Logs: <data-dir>/server.log.
Plain start does not install an OS service or restart after reboot. See docs/server-setup.md.
Service install creates a user-level launchd (macOS) or systemd (Linux) service and starts it.
Service protect (Linux, opt-in) writes one reversible systemd user drop-in so an agent's OOM kill
leaves the runtime running. Preview and status change nothing; disable removes only Dovo's drop-in.
Connect on|off|status manages account-authorized internet access (browser sign-in, no device pairing).
Pair accepts code/devices/relay-key/approve/deny/revoke and --network/--manual/--yes${packaged ? '' : ', like pnpm pair'}.
Terminal start|list|read|send|attach|wait|events|close manages shells. Run ${cliName} terminal --help.
Thread list|inbox|start|send|stop|approve|deny|answer|wait|diff|show|settle|unsettle (plus top-level threads and inbox) manages threads. Run ${cliName} thread --help.
Completions bash|zsh|fish prints shell completion scripts.
Brief-mcp exposes one Brief over stdio MCP using a revocable grant token. Run ${cliName} brief-mcp --help.
${
  packaged
    ? 'Update with Homebrew or mise after stopping the server, then start again. Data is preserved.'
    : `Update stages this checkout's locked source, installs/builds/tests it, then restarts.
Failed builds keep the current server running. No Git pull or dependency upgrade is performed.
Build first: pnpm --filter @dovo/api... -r build`
}`)
    return
  }
  if (
    ![
      'setup',
      'start',
      'status',
      'stop',
      'restart',
      'pair',
      'connect',
      'studio-tools',
      'brief-mcp',
      'doctor',
      'completions',
      'policy',
      'backup',
      'backups',
      'restore',
      'restore-check',
      'recovery-export',
      'update',
      'service',
      'remote-update',
      'terminal',
      'thread',
      'threads',
      'inbox',
      'attach',
    ].includes(command) ||
    (![
      'pair',
      'connect',
      'service',
      'policy',
      'terminal',
      'thread',
      'attach',
      'completions',
    ].includes(command) &&
      args.length) ||
    (command === 'completions' && (args.length !== 1 || !isCompletionShell(args[0]))) ||
    (command === 'policy' &&
      !((args[0] === 'show' && args.length === 1) || (args[0] === 'check' && args.length === 2))) ||
    (command === 'service' &&
      (args[0] === 'protect'
        ? args.length !== 2 || !['preview', 'status', 'enable', 'disable'].includes(args[1])
        : args.length !== 1 ||
          !['install', 'status', 'restart', 'update', 'remove', 'run'].includes(args[0])))
  )
    throw new Error(`Invalid command. Run ${cliName} --help.`)
  if (command === 'completions') {
    const shell = args[0]
    if (!isCompletionShell(shell)) throw new Error(`Usage: ${cliName} completions <bash|zsh|fish>`)
    console.log(generateCompletions(shell, packaged ? 'dovo-server' : 'dovo'))
    return
  }
  if (command === 'studio-tools') {
    const { startStudioMcp } = await import('@dovo/runtime')
    await startStudioMcp()
    return
  }
  if (command === 'brief-mcp') {
    const allowedBriefKeys = new Set(Object.keys(briefMcpCliOptions))
    const others = Object.entries(values).filter(
      ([key, value]) => value !== undefined && !allowedBriefKeys.has(key),
    )
    if (others.length)
      throw new Error(`brief-mcp does not accept ${others.map(([key]) => `--${key}`).join(', ')}.`)
    process.exitCode = await runBriefMcpCli(
      { url: values.url, token: values.token, brief: values.brief },
      { command: `${cliName} brief-mcp` },
    )
    return
  }
  const providedBriefOptions = Object.entries({
    url: values.url,
    token: values.token,
    brief: values.brief,
  })
    .filter(([, value]) => value !== undefined)
    .map(([key]) => `--${key}`)
  if (providedBriefOptions.length)
    throw new Error(`${providedBriefOptions.join(', ')} only apply to brief-mcp.`)
  const terminalValues = {
    name: values.name,
    command: values.command,
    cwd: values.cwd,
    project: values.project,
    parent: values.parent,
    children: values.children,
    remember: values.remember,
    enter: values.enter,
    wait: values.wait,
    'after-turn': values['after-turn'],
    until: values.until,
    timeout: values.timeout,
    lines: values.lines,
    tail: values.tail,
  }
  if (command === 'terminal') {
    const others = Object.entries(values).filter(
      ([key, value]) =>
        value !== undefined && !(key in terminalCliOptions) && !['data-dir', 'json'].includes(key),
    )
    if (others.length)
      throw new Error(`terminal does not accept ${others.map(([key]) => `--${key}`).join(', ')}.`)
    process.exitCode = await runTerminalCommand(
      serverDirectory(values['data-dir']),
      args,
      { ...terminalValues, json: values.json },
      cliName,
      { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, signals: process },
    )
    return
  }
  if (
    command === 'thread' ||
    command === 'threads' ||
    command === 'inbox' ||
    command === 'attach'
  ) {
    const allowedThreadKeys = new Set([
      ...Object.keys(threadCliOptions),
      'project',
      'remember',
      'timeout',
      'data-dir',
      'json',
    ])
    const others = Object.entries(values).filter(
      ([key, value]) => value !== undefined && !allowedThreadKeys.has(key),
    )
    if (others.length)
      throw new Error(`${command} does not accept ${others.map(([key]) => `--${key}`).join(', ')}.`)
    let subcommand: ThreadCommand
    let subArgs: string[]
    if (command === 'threads' || command === 'inbox' || command === 'attach') {
      subcommand = command
      subArgs = args
    } else {
      const [rawSub = 'list', ...rest] = args
      const normalized = rawSub === 'list' ? 'threads' : rawSub === 'new' ? 'start' : rawSub
      if (
        ![
          'threads',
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
        ].includes(normalized)
      )
        throw new Error(`Invalid thread command "${rawSub}". Run ${cliName} thread --help.`)
      subcommand = normalized as ThreadCommand
      subArgs = rest
    }
    const directory = serverDirectory(values['data-dir'])
    process.exitCode = await runThreadCommand(
      directory,
      subcommand,
      subArgs,
      {
        all: values.all,
        project: values.project,
        worktree: values.worktree,
        main: values.main,
        local: values.local,
        stat: values.stat,
        remember: values.remember,
        timeout: values.timeout,
        reason: values.reason,
        choice: values.choice,
        input: values.input,
        poll: values.poll,
        json: values.json,
      },
      cliName,
      {
        stdout: process.stdout,
        attachTerminal: (terminalId) =>
          runTerminalCommand(directory, ['attach', terminalId], {}, cliName, {
            stdin: process.stdin,
            stdout: process.stdout,
            stderr: process.stderr,
            signals: process,
          }),
      },
    )
    return
  }
  const providedThreadOptions = Object.entries({
    all: values.all,
    worktree: values.worktree,
    main: values.main,
    local: values.local,
    stat: values.stat,
    reason: values.reason,
    choice: values.choice,
    input: values.input,
    poll: values.poll,
  })
    .filter(([, value]) => value !== undefined)
    .map(([key]) => `--${key}`)
  if (providedThreadOptions.length)
    throw new Error(`${providedThreadOptions.join(', ')} only apply to thread commands.`)
  const providedTerminalOptions = Object.entries(terminalValues)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => `--${key}`)
  if (providedTerminalOptions.length)
    throw new Error(`${providedTerminalOptions.join(', ')} only apply to terminal commands.`)
  if (command === 'policy') {
    const policy = ManagedPolicy.load(args[0] === 'check' ? resolve(args[1]) : undefined)
    const report = { managed: !!policy.summary, policy: policy.summary ?? null }
    if (values.json) console.log(JSON.stringify(report))
    else if (policy.summary)
      console.log(
        `${args[0] === 'check' ? 'Valid policy' : 'Installed policy'}: ${policy.summary.organization}\nFingerprint: ${policy.summary.fingerprint}\n${JSON.stringify(policy.summary, null, 2)}\nRestart the runtime after changing its policy file.`,
      )
    else console.log('This runtime is unmanaged. No administrator policy file is installed.')
    return
  }
  if (
    command !== 'setup' &&
    !(command === 'service' && args[0] === 'install') &&
    (values.host || values.port || values.database)
  )
    throw new Error(
      '--host, --port and --database are setup options. Run setup, then restart to apply changes.',
    )
  if (command !== 'doctor' && values['check-updates'])
    throw new Error('--check-updates is a doctor option.')
  if (
    !['setup', 'pair'].includes(command) &&
    !(command === 'service' && args[0] === 'install') &&
    values['public-address']
  )
    throw new Error('--public-address is a setup or pair option.')
  if (command !== 'pair' && (values.network || values.manual || values.yes))
    throw new Error('--network, --manual and --yes are pair options.')
  if (!(command === 'service' && args[0] === 'update') && values.launcher)
    throw new Error('--launcher is a service update option.')
  if (
    !(command === 'service' && args[0] === 'protect' && ['enable', 'preview'].includes(args[1])) &&
    values['memory-low']
  )
    throw new Error('--memory-low is a service protect enable or preview option.')
  if (command === 'service' && args[0] === 'protect') {
    const action = args[1] as 'preview' | 'status' | 'enable' | 'disable'
    const directory = serverDirectory(values['data-dir'])
    // Only a registered service has a directory to lock; otherwise report that it is missing.
    const release =
      (action === 'enable' || action === 'disable') && existsSync(directory)
        ? acquireProcessLock(join(directory, 'server-operation.lock'))
        : () => {}
    let report: Awaited<ReturnType<typeof serviceProtection>>
    try {
      report = await serviceProtection(directory, action, {
        memoryLow: values['memory-low'],
      })
    } finally {
      release()
    }
    if (values.json) console.log(JSON.stringify(report))
    else console.log(protectionReportText(report))
    return
  }
  if (command !== 'remote-update' && values.version)
    throw new Error('--version is a remote update option.')
  if (
    (values.backup && command !== 'restore' && command !== 'restore-check') ||
    (values.output && command !== 'recovery-export')
  )
    throw new Error('--backup is a restore option; --output is a recovery-export option.')
  if (command === 'restore-check') {
    if (!values.backup) throw new Error('Use restore-check --backup <path>.')
    const result = await rehearseRuntimeRestore(resolve(values.backup))
    console.log(JSON.stringify(result, null, 2))
    if (!result.historyValid) process.exitCode = 1
    return
  }
  if (command === 'restore' && !values.backup)
    throw new Error('Restore requires --backup <path>. Stop the runtime and its service first.')
  if (command === 'recovery-export' && !values.output)
    throw new Error('Recovery export requires --output <new-directory>.')
  const directory = serverDirectory(values['data-dir'])
  if (command === 'service' && args[0] === 'run') {
    await runService(directory)
    return
  }
  if (command === 'doctor') {
    const selected = selectedEntrypoint(directory)
    if (resolve(selected) !== resolve(sourceEntrypoint())) {
      const doctorArgs = [
        join(dirname(selected), 'server-cli.js'),
        'doctor',
        '--data-dir',
        directory,
      ]
      if (values['check-updates']) doctorArgs.push('--check-updates')
      if (values.json) doctorArgs.push('--json')
      await forwardNode(doctorArgs)
      return
    }
    const { serverDoctor, doctorText } = await import('./server-doctor.js')
    const report = await serverDoctor(directory, values['check-updates'])
    if (values.json) console.log(JSON.stringify(report))
    else console.log(doctorText(report))
    if (!report.runtime.running) process.exitCode = 1
    return
  }
  if (command === 'pair' || command === 'connect') {
    const config = readServerConfig(directory)
    const pairArgs = [
      ...(command === 'connect' ? ['internet', ...args] : args),
      '--connection',
      join(directory, 'runtime-connection.json'),
    ]
    const address = values['public-address'] ?? config.publicAddress
    if (address) pairArgs.push('--public-address', address)
    if (values.network) pairArgs.push('--network', values.network)
    if (values.manual) pairArgs.push('--manual')
    if (values.yes) pairArgs.push('--yes')
    if (values.json) pairArgs.push('--json')
    const cli = fileURLToPath(
      new URL(import.meta.url.endsWith('.ts') ? './cli.ts' : './cli.js', import.meta.url),
    )
    await forwardNode([...process.execArgv, cli, ...pairArgs])
    return
  }
  let result: unknown
  if (command === 'setup') prepareDatabaseDirectory(directory)
  else mkdirSync(directory, { recursive: true, mode: 0o700 })
  const release =
    command === 'status' ? () => {} : acquireProcessLock(join(directory, 'server-operation.lock'))
  try {
    if (['backup', 'backups', 'restore', 'recovery-export'].includes(command)) {
      const config = readServerConfig(directory)
      const backups = new RuntimeBackups(config.databasePath)
      if (command === 'backup') result = await backups.create()
      else if (command === 'backups') result = await backups.status()
      else if (command === 'restore')
        result = await restoreRuntimeBackup(config.databasePath, resolve(values.backup!))
      else result = await exportRuntimeRecovery(config.databasePath, resolve(values.output!))
    } else if (command === 'setup')
      result = setupServer(directory, {
        host: values.host,
        port: values.port,
        database: values.database,
        publicAddress: values['public-address'],
      })
    else if (command === 'remote-update')
      result = await runRemoteServerUpdate(directory, values.version ?? '')
    else if (command === 'stop') result = await stopServer(directory)
    else if (command === 'status') {
      const status = await serverStatus(directory)
      result = status
      if (!status.running) process.exitCode = 1
    } else if (command === 'update') result = await updateServer(directory)
    else if (command === 'service') {
      if (args[0] === 'install')
        result = await installService(directory, {
          host: values.host,
          port: values.port,
          database: values.database,
          publicAddress: values['public-address'],
        })
      else if (args[0] === 'status') result = await serviceStatus(directory)
      else if (args[0] === 'restart') result = await restartService(directory)
      else if (args[0] === 'update') result = await updateService(directory, values.launcher)
      else result = await removeService(directory)
    } else {
      if (command === 'restart') await stopServer(directory)
      // An interrupted update decides which release and database may start.
      const recovered = await recoverServerUpdate(directory)
      result = {
        ...(await startServer(directory, selectedEntrypoint(directory))),
        ...(recovered ? { recovered } : {}),
      }
      if (recovered && !values.json)
        console.log(
          `Interrupted update ${recovered.id} was ${recovered.outcome === 'completed' ? 'completed' : recovered.outcome === 'abandoned' ? 'abandoned before activation' : 'rolled back'}.${'error' in recovered && typeof recovered.error === 'string' && recovered.error ? ` The resumed release failed: ${recovered.error}` : ''}${'preserved' in recovered && typeof recovered.preserved === 'string' && recovered.preserved ? ` The replaced database is kept at ${recovered.preserved}.` : ''}${recovered.warnings.map((warning) => `\n${warning}`).join('')}`,
        )
    }
  } finally {
    release()
  }
  if (values.json || ['backup', 'backups', 'restore', 'recovery-export'].includes(command))
    console.log(JSON.stringify(result, null, values.json ? undefined : 2))
  else if (command === 'setup')
    console.log(
      `Server configured in ${directory}.\nStart: ${cliName} start --data-dir ${JSON.stringify(directory)}\nPair: ${cliName} pair --data-dir ${JSON.stringify(directory)}`,
    )
  else if (command === 'stop')
    console.log('Server stopped. Workspace and device pairings are preserved.')
  else if (command === 'service' && args[0] === 'remove')
    console.log('Server service removed. Workspace and device pairings are preserved.')
  else {
    // Problems after a successful activation are reported without calling it a failed update.
    if (
      result &&
      typeof result === 'object' &&
      'warnings' in result &&
      Array.isArray(result.warnings)
    )
      for (const warning of result.warnings) console.warn(`Warning: ${String(warning)}`)
    const status = await serverStatus(directory)
    console.log(
      `${status.running ? 'Running' : 'Offline'}${status.running ? (status.managed ? ' in the background' : ' (started by another launcher)') : ''}\nData: ${directory}\nListen: ${status.host}:${status.port}\n${status.address ? `Connect: ${status.address}\n` : ''}${status.addresses.map((entry) => `${entry.name}: ${entry.address}\n`).join('')}Logs: ${status.logPath}${status.error ? `\n${status.error}` : ''}`,
    )
    if (command === 'service') {
      const warning = packagedServiceWarning(directory)
      if (warning) console.error(`Warning: ${warning}`)
    }
    if (
      status.running &&
      status.address &&
      ['localhost', '127.0.0.1', '[::1]'].includes(new URL(status.address).hostname)
    )
      console.log(
        'This loopback address works only on this computer. Run setup --host 0.0.0.0, then restart, to connect a phone over LAN or VPN.',
      )
    if (!status.running) process.exitCode = 1
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
