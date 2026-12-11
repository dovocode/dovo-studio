/**
 * #28: Shift-click fullscreen terminal selection helper.
 * Allows selecting text inside mouse-reporting TUIs (vim, tmux, htop) by holding Shift.
 */
export function shouldBypassTerminalMouseReporting(event: {
  shiftKey: boolean
  button: number
}): boolean {
  return event.shiftKey && event.button === 0
}
