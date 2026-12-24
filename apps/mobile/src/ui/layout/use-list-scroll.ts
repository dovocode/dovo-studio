import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type {
  FlatList,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native'
import { createListScroll } from './list-scroll'
import { useChromeInsets } from './chrome-insets'

function restoreList<T>(list: FlatList<T>, offset: number) {
  list.scrollToOffset({ offset, animated: false })
}

export function useListScroll<T>(saved: RefObject<number>, focused: boolean) {
  return useScrollRetention<FlatList<T>>(saved, focused, restoreList)
}

function useScrollRetention<T>(
  saved: RefObject<number>,
  focused: boolean,
  scrollTo: (view: T, offset: number) => void,
) {
  const controller = useRef<ReturnType<typeof createListScroll> | null>(null)
  const focus = useRef(focused)
  const { bottom } = useChromeInsets()
  const coveredBottom = useRef(bottom)
  useLayoutEffect(() => {
    coveredBottom.current = bottom
    controller.current?.coveredBottom(bottom)
  }, [bottom])
  useLayoutEffect(() => {
    focus.current = focused
    controller.current?.setFocused(focused)
  }, [focused])
  const ref = useCallback(
    (view: T | null) => {
      controller.current = view ? createListScroll(saved, (offset) => scrollTo(view, offset)) : null
      controller.current?.setFocused(focus.current)
      controller.current?.coveredBottom(coveredBottom.current)
    },
    [saved, scrollTo],
  )
  return {
    ref,
    // UIKit clamps to the list's own insets, which leave out the bars floating over it.
    scrollToOverflowEnabled: bottom > 0,
    retainPosition: () => controller.current?.retainPosition(),
    onLayout: (event: LayoutChangeEvent) =>
      controller.current?.viewport(event.nativeEvent.layout.height),
    onContentSizeChange: (_width: number, height: number) => controller.current?.content(height),
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) =>
      controller.current?.scroll(event.nativeEvent.contentOffset.y),
    onScrollBeginDrag: () => controller.current?.beginDrag(),
    onScrollToTop: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      controller.current?.beginDrag()
      controller.current?.scroll(event.nativeEvent.contentOffset.y)
    },
  }
}
