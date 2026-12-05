import Lean

namespace Dovo.BotResources

inductive InheritedState where
  | absent | disabled | enabled
  deriving DecidableEq, Lean.ToJson

inductive OwnState where
  | none | disabled | enabled
  deriving DecidableEq, Lean.ToJson

def effectiveEnabled (inh : InheritedState) (own : OwnState) (off : Bool) : Bool :=
  match own with
  | .enabled => true
  | .disabled => false
  | .none =>
    match inh with
    | .enabled => !off
    | .disabled | .absent => false

def toggleResource (inh : InheritedState) (own : OwnState) (off : Bool) (target : Bool) :
    OwnState × Bool :=
  match own with
  | .enabled | .disabled => (if target then .enabled else .disabled, off)
  | .none =>
    match inh, target with
    | .disabled, true => (.enabled, false)
    | _, true => (.none, false)
    | _, false => (.none, true)

theorem toggleSetsTarget (inh : InheritedState) (own : OwnState) (off target : Bool)
    (present : inh ≠ .absent ∨ own ≠ .none) :
    let next := toggleResource inh own off target
    effectiveEnabled inh next.1 next.2 = target := by
  cases inh <;> cases own <;> cases off <;> cases target <;> simp [toggleResource, effectiveEnabled] at *

theorem toggleIdempotent (inh : InheritedState) (own : OwnState) (off target : Bool) :
    let first := toggleResource inh own off target
    let second := toggleResource inh first.1 first.2 target
    second = first := by
  cases inh <;> cases own <;> cases off <;> cases target <;> rfl

theorem toggleReversible (inh : InheritedState) (own : OwnState) (off target : Bool)
    (present : inh ≠ .absent ∨ own ≠ .none) :
    let first := toggleResource inh own off (!target)
    let second := toggleResource inh first.1 first.2 target
    effectiveEnabled inh second.1 second.2 = target := by
  cases inh <;> cases own <;> cases off <;> cases target <;> simp [toggleResource, effectiveEnabled] at *

theorem disableInheritedNeverCreatesOwn (inh : InheritedState) (off : Bool) :
    toggleResource inh .none off false = (.none, true) := by
  cases inh <;> cases off <;> rfl

theorem enableSharedDisabledCreatesOwn (off : Bool) :
    toggleResource .disabled .none off true = (.enabled, false) := by
  cases off <;> rfl

def nextDraftRevision (draftRev baseRev nextRev : Nat) (baselineUnchanged : Bool) : Nat :=
  if draftRev == baseRev && baselineUnchanged then nextRev else draftRev

theorem alignedDraftAdvances (baseRev nextRev : Nat) :
    nextDraftRevision baseRev baseRev nextRev true = nextRev := by
  simp [nextDraftRevision]

theorem staleDraftNeverAdvances (draftRev baseRev nextRev : Nat) (stale : draftRev ≠ baseRev)
    (baselineUnchanged : Bool) :
    nextDraftRevision draftRev baseRev nextRev baselineUnchanged = draftRev := by
  have h : (draftRev == baseRev) = false := beq_false_of_ne stale
  simp [nextDraftRevision, h]

theorem changedBaselineNeverAdvances (draftRev baseRev nextRev : Nat) :
    nextDraftRevision draftRev baseRev nextRev false = draftRev := by
  simp [nextDraftRevision]

def renderCases : String :=
  let resourceCases := [InheritedState.enabled, .disabled, .absent].flatMap fun inh =>
    [OwnState.none, .enabled, .disabled].flatMap fun own =>
      [false, true].flatMap fun off =>
        [false, true].filterMap fun target =>
          if inh == .absent && own == .none then
            none
          else
            let next := toggleResource inh own off target
            some (Lean.Json.mkObj [
              ("kind", Lean.toJson "toggle"),
              ("inherited", Lean.toJson inh),
              ("own", Lean.toJson own),
              ("disabledForBot", Lean.toJson off),
              ("target", Lean.toJson target),
              ("nextOwn", Lean.toJson next.1),
              ("nextDisabledForBot", Lean.toJson next.2),
              ("effectiveEnabled", Lean.toJson (effectiveEnabled inh next.1 next.2))
            ])
  let revisionCases := [1, 2].flatMap fun draftRev =>
    [1, 2].flatMap fun baseRev =>
      [false, true].map fun baselineUnchanged =>
        Lean.Json.mkObj [
          ("kind", Lean.toJson "draft-revision"),
          ("draftRev", Lean.toJson draftRev),
          ("baseRev", Lean.toJson baseRev),
          ("nextRev", Lean.toJson 3),
          ("baselineUnchanged", Lean.toJson baselineUnchanged),
          ("resultRev", Lean.toJson (nextDraftRevision draftRev baseRev 3 baselineUnchanged))
        ]
  String.intercalate "\n" ((resourceCases ++ revisionCases).map Lean.Json.compress) ++ "\n"

end Dovo.BotResources

def main : IO Unit := IO.print Dovo.BotResources.renderCases
