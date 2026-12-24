package expo.modules.dovokeyboard

import java.util.Locale
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Pure-Kotlin bilingual (EN + NL) text prediction, next-word suggestion,
 * spatial QWERTY typo correction, contraction handling, and on-device personal n-gram store.
 *
 * Parity with iOS `KeyboardPredictionEngine.swift`.
 * Never learns from sensitive/password/OTP/URL/email/no-personalized fields (enforced by caller).
 */
internal class DovoPredictionEngine(
  initialData: UserPredictionData = UserPredictionData.EMPTY,
) {
  data class WordEntry(
    var count: Int,
    var display: String,
  )

  data class UserPredictionData(
    val version: Int = 1,
    val unigrams: MutableMap<String, WordEntry> = linkedMapOf(),
    val bigrams: MutableMap<String, MutableMap<String, Int>> = linkedMapOf(),
    val sentenceStarters: MutableMap<String, Int> = linkedMapOf(),
    val rejectedAutoCorrections: MutableList<String> = mutableListOf(),
  ) {
    fun deepCopy(): UserPredictionData = UserPredictionData(
      version = version,
      unigrams = unigrams.mapValuesTo(linkedMapOf()) { (_, v) -> v.copy() },
      bigrams = bigrams.mapValuesTo(linkedMapOf()) { (_, v) -> LinkedHashMap(v) },
      sentenceStarters = LinkedHashMap(sentenceStarters),
      rejectedAutoCorrections = ArrayList(rejectedAutoCorrections),
    )

    companion object {
      val EMPTY: UserPredictionData get() = UserPredictionData()
    }
  }

  data class WordSuggestionResult(
    val suggestions: List<String>,
    val keepEscapeIndex: Int?,
    val autoCorrectCandidate: String?,
    val detectedLanguage: String,
  )

  private var userData: UserPredictionData = initialData.deepCopy()
  private val rejectedSet = hashSetOf<String>().apply {
    initialData.rejectedAutoCorrections.forEach { add(it.lowercase(Locale.ROOT)) }
  }
  private var dirtyCount = 0

  val hasUnsavedChanges: Boolean get() = dirtyCount > 0

  fun replaceUserData(next: UserPredictionData) {
    userData = next.deepCopy()
    rejectedSet.clear()
    next.rejectedAutoCorrections.forEach { rejectedSet.add(it.lowercase(Locale.ROOT)) }
    dirtyCount = 0
  }

  fun exportUserData(): UserPredictionData = userData.deepCopy()

  fun markSaved() {
    dirtyCount = 0
  }

  fun shouldFlushNow(threshold: Int = 5): Boolean = dirtyCount >= threshold

  fun isRejectedAutoCorrection(word: String): Boolean =
    rejectedSet.contains(word.lowercase(Locale.ROOT))

  fun isKnownUserWord(word: String): Boolean {
    val lower = word.lowercase(Locale.ROOT)
    if (rejectedSet.contains(lower)) return true
    val entry = userData.unigrams[lower]
    return entry != null && entry.count >= 2
  }

  fun isKnownLocalWord(word: String): Boolean {
    val lower = word.lowercase(Locale.ROOT)
    return EN_RANK_MAP.containsKey(lower) ||
      NL_RANK_MAP.containsKey(lower) ||
      SHARED_DEV_SET.contains(lower) ||
      isKnownUserWord(word)
  }

  fun recordRejectedAutoCorrection(word: String) {
    val clean = word.trim()
    if (!isLearnableToken(clean)) return
    val lower = clean.lowercase(Locale.ROOT)
    if (rejectedSet.add(lower)) {
      userData.rejectedAutoCorrections.add(lower)
      if (userData.rejectedAutoCorrections.size > MAX_REJECTED_WORDS) {
        val drop = userData.rejectedAutoCorrections.size - MAX_REJECTED_WORDS
        repeat(drop) {
          val removed = userData.rejectedAutoCorrections.removeAt(0)
          rejectedSet.remove(removed)
        }
      }
    }
    val existing = userData.unigrams[lower]
    val nextCount = ((existing?.count ?: 0) + 2).coerceAtLeast(2)
    val nextDisplay = preferredDisplayForm(existing?.display ?: "", clean, sentenceStart = false)
    userData.unigrams[lower] = WordEntry(nextCount, nextDisplay)
    pruneIfNeeded()
    dirtyCount += 5
  }

  fun recordCommittedWord(word: String, beforeWordContext: String) {
    val clean = word.trim()
    if (!isLearnableToken(clean)) return
    val lower = clean.lowercase(Locale.ROOT)
    val sentenceStart = isSentenceStartContext(beforeWordContext)

    val existing = userData.unigrams[lower]
    val nextCount = ((existing?.count ?: 0) + 1).coerceAtMost(500)
    val nextDisplay = preferredDisplayForm(
      existing?.display ?: (if (sentenceStart) lower else clean),
      clean,
      sentenceStart = sentenceStart,
    )
    userData.unigrams[lower] = WordEntry(nextCount, nextDisplay)

    if (sentenceStart) {
      val starter = canonicalStarter(clean)
      userData.sentenceStarters[starter] = ((userData.sentenceStarters[starter] ?: 0) + 1).coerceAtMost(200)
    } else if (!endsWithSentenceBoundary(beforeWordContext)) {
      val prev = extractRecentWords(beforeWordContext, 1).lastOrNull()?.lowercase(Locale.ROOT)
      if (prev != null && isLearnableToken(prev)) {
        val targets = userData.bigrams.getOrPut(prev) { linkedMapOf() }
        targets[lower] = ((targets[lower] ?: 0) + 1).coerceAtMost(200)
        if (targets.size > MAX_BIGRAM_TARGETS) {
          val kept = targets.entries
            .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
            .take(MAX_BIGRAM_TARGETS)
          targets.clear()
          for ((k, v) in kept) targets[k] = v
        }
      }
    }

    pruneIfNeeded()
    dirtyCount += 1
  }

  private fun pruneIfNeeded() {
    if (userData.unigrams.size > MAX_UNIGRAMS) {
      val kept = userData.unigrams.entries
        .sortedWith(compareByDescending<Map.Entry<String, WordEntry>> { it.value.count }.thenBy { it.key })
        .take(MAX_UNIGRAMS - 50)
      userData.unigrams.clear()
      for ((k, v) in kept) userData.unigrams[k] = v
    }
    if (userData.bigrams.size > MAX_BIGRAM_SOURCES) {
      val kept = userData.bigrams.entries
        .sortedByDescending { entry -> entry.value.values.sum() }
        .take(MAX_BIGRAM_SOURCES - 30)
      userData.bigrams.clear()
      for ((k, v) in kept) userData.bigrams[k] = v
    }
    if (userData.sentenceStarters.size > MAX_SENTENCE_STARTERS) {
      val kept = userData.sentenceStarters.entries
        .sortedByDescending { it.value }
        .take(MAX_SENTENCE_STARTERS - 8)
      userData.sentenceStarters.clear()
      for ((k, v) in kept) userData.sentenceStarters[k] = v
    }
  }

  // MARK: - Next-Word Predictions

  fun predictNextWords(before: String, preferredLanguage: String, limit: Int = 3): List<String> {
    if (before.isEmpty() || limit <= 0) return emptyList()
    if (!before.last().isWhitespace()) return emptyList()
    val trimmed = before.trim()
    if (trimmed.isEmpty()) return emptyList()

    val lang = detectLanguage(before, preferredLanguage)
    val results = mutableListOf<String>()
    val seen = hashSetOf<String>()

    fun appendUnique(raw: String) {
      if (results.size >= limit) return
      val clean = raw.trim()
      if (clean.isEmpty()) return
      if (seen.add(clean.lowercase(Locale.ROOT))) {
        results.add(clean)
      }
    }

    if (isSentenceStartContext(before)) {
      val defaults = if (lang == "nl") listOf("Ik", "Het", "Kun", "We", "Dat") else listOf("I", "The", "Can", "We", "That")
      val learned = userData.sentenceStarters.entries
        .filter { it.value >= 2 }
        .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
        .map { it.key }
      for (starter in learned) {
        if (results.size >= 2) break
        val lower = starter.lowercase(Locale.ROOT)
        val wrongLang = (lang == "nl" && EN_DISTINCTIVE.contains(lower)) || (lang == "en" && NL_DISTINCTIVE.contains(lower))
        if (!wrongLang) appendUnique(starter)
      }
      for (d in defaults) appendUnique(d)
      return results
    }

    if (endsWithCommaSpace(before)) {
      val commaDefaults = if (lang == "nl") listOf("maar", "en", "dus", "want") else listOf("and", "but", "so", "which")
      for (item in commaDefaults) appendUnique(item)
      return results
    }

    val recent = extractRecentWords(trimmed, 2)
    val prev1 = recent.lastOrNull()?.lowercase(Locale.ROOT) ?: return emptyList()
    val prev2 = if (recent.size >= 2) recent[recent.size - 2].lowercase(Locale.ROOT) else null

    val personalTargets = (userData.bigrams[prev1] ?: emptyMap()).entries
      .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })

    val topPersonal = personalTargets.firstOrNull()
    if (topPersonal != null && topPersonal.value >= 2) {
      appendUnique(displayForm(topPersonal.key, lang))
    }

    if (prev2 != null) {
      val key = "$prev2 $prev1"
      val primaryTri = if (lang == "nl") TRIGRAMS_NL else TRIGRAMS_EN
      val secondaryTri = if (lang == "nl") TRIGRAMS_EN else TRIGRAMS_NL
      val triHits = primaryTri[key] ?: secondaryTri[key]
      if (triHits != null) {
        for (w in triHits) appendUnique(displayForm(w, lang))
      }
    }

    for (entry in personalTargets) {
      appendUnique(displayForm(entry.key, lang))
    }

    val primaryBi = if (lang == "nl") NEXT_WORDS_NL else NEXT_WORDS_EN
    primaryBi[prev1]?.forEach { appendUnique(displayForm(it, lang)) }

    if (results.size < limit) {
      val secondaryBi = if (lang == "nl") NEXT_WORDS_EN else NEXT_WORDS_NL
      secondaryBi[prev1]?.forEach { appendUnique(displayForm(it, lang)) }
    }

    return results
  }

  // MARK: - Contractions, Completions & Typo Correction

  fun contractionAutoCorrection(word: String, before: String, preferredLanguage: String): String? {
    if (word.isEmpty()) return null
    val lower = word.lowercase(Locale.ROOT)
    if (isRejectedAutoCorrection(lower)) return null
    val prefixBefore = before.dropLast(word.length)
    val lang = detectLanguage(prefixBefore, preferredLanguage)
    if (lower == "i" && word == "i" && lang == "en") return "I"
    if (lang == "en") {
      UNAMBIGUOUS_CONTRACTIONS_EN[lower]?.let { return matchCase(word, it) }
    }
    return null
  }

  fun contractionTapSuggestion(word: String, before: String, preferredLanguage: String): String? {
    val lower = word.lowercase(Locale.ROOT)
    val prefixBefore = before.dropLast(word.length)
    val lang = detectLanguage(prefixBefore, preferredLanguage)
    if (lang == "nl") {
      AMBIGUOUS_CONTRACTIONS_NL[lower]?.let { return matchCase(word, it) }
    }
    AMBIGUOUS_CONTRACTIONS_EN[lower]?.let { return matchCase(word, it) }
    if (lang == "en") {
      AMBIGUOUS_CONTRACTIONS_NL[lower]?.let { return matchCase(word, it) }
    }
    return null
  }

  fun selectBestAutoCorrection(
    word: String,
    before: String,
    preferredLanguage: String,
    systemGuesses: List<String> = emptyList(),
  ): String? {
    if (word.isEmpty() || word.length > 24) return null
    if (!word.all { it.isLetter() || it == '\'' }) return null
    val lower = word.lowercase(Locale.ROOT)
    if (isRejectedAutoCorrection(lower)) return null

    contractionAutoCorrection(word, before, preferredLanguage)?.let { return it }

    if (word.length < 2) return null
    if (isKnownLocalWord(word)) return null
    if (word.drop(1).any { it.isUpperCase() }) return null

    val prefixBefore = before.dropLast(word.length)
    if (word.first().isUpperCase() && !isSentenceStartContext(prefixBefore)) return null

    val lang = detectLanguage(prefixBefore, preferredLanguage)
    // While typing a short prefix of common words (e.g. "ab" -> "about", "th" -> "the", "fro" -> "from"),
    // prefer prefix completions instead of prematurely replacing with an unrelated short word ("an", "to").
    if (lower.length <= 3 && hasCommonPrefixCompletion(lower, lang)) return null
    val pool = mutableListOf<String>()
    val seen = hashSetOf<String>()
    fun addCand(raw: String) {
      val clean = raw.trim()
      if (clean.isEmpty()) return
      val k = clean.lowercase(Locale.ROOT)
      if (k != lower && seen.add(k)) pool.add(clean)
    }
    systemGuesses.forEach(::addCand)
    localFuzzyCorrections(lower, lang, 6).forEach(::addCand)
    if (pool.isEmpty()) return null

    val contextNext = predictNextWords(prefixBefore, lang, 5).mapTo(hashSetOf()) { it.lowercase(Locale.ROOT) }
    var bestGuess: String? = null
    var bestScore = Double.MAX_VALUE
    pool.forEachIndexed { idx, candidate ->
      val spaces = candidate.count { it == ' ' }
      if (candidate.contains('-') || spaces > 1) return@forEachIndexed
      val spatial = spatialEditCost(word, candidate)
      if (spaces == 1 && spatial > 0.90) return@forEachIndexed
      val candLower = candidate.lowercase(Locale.ROOT)
      var score = spatial + min(idx, 8) * 0.035
      frequencyBonus(candLower, lang)?.let { score -= it * 0.28 }
      val userEntry = userData.unigrams[candLower]
      if (userEntry != null && userEntry.count >= 2) {
        score -= min(0.22, ln(userEntry.count.toDouble()) * 0.08)
      }
      if (contextNext.contains(candLower)) {
        score -= 0.25
      }
      if (score < bestScore) {
        bestScore = score
        bestGuess = candidate
      }
    }

    val maxAllowed = if (word.length <= 4) 1.15 else 1.55
    val chosen = bestGuess ?: return null
    if (bestScore > maxAllowed) return null
    return matchCase(word, chosen)
  }

  fun buildWordSuggestions(
    word: String,
    before: String,
    preferredLanguage: String,
    shortcutMatches: List<String> = emptyList(),
    systemSuggestions: List<String> = emptyList(),
    allowSilentAutoCorrect: Boolean,
    limit: Int = 3,
  ): WordSuggestionResult {
    val prefixBefore = before.dropLast(word.length)
    val lang = detectLanguage(prefixBefore, preferredLanguage)
    val lower = word.lowercase(Locale.ROOT)

    val autoFix = if (allowSilentAutoCorrect) {
      selectBestAutoCorrection(word, before, lang, systemSuggestions)
    } else null
    val tapFix = if (autoFix == null) {
      selectBestAutoCorrection(word, before, lang, systemSuggestions)
    } else null

    val ordered = mutableListOf<String>()
    val seen = hashSetOf<String>()
    var keepEscapeIndex: Int? = null

    fun appendUnique(raw: String) {
      if (ordered.size >= limit) return
      val clean = raw.trim()
      if (clean.isEmpty()) return
      if (seen.add(clean.lowercase(Locale.ROOT))) {
        ordered.add(clean)
      }
    }

    if (allowSilentAutoCorrect && autoFix != null && autoFix != word) {
      ordered.add("“$word”")
      seen.add(lower)
      keepEscapeIndex = 0
      appendUnique(matchCase(word, autoFix))
    } else if (tapFix != null && tapFix != word) {
      appendUnique(matchCase(word, tapFix))
    }

    val tapContraction = contractionTapSuggestion(word, before, lang)
    if (tapContraction != null && !tapContraction.equals(word, ignoreCase = true)) {
      appendUnique(tapContraction)
    }

    shortcutMatches.forEach(::appendUnique)

    val predictedNext = predictNextWords(prefixBefore, lang, 6)
    val contextBoostMap = hashMapOf<String, Double>()
    predictedNext.forEachIndexed { idx, nextWord ->
      contextBoostMap[nextWord.lowercase(Locale.ROOT)] = 65.0 - idx * 8.0
    }

    data class ScoredCandidate(val display: String, val score: Double)
    val scoredMap = linkedMapOf<String, ScoredCandidate>()

    fun considerPrefix(raw: String, bonus: Double) {
      val clean = raw.trim()
      if (clean.length < lower.length) return
      val key = clean.lowercase(Locale.ROOT)
      if (!key.startsWith(lower)) return
      var score = bonus
      if (key == lower) {
        score -= if (clean == word) 14.0 else 2.0
      } else {
        score -= (key.length - lower.length) * 1.15
      }
      contextBoostMap[key]?.let { score += it }
      val prev = scoredMap[key]
      if (prev == null || score > prev.score) {
        val display = if (prev != null && prev.display.drop(1).any { it.isUpperCase() }) prev.display else clean
        scoredMap[key] = ScoredCandidate(display, score)
      }
    }

    for ((key, entry) in userData.unigrams) {
      if (key.startsWith(lower)) {
        val userScore = 52.0 + min(30.0, ln((entry.count + 1).toDouble()) * 12.0)
        considerPrefix(entry.display, userScore)
      }
    }

    val primaryWords = if (lang == "nl") CORE_WORDS_NL else CORE_WORDS_EN
    val secondaryWords = if (lang == "nl") CORE_WORDS_EN else CORE_WORDS_NL

    primaryWords.forEachIndexed { rank, candidate ->
      if (candidate.lowercase(Locale.ROOT).startsWith(lower)) {
        val freqScore = 58.0 - (rank.toDouble() / primaryWords.size.coerceAtLeast(1)) * 36.0
        considerPrefix(candidate, freqScore)
      }
    }
    SHARED_DEV_WORDS.forEachIndexed { rank, candidate ->
      if (candidate.lowercase(Locale.ROOT).startsWith(lower)) {
        val freqScore = 44.0 - (rank.toDouble() / SHARED_DEV_WORDS.size.coerceAtLeast(1)) * 16.0
        considerPrefix(candidate, freqScore)
      }
    }
    if (lower.length >= 2) {
      secondaryWords.forEachIndexed { rank, candidate ->
        if (candidate.lowercase(Locale.ROOT).startsWith(lower)) {
          val freqScore = 36.0 - (rank.toDouble() / secondaryWords.size.coerceAtLeast(1)) * 24.0
          considerPrefix(candidate, freqScore)
        }
      }
    }
    systemSuggestions.forEachIndexed { idx, comp ->
      val key = comp.lowercase(Locale.ROOT)
      if (key.startsWith(lower)) {
        val base = frequencyBonus(key, lang)?.let { 22.0 + it * 34.0 } ?: (14.0 - idx * 0.5).coerceAtLeast(4.0)
        considerPrefix(comp, base)
      }
    }

    val rankedCompletions = scoredMap.values.sortedWith(
      compareByDescending<ScoredCandidate> { it.score }
        .thenBy { it.display.length }
        .thenBy { it.display },
    )

    for (item in rankedCompletions) {
      if (ordered.size >= limit) break
      if (item.display == word && keepEscapeIndex == null) continue
      appendUnique(matchCase(word, item.display))
    }

    if (ordered.size < limit && lower.length >= 2) {
      val guessPool = mutableListOf<String>()
      val guessSeen = hashSetOf<String>()
      for (g in systemSuggestions) {
        if (guessSeen.add(g.lowercase(Locale.ROOT))) guessPool.add(g)
      }
      for (g in localFuzzyCorrections(lower, lang, 5)) {
        if (guessSeen.add(g.lowercase(Locale.ROOT))) guessPool.add(g)
      }
      val rankedGuesses = guessPool.withIndex().sortedBy { (idx, g) ->
        spatialEditCost(word, g) + idx * 0.03 - (frequencyBonus(g.lowercase(Locale.ROOT), lang) ?: 0.0) * 0.25
      }
      for ((_, guess) in rankedGuesses) {
        if (ordered.size >= limit) break
        appendUnique(matchCase(word, guess))
      }
    }

    return WordSuggestionResult(
      suggestions = ordered,
      keepEscapeIndex = keepEscapeIndex,
      autoCorrectCandidate = if (allowSilentAutoCorrect) autoFix else null,
      detectedLanguage = lang,
    )
  }

  private fun hasCommonPrefixCompletion(lower: String, language: String): Boolean {
    val primaryWords = if (language == "nl") CORE_WORDS_NL else CORE_WORDS_EN
    val limit = min(320, primaryWords.size)
    for (i in 0 until limit) {
      val candLower = primaryWords[i].lowercase(Locale.ROOT)
      if (candLower.length > lower.length && candLower.startsWith(lower)) return true
    }
    for (candidate in SHARED_DEV_WORDS) {
      val candLower = candidate.lowercase(Locale.ROOT)
      if (candLower.length > lower.length && candLower.startsWith(lower)) return true
    }
    for ((key, entry) in userData.unigrams) {
      if (entry.count >= 2 && key.length > lower.length && key.startsWith(lower)) return true
    }
    return false
  }

  private fun frequencyBonus(lower: String, language: String): Double? {
    val primaryMap = if (language == "nl") NL_RANK_MAP else EN_RANK_MAP
    val primarySize = (if (language == "nl") CORE_WORDS_NL.size else CORE_WORDS_EN.size).coerceAtLeast(1).toDouble()
    primaryMap[lower]?.let { rank ->
      return (1.0 - rank / primarySize).coerceAtLeast(0.1)
    }
    if (SHARED_DEV_SET.contains(lower)) return 0.62
    val secondaryMap = if (language == "nl") EN_RANK_MAP else NL_RANK_MAP
    val secondarySize = (if (language == "nl") CORE_WORDS_EN.size else CORE_WORDS_NL.size).coerceAtLeast(1).toDouble()
    secondaryMap[lower]?.let { rank ->
      return ((1.0 - rank / secondarySize) * 0.65).coerceAtLeast(0.05)
    }
    return null
  }

  private fun displayForm(lower: String, language: String): String {
    userData.unigrams[lower]?.let { return it.display }
    SHARED_DEV_DISPLAY[lower]?.let { return it }
    if (lower == "i" && language == "en") return "I"
    if (lower == "i'm") return "I'm"
    if (lower == "i'll") return "I'll"
    if (lower == "i've") return "I've"
    if (lower == "i'd") return "I'd"
    return lower
  }

  private fun localFuzzyCorrections(lower: String, language: String, limit: Int): List<String> {
    if (lower.length < 2 || lower.length > 20) return emptyList()
    val primaryWords = if (language == "nl") CORE_WORDS_NL else CORE_WORDS_EN
    val secondaryWords = if (language == "nl") CORE_WORDS_EN else CORE_WORDS_NL
    val maxDist = if (lower.length <= 4) 1.10 else 1.45

    val matches = mutableListOf<Pair<String, Double>>()
    val firstChar = lower[0]

    fun scan(list: List<String>, langPenalty: Double) {
      val total = list.size.coerceAtLeast(1).toDouble()
      list.forEachIndexed { rank, candidate ->
        val candLower = candidate.lowercase(Locale.ROOT)
        if (candLower == lower) return@forEachIndexed
        if (abs(candLower.length - lower.length) > 2) return@forEachIndexed
        val cf = candLower[0]
        if (firstChar != cf) {
          val closeFirst = keyDistance(firstChar, cf) <= 1.5
          val transposed = candLower.length >= 2 && lower.length >= 2 && candLower[1] == firstChar
          if (!closeFirst && !transposed) return@forEachIndexed
        }
        val dist = spatialEditCost(lower, candLower)
        if (dist <= maxDist) {
          val freqBonus = (1.0 - rank / total) * 0.28
          matches.add(candidate to (dist + langPenalty - freqBonus))
        }
      }
    }

    scan(primaryWords, 0.0)
    scan(SHARED_DEV_WORDS, 0.08)
    scan(secondaryWords, 0.16)
    for ((key, entry) in userData.unigrams) {
      if (entry.count < 2 || key == lower) continue
      if (abs(key.length - lower.length) > 2) continue
      val dist = spatialEditCost(lower, key)
      if (dist <= maxDist) {
        matches.add(entry.display to (dist - 0.22))
      }
    }

    matches.sortBy { it.second }
    val out = mutableListOf<String>()
    val seen = hashSetOf<String>()
    for ((word, _) in matches) {
      if (seen.add(word.lowercase(Locale.ROOT))) {
        out.add(word)
        if (out.size >= limit) break
      }
    }
    return out
  }

  companion object {
    private const val MAX_UNIGRAMS = 600
    private const val MAX_BIGRAM_SOURCES = 350
    private const val MAX_BIGRAM_TARGETS = 5
    private const val MAX_SENTENCE_STARTERS = 40
    private const val MAX_REJECTED_WORDS = 150

    fun isLearnableToken(word: String): Boolean {
      if (word.length !in 2..28) return false
      var hasLetter = false
      for (c in word) {
        when {
          c.isLetter() -> hasLetter = true
          c == '\'' || c == '-' -> Unit
          else -> return false
        }
      }
      if (!hasLetter) return false
      val letters = word.filter { it.isLetter() }
      if (letters.length >= 6 && letters.all { it.isUpperCase() }) return false
      return true
    }

    private fun preferredDisplayForm(existing: String, incoming: String, sentenceStart: Boolean): String {
      if (incoming == "I" || incoming.startsWith("I'")) return incoming
      if (incoming.drop(1).any { it.isUpperCase() }) return incoming
      if (!sentenceStart && incoming.firstOrNull()?.isUpperCase() == true) return incoming
      if (existing.drop(1).any { it.isUpperCase() }) return existing
      if (existing.firstOrNull()?.isUpperCase() == true && !sentenceStart && incoming.firstOrNull()?.isLowerCase() == true) {
        return incoming
      }
      return existing.ifEmpty { incoming }
    }

    private fun canonicalStarter(word: String): String {
      if (word.isEmpty()) return word
      if (word.drop(1).any { it.isUpperCase() }) return word
      return word.first().uppercaseChar() + word.drop(1).lowercase(Locale.ROOT)
    }

    fun extractTrailingWord(before: String): String {
      val sb = StringBuilder()
      for (i in before.length - 1 downTo 0) {
        val c = before[i]
        if (c.isLetter() || c == '\'' || c == '-') sb.append(c) else break
      }
      return sb.reverse().toString()
    }

    fun extractRecentWords(text: String, limit: Int = 8): List<String> {
      if (text.isEmpty() || limit <= 0) return emptyList()
      val words = mutableListOf<String>()
      val current = StringBuilder()
      for (i in text.length - 1 downTo 0) {
        val c = text[i]
        if (c.isLetter() || c == '\'') {
          current.append(c)
        } else {
          if (current.isNotEmpty()) {
            words.add(current.reverse().toString())
            current.setLength(0)
            if (words.size >= limit) break
          }
          if (c == '\n') break
        }
      }
      if (current.isNotEmpty() && words.size < limit) {
        words.add(current.reverse().toString())
      }
      words.reverse()
      return words
    }

    fun isSentenceStartContext(prefix: String): Boolean {
      if (prefix.isEmpty()) return true
      if (prefix.all { it.isWhitespace() && it != '\n' }) return true
      if (prefix.endsWith("\n")) return true
      val trimmedEnd = prefix.trimEnd(' ', '\t')
      if (prefix.length <= trimmedEnd.length || trimmedEnd.isEmpty()) return false
      val last = trimmedEnd.last()
      return last == '.' || last == '!' || last == '?'
    }

    private fun endsWithSentenceBoundary(prefix: String): Boolean {
      val trimmed = prefix.trim()
      if (trimmed.isEmpty() || prefix.endsWith("\n")) return true
      val last = trimmed.last()
      return last == '.' || last == '!' || last == '?' || last == ':' || last == ';'
    }

    private fun endsWithCommaSpace(before: String): Boolean {
      if (before.isEmpty() || (before.last() != ' ' && before.last() != '\t')) return false
      return before.trimEnd(' ', '\t').endsWith(',')
    }

    fun detectLanguage(before: String, preferredLanguage: String): String {
      val fallback = if (preferredLanguage == "nl") "nl" else "en"
      val recent = extractRecentWords(before, 8)
      if (recent.isEmpty()) return fallback
      var enScore = 0.0
      var nlScore = 0.0
      val count = recent.size
      recent.forEachIndexed { idx, raw ->
        val w = raw.lowercase(Locale.ROOT)
        val recency = 0.65 + ((idx + 1).toDouble() / count) * 0.75
        if (EN_DISTINCTIVE.contains(w)) {
          enScore += 1.5 * recency
        } else if (EN_RANK_MAP.containsKey(w) && !NL_RANK_MAP.containsKey(w)) {
          enScore += 0.9 * recency
        }
        if (NL_DISTINCTIVE.contains(w)) {
          nlScore += 1.5 * recency
        } else if (NL_RANK_MAP.containsKey(w) && !EN_RANK_MAP.containsKey(w)) {
          nlScore += 0.9 * recency
        }
      }
      if (nlScore - enScore >= 1.35) return "nl"
      if (enScore - nlScore >= 1.35) return "en"
      return fallback
    }

    fun matchCase(typed: String, candidate: String): String {
      if (typed.isEmpty() || candidate.isEmpty()) return candidate
      if (candidate == "I" || candidate.startsWith("I'")) return candidate
      if (candidate.drop(1).any { it.isUpperCase() }) {
        if (typed.length >= 2 && typed.all { !it.isLetter() || it.isUpperCase() }) {
          return candidate.uppercase(Locale.ROOT)
        }
        return candidate
      }
      if (typed.length >= 2 && typed.all { !it.isLetter() || it.isUpperCase() }) {
        return candidate.uppercase(Locale.ROOT)
      }
      if (typed.first().isUpperCase() && candidate.first().isLowerCase()) {
        return candidate.first().uppercaseChar() + candidate.drop(1)
      }
      return candidate
    }

    private val KEY_POSITIONS = mapOf(
      'q' to (0.0 to 0.0), 'w' to (1.0 to 0.0), 'e' to (2.0 to 0.0), 'r' to (3.0 to 0.0), 't' to (4.0 to 0.0),
      'y' to (5.0 to 0.0), 'u' to (6.0 to 0.0), 'i' to (7.0 to 0.0), 'o' to (8.0 to 0.0), 'p' to (9.0 to 0.0),
      'a' to (0.5 to 1.0), 's' to (1.5 to 1.0), 'd' to (2.5 to 1.0), 'f' to (3.5 to 1.0), 'g' to (4.5 to 1.0),
      'h' to (5.5 to 1.0), 'j' to (6.5 to 1.0), 'k' to (7.5 to 1.0), 'l' to (8.5 to 1.0),
      'z' to (1.5 to 2.0), 'x' to (2.5 to 2.0), 'c' to (3.5 to 2.0), 'v' to (4.5 to 2.0), 'b' to (5.5 to 2.0),
      'n' to (6.5 to 2.0), 'm' to (7.5 to 2.0),
    )

    fun keyDistance(a: Char, b: Char): Double {
      if (a == b) return 0.0
      val pa = KEY_POSITIONS[a] ?: return 1.5
      val pb = KEY_POSITIONS[b] ?: return 1.5
      val dx = pa.first - pb.first
      val dy = pa.second - pb.second
      return sqrt(dx * dx + dy * dy)
    }

    fun spatialEditCost(typed: String, candidate: String): Double {
      val a = typed.lowercase(Locale.ROOT)
      val b = candidate.lowercase(Locale.ROOT)
      val n = a.length
      val m = b.length
      if (abs(n - m) > 2) return 99.0
      val dp = Array(n + 1) { DoubleArray(m + 1) }
      for (i in 0..n) dp[i][0] = i * 0.85
      for (j in 0..m) dp[0][j] = j * 0.85
      for (i in 1..n) {
        for (j in 1..m) {
          val subCost = if (a[i - 1] == b[j - 1]) {
            0.0
          } else {
            val dist = keyDistance(a[i - 1], b[j - 1])
            when {
              dist <= 1.25 -> 0.36
              dist <= 1.85 -> 0.70
              else -> 1.45
            }
          }
          val deleteCost = if (i > 1 && a[i - 1] == a[i - 2]) 0.40 else 0.80
          val insertCost = if (b[j - 1] == '\'') 0.22 else 0.80
          var best = min(dp[i - 1][j] + deleteCost, min(dp[i][j - 1] + insertCost, dp[i - 1][j - 1] + subCost))
          if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) {
            best = min(best, dp[i - 2][j - 2] + 0.42)
          }
          dp[i][j] = best
        }
      }
      return dp[n][m]
    }

    private val UNAMBIGUOUS_CONTRACTIONS_EN = mapOf(
      "im" to "I'm", "ive" to "I've", "dont" to "don't", "cant" to "can't", "wont" to "won't",
      "didnt" to "didn't", "doesnt" to "doesn't", "isnt" to "isn't", "arent" to "aren't",
      "wasnt" to "wasn't", "werent" to "weren't", "havent" to "haven't", "hasnt" to "hasn't",
      "hadnt" to "hadn't", "couldnt" to "couldn't", "wouldnt" to "wouldn't", "shouldnt" to "shouldn't",
      "mustnt" to "mustn't", "neednt" to "needn't", "aint" to "ain't", "thats" to "that's",
      "youre" to "you're", "youve" to "you've", "youll" to "you'll", "youd" to "you'd",
      "theyre" to "they're", "theyve" to "they've", "theyll" to "they'll", "theyd" to "they'd",
      "weve" to "we've", "whats" to "what's", "whos" to "who's", "wheres" to "where's",
      "whens" to "when's", "theres" to "there's", "heres" to "here's", "shes" to "she's",
      "itll" to "it'll", "thatll" to "that'll", "wouldve" to "would've", "couldve" to "could've",
      "shouldve" to "should've", "mightve" to "might've", "mustve" to "must've", "yall" to "y'all",
      "oclock" to "o'clock",
    )

    private val AMBIGUOUS_CONTRACTIONS_EN = mapOf(
      "its" to "it's", "ill" to "I'll", "id" to "I'd", "lets" to "let's", "were" to "we're",
      "well" to "we'll", "hes" to "he's", "hell" to "he'll", "shell" to "she'll",
      "wed" to "we'd", "hed" to "he'd", "shed" to "she'd",
    )

    private val AMBIGUOUS_CONTRACTIONS_NL = mapOf(
      "zon" to "zo'n", "mn" to "m'n", "zn" to "z'n", "das" to "da's",
      "tis" to "'t is", "smorgens" to "'s morgens", "savonds" to "'s avonds", "snachts" to "'s nachts",
    )

    private val EN_DISTINCTIVE = setOf(
      "the", "and", "you", "that", "have", "with", "this", "for", "not", "are", "but", "what",
      "just", "would", "should", "could", "thanks", "thank", "please", "about", "they", "from",
      "your", "which", "there", "their", "been", "were", "will", "don't", "i'm", "it's", "let's",
      "can't", "won't", "didn't", "doesn't", "isn't", "you're", "that's", "because", "really",
      "think", "know", "going", "want", "need", "working", "looks", "sounds", "checked", "pushed",
      "fixed", "updated", "already", "maybe", "sure", "great", "good", "morning", "today",
      "tomorrow", "yesterday", "right", "now", "here", "where", "when", "how", "why", "who",
      "some", "more", "very", "much", "also", "only", "still", "into", "over", "after", "before",
      "between", "without", "through", "while", "since", "until", "though", "make", "check",
      "send", "show", "keep", "take", "give", "find", "does", "did", "has", "had", "our", "out",
    )

    private val NL_DISTINCTIVE = setOf(
      "het", "een", "van", "ik", "je", "jij", "wij", "dat", "niet", "met", "voor", "zijn", "maar",
      "ook", "als", "dit", "naar", "nog", "wel", "heb", "hebt", "hebben", "even", "goed", "geen",
      "hoe", "kun", "kunnen", "gaan", "gaat", "moet", "moeten", "graag", "bedankt", "dank", "hoi",
      "hallo", "waar", "wanneer", "alleen", "alles", "altijd", "misschien", "eigenlijk", "gewoon",
      "straks", "morgen", "vandaag", "gisteren", "omdat", "waardoor", "volgens", "tussen", "zonder",
      "binnen", "buiten", "kijken", "werken", "werkt", "testen", "sturen", "weten", "zeggen",
      "zien", "maken", "komen", "blijven", "doen", "wordt", "worden", "waren", "zou", "zouden",
      "kan", "wil", "wilt", "willen", "mijn", "jouw", "onze", "hun", "deze", "die", "wie", "welke",
      "veel", "weinig", "heel", "erg", "snel", "klaar", "bezig", "prima", "leuk", "mooi", "fijn",
      "zeker", "klopt", "indien", "alvast", "toch", "dus", "want", "weer", "eens", "iets", "niets",
      "iemand", "niemand", "bij", "uit", "aan", "door", "over", "onder", "tegen", "tot", "sinds",
      "zoals", "terwijl", "zodat", "daar", "hier", "nu", "dan", "toen", "al", "er", "ze", "hij",
      "zij", "hem", "haar", "ons", "jullie", "uw",
    )

    private val TRIGRAMS_EN = mapOf(
      "i am" to listOf("going", "working", "not", "looking"),
      "i'm not" to listOf("sure", "going", "able"),
      "i'm going" to listOf("to", "through", "back"),
      "i have" to listOf("a", "to", "the", "been"),
      "i think" to listOf("we", "it", "that", "this"),
      "i just" to listOf("pushed", "checked", "fixed", "updated"),
      "i will" to listOf("check", "be", "send", "look"),
      "i can" to listOf("check", "do", "help", "also"),
      "i would" to listOf("like", "prefer", "suggest", "be"),
      "i need" to listOf("to", "a", "some", "the"),
      "i want" to listOf("to", "the", "a", "this"),
      "i don't" to listOf("think", "know", "see", "have"),
      "i didn't" to listOf("see", "get", "know", "change"),
      "i can't" to listOf("see", "find", "reproduce", "wait"),
      "can you" to listOf("please", "check", "send", "help"),
      "could you" to listOf("please", "check", "send", "share"),
      "would you" to listOf("like", "mind", "be", "prefer"),
      "do you" to listOf("want", "know", "think", "have"),
      "did you" to listOf("get", "see", "check", "push"),
      "are you" to listOf("going", "sure", "free", "able"),
      "have you" to listOf("seen", "tried", "checked", "had"),
      "will you" to listOf("be", "check", "send", "have"),
      "we can" to listOf("also", "do", "check", "use"),
      "we should" to listOf("also", "be", "check", "keep"),
      "we need" to listOf("to", "a", "more", "the"),
      "we have" to listOf("a", "to", "the", "some"),
      "we are" to listOf("going", "working", "good", "almost"),
      "let me" to listOf("know", "check", "see", "take"),
      "let us" to listOf("know", "check", "see"),
      "let's do" to listOf("it", "that", "this"),
      "thank you" to listOf("so", "very", "for"),
      "thanks so" to listOf("much", "very"),
      "thanks for" to listOf("the", "checking", "sharing", "looking"),
      "sounds good" to listOf("to", "thanks", "let's"),
      "looks good" to listOf("to", "thanks", "let's"),
      "make sure" to listOf("to", "the", "it", "we"),
      "going to" to listOf("be", "check", "do", "push"),
      "want to" to listOf("do", "make", "see", "check"),
      "need to" to listOf("be", "check", "fix", "update"),
      "have to" to listOf("be", "do", "check", "fix"),
      "trying to" to listOf("fix", "get", "make", "find"),
      "able to" to listOf("get", "see", "run", "test"),
      "happy to" to listOf("help", "check", "do"),
      "ready to" to listOf("go", "merge", "deploy", "test"),
      "good to" to listOf("go", "know", "see", "have"),
      "hard to" to listOf("tell", "say", "find"),
      "easy to" to listOf("use", "fix", "read"),
      "not sure" to listOf("if", "about", "what", "why"),
      "as soon" to listOf("as", "possible"),
      "right now" to listOf("it", "we", "I", "the"),
      "at the" to listOf("moment", "same", "end", "top"),
      "in the" to listOf("same", "new", "next", "app"),
      "on the" to listOf("way", "same", "next", "phone"),
      "for the" to listOf("update", "fix", "next", "new"),
      "to the" to listOf("repo", "branch", "main", "new"),
      "of the" to listOf("app", "new", "same", "code"),
      "from the" to listOf("app", "server", "last", "new"),
      "with the" to listOf("new", "same", "latest", "fix"),
      "if you" to listOf("want", "can", "need", "have"),
      "when you" to listOf("get", "have", "can", "are"),
      "what do" to listOf("you", "we", "they"),
      "how do" to listOf("you", "we", "I"),
      "how is" to listOf("it", "the", "that"),
      "what is" to listOf("the", "this", "that"),
      "where is" to listOf("the", "it", "that"),
      "there is" to listOf("a", "no", "an", "still"),
      "there are" to listOf("some", "no", "a", "two"),
      "this is" to listOf("a", "the", "not", "great"),
      "that is" to listOf("a", "great", "not", "why"),
      "it is" to listOf("a", "not", "working", "still"),
      "it looks" to listOf("like", "good", "great"),
      "it works" to listOf("now", "well", "great"),
      "see you" to listOf("soon", "tomorrow", "later", "there"),
      "talk to" to listOf("you", "them", "him"),
      "looking forward" to listOf("to"),
      "no problem" to listOf("at", "let", "thanks"),
      "all good" to listOf("here", "now", "thanks"),
      "on my" to listOf("way", "phone", "side", "end"),
      "by the" to listOf("way", "end", "time"),
      "at least" to listOf("one", "for", "we"),
      "a bit" to listOf("more", "better", "slower", "tricky"),
      "a lot" to listOf("of", "better", "faster", "more"),
    )

    private val TRIGRAMS_NL = mapOf(
      "ik heb" to listOf("het", "een", "nog", "dat"),
      "ik ben" to listOf("nu", "bezig", "net", "al"),
      "ik ga" to listOf("het", "even", "nu", "zo"),
      "ik wil" to listOf("even", "graag", "het", "dat"),
      "ik denk" to listOf("dat", "het", "van", "niet"),
      "ik kan" to listOf("het", "even", "nu", "ook"),
      "ik moet" to listOf("even", "nog", "het", "nu"),
      "ik zie" to listOf("dat", "het", "nu", "nog"),
      "ik weet" to listOf("niet", "het", "zeker", "nog"),
      "ik zou" to listOf("het", "graag", "dat", "even"),
      "kan je" to listOf("even", "dat", "het", "mij"),
      "kun je" to listOf("even", "dat", "het", "mij"),
      "wil je" to listOf("even", "dat", "het", "ook"),
      "heb je" to listOf("een", "het", "nog", "dat"),
      "ben je" to listOf("er", "bezig", "al", "nu"),
      "ga je" to listOf("mee", "het", "nog", "nu"),
      "weet je" to listOf("zeker", "of", "al", "waar"),
      "zie je" to listOf("dat", "het", "wel", "nu"),
      "denk je" to listOf("dat", "het", "van"),
      "hoe gaat" to listOf("het", "dat", "alles"),
      "gaat het" to listOf("goed", "nog", "wel", "nu"),
      "wat denk" to listOf("je", "jij"),
      "dank je" to listOf("wel", "voor", "alvast"),
      "bedankt voor" to listOf("de", "het", "je", "alle"),
      "als je" to listOf("wilt", "kan", "het", "even"),
      "als het" to listOf("goed", "kan", "werkt", "lukt"),
      "als we" to listOf("dat", "het", "dit", "nu"),
      "dat is" to listOf("goed", "prima", "een", "niet"),
      "het is" to listOf("een", "nu", "niet", "al"),
      "dit is" to listOf("een", "het", "niet", "wel"),
      "er is" to listOf("een", "nog", "geen", "ook"),
      "er zijn" to listOf("nog", "geen", "een", "ook"),
      "we kunnen" to listOf("ook", "het", "even", "dat"),
      "we moeten" to listOf("nog", "even", "het", "dat"),
      "we hebben" to listOf("een", "het", "nog", "al"),
      "we gaan" to listOf("het", "even", "nu", "dat"),
      "we zijn" to listOf("nu", "al", "bezig", "er"),
      "laat maar" to listOf("weten", "zien", "zitten"),
      "laat me" to listOf("even", "weten", "zien"),
      "stuur maar" to listOf("even", "een", "door"),
      "komt goed" to listOf("ik", "we", "dank"),
      "geen probleem" to listOf("ik", "laat", "graag"),
      "tot zo" to listOf("dan", "straks"),
      "op de" to listOf("hoogte", "nieuwe", "juiste", "app"),
      "op het" to listOf("moment", "juiste", "einde", "scherm"),
      "in de" to listOf("nieuwe", "buurt", "app", "code"),
      "in het" to listOf("algemeen", "kort", "begin", "menu"),
      "naar de" to listOf("nieuwe", "juiste", "app", "andere"),
      "naar het" to listOf("nieuwe", "andere", "project"),
      "met de" to listOf("nieuwe", "juiste", "app", "laatste"),
      "met het" to listOf("nieuwe", "project", "werk"),
      "voor de" to listOf("nieuwe", "zekerheid", "rest", "app"),
      "voor het" to listOf("eerst", "geval", "moment", "project"),
      "van de" to listOf("nieuwe", "app", "dag", "code"),
      "van het" to listOf("project", "werk", "systeem"),
      "om te" to listOf("kijken", "zien", "testen", "doen"),
      "nog even" to listOf("kijken", "testen", "checken", "wachten"),
      "niet meer" to listOf("nodig", "beschikbaar", "te", "zo"),
      "het werkt" to listOf("nu", "weer", "goed", "al"),
      "het ziet" to listOf("er", "goed", "al"),
      "ziet er" to listOf("goed", "mooi", "prima", "netjes"),
      "klinkt goed" to listOf("ik", "we", "laten"),
      "goed idee" to listOf("laten", "ik", "we"),
    )

    private val NEXT_WORDS_EN = mapOf(
      "i" to listOf("am", "have", "think", "just", "can", "will"),
      "i'm" to listOf("going", "not", "working", "on", "just"),
      "im" to listOf("going", "not", "working", "on"),
      "i've" to listOf("been", "got", "just", "seen"),
      "i'll" to listOf("be", "check", "send", "do"),
      "i'd" to listOf("like", "love", "prefer", "be"),
      "we" to listOf("can", "should", "need", "have", "are"),
      "we're" to listOf("going", "working", "good", "almost"),
      "we've" to listOf("got", "been", "already"),
      "we'll" to listOf("be", "see", "check", "do"),
      "you" to listOf("can", "want", "know", "have", "are"),
      "you're" to listOf("welcome", "right", "going", "good"),
      "you've" to listOf("got", "been", "seen"),
      "you'll" to listOf("be", "need", "see"),
      "he" to listOf("is", "was", "has", "can"),
      "she" to listOf("is", "was", "has", "can"),
      "they" to listOf("are", "have", "can", "were"),
      "they're" to listOf("going", "not", "working"),
      "it" to listOf("is", "works", "looks", "was", "should"),
      "it's" to listOf("a", "not", "working", "been", "all"),
      "this" to listOf("is", "looks", "works", "should", "will"),
      "that" to listOf("is", "works", "sounds", "was", "would"),
      "that's" to listOf("a", "great", "good", "why", "not"),
      "these" to listOf("are", "look", "work"),
      "those" to listOf("are", "look", "were"),
      "the" to listOf("new", "same", "next", "app", "first"),
      "a" to listOf("new", "few", "bit", "lot", "good"),
      "an" to listOf("issue", "update", "option", "example"),
      "my" to listOf("phone", "side", "end", "way"),
      "your" to listOf("phone", "side", "message", "branch"),
      "our" to listOf("app", "team", "build", "branch"),
      "can" to listOf("you", "we", "also", "be"),
      "could" to listOf("you", "we", "be", "also"),
      "would" to listOf("be", "you", "like", "also"),
      "should" to listOf("be", "we", "work", "also"),
      "will" to listOf("be", "do", "check", "work"),
      "might" to listOf("be", "have", "need"),
      "must" to listOf("be", "have", "work"),
      "do" to listOf("you", "we", "not", "that"),
      "does" to listOf("it", "that", "this", "not"),
      "did" to listOf("you", "we", "not", "it"),
      "don't" to listOf("think", "know", "worry", "have", "see"),
      "dont" to listOf("think", "know", "worry", "have"),
      "didn't" to listOf("see", "get", "work", "know"),
      "doesn't" to listOf("work", "seem", "look", "have"),
      "can't" to listOf("wait", "see", "find", "reproduce"),
      "won't" to listOf("be", "work", "need", "have"),
      "isn't" to listOf("working", "that", "it", "the"),
      "aren't" to listOf("working", "you", "we", "the"),
      "are" to listOf("you", "we", "there", "they"),
      "is" to listOf("it", "this", "working", "that", "a"),
      "was" to listOf("it", "a", "just", "not"),
      "were" to listOf("you", "we", "they", "not"),
      "be" to listOf("able", "good", "great", "sure", "back"),
      "been" to listOf("working", "a", "trying", "good"),
      "have" to listOf("a", "to", "you", "been", "the"),
      "has" to listOf("a", "been", "to", "the"),
      "had" to listOf("a", "to", "some", "the"),
      "please" to listOf("check", "send", "let", "try"),
      "thanks" to listOf("for", "so", "a", "again"),
      "thank" to listOf("you", "you!"),
      "let" to listOf("me", "us", "know", "them"),
      "let's" to listOf("do", "check", "try", "see", "keep"),
      "lets" to listOf("do", "check", "try", "see"),
      "hey" to listOf("there", "can", "how", "man"),
      "hi" to listOf("there", "everyone", "can", "all"),
      "hello" to listOf("there", "everyone", "all"),
      "good" to listOf("morning", "idea", "point", "to", "catch"),
      "great" to listOf("idea", "work", "thanks", "point"),
      "nice" to listOf("work", "catch", "one", "to"),
      "how" to listOf("are", "does", "about", "is", "do"),
      "what" to listOf("do", "is", "about", "if", "are"),
      "where" to listOf("is", "are", "can", "did"),
      "when" to listOf("you", "we", "is", "are"),
      "why" to listOf("is", "not", "does", "are"),
      "who" to listOf("is", "can", "has", "was"),
      "just" to listOf("pushed", "checked", "fixed", "a", "wanted"),
      "already" to listOf("fixed", "pushed", "done", "have"),
      "still" to listOf("working", "not", "needs", "have"),
      "also" to listOf("check", "add", "update", "works"),
      "really" to listOf("good", "nice", "appreciate", "like"),
      "very" to listOf("much", "good", "nice", "helpful"),
      "so" to listOf("much", "we", "I", "far", "good"),
      "too" to listOf("much", "many", "long", "big"),
      "more" to listOf("than", "info", "details", "time"),
      "going" to listOf("to", "well", "on", "through"),
      "want" to listOf("to", "me", "the", "a"),
      "need" to listOf("to", "a", "more", "the"),
      "trying" to listOf("to", "the", "a"),
      "looking" to listOf("at", "for", "good", "into"),
      "working" to listOf("on", "now", "well", "great"),
      "waiting" to listOf("for", "on", "to"),
      "talking" to listOf("about", "to"),
      "thinking" to listOf("about", "of", "we"),
      "sounds" to listOf("good", "great", "like"),
      "looks" to listOf("good", "great", "like"),
      "seems" to listOf("like", "to", "good"),
      "feels" to listOf("like", "much", "good"),
      "works" to listOf("well", "great", "now", "for"),
      "push" to listOf("to", "it", "the", "that"),
      "pull" to listOf("the", "from", "request", "latest"),
      "merge" to listOf("the", "it", "into", "this"),
      "deploy" to listOf("to", "the", "it", "now"),
      "build" to listOf("the", "is", "failed", "passed"),
      "test" to listOf("the", "it", "this", "on"),
      "run" to listOf("the", "it", "a", "tests"),
      "add" to listOf("a", "the", "this", "support"),
      "fix" to listOf("the", "this", "it", "for"),
      "update" to listOf("the", "it", "this", "to"),
      "remove" to listOf("the", "it", "this"),
      "change" to listOf("the", "it", "this", "to"),
      "make" to listOf("sure", "it", "the", "a"),
      "check" to listOf("the", "if", "this", "out"),
      "send" to listOf("me", "it", "the", "over"),
      "share" to listOf("the", "it", "this", "with"),
      "show" to listOf("me", "the", "it", "up"),
      "take" to listOf("a", "the", "care", "it"),
      "give" to listOf("me", "it", "a", "the"),
      "keep" to listOf("the", "it", "in", "this"),
      "get" to listOf("the", "it", "a", "back"),
      "got" to listOf("it", "a", "the", "some"),
      "see" to listOf("you", "if", "the", "what"),
      "know" to listOf("if", "what", "when", "how"),
      "think" to listOf("it", "we", "that", "so"),
      "sure" to listOf("thing", "about", "if", "we"),
      "sorry" to listOf("about", "for", "I", "missed"),
      "yes" to listOf("please", "that", "I", "we"),
      "no" to listOf("worries", "problem", "need", "more"),
      "not" to listOf("sure", "yet", "working", "a"),
      "if" to listOf("you", "we", "it", "that"),
      "but" to listOf("I", "it", "we", "not"),
      "and" to listOf("then", "I", "the", "we"),
      "or" to listOf("maybe", "we", "just", "the"),
      "because" to listOf("it", "of", "the", "I"),
      "about" to listOf("the", "it", "this", "that"),
      "after" to listOf("the", "that", "we", "I"),
      "before" to listOf("we", "the", "I", "merging"),
      "for" to listOf("the", "now", "sure", "me"),
      "on" to listOf("the", "my", "it", "this"),
      "in" to listOf("the", "a", "this", "case"),
      "to" to listOf("the", "be", "do", "check", "make"),
      "with" to listOf("the", "a", "this", "you"),
      "from" to listOf("the", "my", "here", "main"),
      "at" to listOf("the", "least", "all", "this"),
      "of" to listOf("the", "course", "this", "it"),
      "by" to listOf("the", "now", "default"),
      "up" to listOf("to", "with", "the", "now"),
      "out" to listOf("of", "the", "now", "there"),
      "back" to listOf("to", "in", "on", "soon"),
      "right" to listOf("now", "away", "here"),
      "next" to listOf("week", "time", "step", "release"),
      "last" to listOf("time", "week", "commit", "build"),
      "same" to listOf("here", "thing", "issue", "time"),
      "new" to listOf("build", "version", "branch", "feature"),
      "happy" to listOf("to", "with", "birthday"),
      "ready" to listOf("to", "for", "now"),
      "almost" to listOf("done", "there", "ready"),
    )

    private val NEXT_WORDS_NL = mapOf(
      "ik" to listOf("heb", "ben", "wil", "ga", "denk", "kan"),
      "je" to listOf("kan", "hebt", "bent", "wilt", "even"),
      "jij" to listOf("kan", "hebt", "bent", "ook"),
      "hij" to listOf("is", "heeft", "kan", "was"),
      "zij" to listOf("is", "heeft", "kan", "zijn"),
      "ze" to listOf("zijn", "hebben", "is", "kan"),
      "we" to listOf("kunnen", "hebben", "gaan", "moeten", "zijn"),
      "wij" to listOf("kunnen", "hebben", "gaan", "zijn"),
      "jullie" to listOf("kunnen", "hebben", "zijn", "ook"),
      "het" to listOf("is", "werkt", "ziet", "was", "gaat"),
      "dit" to listOf("is", "werkt", "ziet", "kan"),
      "dat" to listOf("is", "klopt", "klinkt", "kan", "het"),
      "de" to listOf("nieuwe", "eerste", "volgende", "app", "code"),
      "een" to listOf("nieuwe", "paar", "kleine", "goed", "beetje"),
      "deze" to listOf("is", "week", "versie", "keer"),
      "die" to listOf("is", "zijn", "kan", "we"),
      "mijn" to listOf("telefoon", "kant", "werk", "tijd"),
      "jouw" to listOf("kant", "telefoon", "bericht"),
      "onze" to listOf("app", "nieuwe", "kant"),
      "er" to listOf("is", "zijn", "nog", "ook", "goed"),
      "kan" to listOf("je", "het", "ik", "ook", "wel"),
      "kun" to listOf("je", "jij", "het"),
      "kunnen" to listOf("we", "je", "ook", "het"),
      "wil" to listOf("je", "ik", "graag", "het"),
      "wilt" to listOf("u", "je", "het"),
      "willen" to listOf("we", "ze", "graag"),
      "zou" to listOf("je", "het", "ik", "wel"),
      "zouden" to listOf("we", "ze", "het"),
      "moet" to listOf("ik", "het", "je", "nog"),
      "moeten" to listOf("we", "nog", "het", "even"),
      "mag" to listOf("ik", "het", "ook", "wel"),
      "ga" to listOf("ik", "het", "even", "nu"),
      "gaat" to listOf("het", "goed", "nog", "nu"),
      "gaan" to listOf("we", "naar", "doen", "het"),
      "heb" to listOf("je", "ik", "het", "een", "nog"),
      "hebt" to listOf("je", "het", "een"),
      "heeft" to listOf("een", "het", "nog", "ook"),
      "hebben" to listOf("we", "een", "het", "nog"),
      "ben" to listOf("je", "er", "bezig", "nu", "net"),
      "bent" to listOf("je", "er", "al"),
      "is" to listOf("het", "dat", "er", "een", "nu"),
      "was" to listOf("het", "dat", "er", "een"),
      "zijn" to listOf("we", "er", "nog", "het"),
      "waren" to listOf("er", "we", "het"),
      "wordt" to listOf("het", "er", "nu", "ook"),
      "worden" to listOf("de", "het", "ook"),
      "dank" to listOf("je", "jewel", "wel"),
      "bedankt" to listOf("voor", "alvast", "nog"),
      "hoi" to listOf("hoe", "kan", "alles", "even"),
      "hey" to listOf("hoe", "kan", "alles", "even"),
      "hallo" to listOf("hoe", "allemaal", "even"),
      "goed" to listOf("idee", "bezig", "om", "zo"),
      "prima" to listOf("dan", "ik", "we", "zo"),
      "mooi" to listOf("zo", "werk", "om"),
      "fijn" to listOf("om", "dat", "weekend"),
      "super" to listOf("dank", "fijn", "goed"),
      "top" to listOf("dank", "ik", "we"),
      "hoe" to listOf("gaat", "werkt", "is", "laat"),
      "wat" to listOf("denk", "is", "een", "voor"),
      "waar" to listOf("is", "kun", "staat", "ben"),
      "wanneer" to listOf("kan", "is", "we", "je"),
      "waarom" to listOf("is", "werkt", "niet"),
      "wie" to listOf("is", "kan", "heeft"),
      "even" to listOf("kijken", "testen", "checken", "wachten", "bellen"),
      "nog" to listOf("even", "een", "niet", "steeds", "wel"),
      "niet" to listOf("meer", "goed", "echt", "helemaal", "nodig"),
      "wel" to listOf("goed", "even", "een", "wat", "fijn"),
      "ook" to listOf("even", "een", "nog", "wel", "niet"),
      "al" to listOf("vast", "een", "klaar", "bezig"),
      "nu" to listOf("even", "niet", "wel", "al", "ook"),
      "dan" to listOf("kunnen", "gaan", "is", "ik", "maar"),
      "toch" to listOf("even", "wel", "niet", "nog"),
      "maar" to listOf("het", "ik", "dat", "ook", "niet"),
      "want" to listOf("het", "ik", "dat", "dan"),
      "dus" to listOf("ik", "we", "het", "dat"),
      "omdat" to listOf("het", "ik", "dat", "we"),
      "als" to listOf("je", "het", "we", "dat"),
      "of" to listOf("het", "je", "we", "dat"),
      "en" to listOf("dan", "ik", "het", "de", "ook"),
      "graag" to listOf("even", "gedaan", "zien", "horen"),
      "alvast" to listOf("bedankt", "een", "even"),
      "misschien" to listOf("kunnen", "is", "wel", "even"),
      "eigenlijk" to listOf("wel", "niet", "een"),
      "gewoon" to listOf("even", "een", "het", "doen"),
      "helemaal" to listOf("goed", "prima", "klaar", "niet"),
      "zeker" to listOf("weten", "wel", "een"),
      "klopt" to listOf("helemaal", "dat", "ja"),
      "ja" to listOf("hoor", "prima", "goed", "dat"),
      "nee" to listOf("hoor", "dat", "niet", "ik"),
      "sorry" to listOf("voor", "ik", "dat"),
      "geen" to listOf("probleem", "idee", "dank", "punt"),
      "laat" to listOf("maar", "me", "even", "het"),
      "stuur" to listOf("maar", "even", "me", "het"),
      "kijk" to listOf("even", "maar", "eens", "ik"),
      "kijken" to listOf("of", "naar", "hoe", "wat"),
      "testen" to listOf("op", "of", "in", "met"),
      "werken" to listOf("met", "aan", "op", "in"),
      "werkt" to listOf("nu", "weer", "goed", "niet"),
      "weten" to listOf("of", "wat", "hoe", "wanneer"),
      "zien" to listOf("of", "wat", "hoe", "we"),
      "doen" to listOf("we", "het", "dat", "ik"),
      "maken" to listOf("we", "van", "voor", "met"),
      "komen" to listOf("we", "er", "naar", "ook"),
      "komt" to listOf("goed", "er", "nu", "ook"),
      "met" to listOf("de", "het", "een", "je"),
      "voor" to listOf("de", "het", "nu", "je"),
      "naar" to listOf("de", "het", "mijn", "je"),
      "van" to listOf("de", "het", "een", "mijn"),
      "op" to listOf("de", "het", "mijn", "een"),
      "in" to listOf("de", "het", "een", "ieder"),
      "aan" to listOf("de", "het", "te", "een"),
      "bij" to listOf("de", "het", "mij", "ons"),
      "uit" to listOf("de", "het", "een"),
      "over" to listOf("de", "het", "een", "morgen"),
      "door" to listOf("de", "het", "een"),
      "onder" to listOf("de", "het", "andere"),
      "tussen" to listOf("de", "het", "ons"),
      "zonder" to listOf("de", "het", "problemen"),
      "tot" to listOf("zo", "straks", "morgen", "later"),
      "om" to listOf("te", "het", "de", "een"),
      "te" to listOf("kijken", "zien", "doen", "testen", "maken"),
      "ziet" to listOf("er", "het", "goed"),
      "klinkt" to listOf("goed", "prima", "als"),
      "heel" to listOf("erg", "goed", "fijn", "mooi"),
      "erg" to listOf("goed", "fijn", "handig", "bedankt"),
      "veel" to listOf("succes", "plezier", "beter", "meer"),
      "beetje" to listOf("meer", "beter", "lastig"),
      "paar" to listOf("dingen", "minuten", "keer"),
      "straks" to listOf("even", "nog", "wel"),
      "morgen" to listOf("ochtend", "middag", "even", "weer"),
      "vandaag" to listOf("nog", "even", "niet", "wel"),
    )

    private val SHARED_DEV_WORDS = listOf(
      "Dovo", "GitHub", "TypeScript", "JavaScript", "React", "Next.js", "Expo", "iPhone",
      "Android", "iOS", "macOS", "Tailscale", "Claude", "Codex", "Gemini", "API", "PR", "CI",
      "SSH", "URL", "JSON", "SQL", "HTTP", "HTTPS", "VPN", "LAN", "CLI", "SDK", "UI", "UX",
      "commit", "branch", "merge", "deploy", "rebase", "worktree", "refactor", "backend",
      "frontend", "endpoint", "database", "migration", "pipeline", "workflow", "terminal",
      "keyboard", "runtime", "sandbox", "simulator", "emulator", "payload", "webhook", "socket",
      "token", "cache", "async", "await", "config", "debug", "review", "release", "preview",
      "thread", "prompt", "model", "agent", "workspace", "build", "lint", "test", "fix", "push",
      "pull", "issue", "ticket", "sprint", "sync", "draft", "paste", "clipboard", "snippet",
      "dictation", "screenshot", "sidebar", "composer", "settings", "shortcut", "autocomplete",
      "prediction", "diff", "repo", "repository", "package", "module", "plugin", "extension",
      "Xcode", "Gradle", "Swift", "Kotlin", "Docker", "Linux", "Cloudflare", "Vercel", "NestJS",
    )

    private val SHARED_DEV_DISPLAY = SHARED_DEV_WORDS.associateBy { it.lowercase(Locale.ROOT) }
    private val SHARED_DEV_SET = SHARED_DEV_DISPLAY.keys

    private val CORE_WORDS_EN = listOf(
      "the", "to", "and", "I", "a", "of", "in", "is", "you", "that", "it", "for", "on", "with",
      "we", "can", "have", "this", "not", "be", "are", "will", "just", "from", "but", "what",
      "about", "like", "would", "there", "know", "think", "make", "check", "work", "good",
      "should", "could", "going", "want", "need", "please", "thanks", "thank", "get", "see",
      "time", "now", "all", "out", "so", "up", "if", "my", "your", "me", "us", "they", "them",
      "he", "she", "his", "her", "our", "their", "one", "two", "more", "some", "also", "when",
      "where", "how", "why", "who", "which", "then", "than", "here", "back", "still", "only",
      "very", "really", "well", "right", "new", "same", "next", "last", "first", "other",
      "sure", "great", "nice", "fine", "okay", "yes", "no", "maybe", "already", "always",
      "never", "often", "today", "tomorrow", "yesterday", "tonight", "morning", "afternoon",
      "evening", "week", "month", "year", "day", "hour", "minute", "second", "soon", "later",
      "early", "late", "before", "after", "during", "while", "since", "until", "because",
      "though", "although", "however", "actually", "probably", "definitely", "exactly",
      "basically", "usually", "quickly", "easily", "clearly", "directly", "finally", "recently",
      "currently", "especially", "simply", "almost", "enough", "around", "through", "between",
      "without", "within", "under", "over", "above", "below", "into", "onto", "off", "down",
      "away", "again", "once", "twice", "every", "each", "both", "either", "neither", "many",
      "much", "few", "little", "less", "most", "best", "better", "worse", "worst", "big",
      "small", "long", "short", "high", "low", "fast", "slow", "hard", "easy", "simple",
      "clean", "clear", "full", "empty", "open", "close", "closed", "ready", "done", "busy",
      "free", "available", "missing", "broken", "working", "fixed", "updated", "pushed",
      "merged", "deployed", "tested", "checked", "added", "removed", "changed", "created",
      "deleted", "saved", "loaded", "sent", "received", "found", "seen", "tried", "used",
      "made", "gone", "been", "being", "having", "doing", "saying", "getting",
      "making", "looking", "trying", "waiting", "talking", "thinking", "feeling", "coming",
      "running", "starting", "stopping", "moving", "keeping", "taking", "giving", "showing",
      "telling", "asking", "calling", "writing", "reading", "typing", "clicking", "tapping",
      "scrolling", "searching", "loading", "saving", "sending", "sharing", "helping",
      "checking", "testing", "fixing", "building", "pushing", "pulling", "merging", "updating",
      "adding", "removing", "changing", "creating", "deleting", "using", "opening", "closing",
      "I'm", "I've", "I'll", "I'd", "don't", "can't", "won't", "didn't", "doesn't", "isn't",
      "aren't", "wasn't", "weren't", "haven't", "hasn't", "hadn't", "couldn't", "wouldn't",
      "shouldn't", "it's", "that's", "there's", "here's", "what's", "who's", "where's",
      "you're", "you've", "you'll", "we're", "we've", "we'll", "they're", "they've", "they'll",
      "let's", "he's", "she's", "was", "were", "has", "had", "does", "did", "let", "put",
      "say", "said", "tell", "told", "ask", "asked", "call", "called", "keep", "kept", "take",
      "took", "give", "gave", "show", "showed", "find", "look", "looks", "seem", "seems",
      "feel", "feels", "sound", "sounds", "works", "play", "run", "move", "live",
      "believe", "hold", "bring", "happen", "happens", "happened", "write", "wrote", "read",
      "provide", "sit", "stand", "lose", "lost", "pay", "paid", "meet", "met", "include",
      "continue", "set", "learn", "change", "lead", "understand", "watch", "follow", "stop",
      "create", "speak", "allow", "add", "spend", "grow", "walk", "win", "offer", "remember",
      "love", "consider", "appear", "buy", "wait", "serve", "send", "expect", "stay", "fall",
      "cut", "reach", "kill", "remain", "suggest", "raise", "pass", "passed", "fail", "failed",
      "sell", "require", "report", "decide", "explain", "hope", "develop", "carry", "break",
      "receive", "agree", "support", "hit", "produce", "eat", "cover", "catch", "draw",
      "choose", "chosen", "pick", "picked", "drop", "dropped", "skip", "skipped", "match",
      "matches", "matched", "handle", "handles", "handled", "trigger", "render", "display",
      "refresh", "reload", "restart", "reset", "clear", "copy", "copied", "delete", "edit",
      "edited", "save", "share", "shared", "connect", "connected", "disconnect", "enable",
      "enabled", "disable", "disabled", "install", "installed", "upgrade", "upgraded",
      "download", "upload", "import", "export", "format", "parse", "validate", "verify",
      "verified", "confirm", "confirmed", "approve", "approved", "reject", "rejected",
      "accept", "accepted", "cancel", "cancelled", "retry", "resolve", "resolved", "reproduce",
      "app", "phone", "screen", "button", "menu", "bar", "tab", "page", "view", "list", "row",
      "card", "modal", "sheet", "panel", "header", "footer", "title", "label", "icon", "image",
      "video", "audio", "file", "folder", "path", "link", "text", "word", "words", "line",
      "lines", "code", "bug", "bugs", "error", "errors", "warning", "crash", "feature",
      "changes", "update", "updates", "version", "release", "note", "notes", "plan",
      "task", "tasks", "step", "steps", "item", "items", "option", "options", "choice",
      "value", "values", "type", "types", "state", "status", "result", "results", "output",
      "input", "data", "info", "detail", "details", "context", "history", "memory", "speed",
      "latency", "battery", "network", "server", "client", "device", "machine", "computer",
      "laptop", "desktop", "mobile", "browser", "window", "account", "user", "users", "team",
      "group", "member", "person", "people", "friend", "family", "home", "office", "meeting",
      "chat", "message", "messages", "email", "mail", "reply", "comment", "comments",
      "question", "questions", "answer", "answers", "idea", "ideas", "point", "reason",
      "problem", "problems", "solution", "way", "ways", "place", "thing", "things", "stuff",
      "part", "side", "end", "start", "top", "bottom", "left", "center", "middle",
      "front", "case", "example", "sample", "order", "level", "number", "count", "size",
      "width", "height", "space", "color", "theme", "dark", "light", "style", "layout",
      "design", "flow", "experience", "quality", "performance", "security", "privacy", "access",
      "permission", "key", "keys", "password", "project", "projects", "job",
      "help", "care", "luck", "fun", "cool", "awesome", "perfect", "amazing", "wonderful",
      "sorry", "welcome", "hello", "hey", "hi", "bye", "cheers", "regards", "happy",
      "glad", "excited", "tired", "hungry", "quick", "extra", "special",
      "important", "main", "major", "minor", "local", "remote", "public", "private", "default",
      "custom", "manual", "automatic", "auto", "native", "shared", "common", "general",
      "specific", "exact", "real", "true", "false", "valid", "invalid", "correct", "wrong",
      "different", "similar", "possible", "impossible", "likely", "unlikely", "necessary",
      "needed", "useful", "helpful", "safe", "secure", "stable", "smooth", "fresh", "old",
      "recent", "previous", "current", "future", "whole", "entire", "total", "single", "double",
      "multiple", "several", "various", "certain", "particular", "separate", "individual",
      "something", "anything", "everything", "nothing", "someone", "anyone", "everyone",
      "nobody", "somewhere", "anywhere", "everywhere", "nowhere", "myself", "yourself",
      "himself", "herself", "itself", "ourselves", "themselves", "whatever",
      "whenever", "wherever", "whoever", "whichever", "otherwise", "instead", "anyway",
      "besides", "meanwhile", "therefore", "furthermore", "additionally", "apparently",
      "obviously", "honestly", "seriously", "literally", "totally", "completely", "absolutely",
      "pretty", "quite", "rather", "fairly", "mostly", "partly", "barely", "hardly", "nearly",
      "roughly", "approximately", "across", "against", "along", "among",
      "behind", "beside", "beyond", "despite", "except", "inside", "outside", "toward",
      "towards", "upon", "via", "per", "plus", "minus", "versus", "worth",
    )

    private val CORE_WORDS_NL = listOf(
      "de", "het", "een", "van", "in", "en", "ik", "je", "is", "dat", "op", "te", "niet", "met",
      "voor", "zijn", "maar", "we", "ook", "kan", "als", "dit", "naar", "om", "dan", "nog",
      "wel", "heb", "even", "goed", "meer", "geen", "hoe", "wat", "kunnen", "gaan", "hebben",
      "doen", "moet", "wil", "graag", "alvast", "bedankt", "dank", "kijken", "werken", "testen",
      "checken", "er", "aan", "bij", "uit", "over", "door", "nu", "al", "zo", "ze", "hij",
      "zij", "wij", "jij", "jullie", "mijn", "jouw", "onze", "hun", "uw", "ons", "hem", "haar",
      "me", "mij", "jou", "u", "deze", "die", "wie", "waar", "wanneer", "waarom", "welke",
      "welk", "alles", "alleen", "altijd", "nooit", "soms", "vaak", "meestal", "misschien",
      "eigenlijk", "gewoon", "helemaal", "zeker", "klopt", "prima", "mooi", "fijn", "leuk",
      "super", "top", "ja", "nee", "hoi", "hey", "hallo", "doei", "groet", "groeten", "sorry",
      "vandaag", "morgen", "gisteren", "straks", "vanavond", "vanochtend", "vanmiddag", "week",
      "maand", "jaar", "dag", "dagen", "uur", "minuut", "minuten", "seconde", "tijd", "keer",
      "moment", "toen", "later", "vroeg", "laat", "snel", "langzaam", "kort", "lang",
      "groot", "klein", "nieuw", "nieuwe", "oud", "oude", "eerste", "tweede", "derde",
      "volgende", "vorige", "laatste", "andere", "zelfde", "eigen", "juiste", "goede", "beter",
      "beste", "slecht", "erg", "heel", "veel", "weinig", "genoeg", "extra", "bijna", "precies",
      "ongeveer", "direct", "meteen", "gelijk", "eerst", "daarna", "verder", "terug", "weer",
      "toch", "dus", "want", "omdat", "zodat", "terwijl", "zoals", "indien", "tenzij", "hoewel",
      "echter", "trouwens", "namelijk", "blijkbaar", "waarschijnlijk", "inderdaad",
      "natuurlijk", "uiteraard", "absoluut", "totaal", "volledig", "duidelijk", "makkelijk",
      "moeilijk", "lastig", "handig", "belangrijk", "nodig", "mogelijk", "klaar", "bezig",
      "vrij", "open", "dicht", "vol", "leeg", "vast", "los", "echt", "fout", "kapot",
      "hebt", "heeft", "had", "hadden", "ben", "bent", "was", "waren", "geweest", "wordt",
      "worden", "werd", "werden", "geworden", "ga", "gaat", "ging", "gingen", "gegaan", "kun",
      "kon", "konden", "gekund", "wilt", "willen", "wilde", "wilden", "gewild", "moeten",
      "moest", "moesten", "zou", "zouden", "mag", "mogen", "mocht", "zal", "zullen", "doe",
      "doet", "deed", "deden", "gedaan", "zie", "ziet", "zien", "zag", "zagen", "gezien",
      "weet", "weten", "wist", "wisten", "geweten", "denk", "denkt", "denken", "dacht",
      "dachten", "gedacht", "zeg", "zegt", "zeggen", "zei", "zeiden", "gezegd", "kom", "komt",
      "komen", "kwam", "kwamen", "gekomen", "maak", "maakt", "maken", "maakte", "gemaakt",
      "geef", "geeft", "geven", "gaf", "gegeven", "neem", "neemt", "nemen", "nam", "genomen",
      "houd", "houdt", "houden", "hield", "gehouden", "blijf", "blijft", "blijven", "bleef",
      "gebleven", "laten", "liet", "gelaten", "vind", "vindt", "vinden", "vond",
      "gevonden", "krijg", "krijgt", "krijgen", "kreeg", "gekregen", "stuur", "stuurt",
      "sturen", "stuurde", "gestuurd", "bel", "belt", "bellen", "belde", "gebeld", "werk",
      "werkt", "werkte", "gewerkt", "kijk", "kijkt", "keek", "gekeken", "test", "testte",
      "getest", "vraag", "vraagt", "vragen", "vroeg", "gevraagd", "hoor", "hoort", "horen",
      "hoorde", "gehoord", "voel", "voelt", "voelen", "klinkt", "klinken", "lijkt", "lijken",
      "staat", "staan", "stond", "gestaan", "zit", "zitten", "zat", "gezeten", "ligt", "liggen",
      "lag", "gelegen", "loopt", "lopen", "liep", "gelopen", "valt", "vallen", "viel", "gevallen",
      "helpt", "helpen", "hielp", "geholpen", "probeer", "probeert", "proberen", "geprobeerd",
      "gebruik", "gebruikt", "gebruiken", "kies", "kiest", "kiezen", "gekozen",
      "zet", "zetten", "gezet", "pak", "pakt", "pakken", "gepakt", "haal", "haalt", "halen",
      "gehaald", "breng", "brengt", "brengen", "gebracht", "schrijf", "schrijft", "schrijven",
      "geschreven", "lees", "leest", "lezen", "gelezen", "speel", "speelt", "spelen",
      "wacht", "wachten", "gewacht", "begin", "begint", "beginnen", "begonnen", "stop",
      "stopt", "stoppen", "gestopt", "verander", "veranderen", "veranderd", "verbeter",
      "verbeteren", "verbeterd", "oplossen", "opgelost", "toevoegen", "toegevoegd",
      "verwijderen", "verwijderd", "aanpassen", "aangepast", "bijwerken", "bijgewerkt",
      "opslaan", "opgeslagen", "openen", "geopend", "sluiten", "gesloten", "delen", "gedeeld",
      "tonen", "getoond", "vullen", "gevuld", "zoeken", "gezocht", "controleren", "gecontroleerd",
      "app", "telefoon", "scherm", "knop", "menu", "balk", "pagina", "lijst", "rij", "kaart",
      "paneel", "titel", "tekst", "woord", "woorden", "regel", "regels", "bestand", "bestanden",
      "map", "link", "code", "fouten", "probleem", "problemen", "oplossing", "idee",
      "punt", "reden", "plan", "taak", "taken", "stap", "stappen", "optie", "opties", "keuze",
      "waarde", "type", "status", "resultaat", "invoer", "uitvoer", "data", "info", "details",
      "context", "geschiedenis", "geheugen", "snelheid", "batterij", "netwerk", "server",
      "apparaat", "computer", "laptop", "toetsenbord", "instellingen", "versie", "update",
      "wijziging", "wijzigingen", "project", "kantoor", "thuis", "huis", "afspraak",
      "gesprek", "bericht", "berichten", "mail", "antwoord", "opmerking",
      "mensen", "persoon", "vriend", "familie", "team", "groep", "collega", "klant", "gebruiker",
      "ding", "dingen", "zaak", "zaken", "plek", "kant", "einde", "boven", "onder",
      "links", "rechts", "midden", "vooraan", "achteraan", "geval", "voorbeeld", "volgorde",
      "niveau", "aantal", "nummer", "grootte", "ruimte", "kleur", "thema", "stijl", "ontwerp",
      "kwaliteit", "veiligheid", "toegang", "sleutel", "wachtwoord", "succes", "plezier",
      "geluk", "hulp", "zorgen", "rustig", "lekker", "heerlijk", "geweldig", "fantastisch",
      "perfect", "jammer", "helaas", "excuses", "welkom", "proost", "liefs",
      "iets", "niets", "niks", "iemand", "niemand", "ergens", "nergens", "overal", "zelf",
      "elkaar", "iedereen", "allemaal", "beide", "sommige", "enkele", "meerdere", "verschillende",
      "paar", "beetje", "stuk", "deel", "helft", "rest", "hoogte", "buurt", "manier",
      "richting", "achter", "binnen", "buiten", "tussen", "zonder", "tegen", "tot", "sinds",
      "tijdens", "volgens", "behalve", "rond", "langs", "via", "per", "hier", "daar",
      "heen", "vandaan", "eruit", "erin", "erop", "eraan", "erbij", "ermee", "ervoor", "ervan",
      "daarom", "daarbij", "daarmee", "daarvoor", "daarvan", "hiermee", "hiervoor",
      "hierbij", "waarop", "waarin", "waarbij", "waarmee", "waarvoor", "waarvan", "waardoor",
      "zodra", "voordat", "nadat", "totdat", "alsof", "zowel", "noch", "eens", "zelfs", "slechts",
      "pas", "net", "juist", "gauw", "zojuist", "binnenkort", "inmiddels", "intussen",
      "ondertussen", "tenslotte", "uiteindelijk", "overigens", "zo'n", "m'n", "z'n", "da's",
    )

    private val EN_RANK_MAP: Map<String, Int> = HashMap<String, Int>(CORE_WORDS_EN.size * 2).apply {
      CORE_WORDS_EN.forEachIndexed { idx, w ->
        val k = w.lowercase(Locale.ROOT)
        if (!containsKey(k)) put(k, idx)
      }
    }

    private val NL_RANK_MAP: Map<String, Int> = HashMap<String, Int>(CORE_WORDS_NL.size * 2).apply {
      CORE_WORDS_NL.forEachIndexed { idx, w ->
        val k = w.lowercase(Locale.ROOT)
        if (!containsKey(k)) put(k, idx)
      }
    }
  }
}
