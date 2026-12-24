import Foundation

/// Pure-Foundation bilingual (EN + NL) text prediction, next-word suggestion,
/// spatial typo scoring, contraction handling, and on-device personal n-gram store.
///
/// Designed for iOS keyboard extension memory ceilings (< 1 MB RAM) and < 1 ms latency.
/// Never learns from sensitive/password/OTP/URL/email fields (enforced by caller's `FieldTypingPolicy`).

struct KeyboardUserPredictionData: Codable, Equatable {
  struct WordEntry: Codable, Equatable {
    var count: Int
    var display: String
  }

  var version: Int
  var unigrams: [String: WordEntry]
  var bigrams: [String: [String: Int]]
  var sentenceStarters: [String: Int]
  var rejectedAutoCorrections: [String]

  static let empty = KeyboardUserPredictionData(
    version: 1,
    unigrams: [:],
    bigrams: [:],
    sentenceStarters: [:],
    rejectedAutoCorrections: []
  )

  init(
    version: Int = 1,
    unigrams: [String: WordEntry] = [:],
    bigrams: [String: [String: Int]] = [:],
    sentenceStarters: [String: Int] = [:],
    rejectedAutoCorrections: [String] = []
  ) {
    self.version = version
    self.unigrams = unigrams
    self.bigrams = bigrams
    self.sentenceStarters = sentenceStarters
    self.rejectedAutoCorrections = rejectedAutoCorrections
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    version = (try? c.decodeIfPresent(Int.self, forKey: .version)) ?? 1
    unigrams = (try? c.decodeIfPresent([String: WordEntry].self, forKey: .unigrams)) ?? [:]
    bigrams = (try? c.decodeIfPresent([String: [String: Int]].self, forKey: .bigrams)) ?? [:]
    sentenceStarters = (try? c.decodeIfPresent([String: Int].self, forKey: .sentenceStarters)) ?? [:]
    rejectedAutoCorrections = (try? c.decodeIfPresent([String].self, forKey: .rejectedAutoCorrections)) ?? []
  }
}

struct KeyboardWordSuggestionResult: Equatable {
  let suggestions: [String]
  let keepEscapeIndex: Int?
  let autoCorrectCandidate: String?
  let nextCharWeights: [Character: Double]
  let detectedLanguage: String
}

final class KeyboardPredictionEngine {
  private static let maxUnigrams = 600
  private static let maxBigramSources = 350
  private static let maxBigramTargetsPerSource = 5
  private static let maxSentenceStarters = 40
  private static let maxRejectedWords = 150

  private var userData: KeyboardUserPredictionData
  private var rejectedSet: Set<String>
  private var dirtyCount = 0

  var hasUnsavedChanges: Bool { dirtyCount > 0 }

  init(userData: KeyboardUserPredictionData = .empty) {
    self.userData = userData
    self.rejectedSet = Set(userData.rejectedAutoCorrections.map { $0.lowercased() })
  }

  func replaceUserData(_ next: KeyboardUserPredictionData) {
    userData = next
    rejectedSet = Set(next.rejectedAutoCorrections.map { $0.lowercased() })
    dirtyCount = 0
  }

  func exportUserData() -> KeyboardUserPredictionData {
    userData
  }

  func markSaved() {
    dirtyCount = 0
  }

  func shouldFlushNow(threshold: Int = 5) -> Bool {
    dirtyCount >= threshold
  }

  func isRejectedAutoCorrection(_ word: String) -> Bool {
    rejectedSet.contains(word.lowercased())
  }

  func isKnownUserWord(_ word: String) -> Bool {
    let lower = word.lowercased()
    if rejectedSet.contains(lower) { return true }
    if let entry = userData.unigrams[lower], entry.count >= 2 { return true }
    return false
  }

  func recordRejectedAutoCorrection(_ word: String) {
    let clean = word.trimmingCharacters(in: .whitespacesAndNewlines)
    guard Self.isLearnableToken(clean) else { return }
    let lower = clean.lowercased()
    if !rejectedSet.contains(lower) {
      rejectedSet.insert(lower)
      userData.rejectedAutoCorrections.append(lower)
      if userData.rejectedAutoCorrections.count > Self.maxRejectedWords {
        let dropCount = userData.rejectedAutoCorrections.count - Self.maxRejectedWords
        let removed = userData.rejectedAutoCorrections.prefix(dropCount)
        userData.rejectedAutoCorrections.removeFirst(dropCount)
        for item in removed {
          rejectedSet.remove(item)
        }
      }
    }
    // Also teach the unigram so future prefix completions surface the word the user intentionally kept.
    var entry = userData.unigrams[lower] ?? KeyboardUserPredictionData.WordEntry(count: 0, display: clean)
    entry.count = max(entry.count + 2, 2)
    entry.display = Self.preferredDisplayForm(existing: entry.display, incoming: clean, sentenceStart: false)
    userData.unigrams[lower] = entry
    pruneUserDataIfNeeded()
    dirtyCount += 5
  }

  /// Records a committed word and its preceding context into the on-device personal language model.
  /// Callers must only invoke this when the active field is non-sensitive and permits suggestions.
  func recordCommittedWord(_ word: String, beforeWordContext: String) {
    let clean = word.trimmingCharacters(in: .whitespacesAndNewlines)
    guard Self.isLearnableToken(clean) else { return }
    let lower = clean.lowercased()
    let sentenceStart = Self.isSentenceStartContext(beforeWordContext)

    var entry = userData.unigrams[lower] ?? KeyboardUserPredictionData.WordEntry(
      count: 0,
      display: sentenceStart ? lower : clean
    )
    entry.count = min(entry.count + 1, 500)
    entry.display = Self.preferredDisplayForm(
      existing: entry.display,
      incoming: clean,
      sentenceStart: sentenceStart
    )
    userData.unigrams[lower] = entry

    if sentenceStart {
      let starterKey = Self.canonicalStarter(clean)
      userData.sentenceStarters[starterKey] = min((userData.sentenceStarters[starterKey] ?? 0) + 1, 200)
    } else if !Self.endsWithSentenceBoundary(beforeWordContext) {
      let prevTokens = Self.extractRecentWords(from: beforeWordContext, limit: 1)
      if let prev = prevTokens.last?.lowercased(), Self.isLearnableToken(prev) {
        var targets = userData.bigrams[prev] ?? [:]
        targets[lower] = min((targets[lower] ?? 0) + 1, 200)
        if targets.count > Self.maxBigramTargetsPerSource {
          let kept = targets.sorted { lhs, rhs in
            if lhs.value != rhs.value { return lhs.value > rhs.value }
            return lhs.key < rhs.key
          }.prefix(Self.maxBigramTargetsPerSource)
          targets = Dictionary(uniqueKeysWithValues: kept.map { ($0.key, $0.value) })
        }
        userData.bigrams[prev] = targets
      }
    }

    pruneUserDataIfNeeded()
    dirtyCount += 1
  }

  private func pruneUserDataIfNeeded() {
    if userData.unigrams.count > Self.maxUnigrams {
      let kept = userData.unigrams.sorted { lhs, rhs in
        if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
        return lhs.key < rhs.key
      }.prefix(Self.maxUnigrams - 50)
      userData.unigrams = Dictionary(uniqueKeysWithValues: kept.map { ($0.key, $0.value) })
    }
    if userData.bigrams.count > Self.maxBigramSources {
      let scored = userData.bigrams.map { key, targets -> (String, [String: Int], Int) in
        (key, targets, targets.values.reduce(0, +))
      }.sorted { $0.2 > $1.2 }.prefix(Self.maxBigramSources - 30)
      userData.bigrams = Dictionary(uniqueKeysWithValues: scored.map { ($0.0, $0.1) })
    }
    if userData.sentenceStarters.count > Self.maxSentenceStarters {
      let kept = userData.sentenceStarters.sorted { $0.value > $1.value }.prefix(Self.maxSentenceStarters - 8)
      userData.sentenceStarters = Dictionary(uniqueKeysWithValues: kept.map { ($0.key, $0.value) })
    }
  }

  private static func preferredDisplayForm(existing: String, incoming: String, sentenceStart: Bool) -> String {
    if incoming == "I" || incoming.hasPrefix("I'") { return incoming }
    let hasInternalUpper = incoming.dropFirst().contains(where: { $0.isUppercase })
    if hasInternalUpper { return incoming }
    if !sentenceStart && incoming.first?.isUppercase == true {
      return incoming
    }
    if existing.dropFirst().contains(where: { $0.isUppercase }) {
      return existing
    }
    if existing.first?.isUppercase == true && !sentenceStart && incoming.first?.isLowercase == true {
      return incoming
    }
    return existing.isEmpty ? incoming : existing
  }

  private static func canonicalStarter(_ word: String) -> String {
    guard let first = word.first else { return word }
    if word.dropFirst().contains(where: { $0.isUppercase }) { return word }
    return first.uppercased() + word.dropFirst().lowercased()
  }

  static func isLearnableToken(_ word: String) -> Bool {
    guard word.count >= 2 && word.count <= 28 else { return false }
    var hasLetter = false
    for scalar in word.unicodeScalars {
      if CharacterSet.letters.contains(scalar) {
        hasLetter = true
      } else if scalar == "'" || scalar == "-" {
        continue
      } else {
        return false
      }
    }
    if !hasLetter { return false }
    // Skip long all-caps tokens (likely keys/codes/secrets) while allowing short acronyms (API, PR, CI).
    let letters = word.filter(\.isLetter)
    if letters.count >= 6 && letters.allSatisfy(\.isUppercase) { return false }
    return true
  }

  // MARK: - Context Parsing & Bilingual Language Detection

