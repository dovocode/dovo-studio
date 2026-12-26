export function badgeLabel(value: string) {
  if (value === 'ok') return 'OK'
  return value.charAt(0).toUpperCase() + value.slice(1).replaceAll('-', ' ')
}
