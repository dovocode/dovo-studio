import Lean

namespace Dovo.MobileThread

structure Draft where
  text : String
  editedAfterStage : Bool
  accepted : Bool

def confirmFork (draft : Draft) (submitted : String) : Draft :=
  { draft with
    accepted := true
    text := if !draft.accepted && !draft.editedAfterStage && draft.text == submitted
            then "" else draft.text }

theorem confirmationPreservesAnEditedDraft {draft : Draft} (edited : draft.editedAfterStage = true)
    (submitted : String) : (confirmFork draft submitted).text = draft.text := by
  simp [confirmFork, edited]

theorem matchingUneditedDraftClears (submitted : String) :
    (confirmFork ⟨submitted, false, false⟩ submitted).text = "" := by
  simp [confirmFork]

theorem acceptingAgainKeepsNewInput (draft : Draft) (submitted : String) :
    confirmFork (confirmFork draft submitted) submitted = confirmFork draft submitted := by
  simp [confirmFork]

structure HistoryScope where
  computer : Nat
  thread : Nat
  revision : Nat
  deriving DecidableEq

def canPublishHistory (requested current : HistoryScope) : Bool :=
  decide (requested = current)

theorem staleScopeCannotPublish {requested current : HistoryScope} (stale : requested ≠ current) :
    canPublishHistory requested current = false := by
  simp [canPublishHistory, stale]

inductive FirstSendRoute where
  | atomicThreadStart
  | legacyCreateThenSend
  | existingThread
  | leakedToOuterRuntime
  deriving DecidableEq

def temporaryFirstSendRoute (scopedProvider committed threadStartSupported hosted : Bool) :
    FirstSendRoute :=
  if !scopedProvider then .leakedToOuterRuntime
  else if committed || hosted then .existingThread
  else if threadStartSupported then .atomicThreadStart
  else .legacyCreateThenSend

theorem scopedTemporaryFirstSendNeverLeaks (committed threadStartSupported hosted : Bool) :
    temporaryFirstSendRoute true committed threadStartSupported hosted ≠ .leakedToOuterRuntime := by
  cases committed <;> cases threadStartSupported <;> cases hosted <;> decide

theorem unhostedAtomicTemporaryFirstSendUsesAtomicStart :
    temporaryFirstSendRoute true false true false = .atomicThreadStart := rfl

theorem unhostedLegacyTemporaryFirstSendCreatesBeforeSend :
    temporaryFirstSendRoute true false false false = .legacyCreateThenSend := rfl

def routeName : FirstSendRoute → String
  | .atomicThreadStart => "atomic-thread-start"
  | .legacyCreateThenSend => "legacy-create-then-send"
  | .existingThread => "existing-thread"
  | .leakedToOuterRuntime => "leaked-to-outer-runtime"

def scenario
    (edited accepted sameText sameScope scopedProvider committed threadStartSupported hosted : Bool) :
    Lean.Json :=
  let draft : Draft := ⟨"hello", edited, accepted⟩
  let submitted := if sameText then "hello" else "other"
  let nextDraft := confirmFork draft submitted
  let req : HistoryScope := ⟨1, 1, 1⟩
  let cur : HistoryScope := if sameScope then ⟨1, 1, 1⟩ else ⟨1, 1, 2⟩
  Lean.Json.mkObj [
    ("input", Lean.Json.mkObj [
      ("edited", Lean.toJson edited),
      ("accepted", Lean.toJson accepted),
      ("sameText", Lean.toJson sameText),
      ("sameScope", Lean.toJson sameScope),
      ("scopedProvider", Lean.toJson scopedProvider),
      ("committed", Lean.toJson committed),
      ("threadStartSupported", Lean.toJson threadStartSupported),
      ("hosted", Lean.toJson hosted)
    ]),
    ("forkClearsDraft", Lean.toJson (decide (nextDraft.text = ""))),
    ("canPublishHistory", Lean.toJson (canPublishHistory req cur)),
    ("firstSendRoute", Lean.toJson (routeName (temporaryFirstSendRoute scopedProvider committed threadStartSupported hosted)))
  ]

def renderCases : String :=
  let cases : List (Bool × Bool × Bool × Bool × Bool × Bool × Bool × Bool) := [
    (false, false, true, true, true, false, true, false),
    (true, false, true, false, true, false, false, false),
    (false, true, true, true, true, true, true, false),
    (false, false, false, false, true, false, true, true),
    (false, false, true, true, false, false, true, false)
  ]
  String.intercalate "\n" (cases.map fun (e, a, st, ss, sp, cm, ts, h) => (scenario e a st ss sp cm ts h).compress)

end Dovo.MobileThread

def main : IO Unit := IO.println Dovo.MobileThread.renderCases