  static func extractTrailingWord(from before: String) -> String {
    var scalars: [UnicodeScalar] = []
    for scalar in before.unicodeScalars.reversed() {
      if CharacterSet.letters.contains(scalar) || scalar == "'" || scalar == "-" {
        scalars.append(scalar)
      } else {
        break
      }
    }
    return String(String.UnicodeScalarView(scalars.reversed()))
  }

  static func extractRecentWords(from text: String, limit: Int = 8) -> [String] {
    guard !text.isEmpty, limit > 0 else { return [] }
    var words: [String] = []
    var current: [UnicodeScalar] = []
    for scalar in text.unicodeScalars.reversed() {
      if CharacterSet.letters.contains(scalar) || scalar == "'" {
        current.append(scalar)
      } else {
        if !current.isEmpty {
          words.append(String(String.UnicodeScalarView(current.reversed())))
          current.removeAll(keepingCapacity: true)
          if words.count >= limit { break }
        }
        // Stop crossing paragraph breaks for language/bigram context.
        if scalar == "\n" { break }
      }
    }
    if !current.isEmpty && words.count < limit {
      words.append(String(String.UnicodeScalarView(current.reversed())))
    }
    return words.reversed()
  }

  static func isSentenceStartContext(_ prefix: String) -> Bool {
    if prefix.isEmpty { return true }
    if prefix.allSatisfy({ $0.isWhitespace && !$0.isNewline }) { return true }
    if prefix.hasSuffix("\n") { return true }
    let trimmedEnd = prefix.trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
    guard prefix.count > trimmedEnd.count, let last = trimmedEnd.last else { return false }
    return last == "." || last == "!" || last == "?"
  }

  private static func endsWithSentenceBoundary(_ prefix: String) -> Bool {
    let trimmed = prefix.trimmingCharacters(in: .whitespaces)
    if trimmed.isEmpty { return true }
    if prefix.hasSuffix("\n") { return true }
    guard let last = trimmed.last else { return false }
    return last == "." || last == "!" || last == "?" || last == ":" || last == ";"
  }

  private static func endsWithCommaSpace(_ before: String) -> Bool {
    guard before.last == " " || before.last == "\t" else { return false }
    let trimmed = before.trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
    return trimmed.hasSuffix(",")
  }

  /// Detects whether the current sentence context is English ("en") or Dutch ("nl"),
  /// falling back to `preferredLanguage` when context is neutral or ambiguous.
  static func detectLanguage(before: String, preferredLanguage: String) -> String {
    let fallback = preferredLanguage == "nl" ? "nl" : "en"
    let recent = extractRecentWords(from: before, limit: 8)
    guard !recent.isEmpty else { return fallback }

    var enScore = 0.0
    var nlScore = 0.0
    let count = recent.count
    for (idx, raw) in recent.enumerated() {
      let w = raw.lowercased()
      // More recent words carry stronger weight so mid-chat language switches adapt fast.
      let recencyWeight = 0.65 + (Double(idx + 1) / Double(count)) * 0.75
      if enDistinctiveWords.contains(w) {
        enScore += 1.5 * recencyWeight
      } else if enRankMap[w] != nil && nlRankMap[w] == nil {
        enScore += 0.9 * recencyWeight
      }
      if nlDistinctiveWords.contains(w) {
        nlScore += 1.5 * recencyWeight
      } else if nlRankMap[w] != nil && enRankMap[w] == nil {
        nlScore += 0.9 * recencyWeight
      }
    }

    if nlScore - enScore >= 1.35 { return "nl" }
    if enScore - nlScore >= 1.35 { return "en" }
    return fallback
  }

  // MARK: - Next-Word Prediction (After Space / Suggestion Tap / Punctuation)

  func predictNextWords(for before: String, preferredLanguage: String, limit: Int = 3) -> [String] {
    guard !before.isEmpty, limit > 0 else { return [] }
    guard before.last?.isWhitespace == true else { return [] }
    let trimmed = before.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return [] }

    let lang = Self.detectLanguage(before: before, preferredLanguage: preferredLanguage)
    var results: [String] = []
    var seen = Set<String>()

    func appendUnique(_ candidate: String) {
      guard results.count < limit else { return }
      let clean = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty else { return }
      let key = clean.lowercased()
      guard !seen.contains(key) else { return }
      seen.insert(key)
      results.append(clean)
    }

    if Self.isSentenceStartContext(before) {
      let defaults = lang == "nl" ? ["Ik", "Het", "Kun", "We", "Dat"] : ["I", "The", "Can", "We", "That"]
      // Blend user's top learned sentence starters when seen at least twice.
      let learnedStarters = userData.sentenceStarters
        .filter { $0.value >= 2 }
        .sorted { lhs, rhs in
          if lhs.value != rhs.value { return lhs.value > rhs.value }
          return lhs.key < rhs.key
        }
        .map(\.key)
      for starter in learnedStarters where results.count < 2 {
        // Keep learned starters aligned with the detected language when strongly language-specific.
        let lower = starter.lowercased()
        let wrongLang =
          (lang == "nl" && Self.enDistinctiveWords.contains(lower))
          || (lang == "en" && Self.nlDistinctiveWords.contains(lower))
        if !wrongLang {
          appendUnique(starter)
        }
      }
      for d in defaults {
        appendUnique(d)
      }
      return results
    }

    if Self.endsWithCommaSpace(before) {
      let commaDefaults = lang == "nl" ? ["maar", "en", "dus", "want"] : ["and", "but", "so", "which"]
      for item in commaDefaults {
        appendUnique(item)
      }
      return results
    }

    let recent = Self.extractRecentWords(from: trimmed, limit: 2)
    guard let prev1Raw = recent.last else { return [] }
    let prev1 = prev1Raw.lowercased()
    let prev2 = recent.count >= 2 ? recent[recent.count - 2].lowercased() : nil

    // 1. High-confidence personal bigram (typed >= 2 times) takes slot #1.
    let personalTargets: [(word: String, count: Int)] = (userData.bigrams[prev1] ?? [:])
      .sorted { lhs, rhs in
        if lhs.value != rhs.value { return lhs.value > rhs.value }
        return lhs.key < rhs.key
      }
      .map { ($0.key, $0.value) }

    if let topPersonal = personalTargets.first, topPersonal.count >= 2 {
      appendUnique(displayForm(for: topPersonal.word, language: lang))
    }

    // 2. Two-word trigram predictions (prev2 + " " + prev1).
    if let prev2 {
      let key = "\(prev2) \(prev1)"
      let primaryTrigrams = lang == "nl" ? Self.trigramNextWordsNl : Self.trigramNextWordsEn
      let secondaryTrigrams = lang == "nl" ? Self.trigramNextWordsEn : Self.trigramNextWordsNl
      if let trigramHits = primaryTrigrams[key] ?? secondaryTrigrams[key] {
        for word in trigramHits {
          appendUnique(displayForm(for: word, language: lang))
        }
      }
    }

    // 3. Remaining personal bigrams (count >= 1).
    for item in personalTargets {
      appendUnique(displayForm(for: item.word, language: lang))
    }

    // 4. Primary language static bigram table.
    let primaryBigrams = lang == "nl" ? Self.nextWordPredictionsNl : Self.nextWordPredictionsEn
    if let hits = primaryBigrams[prev1] {
      for word in hits {
        appendUnique(displayForm(for: word, language: lang))
      }
    }

    // 5. Secondary language fallback only if we still need slots.
    if results.count < limit {
      let secondaryBigrams = lang == "nl" ? Self.nextWordPredictionsEn : Self.nextWordPredictionsNl
      if let hits = secondaryBigrams[prev1] {
        for word in hits {
          appendUnique(displayForm(for: word, language: lang))
        }
      }
    }

