/-
  LauncherSafetyAndNavigation.lean
  Formal specification for:
  1. Verified paste delivery gating (`packages/protocol/src/launcher-safety.ts: evaluatePasteDelivery`)
  2. Quick Task conflicting draft prefill guard (`evaluateDraftPrefillConflict` / `resolveDraftPrefillConflict`)
  3. Launcher navigation stack round-trip & deterministic Escape priority
  4. Frozen Action Panel target immutability (`resolveFrozenActionTarget`)
-/

namespace Dovo.LauncherSafetyAndNavigation

-- ============================================================================
-- 1. Verified Paste Delivery Gating
-- ============================================================================

structure PasteInput where
  hasVerifiedDovo : Bool
  hasCapturedExternal : Bool
  externalVerified : Bool
  allowBestEffort : Bool
  deriving DecidableEq, Repr

inductive PasteDecision where
  | dovoWebContents
  | osPasteVerified
  | osPasteBestEffort
  | copyOnlyVerificationFailed
  | copyOnlyTargetMissing
  deriving DecidableEq, Repr

def evaluatePaste (i : PasteInput) : PasteDecision :=
  if i.hasVerifiedDovo then
    .dovoWebContents
  else if i.hasCapturedExternal then
    if i.externalVerified then .osPasteVerified else .copyOnlyVerificationFailed
  else if i.allowBestEffort then
    .osPasteBestEffort
  else
    .copyOnlyTargetMissing

/-- A captured external target that failed verification NEVER dispatches OS paste,
    even when best-effort fallback is enabled. -/
theorem unverified_external_never_pastes (i : PasteInput)
    (hNoDovo : i.hasVerifiedDovo = false)
    (hCaptured : i.hasCapturedExternal = true)
    (hUnverified : i.externalVerified = false) :
    evaluatePaste i = .copyOnlyVerificationFailed := by
  simp [evaluatePaste, hNoDovo, hCaptured, hUnverified]

/-- Verified Dovo windows always receive direct webContents paste. -/
theorem dovo_window_takes_precedence (i : PasteInput) (hDovo : i.hasVerifiedDovo = true) :
    evaluatePaste i = .dovoWebContents := by
  simp [evaluatePaste, hDovo]

/-- Without a captured target or best-effort opt-in, paste degrades safely to copy-only. -/
theorem missing_target_without_best_effort_copies_only (i : PasteInput)
    (hNoDovo : i.hasVerifiedDovo = false)
    (hNoExt : i.hasCapturedExternal = false)
    (hNoBest : i.allowBestEffort = false) :
    evaluatePaste i = .copyOnlyTargetMissing := by
  simp [evaluatePaste, hNoDovo, hNoExt, hNoBest]

-- ============================================================================
-- 2. Quick Task Draft Prefill Conflict Guard
-- ============================================================================

structure DraftState where
  hasText : Bool
  runtimeId : String
  delegate : Bool
  deriving DecidableEq, Repr

structure PrefillIncoming where
  hasPrompt : Bool
  runtimeId : String
  hasDelegate : Bool
  delegate : Bool
  deriving DecidableEq, Repr

inductive PrefillKind where
  | noop
  | applyDirect
  | conflict
  deriving DecidableEq, Repr

def evaluatePrefill (existing : DraftState) (incoming : PrefillIncoming) : PrefillKind :=
  if !incoming.hasPrompt then
    .noop
  else if !existing.hasText then
    .applyDirect
  else
    let runtimeDiffers :=
      incoming.runtimeId != "" && existing.runtimeId != "" && incoming.runtimeId != existing.runtimeId
    let delegateDiffers := incoming.hasDelegate && incoming.delegate != existing.delegate
    if runtimeDiffers || delegateDiffers then .conflict else .applyDirect

/-- An unfinished draft on runtime A never silently absorbs an incoming prefill for runtime B. -/
theorem conflicting_runtime_draft_triggers_conflict (e : DraftState) (inc : PrefillIncoming)
    (hPrompt : inc.hasPrompt = true)
    (hText : e.hasText = true)
    (hIncRt : inc.runtimeId ≠ "")
    (hExRt : e.runtimeId ≠ "")
    (hDiff : inc.runtimeId ≠ e.runtimeId) :
    evaluatePrefill e inc = .conflict := by
  have h1 : (inc.runtimeId == "") = false := by
    cases h : (inc.runtimeId == "") with
    | false => rfl
    | true => exact absurd (beq_iff_eq.mp h) hIncRt
  have h2 : (e.runtimeId == "") = false := by
    cases h : (e.runtimeId == "") with
    | false => rfl
    | true => exact absurd (beq_iff_eq.mp h) hExRt
  have h3 : (inc.runtimeId == e.runtimeId) = false := by
    cases h : (inc.runtimeId == e.runtimeId) with
    | false => rfl
    | true => exact absurd (beq_iff_eq.mp h) hDiff
  simp [evaluatePrefill, hPrompt, hText, bne, h1, h2, h3]

