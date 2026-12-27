package expo.modules.dovokeyboard

/** Suggestions from the system spell checker, with the generation of the request they answer. */
internal class SpellAnswer(val generation: Int, val words: List<String>)

/** Drops answers to earlier requests. They can arrive after the user typed another letter. */
internal fun spellSuggestionsFor(generation: Int, answers: List<SpellAnswer>): List<String> =
  answers.filter { it.generation == generation }.flatMap { it.words }.filter { it.isNotBlank() }.distinct()