    return results
  }

  // MARK: - Word Completion, Contractions & Typo Correction

  static func matchCase(of typed: String, to candidate: String) -> String {
    guard !typed.isEmpty, !candidate.isEmpty else { return candidate }
    if candidate == "I" || candidate.hasPrefix("I'") { return candidate }
    // Preserve canonical mixed-case tech terms (e.g. GitHub, TypeScript, iPhone, macOS, iOS).
    if candidate.dropFirst().contains(where: { $0.isUppercase }) {
      if typed.count >= 2 && typed.allSatisfy({ !$0.isLetter || $0.isUppercase }) {
        return candidate.uppercased()
      }
      return candidate
    }
    if typed.count >= 2 && typed.allSatisfy({ !$0.isLetter || $0.isUppercase }) {
      return candidate.uppercased()
    }
    if typed.first?.isUppercase == true, let first = candidate.first, first.isLowercase {
      return first.uppercased() + candidate.dropFirst()
    }
    return candidate
  }

  /// Checks whether `word` is an unambiguous contraction or standalone English "i" that should auto-correct.
  func contractionAutoCorrection(for word: String, before: String, preferredLanguage: String) -> String? {
    guard !word.isEmpty else { return nil }
    let lower = word.lowercased()
    if isRejectedAutoCorrection(lower) { return nil }
    let prefixBefore = String(before.dropLast(word.count))
    let lang = Self.detectLanguage(before: prefixBefore, preferredLanguage: preferredLanguage)
    if lower == "i" && word == "i" && lang == "en" {
      return "I"
    }
    if lang == "en", let fixed = Self.unambiguousContractionsEn[lower] {
      return Self.matchCase(of: word, to: fixed)
    }
    return nil
  }

  /// Checks whether `word` has a tap-only contraction suggestion (e.g. "its" -> "it's", "zon" -> "zo'n").
  func contractionTapSuggestion(for word: String, before: String, preferredLanguage: String) -> String? {
    let lower = word.lowercased()
    let prefixBefore = String(before.dropLast(word.count))
    let lang = Self.detectLanguage(before: prefixBefore, preferredLanguage: preferredLanguage)
    if lang == "nl", let nl = Self.ambiguousContractionsNl[lower] {
      return Self.matchCase(of: word, to: nl)
    }
    if let en = Self.ambiguousContractionsEn[lower] {
      return Self.matchCase(of: word, to: en)
    }
    if lang == "en", let nl = Self.ambiguousContractionsNl[lower] {
      return Self.matchCase(of: word, to: nl)
    }
    return nil
  }

  /// Scores and selects the best typo correction from a pool of candidate guesses (from UITextChecker / local fuzzy).
  func selectBestAutoCorrection(
    for word: String,
    before: String,
    preferredLanguage: String,
    systemGuesses: [String],
    lexiconContainsWord: Bool
  ) -> String? {
    guard !word.isEmpty, word.count <= 24 else { return nil }
    guard word.allSatisfy({ $0.isLetter || $0 == "'" }) else { return nil }
    let lower = word.lowercased()
    if isRejectedAutoCorrection(lower) { return nil }
    if lexiconContainsWord { return nil }

    // Unambiguous contractions & standalone English "i" -> "I".
    if let contractionFix = contractionAutoCorrection(for: word, before: before, preferredLanguage: preferredLanguage) {
      return contractionFix
    }

    guard word.count >= 2 else { return nil }
    if isKnownUserWord(word) { return nil }
    if Self.sharedDevVocabSet.contains(lower) { return nil }

    // Skip all-caps acronyms (API, PR, SSH) and camelCase identifiers (viewDidLoad).
    let tail = word.dropFirst()
    if tail.contains(where: { $0.isUppercase }) { return nil }

    // Skip mid-sentence capitalized proper nouns (e.g. Dominic, Tailscale, GitHub).
    let prefixBeforeWord = String(before.dropLast(word.count))
    if word.first?.isUppercase == true && !Self.isSentenceStartContext(prefixBeforeWord) {
      return nil
    }

    let lang = Self.detectLanguage(before: prefixBeforeWord, preferredLanguage: preferredLanguage)

    // While typing a short prefix of common words (e.g. "ab" -> "about", "th" -> "the", "fro" -> "from"),
    // prefer prefix completions instead of prematurely replacing with an unrelated short word ("an", "to").
    if lower.count <= 3 && hasCommonPrefixCompletion(for: lower, language: lang) {
      return nil
    }

    // Combine system guesses with local high-frequency fuzzy matches (catches common typos like "teh", "wiht", "neit").
    var pool: [String] = []
    var seen = Set<String>()
    func addCandidate(_ raw: String) {
      let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty else { return }
      let key = clean.lowercased()
      guard key != lower, !seen.contains(key) else { return }
      seen.insert(key)
      pool.append(clean)
    }
    for g in systemGuesses { addCandidate(g) }
    for local in localFuzzyCorrections(for: lower, language: lang, limit: 6) {
      addCandidate(local)
    }
    guard !pool.isEmpty else { return nil }

    let contextNext = Set(
      predictNextWords(for: prefixBeforeWord, preferredLanguage: lang, limit: 5).map { $0.lowercased() }
    )

    var bestGuess: String?
    var bestScore = Double.greatestFiniteMagnitude
    for (idx, candidate) in pool.enumerated() {
      let spaceCount = candidate.filter { $0 == " " }.count
      guard !candidate.contains("-"), spaceCount <= 1 else { continue }
      let spatial = Self.spatialEditCost(typed: word, candidate: candidate)
      if spaceCount == 1 && spatial > 0.90 { continue }

      let candLower = candidate.lowercased()
      var score = spatial + Double(min(idx, 8)) * 0.035

      // Favor common vocabulary words in the detected language so "teh" chooses "the" over rare words.
      if let freqBonus = frequencyBonus(for: candLower, language: lang) {
        score -= freqBonus * 0.28
      }
      // Favor words the user has typed before.
      if let entry = userData.unigrams[candLower], entry.count >= 2 {
        score -= min(0.22, log(Double(entry.count)) * 0.08)
      }
      // Favor words that fit the preceding bigram/trigram context.
      if contextNext.contains(candLower) {
        score -= 0.25
      }

      if score < bestScore {
        bestScore = score
        bestGuess = candidate
      }
    }

    let maxAllowed = word.count <= 4 ? 1.15 : 1.55
    guard let chosen = bestGuess, bestScore <= maxAllowed else { return nil }
    return Self.matchCase(of: word, to: chosen)
  }

  /// Builds the full 3-slot suggestion bar + frequency-ranked next-character hit target weights.
  func buildWordSuggestions(
    for word: String,
    before: String,
    preferredLanguage: String,
    lexiconMatches: [String],
    systemCompletionsPrimary: [String],
    systemCompletionsSecondary: [String],
    systemGuesses: [String],
    autoFix: String?,
    tapFix: String?,
    allowKeepEscape: Bool,
    limit: Int = 3
  ) -> KeyboardWordSuggestionResult {
    let prefixBeforeWord = String(before.dropLast(word.count))
    let lang = Self.detectLanguage(before: prefixBeforeWord, preferredLanguage: preferredLanguage)
    let lower = word.lowercased()

    var ordered: [String] = []
    var seen = Set<String>()
    var keepEscapeIndex: Int?

    func appendUnique(_ raw: String) {
      guard ordered.count < limit else { return }
      let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty else { return }
      let key = clean.lowercased()
      guard !seen.contains(key) else { return }
      seen.insert(key)
      ordered.append(clean)
    }

    // Slot 0/1: Apple QuickType keep-escape + auto-correction highlight.
    if allowKeepEscape, let autoFix, autoFix != word {
      ordered.append("“\(word)”")
      seen.insert(lower)
      keepEscapeIndex = 0
      appendUnique(Self.matchCase(of: word, to: autoFix))
    } else if let tapFix, tapFix != word {
      appendUnique(Self.matchCase(of: word, to: tapFix))
    }

    // High-priority tap-only contraction (e.g. "its" -> "it's", "ill" -> "I'll", "zon" -> "zo'n").
    if let tapContraction = contractionTapSuggestion(for: word, before: before, preferredLanguage: lang),
      tapContraction.caseInsensitiveCompare(word) != .orderedSame
    {
      appendUnique(tapContraction)
    }

    // Lexicon / text replacement shortcuts.
    for lex in lexiconMatches {
      appendUnique(lex)
    }

    // Context-aware prefix ranking: words predicted by previous 1-2 words get a strong boost.
    let predictedNext = predictNextWords(for: prefixBeforeWord, preferredLanguage: lang, limit: 6)
    var contextBoostMap: [String: Double] = [:]
    for (idx, nextWord) in predictedNext.enumerated() {
      contextBoostMap[nextWord.lowercased()] = 65.0 - Double(idx) * 8.0
    }

    // Gather prefix candidates from user model, core frequency dictionaries, and system completions.
    var scoredMap: [String: (display: String, score: Double)] = [:]

    func considerPrefix(_ raw: String, bonus: Double) {
      let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard clean.count >= lower.count else { return }
      let key = clean.lowercased()
      guard key.hasPrefix(lower) else { return }

      var score = bonus
      if key == lower {
        // Exact match is slightly lower priority than a natural longer completion unless user typed it often
        // or it's a valid short word. Keep exact match competitive only when canonical casing differs (e.g. "i" -> "I").
        score -= (clean == word) ? 14.0 : 2.0
      } else {
        // Prefer natural-length completions over very long compound words on short prefixes.
        let extraLen = key.count - lower.count
        score -= Double(extraLen) * 1.15
      }
      if let ctxBoost = contextBoostMap[key] {
        score += ctxBoost
      }

      if let existing = scoredMap[key] {
        if score > existing.score {
          scoredMap[key] = (display: existing.display.dropFirst().contains(where: \.isUppercase) ? existing.display : clean, score: score)
        }
      } else {
        scoredMap[key] = (display: clean, score: score)
      }
    }

    // 1. User-learned unigrams matching prefix.
    for (key, entry) in userData.unigrams where key.hasPrefix(lower) {
      let userScore = 52.0 + min(30.0, log(Double(entry.count + 1)) * 12.0)
      considerPrefix(entry.display, bonus: userScore)
    }

    // 2. Core frequency-ranked dictionaries (primary language, dev/chat vocab, secondary language).
    let primaryWords = lang == "nl" ? Self.coreWordsNl : Self.coreWordsEn
    let secondaryWords = lang == "nl" ? Self.coreWordsEn : Self.coreWordsNl

    for (rank, candidate) in primaryWords.enumerated() {
      let key = candidate.lowercased()
      if key.hasPrefix(lower) {
        let freqScore = 58.0 - (Double(rank) / Double(max(1, primaryWords.count))) * 36.0
        considerPrefix(candidate, bonus: freqScore)
      }
    }
    for (rank, candidate) in Self.sharedDevWords.enumerated() {
      let key = candidate.lowercased()
      if key.hasPrefix(lower) {
        let freqScore = 44.0 - (Double(rank) / Double(max(1, Self.sharedDevWords.count))) * 16.0
        considerPrefix(candidate, bonus: freqScore)
      }
    }
    if lower.count >= 2 {
      for (rank, candidate) in secondaryWords.enumerated() {
        let key = candidate.lowercased()
        if key.hasPrefix(lower) {
          let freqScore = 36.0 - (Double(rank) / Double(max(1, secondaryWords.count))) * 24.0
          considerPrefix(candidate, bonus: freqScore)
        }
      }
    }

    // 3. System completions (e.g. iOS UITextChecker), re-ranked by frequency rather than alphabetical order.
    let systemCapPrimary = min(systemCompletionsPrimary.count, 32)
    for idx in 0..<systemCapPrimary {
      let comp = systemCompletionsPrimary[idx]
      let key = comp.lowercased()
      let base = frequencyBonus(for: key, language: lang).map { 22.0 + $0 * 34.0 } ?? max(4.0, 14.0 - Double(idx) * 0.35)
      considerPrefix(comp, bonus: base)
    }
    let systemCapSecondary = min(systemCompletionsSecondary.count, 16)
    for idx in 0..<systemCapSecondary {
      let comp = systemCompletionsSecondary[idx]
      let key = comp.lowercased()
      let otherLang = lang == "nl" ? "en" : "nl"
      let base = frequencyBonus(for: key, language: otherLang).map { 14.0 + $0 * 24.0 } ?? max(2.0, 8.0 - Double(idx) * 0.3)
      considerPrefix(comp, bonus: base)
    }

    let rankedCompletions = scoredMap.values.sorted { lhs, rhs in
      if lhs.score != rhs.score { return lhs.score > rhs.score }
      if lhs.display.count != rhs.display.count { return lhs.display.count < rhs.display.count }
      return lhs.display < rhs.display
    }

    // Compute dynamic QWERTY next-character hit-target weights from FREQUENCY-RANKED completions
    // (never alphabetical UITextChecker order!).
    var nextWeights: [Character: Double] = [:]
    let prefixLen = word.count
    for (idx, item) in rankedCompletions.prefix(12).enumerated() {
      guard item.display.count > prefixLen else { continue }
      let nextIdx = item.display.index(item.display.startIndex, offsetBy: prefixLen)
      guard let ch = item.display[nextIdx].lowercased().first, ch.isLetter else { continue }
      let weight = max(0.32, 1.0 - Double(idx) * 0.065)
      nextWeights[ch] = max(nextWeights[ch] ?? 0, weight)
    }

    // Fill remaining suggestion bar slots with top ranked completions.
    for item in rankedCompletions where ordered.count < limit {
      // Avoid suggesting the exact lowercase string already typed if it adds no value.
      if item.display == word && keepEscapeIndex == nil { continue }
      appendUnique(Self.matchCase(of: word, to: item.display))
    }

    // Fallback to spatial typo guesses if completion slots are still open.
    if ordered.count < limit && lower.count >= 2 {
      var guessPool: [String] = []
      var guessSeen = Set<String>()
      for g in systemGuesses {
        let key = g.lowercased()
        if !guessSeen.contains(key) {
          guessSeen.insert(key)
          guessPool.append(g)
        }
      }
      for g in localFuzzyCorrections(for: lower, language: lang, limit: 5) {
        let key = g.lowercased()
        if !guessSeen.contains(key) {
          guessSeen.insert(key)
          guessPool.append(g)
        }
      }
      let rankedGuesses = guessPool.enumerated().sorted { lhs, rhs in
        let lCost = Self.spatialEditCost(typed: word, candidate: lhs.element) + Double(lhs.offset) * 0.03
          - (frequencyBonus(for: lhs.element.lowercased(), language: lang) ?? 0) * 0.25
        let rCost = Self.spatialEditCost(typed: word, candidate: rhs.element) + Double(rhs.offset) * 0.03
          - (frequencyBonus(for: rhs.element.lowercased(), language: lang) ?? 0) * 0.25
        return lCost < rCost
      }
      for (_, guess) in rankedGuesses where ordered.count < limit {
        appendUnique(Self.matchCase(of: word, to: guess))
      }
    }

    return KeyboardWordSuggestionResult(
      suggestions: ordered,
      keepEscapeIndex: keepEscapeIndex,
      autoCorrectCandidate: allowKeepEscape ? autoFix : nil,
      nextCharWeights: nextWeights,
      detectedLanguage: lang
    )
  }

  /// Checks if `word` is known in our local core dictionaries, dev vocab, or user model.
  func isKnownLocalWord(_ word: String) -> Bool {
    let lower = word.lowercased()
    return Self.enRankMap[lower] != nil
      || Self.nlRankMap[lower] != nil
      || Self.sharedDevVocabSet.contains(lower)
      || isKnownUserWord(word)
  }

  private func hasCommonPrefixCompletion(for lower: String, language: String) -> Bool {
    let primaryWords = language == "nl" ? Self.coreWordsNl : Self.coreWordsEn
    for candidate in primaryWords.prefix(320) {
      let candLower = candidate.lowercased()
      if candLower.count > lower.count && candLower.hasPrefix(lower) {
        return true
      }
    }
    for candidate in Self.sharedDevWords {
      let candLower = candidate.lowercased()
      if candLower.count > lower.count && candLower.hasPrefix(lower) {
        return true
      }
    }
    for (key, entry) in userData.unigrams where entry.count >= 2 {
      if key.count > lower.count && key.hasPrefix(lower) {
        return true
      }
    }
    return false
  }

  private func frequencyBonus(for lower: String, language: String) -> Double? {
    let primaryMap = language == "nl" ? Self.nlRankMap : Self.enRankMap
    let primaryCount = Double(language == "nl" ? Self.coreWordsNl.count : Self.coreWordsEn.count)
    if let rank = primaryMap[lower] {
      return max(0.1, 1.0 - Double(rank) / max(1.0, primaryCount))
    }
    if Self.sharedDevVocabSet.contains(lower) {
      return 0.62
    }
    let secondaryMap = language == "nl" ? Self.enRankMap : Self.nlRankMap
    let secondaryCount = Double(language == "nl" ? Self.coreWordsEn.count : Self.coreWordsNl.count)
    if let rank = secondaryMap[lower] {
      return max(0.05, (1.0 - Double(rank) / max(1.0, secondaryCount)) * 0.65)
    }
    return nil
  }

  private func displayForm(for lower: String, language: String) -> String {
    if let entry = userData.unigrams[lower] {
      return entry.display
    }
    if let dev = Self.sharedDevDisplayMap[lower] {
      return dev
    }
    if lower == "i" && language == "en" { return "I" }
    if lower == "i'm" { return "I'm" }
    if lower == "i'll" { return "I'll" }
    if lower == "i've" { return "I've" }
    if lower == "i'd" { return "I'd" }
    return lower
  }

  private func localFuzzyCorrections(for lower: String, language: String, limit: Int) -> [String] {
    guard lower.count >= 2 && lower.count <= 20 else { return [] }
    let primaryWords = language == "nl" ? Self.coreWordsNl : Self.coreWordsEn
    let secondaryWords = language == "nl" ? Self.coreWordsEn : Self.coreWordsNl
    let maxDist = lower.count <= 4 ? 1.10 : 1.45

    var matches: [(word: String, score: Double)] = []
    let firstChar = lower.first

    func scan(_ list: [String], langPenalty: Double) {
      let total = Double(max(1, list.count))
      for (rank, candidate) in list.enumerated() {
        let candLower = candidate.lowercased()
        if candLower == lower { continue }
        if abs(candLower.count - lower.count) > 2 { continue }
        // Fast pre-filter: first character must match, be QWERTY-close, or match second char (transposition).
        if let f = firstChar, let cf = candLower.first, f != cf {
          let closeFirst = Self.keyDistance(f, cf) <= 1.5
          let transposed = candLower.count >= 2 && lower.count >= 2 && candLower.dropFirst().first == f
          if !closeFirst && !transposed { continue }
        }
        let dist = Self.spatialEditCost(typed: lower, candidate: candLower)
        guard dist <= maxDist else { continue }
        let freqBonus = (1.0 - Double(rank) / total) * 0.28
        matches.append((candidate, dist + langPenalty - freqBonus))
      }
    }

    scan(primaryWords, langPenalty: 0.0)
    scan(Self.sharedDevWords, langPenalty: 0.08)
    scan(secondaryWords, langPenalty: 0.16)
    for (key, entry) in userData.unigrams where entry.count >= 2 && key != lower {
      if abs(key.count - lower.count) > 2 { continue }
      let dist = Self.spatialEditCost(typed: lower, candidate: key)
      if dist <= maxDist {
        matches.append((entry.display, dist - 0.22))
      }
    }

    matches.sort { $0.score < $1.score }
    var out: [String] = []
    var seen = Set<String>()
    for item in matches {
      let key = item.word.lowercased()
      if seen.insert(key).inserted {
        out.append(item.word)
        if out.count >= limit { break }
      }
    }
    return out
  }

  // MARK: - QWERTY Spatial Edit Distance

  private static let keyPositions: [Character: (x: Double, y: Double)] = [
    "q": (0.0, 0), "w": (1.0, 0), "e": (2.0, 0), "r": (3.0, 0), "t": (4.0, 0),
    "y": (5.0, 0), "u": (6.0, 0), "i": (7.0, 0), "o": (8.0, 0), "p": (9.0, 0),
    "a": (0.5, 1), "s": (1.5, 1), "d": (2.5, 1), "f": (3.5, 1), "g": (4.5, 1),
    "h": (5.5, 1), "j": (6.5, 1), "k": (7.5, 1), "l": (8.5, 1),
    "z": (1.5, 2), "x": (2.5, 2), "c": (3.5, 2), "v": (4.5, 2), "b": (5.5, 2),
    "n": (6.5, 2), "m": (7.5, 2),
  ]

  static func keyDistance(_ a: Character, _ b: Character) -> Double {
    if a == b { return 0 }
    guard let pa = keyPositions[a], let pb = keyPositions[b] else { return 1.5 }
    let dx = pa.x - pb.x
    let dy = pa.y - pb.y
    return (dx * dx + dy * dy).squareRoot()
  }

  /// Weighted QWERTY Damerau-Levenshtein distance with low cost for adjacent-key slips,
  /// adjacent transpositions, accidental double-taps, and omitted apostrophes.
  static func spatialEditCost(typed: String, candidate: String) -> Double {
    let a = Array(typed.lowercased())
    let b = Array(candidate.lowercased())
    let n = a.count
    let m = b.count
    guard abs(n - m) <= 2 else { return 99.0 }
    var dp = Array(repeating: Array(repeating: 0.0, count: m + 1), count: n + 1)
    for i in 0...n { dp[i][0] = Double(i) * 0.85 }
    for j in 0...m { dp[0][j] = Double(j) * 0.85 }
    for i in 1...n {
      for j in 1...m {
        let subCost: Double
        if a[i - 1] == b[j - 1] {
          subCost = 0
        } else {
          let dist = keyDistance(a[i - 1], b[j - 1])
          if dist <= 1.25 {
            subCost = 0.36
          } else if dist <= 1.85 {
            subCost = 0.70
          } else {
            subCost = 1.45
          }
        }
        // Accidental double-tap of a letter ("helllo" -> "hello", "thhe" -> "the") has low deletion cost.
        let deleteCost = (i > 1 && a[i - 1] == a[i - 2]) ? 0.40 : 0.80
        // Omitted apostrophe in contractions ("dont" -> "don't") has very low insertion cost.
        let insertCost = (b[j - 1] == "'") ? 0.22 : 0.80

        var best = min(
          dp[i - 1][j] + deleteCost,
          min(
            dp[i][j - 1] + insertCost,
            dp[i - 1][j - 1] + subCost
          )
        )
        if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
          best = min(best, dp[i - 2][j - 2] + 0.42)
        }
        dp[i][j] = best
      }
    }
    return dp[n][m]
  }

  // MARK: - Contractions

  private static let unambiguousContractionsEn: [String: String] = [
    "im": "I'm",
    "ive": "I've",
    "dont": "don't",
    "cant": "can't",
    "wont": "won't",
    "didnt": "didn't",
    "doesnt": "doesn't",
    "isnt": "isn't",
    "arent": "aren't",
    "wasnt": "wasn't",
    "werent": "weren't",
    "havent": "haven't",
    "hasnt": "hasn't",
    "hadnt": "hadn't",
    "couldnt": "couldn't",
    "wouldnt": "wouldn't",
    "shouldnt": "shouldn't",
    "mustnt": "mustn't",
    "neednt": "needn't",
    "aint": "ain't",
    "thats": "that's",
    "youre": "you're",
    "youve": "you've",
    "youll": "you'll",
    "youd": "you'd",
    "theyre": "they're",
    "theyve": "they've",
    "theyll": "they'll",
    "theyd": "they'd",
    "weve": "we've",
    "whats": "what's",
    "whos": "who's",
    "wheres": "where's",
    "whens": "when's",
    "theres": "there's",
    "heres": "here's",
    "shes": "she's",
    "itll": "it'll",
    "thatll": "that'll",
    "wouldve": "would've",
    "couldve": "could've",
    "shouldve": "should've",
    "mightve": "might've",
    "mustve": "must've",
    "yall": "y'all",
    "oclock": "o'clock",
  ]

  // Valid English words that are frequently meant as contractions: offer as 1-tap suggestion without silent replace.
  private static let ambiguousContractionsEn: [String: String] = [
    "its": "it's",
    "ill": "I'll",
    "id": "I'd",
    "lets": "let's",
    "were": "we're",
    "well": "we'll",
    "hes": "he's",
    "hell": "he'll",
    "shell": "she'll",
    "wed": "we'd",
    "hed": "he'd",
    "shed": "she'd",
  ]

  private static let ambiguousContractionsNl: [String: String] = [
    "zon": "zo'n",
    "mn": "m'n",
    "zn": "z'n",
    "das": "da's",
    "tis": "'t is",
    "smorgens": "'s morgens",
    "savonds": "'s avonds",
    "snachts": "'s nachts",
  ]

  // MARK: - Language Detection Markers

  private static let enDistinctiveWords: Set<String> = [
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
  ]

  private static let nlDistinctiveWords: Set<String> = [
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
  ]

  // MARK: - Trigram Next-Word Predictions

  private static let trigramNextWordsEn: [String: [String]] = [
    "i am": ["going", "working", "not", "looking"],
    "i'm not": ["sure", "going", "able"],
    "i'm going": ["to", "through", "back"],
    "i have": ["a", "to", "the", "been"],
    "i think": ["we", "it", "that", "this"],
    "i just": ["pushed", "checked", "fixed", "updated"],
    "i will": ["check", "be", "send", "look"],
    "i can": ["check", "do", "help", "also"],
    "i would": ["like", "prefer", "suggest", "be"],
    "i need": ["to", "a", "some", "the"],
    "i want": ["to", "the", "a", "this"],
    "i don't": ["think", "know", "see", "have"],
    "i didn't": ["see", "get", "know", "change"],
    "i can't": ["see", "find", "reproduce", "wait"],
    "can you": ["please", "check", "send", "help"],
    "could you": ["please", "check", "send", "share"],
    "would you": ["like", "mind", "be", "prefer"],
    "do you": ["want", "know", "think", "have"],
    "did you": ["get", "see", "check", "push"],
    "are you": ["going", "sure", "free", "able"],
    "have you": ["seen", "tried", "checked", "had"],
    "will you": ["be", "check", "send", "have"],
    "we can": ["also", "do", "check", "use"],
    "we should": ["also", "be", "check", "keep"],
    "we need": ["to", "a", "more", "the"],
    "we have": ["a", "to", "the", "some"],
    "we are": ["going", "working", "good", "almost"],
    "let me": ["know", "check", "see", "take"],
    "let us": ["know", "check", "see"],
    "let's do": ["it", "that", "this"],
    "thank you": ["so", "very", "for"],
    "thanks so": ["much", "very"],
    "thanks for": ["the", "checking", "sharing", "looking"],
    "sounds good": ["to", "thanks", "let's"],
    "looks good": ["to", "thanks", "let's"],
    "make sure": ["to", "the", "it", "we"],
    "going to": ["be", "check", "do", "push"],
    "want to": ["do", "make", "see", "check"],
    "need to": ["be", "check", "fix", "update"],
    "have to": ["be", "do", "check", "fix"],
    "trying to": ["fix", "get", "make", "find"],
    "able to": ["get", "see", "run", "test"],
    "happy to": ["help", "check", "do"],
    "ready to": ["go", "merge", "deploy", "test"],
    "good to": ["go", "know", "see", "have"],
    "hard to": ["tell", "say", "find"],
    "easy to": ["use", "fix", "read"],
    "not sure": ["if", "about", "what", "why"],
    "as soon": ["as", "possible"],
    "right now": ["it", "we", "I", "the"],
    "at the": ["moment", "same", "end", "top"],
    "in the": ["same", "new", "next", "app"],
    "on the": ["way", "same", "next", "phone"],
    "for the": ["update", "fix", "next", "new"],
    "to the": ["repo", "branch", "main", "new"],
    "of the": ["app", "new", "same", "code"],
    "from the": ["app", "server", "last", "new"],
    "with the": ["new", "same", "latest", "fix"],
    "if you": ["want", "can", "need", "have"],
    "when you": ["get", "have", "can", "are"],
    "what do": ["you", "we", "they"],
    "how do": ["you", "we", "I"],
    "how is": ["it", "the", "that"],
    "what is": ["the", "this", "that"],
    "where is": ["the", "it", "that"],
    "there is": ["a", "no", "an", "still"],
    "there are": ["some", "no", "a", "two"],
    "this is": ["a", "the", "not", "great"],
    "that is": ["a", "great", "not", "why"],
    "it is": ["a", "not", "working", "still"],
    "it looks": ["like", "good", "great"],
    "it works": ["now", "well", "great"],
    "see you": ["soon", "tomorrow", "later", "there"],
    "talk to": ["you", "them", "him"],
    "looking forward": ["to"],
    "no problem": ["at", "let", "thanks"],
    "all good": ["here", "now", "thanks"],
    "on my": ["way", "phone", "side", "end"],
    "by the": ["way", "end", "time"],
    "at least": ["one", "for", "we"],
    "a bit": ["more", "better", "slower", "tricky"],
    "a lot": ["of", "better", "faster", "more"],
  ]

  private static let trigramNextWordsNl: [String: [String]] = [
    "ik heb": ["het", "een", "nog", "dat"],
    "ik ben": ["nu", "bezig", "net", "al"],
    "ik ga": ["het", "even", "nu", "zo"],
    "ik wil": ["even", "graag", "het", "dat"],
    "ik denk": ["dat", "het", "van", "niet"],
    "ik kan": ["het", "even", "nu", "ook"],
    "ik moet": ["even", "nog", "het", "nu"],
    "ik zie": ["dat", "het", "nu", "nog"],
    "ik weet": ["niet", "het", "zeker", "nog"],
    "ik zou": ["het", "graag", "dat", "even"],
    "kan je": ["even", "dat", "het", "mij"],
    "kun je": ["even", "dat", "het", "mij"],
    "wil je": ["even", "dat", "het", "ook"],
    "heb je": ["een", "het", "nog", "dat"],
    "ben je": ["er", "bezig", "al", "nu"],
    "ga je": ["mee", "het", "nog", "nu"],
    "weet je": ["zeker", "of", "al", "waar"],
    "zie je": ["dat", "het", "wel", "nu"],
    "denk je": ["dat", "het", "van"],
    "hoe gaat": ["het", "dat", "alles"],
    "gaat het": ["goed", "nog", "wel", "nu"],
    "wat denk": ["je", "jij"],
    "dank je": ["wel", "voor", "alvast"],
    "bedankt voor": ["de", "het", "je", "alle"],
    "als je": ["wilt", "kan", "het", "even"],
    "als het": ["goed", "kan", "werkt", "lukt"],
    "als we": ["dat", "het", "dit", "nu"],
    "dat is": ["goed", "prima", "een", "niet"],
    "het is": ["een", "nu", "niet", "al"],
    "dit is": ["een", "het", "niet", "wel"],
    "er is": ["een", "nog", "geen", "ook"],
    "er zijn": ["nog", "geen", "een", "ook"],
    "we kunnen": ["ook", "het", "even", "dat"],
    "we moeten": ["nog", "even", "het", "dat"],
    "we hebben": ["een", "het", "nog", "al"],
    "we gaan": ["het", "even", "nu", "dat"],
    "we zijn": ["nu", "al", "bezig", "er"],
    "laat maar": ["weten", "zien", "zitten"],
    "laat me": ["even", "weten", "zien"],
    "stuur maar": ["even", "een", "door"],
    "komt goed": ["ik", "we", "dank"],
    "geen probleem": ["ik", "laat", "graag"],
    "tot zo": ["dan", "straks"],
    "op de": ["hoogte", "nieuwe", "juiste", "app"],
    "op het": ["moment", "juiste", "einde", "scherm"],
    "in de": ["nieuwe", "buurt", "app", "code"],
    "in het": ["algemeen", "kort", "begin", "menu"],
    "naar de": ["nieuwe", "juiste", "app", "andere"],
    "naar het": ["nieuwe", "andere", "project"],
    "met de": ["nieuwe", "juiste", "app", "laatste"],
    "met het": ["nieuwe", "project", "werk"],
    "voor de": ["nieuwe", "zekerheid", "rest", "app"],
    "voor het": ["eerst", "geval", "moment", "project"],
    "van de": ["nieuwe", "app", "dag", "code"],
    "van het": ["project", "werk", "systeem"],
    "om te": ["kijken", "zien", "testen", "doen"],
    "nog even": ["kijken", "testen", "checken", "wachten"],
    "niet meer": ["nodig", "beschikbaar", "te", "zo"],
    "het werkt": ["nu", "weer", "goed", "al"],
    "het ziet": ["er", "goed", "al"],
    "ziet er": ["goed", "mooi", "prima", "netjes"],
    "klinkt goed": ["ik", "we", "laten"],
    "goed idee": ["laten", "ik", "we"],
  ]

  // MARK: - Expanded Bigram Next-Word Predictions

  private static let nextWordPredictionsEn: [String: [String]] = [
    "i": ["am", "have", "think", "just", "can", "will"],
    "i'm": ["going", "not", "working", "on", "just"],
    "im": ["going", "not", "working", "on"],
    "i've": ["been", "got", "just", "seen"],
    "i'll": ["be", "check", "send", "do"],
    "i'd": ["like", "love", "prefer", "be"],
    "we": ["can", "should", "need", "have", "are"],
    "we're": ["going", "working", "good", "almost"],
    "we've": ["got", "been", "already"],
    "we'll": ["be", "see", "check", "do"],
    "you": ["can", "want", "know", "have", "are"],
    "you're": ["welcome", "right", "going", "good"],
    "you've": ["got", "been", "seen"],
    "you'll": ["be", "need", "see"],
    "he": ["is", "was", "has", "can"],
    "she": ["is", "was", "has", "can"],
    "they": ["are", "have", "can", "were"],
    "they're": ["going", "not", "working"],
    "it": ["is", "works", "looks", "was", "should"],
    "it's": ["a", "not", "working", "been", "all"],
    "this": ["is", "looks", "works", "should", "will"],
    "that": ["is", "works", "sounds", "was", "would"],
    "that's": ["a", "great", "good", "why", "not"],
    "these": ["are", "look", "work"],
    "those": ["are", "look", "were"],
    "the": ["new", "same", "next", "app", "first"],
    "a": ["new", "few", "bit", "lot", "good"],
    "an": ["issue", "update", "option", "example"],
    "my": ["phone", "side", "end", "way"],
    "your": ["phone", "side", "message", "branch"],
    "our": ["app", "team", "build", "branch"],
    "can": ["you", "we", "also", "be"],
    "could": ["you", "we", "be", "also"],
    "would": ["be", "you", "like", "also"],
    "should": ["be", "we", "work", "also"],
    "will": ["be", "do", "check", "work"],
    "might": ["be", "have", "need"],
    "must": ["be", "have", "work"],
    "do": ["you", "we", "not", "that"],
    "does": ["it", "that", "this", "not"],
    "did": ["you", "we", "not", "it"],
    "don't": ["think", "know", "worry", "have", "see"],
    "dont": ["think", "know", "worry", "have"],
    "didn't": ["see", "get", "work", "know"],
    "doesn't": ["work", "seem", "look", "have"],
    "can't": ["wait", "see", "find", "reproduce"],
    "won't": ["be", "work", "need", "have"],
    "isn't": ["working", "that", "it", "the"],
    "aren't": ["working", "you", "we", "the"],
    "are": ["you", "we", "there", "they"],
    "is": ["it", "this", "working", "that", "a"],
    "was": ["it", "a", "just", "not"],
    "were": ["you", "we", "they", "not"],
    "be": ["able", "good", "great", "sure", "back"],
    "been": ["working", "a", "trying", "good"],
    "have": ["a", "to", "you", "been", "the"],
    "has": ["a", "been", "to", "the"],
    "had": ["a", "to", "some", "the"],
    "please": ["check", "send", "let", "try"],
    "thanks": ["for", "so", "a", "again"],
    "thank": ["you", "you!"],
    "let": ["me", "us", "know", "them"],
    "let's": ["do", "check", "try", "see", "keep"],
    "lets": ["do", "check", "try", "see"],
    "hey": ["there", "can", "how", "man"],
    "hi": ["there", "everyone", "can", "all"],
    "hello": ["there", "everyone", "all"],
    "good": ["morning", "idea", "point", "to", "catch"],
    "great": ["idea", "work", "thanks", "point"],
    "nice": ["work", "catch", "one", "to"],
    "how": ["are", "does", "about", "is", "do"],
    "what": ["do", "is", "about", "if", "are"],
    "where": ["is", "are", "can", "did"],
    "when": ["you", "we", "is", "are"],
    "why": ["is", "not", "does", "are"],
    "who": ["is", "can", "has", "was"],
    "just": ["pushed", "checked", "fixed", "a", "wanted"],
    "already": ["fixed", "pushed", "done", "have"],
    "still": ["working", "not", "needs", "have"],
    "also": ["check", "add", "update", "works"],
    "really": ["good", "nice", "appreciate", "like"],
    "very": ["much", "good", "nice", "helpful"],
    "so": ["much", "we", "I", "far", "good"],
    "too": ["much", "many", "long", "big"],
    "more": ["than", "info", "details", "time"],
    "going": ["to", "well", "on", "through"],
    "want": ["to", "me", "the", "a"],
    "need": ["to", "a", "more", "the"],
    "trying": ["to", "the", "a"],
    "looking": ["at", "for", "good", "into"],
    "working": ["on", "now", "well", "great"],
    "waiting": ["for", "on", "to"],
    "talking": ["about", "to"],
    "thinking": ["about", "of", "we"],
    "sounds": ["good", "great", "like"],
    "looks": ["good", "great", "like"],
    "seems": ["like", "to", "good"],
    "feels": ["like", "much", "good"],
    "works": ["well", "great", "now", "for"],
    "push": ["to", "it", "the", "that"],
    "pull": ["the", "from", "request", "latest"],
    "merge": ["the", "it", "into", "this"],
    "deploy": ["to", "the", "it", "now"],
    "build": ["the", "is", "failed", "passed"],
    "test": ["the", "it", "this", "on"],
    "run": ["the", "it", "a", "tests"],
    "add": ["a", "the", "this", "support"],
    "fix": ["the", "this", "it", "for"],
    "update": ["the", "it", "this", "to"],
    "remove": ["the", "it", "this"],
    "change": ["the", "it", "this", "to"],
    "make": ["sure", "it", "the", "a"],
    "check": ["the", "if", "this", "out"],
    "send": ["me", "it", "the", "over"],
    "share": ["the", "it", "this", "with"],
    "show": ["me", "the", "it", "up"],
    "take": ["a", "the", "care", "it"],
    "give": ["me", "it", "a", "the"],
    "keep": ["the", "it", "in", "this"],
    "get": ["the", "it", "a", "back"],
    "got": ["it", "a", "the", "some"],
    "see": ["you", "if", "the", "what"],
    "know": ["if", "what", "when", "how"],
    "think": ["it", "we", "that", "so"],
    "sure": ["thing", "about", "if", "we"],
    "sorry": ["about", "for", "I", "missed"],
    "yes": ["please", "that", "I", "we"],
    "no": ["worries", "problem", "need", "more"],
    "not": ["sure", "yet", "working", "a"],
    "if": ["you", "we", "it", "that"],
    "but": ["I", "it", "we", "not"],
    "and": ["then", "I", "the", "we"],
    "or": ["maybe", "we", "just", "the"],
    "because": ["it", "of", "the", "I"],
    "about": ["the", "it", "this", "that"],
    "after": ["the", "that", "we", "I"],
    "before": ["we", "the", "I", "merging"],
    "for": ["the", "now", "sure", "me"],
    "on": ["the", "my", "it", "this"],
    "in": ["the", "a", "this", "case"],
    "to": ["the", "be", "do", "check", "make"],
    "with": ["the", "a", "this", "you"],
    "from": ["the", "my", "here", "main"],
    "at": ["the", "least", "all", "this"],
    "of": ["the", "course", "this", "it"],
    "by": ["the", "now", "default"],
    "up": ["to", "with", "the", "now"],
    "out": ["of", "the", "now", "there"],
    "back": ["to", "in", "on", "soon"],
    "right": ["now", "away", "here"],
    "next": ["week", "time", "step", "release"],
    "last": ["time", "week", "commit", "build"],
    "same": ["here", "thing", "issue", "time"],
    "new": ["build", "version", "branch", "feature"],
    "happy": ["to", "with", "birthday"],
    "ready": ["to", "for", "now"],
    "almost": ["done", "there", "ready"],
  ]

  private static let nextWordPredictionsNl: [String: [String]] = [
    "ik": ["heb", "ben", "wil", "ga", "denk", "kan"],
    "je": ["kan", "hebt", "bent", "wilt", "even"],
    "jij": ["kan", "hebt", "bent", "ook"],
    "hij": ["is", "heeft", "kan", "was"],
    "zij": ["is", "heeft", "kan", "zijn"],
    "ze": ["zijn", "hebben", "is", "kan"],
    "we": ["kunnen", "hebben", "gaan", "moeten", "zijn"],
    "wij": ["kunnen", "hebben", "gaan", "zijn"],
    "jullie": ["kunnen", "hebben", "zijn", "ook"],
    "het": ["is", "werkt", "ziet", "was", "gaat"],
    "dit": ["is", "werkt", "ziet", "kan"],
    "dat": ["is", "klopt", "klinkt", "kan", "het"],
    "de": ["nieuwe", "eerste", "volgende", "app", "code"],
    "een": ["nieuwe", "paar", "kleine", "goed", "beetje"],
    "deze": ["is", "week", "versie", "keer"],
    "die": ["is", "zijn", "kan", "we"],
    "mijn": ["telefoon", "kant", "werk", "tijd"],
    "jouw": ["kant", "telefoon", "bericht"],
    "onze": ["app", "nieuwe", "kant"],
    "er": ["is", "zijn", "nog", "ook", "goed"],
    "kan": ["je", "het", "ik", "ook", "wel"],
    "kun": ["je", "jij", "het"],
    "kunnen": ["we", "je", "ook", "het"],
    "wil": ["je", "ik", "graag", "het"],
    "wilt": ["u", "je", "het"],
    "willen": ["we", "ze", "graag"],
    "zou": ["je", "het", "ik", "wel"],
    "zouden": ["we", "ze", "het"],
    "moet": ["ik", "het", "je", "nog"],
    "moeten": ["we", "nog", "het", "even"],
    "mag": ["ik", "het", "ook", "wel"],
    "ga": ["ik", "het", "even", "nu"],
    "gaat": ["het", "goed", "nog", "nu"],
    "gaan": ["we", "naar", "doen", "het"],
    "heb": ["je", "ik", "het", "een", "nog"],
    "hebt": ["je", "het", "een"],
    "heeft": ["een", "het", "nog", "ook"],
    "hebben": ["we", "een", "het", "nog"],
    "ben": ["je", "er", "bezig", "nu", "net"],
    "bent": ["je", "er", "al"],
    "is": ["het", "dat", "er", "een", "nu"],
    "was": ["het", "dat", "er", "een"],
    "zijn": ["we", "er", "nog", "het"],
    "waren": ["er", "we", "het"],
    "wordt": ["het", "er", "nu", "ook"],
    "worden": ["de", "het", "ook"],
    "dank": ["je", "jewel", "wel"],
    "bedankt": ["voor", "alvast", "nog"],
    "hoi": ["hoe", "kan", "alles", "even"],
    "hey": ["hoe", "kan", "alles", "even"],
    "hallo": ["hoe", "allemaal", "even"],
    "goed": ["idee", "bezig", "om", "zo"],
    "prima": ["dan", "ik", "we", "zo"],
    "mooi": ["zo", "werk", "om"],
    "fijn": ["om", "dat", "weekend"],
    "super": ["dank", "fijn", "goed"],
    "top": ["dank", "ik", "we"],
    "hoe": ["gaat", "werkt", "is", "laat"],
    "wat": ["denk", "is", "een", "voor"],
    "waar": ["is", "kun", "staat", "ben"],
    "wanneer": ["kan", "is", "we", "je"],
    "waarom": ["is", "werkt", "niet"],
    "wie": ["is", "kan", "heeft"],
    "even": ["kijken", "testen", "checken", "wachten", "bellen"],
    "nog": ["even", "een", "niet", "steeds", "wel"],
    "niet": ["meer", "goed", "echt", "helemaal", "nodig"],
    "wel": ["goed", "even", "een", "wat", "fijn"],
    "ook": ["even", "een", "nog", "wel", "niet"],
    "al": ["vast", "een", "klaar", "bezig"],
    "nu": ["even", "niet", "wel", "al", "ook"],
    "dan": ["kunnen", "gaan", "is", "ik", "maar"],
    "toch": ["even", "wel", "niet", "nog"],
    "maar": ["het", "ik", "dat", "ook", "niet"],
    "want": ["het", "ik", "dat", "dan"],
    "dus": ["ik", "we", "het", "dat"],
    "omdat": ["het", "ik", "dat", "we"],
    "als": ["je", "het", "we", "dat"],
    "of": ["het", "je", "we", "dat"],
    "en": ["dan", "ik", "het", "de", "ook"],
    "graag": ["even", "gedaan", "zien", "horen"],
    "alvast": ["bedankt", "een", "even"],
    "misschien": ["kunnen", "is", "wel", "even"],
    "eigenlijk": ["wel", "niet", "een"],
    "gewoon": ["even", "een", "het", "doen"],
    "helemaal": ["goed", "prima", "klaar", "niet"],
    "zeker": ["weten", "wel", "een"],
    "klopt": ["helemaal", "dat", "ja"],
    "ja": ["hoor", "prima", "goed", "dat"],
    "nee": ["hoor", "dat", "niet", "ik"],
    "sorry": ["voor", "ik", "dat"],
    "geen": ["probleem", "idee", "dank", "punt"],
    "laat": ["maar", "me", "even", "het"],
    "stuur": ["maar", "even", "me", "het"],
    "kijk": ["even", "maar", "eens", "ik"],
    "kijken": ["of", "naar", "hoe", "wat"],
    "testen": ["op", "of", "in", "met"],
    "werken": ["met", "aan", "op", "in"],
    "werkt": ["nu", "weer", "goed", "niet"],
    "weten": ["of", "wat", "hoe", "wanneer"],
    "zien": ["of", "wat", "hoe", "we"],
    "doen": ["we", "het", "dat", "ik"],
    "maken": ["we", "van", "voor", "met"],
    "komen": ["we", "er", "naar", "ook"],
    "komt": ["goed", "er", "nu", "ook"],
    "met": ["de", "het", "een", "je"],
    "voor": ["de", "het", "nu", "je"],
    "naar": ["de", "het", "mijn", "je"],
    "van": ["de", "het", "een", "mijn"],
    "op": ["de", "het", "mijn", "een"],
    "in": ["de", "het", "een", "ieder"],
    "aan": ["de", "het", "te", "een"],
    "bij": ["de", "het", "mij", "ons"],
    "uit": ["de", "het", "een"],
    "over": ["de", "het", "een", "morgen"],
    "door": ["de", "het", "een"],
    "onder": ["de", "het", "andere"],
    "tussen": ["de", "het", "ons"],
    "zonder": ["de", "het", "problemen"],
    "tot": ["zo", "straks", "morgen", "later"],
    "om": ["te", "het", "de", "een"],
    "te": ["kijken", "zien", "doen", "testen", "maken"],
    "ziet": ["er", "het", "goed"],
    "klinkt": ["goed", "prima", "als"],
    "heel": ["erg", "goed", "fijn", "mooi"],
    "erg": ["goed", "fijn", "handig", "bedankt"],
    "veel": ["succes", "plezier", "beter", "meer"],
    "beetje": ["meer", "beter", "lastig"],
    "paar": ["dingen", "minuten", "keer"],
    "straks": ["even", "nog", "wel"],
    "morgen": ["ochtend", "middag", "even", "weer"],
    "vandaag": ["nog", "even", "niet", "wel"],
  ]

  // MARK: - Frequency-Ranked Core Vocabularies (EN + NL + Shared Dev/Chat)

  private static let sharedDevWords: [String] = [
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
  ]

  private static let sharedDevDisplayMap: [String: String] = Dictionary(
    uniqueKeysWithValues: sharedDevWords.map { ($0.lowercased(), $0) }
  )

  private static let sharedDevVocabSet: Set<String> = Set(sharedDevWords.map { $0.lowercased() })

  // ~750 highest-frequency conversational & work English words, strictly ordered by frequency.
  private static let coreWordsEn: [String] = [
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
    "made", "done", "gone", "been", "being", "having", "doing", "saying", "getting",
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
    "feel", "feels", "sound", "sounds", "work", "works", "play", "run", "move", "live",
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
    "change", "changes", "update", "updates", "version", "release", "note", "notes", "plan",
    "task", "tasks", "step", "steps", "item", "items", "list", "option", "options", "choice",
    "value", "values", "type", "types", "state", "status", "result", "results", "output",
    "input", "data", "info", "detail", "details", "context", "history", "memory", "speed",
    "latency", "battery", "network", "server", "client", "device", "machine", "computer",
    "laptop", "desktop", "mobile", "browser", "window", "account", "user", "users", "team",
    "group", "member", "person", "people", "friend", "family", "home", "office", "meeting",
    "call", "chat", "message", "messages", "email", "mail", "reply", "comment", "comments",
    "question", "questions", "answer", "answers", "idea", "ideas", "point", "reason",
    "problem", "problems", "solution", "way", "ways", "place", "thing", "things", "stuff",
    "part", "side", "end", "start", "top", "bottom", "left", "right", "center", "middle",
    "front", "case", "example", "sample", "order", "level", "number", "count", "size",
    "width", "height", "space", "color", "theme", "dark", "light", "style", "layout",
    "design", "flow", "experience", "quality", "performance", "security", "privacy", "access",
    "permission", "key", "keys", "password", "code", "project", "projects", "work", "job",
    "help", "care", "luck", "fun", "cool", "awesome", "perfect", "amazing", "wonderful",
    "sorry", "welcome", "hello", "hey", "hi", "bye", "cheers", "regards", "best", "happy",
    "glad", "excited", "tired", "hungry", "ready", "quick", "short", "extra", "special",
    "important", "main", "major", "minor", "local", "remote", "public", "private", "default",
    "custom", "manual", "automatic", "auto", "native", "shared", "common", "general",
    "specific", "exact", "real", "true", "false", "valid", "invalid", "correct", "wrong",
    "different", "similar", "possible", "impossible", "likely", "unlikely", "necessary",
    "needed", "useful", "helpful", "safe", "secure", "stable", "smooth", "fresh", "old",
    "recent", "previous", "current", "future", "whole", "entire", "total", "single", "double",
    "multiple", "several", "various", "certain", "particular", "separate", "individual",
    "something", "anything", "everything", "nothing", "someone", "anyone", "everyone",
    "nobody", "somewhere", "anywhere", "everywhere", "nowhere", "myself", "yourself",
    "himself", "herself", "itself", "ourselves", "themselves", "however", "whatever",
    "whenever", "wherever", "whoever", "whichever", "otherwise", "instead", "anyway",
    "besides", "meanwhile", "therefore", "furthermore", "additionally", "apparently",
    "obviously", "honestly", "seriously", "literally", "totally", "completely", "absolutely",
    "pretty", "quite", "rather", "fairly", "mostly", "partly", "barely", "hardly", "nearly",
    "roughly", "approximately", "around", "about", "across", "against", "along", "among",
    "behind", "beside", "beyond", "despite", "except", "inside", "outside", "toward",
    "towards", "upon", "via", "per", "plus", "minus", "versus", "worth",
  ]

  // ~650 highest-frequency conversational & work Dutch words, strictly ordered by frequency.
  private static let coreWordsNl: [String] = [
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
    "moment", "nu", "toen", "later", "vroeg", "laat", "snel", "langzaam", "kort", "lang",
    "groot", "klein", "nieuw", "nieuwe", "oud", "oude", "eerste", "tweede", "derde",
    "volgende", "vorige", "laatste", "andere", "zelfde", "eigen", "juiste", "goede", "beter",
    "beste", "slecht", "erg", "heel", "veel", "weinig", "genoeg", "extra", "bijna", "precies",
    "ongeveer", "direct", "meteen", "gelijk", "eerst", "daarna", "verder", "terug", "weer",
    "toch", "dus", "want", "omdat", "zodat", "terwijl", "zoals", "indien", "tenzij", "hoewel",
    "echter", "trouwens", "eigenlijk", "namelijk", "blijkbaar", "waarschijnlijk", "inderdaad",
    "natuurlijk", "uiteraard", "absoluut", "totaal", "volledig", "duidelijk", "makkelijk",
    "moeilijk", "lastig", "handig", "belangrijk", "nodig", "mogelijk", "klaar", "bezig",
    "vrij", "open", "dicht", "vol", "leeg", "vast", "los", "echt", "waar", "fout", "kapot",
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
    "gebleven", "laat", "laten", "liet", "gelaten", "vind", "vindt", "vinden", "vond",
    "gevonden", "krijg", "krijgt", "krijgen", "kreeg", "gekregen", "stuur", "stuurt",
    "sturen", "stuurde", "gestuurd", "bel", "belt", "bellen", "belde", "gebeld", "werk",
    "werkt", "werkte", "gewerkt", "kijk", "kijkt", "keek", "gekeken", "test", "testte",
    "getest", "vraag", "vraagt", "vragen", "vroeg", "gevraagd", "hoor", "hoort", "horen",
    "hoorde", "gehoord", "voel", "voelt", "voelen", "klinkt", "klinken", "lijkt", "lijken",
    "staat", "staan", "stond", "gestaan", "zit", "zitten", "zat", "gezeten", "ligt", "liggen",
    "lag", "gelegen", "loopt", "lopen", "liep", "gelopen", "valt", "vallen", "viel", "gevallen",
    "helpt", "helpen", "hielp", "geholpen", "probeer", "probeert", "proberen", "geprobeerd",
    "gebruik", "gebruikt", "gebruiken", "gebruikt", "kies", "kiest", "kiezen", "gekozen",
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
    "map", "link", "code", "fout", "fouten", "probleem", "problemen", "oplossing", "idee",
    "punt", "reden", "plan", "taak", "taken", "stap", "stappen", "optie", "opties", "keuze",
    "waarde", "type", "status", "resultaat", "invoer", "uitvoer", "data", "info", "details",
    "context", "geschiedenis", "geheugen", "snelheid", "batterij", "netwerk", "server",
    "apparaat", "computer", "laptop", "toetsenbord", "instellingen", "versie", "update",
    "wijziging", "wijzigingen", "project", "werk", "kantoor", "thuis", "huis", "afspraak",
    "gesprek", "bericht", "berichten", "mail", "antwoord", "vraag", "vragen", "opmerking",
    "mensen", "persoon", "vriend", "familie", "team", "groep", "collega", "klant", "gebruiker",
    "ding", "dingen", "zaak", "zaken", "plek", "kant", "einde", "begin", "boven", "onder",
    "links", "rechts", "midden", "vooraan", "achteraan", "geval", "voorbeeld", "volgorde",
    "niveau", "aantal", "nummer", "grootte", "ruimte", "kleur", "thema", "stijl", "ontwerp",
    "kwaliteit", "veiligheid", "toegang", "sleutel", "wachtwoord", "succes", "plezier",
    "geluk", "hulp", "zorgen", "rustig", "lekker", "heerlijk", "geweldig", "fantastisch",
    "perfect", "jammer", "helaas", "excuses", "welkom", "succes", "proost", "liefs",
    "iets", "niets", "niks", "iemand", "niemand", "ergens", "nergens", "overal", "zelf",
    "elkaar", "iedereen", "allemaal", "beide", "sommige", "enkele", "meerdere", "verschillende",
    "paar", "beetje", "stuk", "deel", "helft", "rest", "totaal", "hoogte", "buurt", "manier",
    "richting", "achter", "binnen", "buiten", "tussen", "zonder", "tegen", "tot", "sinds",
    "tijdens", "volgens", "behalve", "rond", "langs", "via", "per", "hier", "daar", "waar",
    "heen", "vandaan", "eruit", "erin", "erop", "eraan", "erbij", "ermee", "ervoor", "ervan",
    "daarom", "daarna", "daarbij", "daarmee", "daarvoor", "daarvan", "hiermee", "hiervoor",
    "hierbij", "waarop", "waarin", "waarbij", "waarmee", "waarvoor", "waarvan", "waardoor",
    "zodra", "voordat", "nadat", "totdat", "alsof", "zowel", "noch", "eens", "zelfs", "slechts",
    "pas", "net", "juist", "straks", "gauw", "zojuist", "binnenkort", "inmiddels", "intussen",
    "ondertussen", "tenslotte", "uiteindelijk", "overigens", "trouwens", "eigenlijk", "gewoon",
    "zo'n", "m'n", "z'n", "da's",
  ]

  private static let enRankMap: [String: Int] = {
    var map: [String: Int] = [:]
    map.reserveCapacity(coreWordsEn.count)
    for (idx, word) in coreWordsEn.enumerated() {
      let lower = word.lowercased()
      if map[lower] == nil { map[lower] = idx }
    }
    return map
  }()

  private static let nlRankMap: [String: Int] = {
    var map: [String: Int] = [:]
    map.reserveCapacity(coreWordsNl.count)
    for (idx, word) in coreWordsNl.enumerated() {
      let lower = word.lowercased()
      if map[lower] == nil { map[lower] = idx }
    }
    return map
  }()
}

