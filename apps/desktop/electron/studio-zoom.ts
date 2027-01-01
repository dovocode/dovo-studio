export function zoomStep(key: string, meta: boolean, control: boolean, alt: boolean) {
  const modifier = process.platform === 'darwin' ? meta && !control : control && !meta
  if (!modifier || alt) return
  if (key === '=' || key === '+') return 1
  if (key === '-' || key === '_') return -1
  if (key === '0') return 0
}

// One CSS pixel per step at the browser's default 16px root size.
export function studioZoomFactor(factor: number, step: -1 | 0 | 1) {
  if (step === 0) return 1
  const size = Math.round(factor * 16) + step
  return Math.min(32, Math.max(8, size)) / 16
}