/-- An empty draft accepts any non-empty prefill directly without raising a conflict. -/
theorem empty_draft_never_conflicts (e : DraftState) (inc : PrefillIncoming)
    (hPrompt : inc.hasPrompt = true)
    (hEmpty : e.hasText = false) :
    evaluatePrefill e inc = .applyDirect := by
  simp [evaluatePrefill, hPrompt, hEmpty]

-- ============================================================================
-- 3. Navigation Stack Round-Trip & Deterministic Escape
-- ============================================================================

structure NavFrame where
  page : String
  query : String
  scope : String
  deriving DecidableEq, Repr

def pushFrame (stack : List NavFrame) (f : NavFrame) : List NavFrame :=
  f :: stack

def popFrame (stack : List NavFrame) : Option NavFrame × List NavFrame :=
  match stack with
  | [] => (none, [])
  | head :: tail => (some head, tail)

/-- Pushing and popping a navigation frame restores the exact saved frame and stack. -/
theorem push_then_pop_restores_exact_frame (stack : List NavFrame) (f : NavFrame) :
    popFrame (pushFrame stack f) = (some f, stack) := by
  rfl

structure EscapeInput where
  actionPanelOpen : Bool
  dictationActive : Bool
  inlineOverlayOpen : Bool
  stackNonEmpty : Bool
  atRootSearch : Bool
  deriving DecidableEq, Repr

inductive EscapeAction where
  | closeActionPanel
  | cancelDictation
  | closeInlineOverlay
  | popFrame
  | returnRoot
  | dismissPopup
  deriving DecidableEq, Repr

def resolveEscape (i : EscapeInput) : EscapeAction :=
  if i.actionPanelOpen then .closeActionPanel
  else if i.dictationActive then .cancelDictation
  else if i.inlineOverlayOpen then .closeInlineOverlay
  else if i.stackNonEmpty then .popFrame
  else if !i.atRootSearch then .returnRoot
  else .dismissPopup

/-- Escape always closes an open Action Panel before affecting dictation, navigation, or dismissal. -/
theorem escape_closes_action_panel_first (i : EscapeInput) (hOpen : i.actionPanelOpen = true) :
    resolveEscape i = .closeActionPanel := by
  simp [resolveEscape, hOpen]

-- ============================================================================
-- 4. Frozen Action Panel Target Immutability
-- ============================================================================

def resolveFrozen (frozenId : String) (rowIds : List String) : Option String :=
  if rowIds.contains frozenId then some frozenId else none

/-- When the frozen target disappears from live rows, resolution returns none instead of
    silently substituting another row (such as index 0). -/
theorem frozen_target_never_substitutes_other_row (frozenId : String) (rowIds : List String)
    (hAbsent : rowIds.contains frozenId = false) :
    resolveFrozen frozenId rowIds = none := by
  unfold resolveFrozen
  rw [hAbsent]
  rfl

-- ============================================================================
-- Version-Independent JSONL Fixture Emitter
-- ============================================================================

private def boolStr (b : Bool) : String := if b then "true" else "false"

private def pasteDecisionStr : PasteDecision → String
  | .dovoWebContents => "dovo-webcontents"
  | .osPasteVerified => "os-paste-verified"
  | .osPasteBestEffort => "os-paste-best-effort"
  | .copyOnlyVerificationFailed => "copy-only:target-verification-failed"
  | .copyOnlyTargetMissing => "copy-only:target-missing"

private def pasteCaseJson (i : PasteInput) : String :=
  "{\"kind\":\"paste\"" ++
  ",\"hasVerifiedDovo\":" ++ boolStr i.hasVerifiedDovo ++
  ",\"hasCapturedExternal\":" ++ boolStr i.hasCapturedExternal ++
  ",\"externalVerified\":" ++ boolStr i.externalVerified ++
  ",\"allowBestEffort\":" ++ boolStr i.allowBestEffort ++
  ",\"expected\":\"" ++ pasteDecisionStr (evaluatePaste i) ++ "\"}"

private def prefillKindStr : PrefillKind → String
  | .noop => "noop"
  | .applyDirect => "apply-direct"
  | .conflict => "conflict"

private def prefillCaseJson (e : DraftState) (inc : PrefillIncoming) : String :=
  "{\"kind\":\"prefill\"" ++
  ",\"existing\":{\"hasText\":" ++ boolStr e.hasText ++ ",\"runtimeId\":\"" ++ e.runtimeId ++
    "\",\"delegate\":" ++ boolStr e.delegate ++ "}" ++
  ",\"incoming\":{\"hasPrompt\":" ++ boolStr inc.hasPrompt ++ ",\"runtimeId\":\"" ++ inc.runtimeId ++
    "\",\"hasDelegate\":" ++ boolStr inc.hasDelegate ++ ",\"delegate\":" ++ boolStr inc.delegate ++ "}" ++
  ",\"expected\":\"" ++ prefillKindStr (evaluatePrefill e inc) ++ "\"}"

