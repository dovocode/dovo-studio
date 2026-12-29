export function worktreeSetupPreview(input: {
  thread?: string
  project?: string
  computer?: string
  trusted?: string
  complete?: boolean
}) {
  const { thread, project, computer, trusted } = input
  const override = thread?.trim() ? thread : undefined
  const command = override ?? trusted
  const source = override
    ? override === project
      ? 'Project settings'
      : override === computer
        ? 'Computer settings'
        : 'Thread settings'
    : 'Trusted project script'
  const conflict = !!project?.trim() && !!computer?.trim() && project !== computer
  if (input.complete || !command?.trim())
    return { source: input.complete ? 'Setup already completed' : 'No setup command', conflict }
  const hidden =
    /(?:\b(?:token|pass(?:word)?|secret|credential|api[-_]?key|authorization|bearer)\b|\w+=|:\/\/[^\s]+@|[a-z0-9_+/-]{32,})/i.test(
      command,
    )
  return {
    source,
    command: hidden ? 'Command hidden because it may contain a private value' : command,
    conflict,
  }
}
