package expo.modules.dovoscrolledge

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.AbsListView
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

class DovoScrollEdgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DovoScrollEdge")

    View(DovoScrollEdgeView::class) {
      Prop("bottom") { view: DovoScrollEdgeView, bottom: Boolean ->
        view.setHidesBottom(bottom)
      }
    }
  }
}

/**
 * Suppresses Android vertical fading edge / overscroll glow on nested scroll views
 * to match iOS DovoScrollEdgeView behavior beneath floating chrome.
 */
class DovoScrollEdgeView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  private var hidesBottom: Boolean = false

  fun setHidesBottom(value: Boolean) {
    if (hidesBottom == value) return
    hidesBottom = value
    applyToDescendants(this)
  }

  override fun onViewAdded(child: View?) {
    super.onViewAdded(child)
    if (child != null) applyToDescendants(child)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    applyToDescendants(this)
  }

  override fun onViewRemoved(child: View?) {
    if (child != null) restoreDescendants(child)
    super.onViewRemoved(child)
  }

  private fun isScrollContainer(view: View): Boolean {
    return view is ScrollView ||
      view is HorizontalScrollView ||
      view is AbsListView ||
      view.isScrollContainer ||
      view.javaClass.name.contains("ScrollView") ||
      view.javaClass.name.contains("RecyclerView")
  }

  private fun applyToDescendants(root: View) {
    if (root !== this && isScrollContainer(root)) {
      root.isVerticalFadingEdgeEnabled = false
      root.overScrollMode = if (hidesBottom) View.OVER_SCROLL_NEVER else View.OVER_SCROLL_IF_CONTENT_SCROLLS
      return
    }
    if (root is ViewGroup) {
      for (index in 0 until root.childCount) {
        applyToDescendants(root.getChildAt(index))
      }
    }
  }

  private fun restoreDescendants(root: View) {
    if (root !== this && isScrollContainer(root)) {
      root.overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
      return
    }
    if (root is ViewGroup) {
      for (index in 0 until root.childCount) {
        restoreDescendants(root.getChildAt(index))
      }
    }
  }
}
