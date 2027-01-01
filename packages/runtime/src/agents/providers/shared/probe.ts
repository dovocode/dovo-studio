/** A missing executable is conclusive. Other launch and transport failures can be transient. */
export function failedProbe(error: unknown) {
  const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT'
  return { available: false, transient: !missing }
}

export function probeResult(available: boolean | undefined) {
  return { available: available === true, transient: available === undefined }
}
