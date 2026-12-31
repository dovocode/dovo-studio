export async function copyText(text: string) {
  await navigator.clipboard.writeText(text)
  return 'copied' as const
}

export function readClipboardText() {
  return navigator.clipboard.readText()
}
