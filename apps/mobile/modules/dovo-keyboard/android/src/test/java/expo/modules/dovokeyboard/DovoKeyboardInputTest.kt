package expo.modules.dovokeyboard

import android.view.HapticFeedbackConstants
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DovoKeyboardInputTest {
  private fun clip(text: String, updatedAt: String, pinned: Boolean = false, source: String = "local") =
    DovoKeyboardStore.ClipboardItem(
      id = text,
      text = text,
      source = source,
      sourceLabel = null,
      pinned = pinned,
      createdAt = updatedAt,
      updatedAt = updatedAt,
    )

  @Test
  fun theSameClipIsNotRecordedAgainEvenBelowAPinnedClip() {
    val items = listOf(
      clip("pinned", "2026-01-01T00:00:00.000Z", pinned = true),
      clip("latest", "2026-01-02T00:00:00.000Z"),
    )
    assertTrue(DovoKeyboardStore.isLatestClip(items, "latest", "local", null))
  }

  @Test
  fun aNewOlderOrSyncedClipIsRecorded() {
    val items = listOf(
      clip("latest", "2026-01-02T00:00:00.000Z", source = "synced"),
      clip("older", "2026-01-01T00:00:00.000Z"),
    )
    assertFalse(DovoKeyboardStore.isLatestClip(items, "new", "local", null))
    assertFalse(DovoKeyboardStore.isLatestClip(items, "older", "local", null))
    assertFalse(DovoKeyboardStore.isLatestClip(items, "latest", "local", null))
    assertFalse(DovoKeyboardStore.isLatestClip(emptyList(), "latest", "local", null))
  }

  @Test
  fun lightAndMediumKeysUseDifferentHaptics() {
    assertEquals(HapticFeedbackConstants.CLOCK_TICK, keyHapticConstant("light", isLongPress = false))
    assertEquals(HapticFeedbackConstants.KEYBOARD_TAP, keyHapticConstant("medium", isLongPress = false))
    assertEquals(HapticFeedbackConstants.LONG_PRESS, keyHapticConstant("light", isLongPress = true))
  }
}
