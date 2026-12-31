/**
 * Pick the `maintainVisibleContentPosition.minIndexForVisible` index for an inverted list.
 *
 * React Native Fabric's MVCP compares `newFrame.origin.y - prevFrame.origin.y`. In an inverted
 * `FlatList` (`scaleY: -1`), an actively streaming cell at `newestFirst[0]` grows in place without
 * changing its `origin.y`, so anchoring on index 0 yields `deltaY = 0` and every streamed line
 * pushes the viewport upward. Skipping the live tail anchors MVCP on the message visually above it
 * (or on `ListFooterComponent` for a 1-message list), whose `origin.y` shifts by the exact growth.
 */
export function invertedReadingAnchorMinIndex(
  newestFirst: readonly string[],
  activeMessageIds?: ReadonlySet<string>,
): number {
  if (!newestFirst.length) return 0
  if (newestFirst.length >= 2 && activeMessageIds?.has(newestFirst[1]!)) return 2
  return 1
}

export type KeptOpenTurnGroupsState = {
  readonly key: string
  readonly statuses: ReadonlyMap<string, string | undefined>
  readonly kept: ReadonlySet<string>
}

const emptyTurnStatuses: ReadonlyMap<string, string | undefined> = new Map()
const emptyKeptTurnGroups: ReadonlySet<string> = new Set()

export function createKeptOpenTurnGroupsState(key: string): KeptOpenTurnGroupsState {
  return { key, statuses: emptyTurnStatuses, kept: emptyKeptTurnGroups }
}

/**
 * Synchronously track turn groups that completed while the reader was scrolled away from the
 * live bottom so neither intermediate messages nor tool groups collapse and jump the scroll view.
 */
export function nextKeptOpenTurnGroups(
  previous: KeptOpenTurnGroupsState,
  key: string,
  presentation:
    | ReadonlyMap<
        string,
        { readonly groupId: string; readonly groupTurn?: { readonly status?: string } }
      >
    | null
    | undefined,
  following: boolean,
): KeptOpenTurnGroupsState {
  if (previous.key !== key) {
    const statuses = new Map<string, string | undefined>()
    if (presentation) {
      for (const item of presentation.values()) {
        if (!statuses.has(item.groupId)) statuses.set(item.groupId, item.groupTurn?.status)
      }
    }
    return { key, statuses, kept: emptyKeptTurnGroups }
  }
  if (!presentation) return previous
  let changed = false
  let nextKept: Set<string> | null = null
  const seen = new Set<string>()
  for (const item of presentation.values()) {
    const groupId = item.groupId
    if (seen.has(groupId)) continue
    seen.add(groupId)
    const status = item.groupTurn?.status
    const before = previous.statuses.get(groupId)
    if (!previous.statuses.has(groupId) || before !== status) {
      changed = true
      if (
        before === 'running' &&
        status === 'completed' &&
        !following &&
        !previous.kept.has(groupId)
      ) {
        nextKept ??= new Set(previous.kept)
        nextKept.add(groupId)
      }
    }
  }
  if (!changed && seen.size === previous.statuses.size) return previous
  const statuses = new Map<string, string | undefined>()
  for (const item of presentation.values()) {
    if (!statuses.has(item.groupId)) statuses.set(item.groupId, item.groupTurn?.status)
  }
  return { key, statuses, kept: nextKept ?? previous.kept }
}

