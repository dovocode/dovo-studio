import Lean

namespace Dovo.ScheduledDelivery

inductive Kind where
  | followUp | chain
  deriving DecidableEq, Lean.ToJson

inductive Outcome where
  | rejected | accepted | spendHeld
  deriving DecidableEq, Lean.ToJson

inductive Disposition where
  | pending | delivered | failed
  deriving DecidableEq, Lean.ToJson

structure Input where
  kind : Kind
  stopping : Bool
  outcome : Outcome
  deriving Lean.ToJson

structure State where
  disposition : Disposition
  queuePaused : Bool
  spendPause : Bool
  deriving DecidableEq, Lean.ToJson

def finish (input : Input) : State :=
  let spendPause := input.outcome == .spendHeld
  if input.stopping || spendPause then
    { disposition := .pending, queuePaused := false, spendPause }
  else if input.outcome == .accepted then
    { disposition := .delivered, queuePaused := false, spendPause := false }
  else
    { disposition := .failed, queuePaused := input.kind == .chain, spendPause := false }

theorem shutdownPreservesPendingDelivery (kind : Kind) (outcome : Outcome) :
    finish { kind, stopping := true, outcome } =
      { disposition := .pending, queuePaused := false, spendPause := outcome == .spendHeld } := rfl

theorem spendPausePreservesChain (stopping : Bool) :
    finish { kind := .chain, stopping, outcome := .spendHeld } =
      { disposition := .pending, queuePaused := false, spendPause := true } := by
  cases stopping <;> rfl

theorem acceptedSubmissionIsNotFailed (kind : Kind) (stopping : Bool) :
    (finish { kind, stopping, outcome := .accepted }).disposition ≠ .failed := by
  cases kind <;> cases stopping <;> decide

theorem onlyFailedChainPausesQueue (input : Input) :
    (finish input).queuePaused = true ↔
      input.kind = .chain ∧ (finish input).disposition = .failed := by
  rcases input with ⟨kind, stopping, outcome⟩
  cases kind <;> cases stopping <;> cases outcome <;> decide

def scenario (input : Input) : Lean.Json :=
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("final", Lean.toJson (finish input))
  ]

def renderCases : String :=
  let inputs : List Input := [
    { kind := .followUp, stopping := false, outcome := .rejected },
    { kind := .followUp, stopping := true, outcome := .rejected },
    { kind := .followUp, stopping := false, outcome := .accepted },
    { kind := .chain, stopping := false, outcome := .rejected },
    { kind := .chain, stopping := true, outcome := .rejected },
    { kind := .chain, stopping := false, outcome := .accepted },
    { kind := .chain, stopping := false, outcome := .spendHeld },
    { kind := .chain, stopping := true, outcome := .spendHeld }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.ScheduledDelivery

def main : IO Unit := IO.println Dovo.ScheduledDelivery.renderCases
