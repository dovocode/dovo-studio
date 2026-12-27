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
    assertTrue(DovoKeyboardStore.isLatestClip(items, "latest"))
  }

  @Test
  fun aNewOrOlderClipIsRecorded() {
    val items = listOf(
      clip("latest", "2026-01-02T00:00:00.000Z", source = "synced"),
      clip("older", "2026-01-01T00:00:00.000Z"),
    )
    assertFalse(DovoKeyboardStore.isLatestClip(items, "new"))
    assertFalse(DovoKeyboardStore.isLatestClip(items, "older"))
    assertFalse(DovoKeyboardStore.isLatestClip(emptyList(), "latest"))
  }

  @Test
  fun aSharedClipStaysSyncedWhenItIsCopiedAgain() {
    val items = listOf(
      clip("shared", "2026-01-01T00:00:00.000Z", source = "synced"),
      clip("other", "2026-01-02T00:00:00.000Z"),
    )
    val recorded = DovoKeyboardStore.withRecordedClip(items, "shared", "2026-01-03T00:00:00.000Z")
    assertEquals(listOf("shared", "other"), recorded.map { it.text })
    assertEquals("synced", recorded[0].source)
    assertEquals(items[0].id, recorded[0].id)
    assertEquals("2026-01-03T00:00:00.000Z", recorded[0].updatedAt)

    val added = DovoKeyboardStore.withRecordedClip(items, "new", "2026-01-03T00:00:00.000Z")
    assertEquals(listOf("new", "shared", "other"), added.map { it.text })
    assertEquals("local", added[0].source)
  }

  @Test
  fun autoShareSendsClipsThatWereRecordedBeforeThePanelOpened() {
    val items = listOf(
      clip("copied", "2026-01-03T00:00:00.000Z"),
      clip("shared", "2026-01-02T00:00:00.000Z", source = "synced"),
    )
    assertEquals(listOf("copied"), DovoKeyboardStore.clipsToShare(items, autoShare = true).map { it.text })
    assertTrue(DovoKeyboardStore.clipsToShare(items, autoShare = false).isEmpty())
  }

  @Test
  fun aLateSpellAnswerForAnEarlierWordIsDropped() {
    val late = SpellAnswer(generation = 4, words = listOf("the", "ten"))
    val current = SpellAnswer(generation = 5, words = listOf("then", "", "then", "them"))
    assertTrue(spellSuggestionsFor(5, listOf(late)).isEmpty())
    assertEquals(listOf("then", "them"), spellSuggestionsFor(5, listOf(late, current)))
  }

  @Test
  fun lightAndMediumKeysUseDifferentHaptics() {
    assertEquals(HapticFeedbackConstants.CLOCK_TICK, keyHapticConstant("light", isLongPress = false))
    assertEquals(HapticFeedbackConstants.KEYBOARD_TAP, keyHapticConstant("medium", isLongPress = false))
    assertEquals(HapticFeedbackConstants.LONG_PRESS, keyHapticConstant("light", isLongPress = true))
  }
}
