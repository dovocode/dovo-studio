export const maxUbuntuPackages = 20
const packageName = /^[a-z0-9][a-z0-9.+-]{0,126}[a-z0-9]$/

export type UbuntuPackages =
  | { ok: true; packages: string[] }
  | { ok: false; reason: 'empty' | 'full' }
  | { ok: false; reason: 'invalid'; name: string }

/** Adds typed package names under the limits of the Bot computer. */
export function addUbuntuPackages(selected: readonly string[], input: string): UbuntuPackages {
  const names = input
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
  if (!names.length) return { ok: false, reason: 'empty' }
  const name = names.find((entry) => !packageName.test(entry))
  if (name) return { ok: false, reason: 'invalid', name }
  const packages = [...new Set([...selected, ...names])]
  return packages.length > maxUbuntuPackages
    ? { ok: false, reason: 'full' }
    : { ok: true, packages }
}

export const samePackages = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name) => b.includes(name))