private def escapeActionStr : EscapeAction → String
  | .closeActionPanel => "close-action-panel"
  | .cancelDictation => "cancel-dictation"
  | .closeInlineOverlay => "close-inline-overlay"
  | .popFrame => "pop-frame"
  | .returnRoot => "return-root"
  | .dismissPopup => "dismiss-popup"

private def escapeCaseJson (i : EscapeInput) : String :=
  "{\"kind\":\"escape\"" ++
  ",\"actionPanelOpen\":" ++ boolStr i.actionPanelOpen ++
  ",\"dictationActive\":" ++ boolStr i.dictationActive ++
  ",\"inlineOverlayOpen\":" ++ boolStr i.inlineOverlayOpen ++
  ",\"stackNonEmpty\":" ++ boolStr i.stackNonEmpty ++
  ",\"atRootSearch\":" ++ boolStr i.atRootSearch ++
  ",\"expected\":\"" ++ escapeActionStr (resolveEscape i) ++ "\"}"

private def frozenCaseJson (frozenId : String) (rowIds : List String) : String :=
  let rows := rowIds.map (fun s => "\"" ++ s ++ "\"")
  let exp :=
    match resolveFrozen frozenId rowIds with
    | some id => "\"" ++ id ++ "\""
    | none => "null"
  "{\"kind\":\"frozen\",\"frozenId\":\"" ++ frozenId ++ "\",\"rowIds\":[" ++
  String.intercalate "," rows ++ "],\"expected\":" ++ exp ++ "}"

private def allCases : List String := [
  -- Paste gating cases
  pasteCaseJson { hasVerifiedDovo := true, hasCapturedExternal := true, externalVerified := false, allowBestEffort := false },
  pasteCaseJson { hasVerifiedDovo := false, hasCapturedExternal := true, externalVerified := true, allowBestEffort := false },
  pasteCaseJson { hasVerifiedDovo := false, hasCapturedExternal := true, externalVerified := false, allowBestEffort := true },
  pasteCaseJson { hasVerifiedDovo := false, hasCapturedExternal := false, externalVerified := false, allowBestEffort := true },
  pasteCaseJson { hasVerifiedDovo := false, hasCapturedExternal := false, externalVerified := false, allowBestEffort := false },
  -- Draft prefill conflict cases
  prefillCaseJson { hasText := false, runtimeId := "mac-1", delegate := false } { hasPrompt := true, runtimeId := "linux-1", hasDelegate := true, delegate := true },
  prefillCaseJson { hasText := true, runtimeId := "mac-1", delegate := false } { hasPrompt := true, runtimeId := "linux-1", hasDelegate := true, delegate := true },
  prefillCaseJson { hasText := true, runtimeId := "mac-1", delegate := false } { hasPrompt := true, runtimeId := "mac-1", hasDelegate := false, delegate := false },
  prefillCaseJson { hasText := true, runtimeId := "mac-1", delegate := false } { hasPrompt := false, runtimeId := "linux-1", hasDelegate := true, delegate := true },
  -- Escape priority cases
  escapeCaseJson { actionPanelOpen := true, dictationActive := true, inlineOverlayOpen := true, stackNonEmpty := true, atRootSearch := false },
  escapeCaseJson { actionPanelOpen := false, dictationActive := true, inlineOverlayOpen := true, stackNonEmpty := true, atRootSearch := false },
  escapeCaseJson { actionPanelOpen := false, dictationActive := false, inlineOverlayOpen := true, stackNonEmpty := true, atRootSearch := false },
  escapeCaseJson { actionPanelOpen := false, dictationActive := false, inlineOverlayOpen := false, stackNonEmpty := true, atRootSearch := false },
  escapeCaseJson { actionPanelOpen := false, dictationActive := false, inlineOverlayOpen := false, stackNonEmpty := false, atRootSearch := false },
  escapeCaseJson { actionPanelOpen := false, dictationActive := false, inlineOverlayOpen := false, stackNonEmpty := false, atRootSearch := true },
  -- Frozen action panel target cases
  frozenCaseJson "thread-2" ["thread-1", "thread-2", "thread-3"],
  frozenCaseJson "thread-2" ["thread-1", "thread-3"]
]

def main : IO Unit := do
  IO.println (String.intercalate "\n" allCases)

end Dovo.LauncherSafetyAndNavigation

def main : IO Unit := Dovo.LauncherSafetyAndNavigation.main
