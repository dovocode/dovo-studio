/** Turns a status value such as `failed` into the label people read. */
export function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()
}
