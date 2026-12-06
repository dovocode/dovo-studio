/-
Formal model of Dovo Bot wake-up dispatch outcomes and failure backoff.
Mirrors `applyBotWakeupDispatchOutcome` and `isBotWakeupDue` in
`packages/protocol/src/tasks/bot-wakeups.ts`.
-/

namespace BotWakeups

inductive Kind where
  | once
  | recurring
  deriving DecidableEq, Repr

inductive Outcome where
  | ok
  | okScheduleError
  | fail
  deriving DecidableEq, Repr

structure WakeupState where
  kind : Kind
  enabled : Bool
  failures : Nat
  hasRetryAfter : Bool
  deriving DecidableEq, Repr

def maxFailures : Nat := 5

def applyOutcome (s : WakeupState) (o : Outcome) : WakeupState :=
  match o with
  | .fail =>
    let nextFailures := s.failures + 1
    if nextFailures >= maxFailures then
      { s with enabled := false, failures := nextFailures, hasRetryAfter := false }
    else
      { s with enabled := true, failures := nextFailures, hasRetryAfter := true }
  | .ok =>
    match s.kind with
    | .recurring => { s with enabled := true, failures := 0, hasRetryAfter := false }
    | .once => { s with enabled := false, failures := 0, hasRetryAfter := false }
  | .okScheduleError =>
    match s.kind with
    | .recurring => { s with enabled := false, failures := 0, hasRetryAfter := false }
    | .once => { s with enabled := false, failures := 0, hasRetryAfter := false }

def reenable (s : WakeupState) : WakeupState :=
  { s with enabled := true, failures := 0, hasRetryAfter := false }

theorem auto_disable_at_max_failures (s : WakeupState) (h : s.failures + 1 >= maxFailures) :
    (applyOutcome s .fail).enabled = false ∧ (applyOutcome s .fail).hasRetryAfter = false := by
  simp [applyOutcome, h]

theorem backoff_set_before_max_failures (s : WakeupState) (h : ¬ s.failures + 1 >= maxFailures) :
    (applyOutcome s .fail).enabled = true ∧ (applyOutcome s .fail).hasRetryAfter = true := by
  simp [applyOutcome, h]

theorem success_resets_failures (s : WakeupState) :
    (applyOutcome s .ok).failures = 0 ∧ (applyOutcome s .ok).hasRetryAfter = false := by
  cases hk : s.kind <;> simp [applyOutcome, hk]

theorem once_disables_on_success (s : WakeupState) (h : s.kind = .once) :
    (applyOutcome s .ok).enabled = false := by
  simp [applyOutcome, h]

theorem reenable_clears_failure_state (s : WakeupState) :
    (reenable s).enabled = true ∧ (reenable s).failures = 0 ∧ (reenable s).hasRetryAfter = false := by
  simp [reenable]

private def kindStr : Kind → String
  | .once => "once"
  | .recurring => "recurring"

private def outcomeStr : Outcome → String
  | .ok => "ok"
  | .okScheduleError => "okScheduleError"
  | .fail => "fail"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

private def formatCase (s : WakeupState) (o : Outcome) : String :=
  let next := applyOutcome s o
  "{\"kind\":\"" ++ kindStr s.kind ++
  "\",\"enabled\":" ++ boolStr s.enabled ++
  ",\"failures\":" ++ toString s.failures ++
  ",\"hasRetryAfter\":" ++ boolStr s.hasRetryAfter ++
  ",\"outcome\":\"" ++ outcomeStr o ++
  "\",\"expectedEnabled\":" ++ boolStr next.enabled ++
  ",\"expectedFailures\":" ++ toString next.failures ++
  ",\"expectedHasRetryAfter\":" ++ boolStr next.hasRetryAfter ++ "}"

def main : IO Unit := do
  let kinds : List Kind := [.once, .recurring]
  let failuresList : List Nat := [0, 1, 2, 3, 4]
  let outcomes : List Outcome := [.ok, .okScheduleError, .fail]
  for k in kinds do
    for f in failuresList do
      for o in outcomes do
        let s : WakeupState := {
          kind := k
          enabled := true
          failures := f
          hasRetryAfter := f > 0
        }
        IO.println (formatCase s o)

end BotWakeups

def main : IO Unit := BotWakeups.main
