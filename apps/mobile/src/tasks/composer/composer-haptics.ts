/** Distinct subtle tactile feedback kinds for mobile composer Send, Queue, and Stop actions. */
export function composerActionHapticKind(
  action: 'send' | 'queue' | 'stop',
): 'light' | 'selection' | 'medium' {
  if (action === 'queue') return 'selection'
  if (action === 'stop') return 'medium'
  return 'light'
}
