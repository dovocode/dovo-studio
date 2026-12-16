/-
Formal model of Dovo Bot wake-up eligibility, revision-guarded dispatch commits,
deferrals, signal-gated no-change skips, and failure backoff.
Mirrors `isBotWakeupDue`, `applyBotWakeupDispatchOutcome`, and `commitBotWakeupDispatch`
in `packages/protocol/src/tasks/bot-wakeups.ts`.
-/

namespace BotWakeups

inductive Kind where
  | once
  | recurring
  deriving DecidableEq, Repr

inductive Outcome where
  | ok
  | okScheduleError
  | skippedNoChange
  | deferred
  | fail
  deriving DecidableEq, Repr

structure WakeupState where
  kind : Kind
  enabled : Bool
  revision : Nat
  wakeAt : Nat
  snoozedUntil : Option Nat
  failures : Nat
  retryAfter : Option Nat
  deriving DecidableEq, Repr

def maxFailures : Nat := 5

def isBlockedUntil (opt : Option Nat) (now : Nat) : Bool :=
  match opt with
  | some target => Nat.blt now target
  | none => false

def isDue (s : WakeupState) (now : Nat) : Bool :=
  s.enabled &&
  !isBlockedUntil s.snoozedUntil now &&
  !Nat.blt now s.wakeAt &&
  !isBlockedUntil s.retryAfter now

def backoffDelay (failures : Nat) : Nat :=
  match failures with
  | 0 => 30000
  | 1 => 30000
  | 2 => 120000
  | 3 => 300000
  | 4 => 900000
  | _ => 1800000

def applyOutcome (s : WakeupState) (o : Outcome) (now : Nat) (nextWakeAt : Nat) : WakeupState :=
  match o with
  | .deferred =>
    -- Deferrals (quiet hours, busy bot, spend pause) preserve enabled, failures, and retryAfter.
    s
  | .skippedNoChange =>
    match s.kind with
    | .recurring =>
      { s with enabled := true, wakeAt := nextWakeAt, failures := 0, retryAfter := none }
    | .once =>
      { s with enabled := false, failures := 0, retryAfter := none }
  | .fail =>
    let nextFailures := s.failures + 1
    if nextFailures >= maxFailures then
      { s with enabled := false, failures := nextFailures, retryAfter := none }
    else
      { s with
        enabled := true
        failures := nextFailures
        retryAfter := some (now + backoffDelay nextFailures) }
  | .ok =>
    match s.kind with
    | .recurring =>
      { s with
        enabled := true
        wakeAt := nextWakeAt
        snoozedUntil := none
        failures := 0
        retryAfter := none }
    | .once =>
      { s with
        enabled := false
        snoozedUntil := none
        failures := 0
        retryAfter := none }
  | .okScheduleError =>
    { s with enabled := false, snoozedUntil := none, failures := 0, retryAfter := none }

def commitDispatch
    (current : WakeupState)
    (claimedRevision : Nat)
    (o : Outcome)
    (now : Nat)
    (nextWakeAt : Nat) : WakeupState :=
  if !current.enabled then current
  else if current.revision != claimedRevision then current
  else applyOutcome current o now nextWakeAt

def reenable (s : WakeupState) : WakeupState :=
  { s with
    enabled := true
    revision := s.revision + 1
    snoozedUntil := none
    failures := 0
    retryAfter := none }

theorem auto_disable_at_max_failures
    (s : WakeupState) (now nextWakeAt : Nat) (h : s.failures + 1 >= maxFailures) :
    (applyOutcome s .fail now nextWakeAt).enabled = false ∧
      (applyOutcome s .fail now nextWakeAt).retryAfter = none := by
  simp [applyOutcome, h]

theorem backoff_set_before_max_failures
    (s : WakeupState) (now nextWakeAt : Nat) (h : ¬ s.failures + 1 >= maxFailures) :
    (applyOutcome s .fail now nextWakeAt).enabled = true ∧
      (applyOutcome s .fail now nextWakeAt).retryAfter =
        some (now + backoffDelay (s.failures + 1)) := by
  simp [applyOutcome, h]

