package expo.modules.dovokeyboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DovoPredictionEngineTest {
  @Test
  fun frequencyRankedCompletionsBeatAlphabeticalOrder() {
    val engine = DovoPredictionEngine()
    val res = engine.buildWordSuggestions(
      word = "ab",
      before = "ab",
      preferredLanguage = "en",
      systemSuggestions = listOf("aback", "abacus", "about", "above"),
      allowSilentAutoCorrect = false,
    )
    assertEquals("about", res.suggestions.firstOrNull())
    assertFalse(res.suggestions.contains("aback"))
  }

  @Test
  fun contextBoostsMatchingPrefixCompletionAndAutoDetectsDutch() {
    val engine = DovoPredictionEngine()
    val resEn = engine.buildWordSuggestions(
      word = "k",
      before = "let me k",
      preferredLanguage = "en",
      allowSilentAutoCorrect = false,
    )
    assertEquals("know", resEn.suggestions.firstOrNull())

    val resNl = engine.buildWordSuggestions(
      word = "h",
      before = "Ik h",
      preferredLanguage = "en",
      allowSilentAutoCorrect = false,
    )
    assertEquals("nl", resNl.detectedLanguage)
    assertEquals("heb", resNl.suggestions.firstOrNull())
  }

  @Test
  fun nextWordPredictionsHandleTrigramsBilingualContextAndComma() {
    val engine = DovoPredictionEngine()
    assertTrue(engine.predictNextWords("", "en").isEmpty())
    assertEquals(listOf("so", "very", "for"), engine.predictNextWords("Thank you ", "en"))
    assertEquals("know", engine.predictNextWords("Let me ", "en").firstOrNull())

    val nlAuto = engine.predictNextWords("Ik denk dat we ", "en")
    assertTrue(nlAuto.contains("kunnen"))
    assertFalse(nlAuto.contains("should"))

    assertEquals("het", engine.predictNextWords("Hoe gaat ", "nl").firstOrNull())
    assertEquals(listOf("and", "but", "so"), engine.predictNextWords("Sounds good, ", "en"))
    assertEquals(listOf("maar", "en", "dus"), engine.predictNextWords("Klinkt goed, ", "nl"))
    assertEquals(listOf("I", "The", "Can"), engine.predictNextWords("Done. ", "en"))
  }

  @Test
  fun contractionsAndStandaloneIWorkSafely() {
    val engine = DovoPredictionEngine()
    assertEquals("don't", engine.contractionAutoCorrection("dont", "I dont", "en"))
    assertEquals("I'm", engine.contractionAutoCorrection("im", "im", "en"))
    assertEquals("I", engine.contractionAutoCorrection("i", "and i", "en"))
    assertNull(engine.contractionAutoCorrection("i", "Ik ben i", "nl"))
    assertNull(engine.contractionAutoCorrection("its", "check its", "en"))
    assertEquals("it's", engine.contractionTapSuggestion("its", "check its", "en"))
    assertEquals("zo'n", engine.contractionTapSuggestion("zon", "het is zon", "nl"))
  }

  @Test
  fun spatialCorrectionFixesTyposAndProtectsIdentifiers() {
    val engine = DovoPredictionEngine()
    assertEquals("the", engine.selectBestAutoCorrection("teh", "check teh", "en"))
    assertEquals("hello", engine.selectBestAutoCorrection("helllo", "helllo", "en"))
    assertEquals("niet", engine.selectBestAutoCorrection("neit", "Ik weet neit", "nl"))
    assertNull(engine.selectBestAutoCorrection("ab", "ab", "en", listOf("at", "an")))
    assertNull(engine.selectBestAutoCorrection("fro", "fro", "en", listOf("for")))
    assertNull(engine.selectBestAutoCorrection("worktree", "open worktree", "en"))
    assertNull(engine.selectBestAutoCorrection("Dominic", "hi Dominic", "en"))
    assertNull(engine.selectBestAutoCorrection("viewDidLoad", "call viewDidLoad", "en"))
  }

  @Test
  fun personalModelLearnsBigramsRespectsRejectionsAndSkipsSecrets() {
    val engine = DovoPredictionEngine()
    engine.recordCommittedWord("deploy", "")
    engine.recordCommittedWord("Tailscale", "deploy ")
    engine.recordCommittedWord("deploy", "")
    engine.recordCommittedWord("Tailscale", "deploy ")

    assertEquals("Tailscale", engine.predictNextWords("deploy ", "en").firstOrNull())
    assertEquals("Deploy", engine.predictNextWords("Done. ", "en").firstOrNull())

    engine.recordRejectedAutoCorrection("dont")
    assertNull(engine.contractionAutoCorrection("dont", "I dont", "en"))

    engine.recordCommittedWord("P@ssw0rd123", "my ")
    engine.recordCommittedWord("ABCDEFGH", "key ")
    val exported = engine.exportUserData()
    assertFalse(exported.unigrams.containsKey("p@ssw0rd123"))
    assertFalse(exported.unigrams.containsKey("abcdefgh"))
  }
}
