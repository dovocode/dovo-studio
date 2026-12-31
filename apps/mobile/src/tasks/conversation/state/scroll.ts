/** Keep following intent separate from native scroll echoes and asynchronous cell measurements. */
export function createConversationScroll({ inverted = false }: { inverted?: boolean } = {}) {
  let contentHeight = 0
  let viewportHeight = 0
  let following = true
  let interacting = false
  let mayDecelerate = false
  let fallbackCoast = false
  let lastOffset = 0
  const nearBottom = 80
  const bottom = () => (inverted ? 0 : Math.max(0, contentHeight - viewportHeight))
  const isNearBottom = (offset: number) =>
    inverted ? offset <= nearBottom : bottom() - offset <= nearBottom
  const isAtExactBottom = (offset: number) => (inverted ? offset <= 2 : bottom() - offset <= 2)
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
      return target()
    },
    beginInteraction() {
      interacting = true
      mayDecelerate = true
      fallbackCoast = false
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
        following = isNearBottom(offset)
        return
      }
      // If the drag fallback settled MVCP early while momentum is still coasting
      // to the live end, restore auto-scroll when the list reaches the bottom.
      if (fallbackCoast && !following && isNearBottom(offset)) {
        const movedTowardBottom = inverted ? offset < previous : offset > previous
        if (movedTowardBottom || isAtExactBottom(offset)) {
          following = true
          fallbackCoast = false
        }
      }
    },
    endInteraction(offset: number) {
      lastOffset = offset
      if (interacting || mayDecelerate) following = isNearBottom(offset)
      interacting = false
      mayDecelerate = false
      fallbackCoast = false
    },
    settleDragFallback(offset: number) {
      lastOffset = offset
      if (interacting) following = isNearBottom(offset)
      // End active drag state so MVCP can re-enable if UIKit chose not to coast,
      // while keeping mayDecelerate open so late momentum arriving at bottom still re-attaches.
      interacting = false
      fallbackCoast = mayDecelerate
    },
    endDrag(offset: number, velocity = 0, targetOffset = offset) {
      lastOffset = offset
      if (!interacting) return
      following = isNearBottom(offset)
      // iOS announces the destination before momentum begins. Keep ownership
      // through that gap so a stream update cannot interrupt an upward flick.
      const decelerating = Math.abs(velocity) > 0.01 || Math.abs(targetOffset - offset) > 1
      interacting = decelerating
      fallbackCoast = false
      if (!decelerating && isAtExactBottom(offset)) {
        mayDecelerate = false
      }
    },
    pause() {
      following = false
      interacting = false
      mayDecelerate = false
      fallbackCoast = false
    },
    latest() {
      following = true
      interacting = false
      mayDecelerate = false
      fallbackCoast = false
      lastOffset = bottom()
      return target()
    },
  }
}