theorem success_resets_failures (s : WakeupState) (now nextWakeAt : Nat) :
    (applyOutcome s .ok now nextWakeAt).failures = 0 ∧
      (applyOutcome s .ok now nextWakeAt).retryAfter = none := by
  cases hk : s.kind <;> simp [applyOutcome, hk]

theorem once_disables_on_success (s : WakeupState) (now nextWakeAt : Nat) (h : s.kind = .once) :
    (applyOutcome s .ok now nextWakeAt).enabled = false := by
  simp [applyOutcome, h]

theorem recurring_success_advances
    (s : WakeupState) (now nextWakeAt : Nat) (h : s.kind = .recurring) (hlt : now < nextWakeAt) :
    (applyOutcome s .ok now nextWakeAt).enabled = true ∧
      now < (applyOutcome s .ok now nextWakeAt).wakeAt := by
  simp [applyOutcome, h, hlt]

theorem schedule_error_disables (s : WakeupState) (now nextWakeAt : Nat) :
    (applyOutcome s .okScheduleError now nextWakeAt).enabled = false ∧
      (applyOutcome s .okScheduleError now nextWakeAt).failures = 0 ∧
      (applyOutcome s .okScheduleError now nextWakeAt).retryAfter = none := by
  simp [applyOutcome]

theorem deferral_preserves_state (s : WakeupState) (now nextWakeAt : Nat) :
    applyOutcome s .deferred now nextWakeAt = s := by
  rfl

theorem skipped_no_change_keeps_recurring_enabled_and_zero_failures
    (s : WakeupState) (now nextWakeAt : Nat) (h : s.kind = .recurring) :
    (applyOutcome s .skippedNoChange now nextWakeAt).enabled = true ∧
      (applyOutcome s .skippedNoChange now nextWakeAt).failures = 0 ∧
      (applyOutcome s .skippedNoChange now nextWakeAt).retryAfter = none := by
  simp [applyOutcome, h]

theorem stale_outcome_is_identity
    (current : WakeupState) (claimedRevision : Nat) (o : Outcome) (now nextWakeAt : Nat)
    (hDiff : current.revision ≠ claimedRevision) :
    commitDispatch current claimedRevision o now nextWakeAt = current := by
  unfold commitDispatch
  cases hEn : current.enabled
  · rfl
  · have hNe : (current.revision != claimedRevision) = true := by
      simp [bne_iff_ne, hDiff]
    simp [hNe]

theorem disabled_commit_is_identity
    (current : WakeupState) (claimedRevision : Nat) (o : Outcome) (now nextWakeAt : Nat)
    (hDis : current.enabled = false) :
    commitDispatch current claimedRevision o now nextWakeAt = current := by
  simp [commitDispatch, hDis]

theorem no_dispatch_during_snooze
    (s : WakeupState) (now u : Nat) (hSnooze : s.snoozedUntil = some u) (hFuture : now < u) :
    isDue s now = false := by
  have hBlt : Nat.blt now u = true := Nat.blt_eq.mpr hFuture
  simp [isDue, isBlockedUntil, hSnooze, hBlt]

theorem no_retry_before_deadline
    (s : WakeupState) (now r : Nat) (hRetry : s.retryAfter = some r) (hFuture : now < r) :
    isDue s now = false := by
  have hBlt : Nat.blt now r = true := Nat.blt_eq.mpr hFuture
  simp [isDue, isBlockedUntil, hRetry, hBlt]

theorem reenable_clears_failure_state (s : WakeupState) :
    (reenable s).enabled = true ∧
      (reenable s).failures = 0 ∧
      (reenable s).retryAfter = none ∧
      (reenable s).snoozedUntil = none ∧
      (reenable s).revision = s.revision + 1 := by
  simp [reenable]

private def kindStr : Kind → String
  | .once => "once"
  | .recurring => "recurring"

private def outcomeStr : Outcome → String
  | .ok => "ok"
  | .okScheduleError => "okScheduleError"
  | .skippedNoChange => "skippedNoChange"
  | .deferred => "deferred"
  | .fail => "fail"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

private def optNatStr : Option Nat → String
  | none => "null"
  | some n => toString n

