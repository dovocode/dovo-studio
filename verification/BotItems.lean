/-
Formal model of Dovo Bot Work Items: optimistic concurrency, auto-wait protection,
and same-host reassignment wake-ups.
Mirrors `applyBotItemUpdate`, `applyBotItemAutoWait`, and `applyBotItemReassign`
in `packages/protocol/src/tasks/bot-items.ts`.
-/

namespace BotItems

inductive Status where
  | needsYou
  | inProgress
  | waiting
  | planned
  | done
  | canceled
  deriving DecidableEq, Repr

def isTerminal : Status → Bool
  | .done => true
  | .canceled => true
  | _ => false

structure Item where
  botId : Nat
  status : Status
  waitAutoManaged : Bool
  revision : Nat
  deriving DecidableEq, Repr

inductive UpdateResult where
  | ok (item : Item)
  | staleRevision
  deriving DecidableEq, Repr

def applyUpdate (item : Item) (expectedRev : Nat) (nextStatus : Status) (nextRev : Nat) :
    UpdateResult :=
  if expectedRev != item.revision then .staleRevision
  else .ok { item with status := nextStatus, revision := nextRev }

inductive AutoWaitTransition where
  | none
  | autoWait
  | autoResume
  deriving DecidableEq, Repr

structure AutoWaitOutcome where
  item : Item
  transition : AutoWaitTransition
  deriving DecidableEq, Repr

def applyAutoWait (item : Item) (allWorkersWaiting : Bool) (nextRev : Nat) : AutoWaitOutcome :=
  if item.status == .needsYou || item.status == .planned || isTerminal item.status then
    { item := item, transition := .none }
  else if item.status == .waiting && !item.waitAutoManaged then
    { item := item, transition := .none }
  else if allWorkersWaiting then
    if item.status == .waiting && item.waitAutoManaged then
      { item := item, transition := .none }
    else
      {
        item := { item with status := .waiting, waitAutoManaged := true, revision := nextRev }
        transition := .autoWait
      }
  else if item.status == .waiting && item.waitAutoManaged then
    {
      item := { item with status := .inProgress, waitAutoManaged := false, revision := nextRev }
      transition := .autoResume
    }
  else
    { item := item, transition := .none }

inductive Target where
  | owner
  | bot (botId : Nat)
  deriving DecidableEq, Repr

inductive ReassignResult where
  | ok (item : Item) (wakeups : Nat)
  | staleRevision
  | terminalStatus
  deriving DecidableEq, Repr

def applyReassign (item : Item) (target : Target) (expectedRev nextRev : Nat) : ReassignResult :=
  if expectedRev != item.revision then .staleRevision
  else if isTerminal item.status then .terminalStatus
  else match target with
    | .owner => .ok { item with revision := nextRev } 0
    | .bot targetId =>
      let w := if targetId != item.botId then 1 else 0
      .ok { item with botId := targetId, revision := nextRev } w

theorem stale_revision_rejected (item : Item) (exp : Nat) (st : Status) (nr : Nat)
    (h : exp ≠ item.revision) :
    applyUpdate item exp st nr = .staleRevision := by
  simp [applyUpdate, h]

theorem auto_wait_never_overwrites_needs_you (item : Item) (w : Bool) (nr : Nat)
    (h : item.status = .needsYou) :
    (applyAutoWait item w nr).transition = .none ∧ (applyAutoWait item w nr).item = item := by
  simp [applyAutoWait, h]

theorem auto_wait_never_overwrites_terminal (item : Item) (w : Bool) (nr : Nat)
    (h : isTerminal item.status = true) :
    (applyAutoWait item w nr).transition = .none ∧ (applyAutoWait item w nr).item = item := by
  simp [applyAutoWait, h]

theorem auto_wait_never_overwrites_manual_wait (item : Item) (w : Bool) (nr : Nat)
    (hs : item.status = .waiting) (hm : item.waitAutoManaged = false) :
    (applyAutoWait item w nr).transition = .none ∧ (applyAutoWait item w nr).item = item := by
  simp [applyAutoWait, isTerminal, hs, hm]

theorem reassign_to_owner_emits_zero_wakeups (item : Item) (nr : Nat)
    (ht : isTerminal item.status = false) :
    applyReassign item .owner item.revision nr = .ok { item with revision := nr } 0 := by
  simp [applyReassign, ht]

theorem reassign_to_other_bot_emits_one_wakeup (item : Item) (other nr : Nat)
    (ht : isTerminal item.status = false) (hd : other ≠ item.botId) :
    applyReassign item (.bot other) item.revision nr =
      .ok { item with botId := other, revision := nr } 1 := by
  simp [applyReassign, ht, hd]

theorem reassign_terminal_rejected (item : Item) (t : Target) (nr : Nat)
    (ht : isTerminal item.status = true) :
    applyReassign item t item.revision nr = .terminalStatus := by
  simp [applyReassign, ht]

private def statusStr : Status → String
  | .needsYou => "needs-you"
  | .inProgress => "in-progress"
  | .waiting => "waiting"
  | .planned => "planned"
  | .done => "done"
  | .canceled => "canceled"

private def transStr : AutoWaitTransition → String
  | .none => "none"
  | .autoWait => "auto-wait"
  | .autoResume => "auto-resume"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  let statuses : List Status := [.needsYou, .inProgress, .waiting, .planned, .done, .canceled]
  for st in statuses do
    for autoM in [false, true] do
      for allWait in [false, true] do
        let item : Item := { botId := 1, status := st, waitAutoManaged := autoM, revision := 10 }
        let out := applyAutoWait item allWait 11
        IO.println ("{\"case\":\"autoWait\",\"status\":\"" ++ statusStr st ++
          "\",\"autoManaged\":" ++ boolStr autoM ++
          ",\"allWorkersWaiting\":" ++ boolStr allWait ++
          ",\"expectedTransition\":\"" ++ transStr out.transition ++
          "\",\"expectedStatus\":\"" ++ statusStr out.item.status ++ "\"}")

  for st in statuses do
    let item : Item := { botId := 1, status := st, waitAutoManaged := false, revision := 10 }
    for targetSpec in [("owner", Target.owner), ("sameBot", Target.bot 1), ("otherBot", Target.bot 2)] do
      for revMatch in [true, false] do
        let exp := if revMatch then 10 else 9
        let res := applyReassign item targetSpec.2 exp 11
        let (okStr, wakeups, reason) := match res with
          | .ok _ w => ("true", toString w, "")
          | .staleRevision => ("false", "0", "stale-revision")
          | .terminalStatus => ("false", "0", "terminal-status")
        IO.println ("{\"case\":\"reassign\",\"status\":\"" ++ statusStr st ++
          "\",\"target\":\"" ++ targetSpec.1 ++
          "\",\"revMatch\":" ++ boolStr revMatch ++
          ",\"expectedOk\":" ++ okStr ++
          ",\"expectedWakeups\":" ++ wakeups ++
          ",\"expectedReason\":\"" ++ reason ++ "\"}")

end BotItems

def main : IO Unit := BotItems.main