@MainActor
protocol SpellingSource {
  func misspelledRange(in word: String, language: String) -> NSRange?
  func guesses(for range: NSRange, in word: String, language: String) -> [String]
}

/// Each spelling lookup is slow, so it runs at most once per word and only when a caller needs it.
@MainActor
final class SpellingAnalysis {
  let word: String
  let primary: LanguageSpelling
  let secondary: LanguageSpelling

  init(word: String, detectedLanguage: String, source: SpellingSource) {
    let isDutch = detectedLanguage == "nl"
    self.word = word
    primary = LanguageSpelling(word: word, language: isDutch ? "nl_NL" : "en_US", source: source)
    secondary = LanguageSpelling(word: word, language: isDutch ? "en_US" : "nl_NL", source: source)
  }

  var isMisspelledInBothLanguages: Bool { primary.isMisspelled && secondary.isMisspelled }

  func matches(word: String, detectedLanguage: String) -> Bool {
    self.word == word && primary.language == (detectedLanguage == "nl" ? "nl_NL" : "en_US")
  }

  func guesses(primaryLimit: Int, secondaryLimit: Int) -> [String] {
    let first = Array(primary.guesses.prefix(primaryLimit))
    return first + secondary.guesses.prefix(secondaryLimit).filter { !first.contains($0) }
  }
}

@MainActor
final class LanguageSpelling {
  let language: String
  private let word: String
  private let source: SpellingSource
  private lazy var misspelledRange = source.misspelledRange(in: word, language: language)
  private(set) lazy var guesses: [String] =
    misspelledRange.map { source.guesses(for: $0, in: word, language: language) } ?? []

  init(word: String, language: String, source: SpellingSource) {
    self.word = word
    self.language = language
    self.source = source
  }

  var isMisspelled: Bool { misspelledRange != nil }
}
