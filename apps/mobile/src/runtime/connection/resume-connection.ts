const NETWORK_READ_BUDGET_MS = 120

/**
 * Wakes the selected computer once after a background resume. iOS can change network while the
 * app is suspended, so a short network read runs first. A handover recovers its own connections.
 * Otherwise the sync that foregrounding just started must keep its in-flight ticket.
 */
export function resumeConnection<State>(options: {
  readNetwork: () => Promise<State>
  /** Returns true when the state was a handover, which already forced recovery. */
  applyNetwork: (state: State) => boolean
  wake: () => void
}) {
  let woken = false
  const wakeOnce = () => {
    if (woken) return
    woken = true
    options.wake()
  }
  const fallback = setTimeout(wakeOnce, NETWORK_READ_BUDGET_MS)
  void options.readNetwork().then(
    (state) => {
      clearTimeout(fallback)
      if (!options.applyNetwork(state)) wakeOnce()
    },
    () => {
      clearTimeout(fallback)
      wakeOnce()
    },
  )
}