private def formatCommitCase (s : WakeupState) (claimedRev : Nat) (o : Outcome) (now nextWake : Nat) : String :=
  let next := commitDispatch s claimedRev o now nextWake
  "{\"case\":\"commit\",\"kind\":\"" ++ kindStr s.kind ++
  "\",\"enabled\":" ++ boolStr s.enabled ++
  ",\"revision\":" ++ toString s.revision ++
  ",\"claimedRevision\":" ++ toString claimedRev ++
  ",\"failures\":" ++ toString s.failures ++
  ",\"hasRetryAfter\":" ++ boolStr s.retryAfter.isSome ++
  ",\"outcome\":\"" ++ outcomeStr o ++
  "\",\"now\":" ++ toString now ++
  ",\"nextWakeAt\":" ++ toString nextWake ++
  ",\"expectedEnabled\":" ++ boolStr next.enabled ++
  ",\"expectedFailures\":" ++ toString next.failures ++
  ",\"expectedHasRetryAfter\":" ++ boolStr next.retryAfter.isSome ++
  ",\"expectedRetryAfter\":" ++ optNatStr next.retryAfter ++ "}"

private def formatDueCase (s : WakeupState) (now : Nat) : String :=
  "{\"case\":\"due\",\"enabled\":" ++ boolStr s.enabled ++
  ",\"wakeAt\":" ++ toString s.wakeAt ++
  ",\"snoozedUntil\":" ++ optNatStr s.snoozedUntil ++
  ",\"retryAfter\":" ++ optNatStr s.retryAfter ++
  ",\"now\":" ++ toString now ++
  ",\"expectedDue\":" ++ boolStr (isDue s now) ++ "}"

def main : IO Unit := do
  let now : Nat := 1000000
  let nextWake : Nat := 4600000
  let kinds : List Kind := [.once, .recurring]
  let failuresList : List Nat := [0, 1, 2, 3, 4]
  let outcomes : List Outcome := [.ok, .okScheduleError, .skippedNoChange, .deferred, .fail]
  for k in kinds do
    for f in failuresList do
      for o in outcomes do
        let s : WakeupState := {
          kind := k
          enabled := true
          revision := 2
          wakeAt := now - 60000
          snoozedUntil := none
          failures := f
          retryAfter := if f > 0 then some (now - 1000) else none
        }
        IO.println (formatCommitCase s 2 o now nextWake)
  -- Stale revision & disabled wakeup commit guards
  for o in outcomes do
    let edited : WakeupState := {
      kind := .recurring
      enabled := true
      revision := 3
      wakeAt := now - 60000
      snoozedUntil := none
      failures := 1
      retryAfter := some (now + 30000)
    }
    IO.println (formatCommitCase edited 2 o now nextWake)
    let paused : WakeupState := { edited with enabled := false, revision := 2 }
    IO.println (formatCommitCase paused 2 o now nextWake)
  -- Due-time / snooze / retry deadline cases
  let dueStates : List WakeupState := [
    { kind := .recurring, enabled := true, revision := 1, wakeAt := now, snoozedUntil := none, failures := 0, retryAfter := none },
    { kind := .recurring, enabled := true, revision := 1, wakeAt := now + 1, snoozedUntil := none, failures := 0, retryAfter := none },
    { kind := .recurring, enabled := false, revision := 1, wakeAt := now - 10, snoozedUntil := none, failures := 0, retryAfter := none },
    { kind := .recurring, enabled := true, revision := 1, wakeAt := now - 10, snoozedUntil := some (now + 1), failures := 0, retryAfter := none },
    { kind := .recurring, enabled := true, revision := 1, wakeAt := now - 10, snoozedUntil := some now, failures := 0, retryAfter := none },
    { kind := .recurring, enabled := true, revision := 1, wakeAt := now - 10, snoozedUntil := none, failures := 1, retryAfter := some (now + 1) },
    { kind := .recurring, enabled := true, revision := 1, wakeAt := now - 10, snoozedUntil := none, failures := 1, retryAfter := some now }
  ]
  for s in dueStates do
    IO.println (formatDueCase s now)

end BotWakeups

def main : IO Unit := BotWakeups.main