/** Keep following intent separate from native scroll echoes and asynchronous cell measurements. */
export function createConversationScroll({ inverted = false }: { inverted?: boolean } = {}) {
  let contentHeight = 0
  let viewportHeight = 0
  let following = true
  let interacting = false
  let mayDecelerate = false
  let fallbackCoast = false
  let lastOffset = 0
  let interactionStartedAtBottom = false
  let coastTowardBottom = false
  const nearBottom = 80
  const leaveBottom = 32
  const bottom = () => (inverted ? 0 : Math.max(0, contentHeight - viewportHeight))
  const distanceFromBottom = (offset: number) => (inverted ? offset : bottom() - offset)
  const isNearBottom = (offset: number) => distanceFromBottom(offset) <= nearBottom
  const isAtExactBottom = (offset: number) => distanceFromBottom(offset) <= 2
  const shouldKeepFollowing = (offset: number) =>
    inverted && interactionStartedAtBottom
      ? distanceFromBottom(offset) <= leaveBottom
      : isNearBottom(offset)
  const target = () => (following && !interacting && viewportHeight > 0 ? bottom() : undefined)
  return {
    get following() {
      return following
    },
    get interacting() {
      return interacting
    },
    /** True when actively pinned to the live end with no user drag or coast in flight. */
    get anchored() {
      return following && !interacting && !mayDecelerate && !fallbackCoast
    },
    content(height: number) {
      if (height === contentHeight) return undefined
      contentHeight = height
      // The inverted list anchors natively in this layout pass. A JS scroll on
      // every older-row measurement competes with that anchor a frame later.
      return inverted ? undefined : target()
    },
    viewport(height: number) {
      if (height === viewportHeight) return undefined
      viewportHeight = height
      fallbackCoast = false
      coastTowardBottom = false
      return target()
    },
    beginInteraction() {
      interacting = true
      mayDecelerate = true
      fallbackCoast = false
      coastTowardBottom = false
      interactionStartedAtBottom = following && distanceFromBottom(lastOffset) <= leaveBottom
    },
    beginMomentum() {
      if (mayDecelerate) {
        interacting = true
        fallbackCoast = false
      }
    },
    scroll(offset: number) {
      const previous = lastOffset
      lastOffset = offset
      // Keyboard/content layout corrections can move upwards too. Only a user's
      // drag or momentum changes their intention to follow the conversation.
      if (interacting) {
        following = shouldKeepFollowing(offset)
        return
      }
      // If the drag fallback settled MVCP early while momentum is still coasting
      // to the live end, restore auto-scroll when the list reaches the bottom.
      if (fallbackCoast && !following && isNearBottom(offset)) {
        const movedTowardBottom = inverted ? offset < previous : offset > previous
        if (movedTowardBottom || isAtExactBottom(offset)) {
          following = true
          fallbackCoast = false
          coastTowardBottom = false
        }
      }
    },
    endInteraction(offset: number) {
      lastOffset = offset
      if (interacting || mayDecelerate) following = shouldKeepFollowing(offset)
      interacting = false
      mayDecelerate = false
      fallbackCoast = false
      coastTowardBottom = false
      interactionStartedAtBottom = false
    },
    settleDragFallback(offset: number) {
      lastOffset = offset
      if (interacting) following = shouldKeepFollowing(offset)
      // End active drag state so MVCP can re-enable if UIKit chose not to coast,
      // while keeping fallback re-attach open only if the flick was heading toward bottom.
      interacting = false
      fallbackCoast = mayDecelerate && coastTowardBottom
    },
    endDrag(offset: number, velocity = 0, targetOffset = offset) {
      lastOffset = offset
      if (!interacting) return
      // iOS announces the destination before momentum begins. Keep ownership
      // through that gap so a stream update cannot interrupt an upward flick,
      // and pause following immediately when the flick destination leaves bottom.
      const decelerating = Math.abs(velocity) > 0.01 || Math.abs(targetOffset - offset) > 1
      coastTowardBottom =
        decelerating &&
        (inverted
          ? targetOffset < offset - 1 || velocity < -0.01
          : targetOffset > offset + 1 || velocity > 0.01)
      following =
        shouldKeepFollowing(offset) && (!decelerating || shouldKeepFollowing(targetOffset))
      interacting = decelerating
      fallbackCoast = false
      if (!decelerating) {
        interactionStartedAtBottom = false
        if (isAtExactBottom(offset)) {
          mayDecelerate = false
        }
      }
    },
    pause() {
      following = false
      interacting = false
      mayDecelerate = false
      fallbackCoast = false
      coastTowardBottom = false
      interactionStartedAtBottom = false
    },
    latest() {
      following = true
      interacting = false
      mayDecelerate = false
      fallbackCoast = false
      coastTowardBottom = false
      interactionStartedAtBottom = false
      lastOffset = bottom()
      return target()
    },
  }
}
