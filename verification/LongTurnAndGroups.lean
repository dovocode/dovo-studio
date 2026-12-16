import Lean

namespace Dovo.LongTurnAndGroups

inductive WindowMode where
  | full
  | headTail
  deriving DecidableEq

structure WindowResult where
  mode : WindowMode
  visibleHead : Nat
  hiddenCount : Nat
  visibleTail : Nat
  deriving DecidableEq

def computeWindow (itemCount : Nat) (expanded : Bool) (threshold head tail : Nat) : WindowResult :=
  if expanded || itemCount <= threshold || head + tail >= itemCount then
    { mode := .full, visibleHead := itemCount, hiddenCount := 0, visibleTail := 0 }
  else
    { mode := .headTail, visibleHead := head, hiddenCount := itemCount - (head + tail), visibleTail := tail }

theorem headTailPreservesTotalCount (itemCount : Nat) (expanded : Bool) (threshold head tail : Nat) :
    let r := computeWindow itemCount expanded threshold head tail
    r.visibleHead + r.hiddenCount + r.visibleTail = itemCount := by
  unfold computeWindow
  split
  · simp
  · rename_i h
    simp only [Bool.or_eq_true, decide_eq_true_eq, not_or] at h
    dsimp
    omega

theorem expandAlwaysRestoresFullView (itemCount threshold head tail : Nat) :
    let r := computeWindow itemCount true threshold head tail
    r.mode = .full ∧ r.hiddenCount = 0 := by
  simp [computeWindow]

inductive Urgency where
  | idle
  | unread
  | running
  | failed
  | needsInput
  deriving DecidableEq

def urgencyRank : Urgency → Nat
  | .idle => 0
  | .unread => 1
  | .running => 2
  | .failed => 3
  | .needsInput => 4

def combineUrgency (a b : Urgency) : Urgency :=
  if urgencyRank b > urgencyRank a then b else a

theorem needsInputAbsorbsLeft (b : Urgency) :
    combineUrgency .needsInput b = .needsInput := by
  cases b <;> rfl

theorem needsInputAbsorbsRight (a : Urgency) :
    combineUrgency a .needsInput = .needsInput := by
  cases a <;> rfl

theorem urgencyIdempotent (a : Urgency) :
    combineUrgency a a = a := by
  cases a <;> rfl

theorem urgencyMonotonicRank (a b : Urgency) :
    urgencyRank (combineUrgency a b) ≥ urgencyRank a ∧
    urgencyRank (combineUrgency a b) ≥ urgencyRank b := by
  cases a <;> cases b <;> decide

def modeName : WindowMode → String
  | .full => "full"
  | .headTail => "head-tail"

def urgencyName : Urgency → String
  | .idle => "idle"
  | .unread => "unread"
  | .running => "running"
  | .failed => "failed"
  | .needsInput => "needs-input"

structure Case where
  itemCount : Nat
  expanded : Bool
  threshold : Nat
  head : Nat
  tail : Nat
  a : Urgency
  b : Urgency

private def bStr (b : Bool) : String := if b then "true" else "false"

def renderCase (c : Case) : String :=
  let w := computeWindow c.itemCount c.expanded c.threshold c.head c.tail
  let inp :=
    "{\"itemCount\":" ++ toString c.itemCount ++
    ",\"expanded\":" ++ bStr c.expanded ++
    ",\"threshold\":" ++ toString c.threshold ++
    ",\"head\":" ++ toString c.head ++
    ",\"tail\":" ++ toString c.tail ++
    ",\"statuses\":[\"" ++ urgencyName c.a ++ "\",\"" ++ urgencyName c.b ++ "\"]}"
  "{\"input\":" ++ inp ++
  ",\"mode\":\"" ++ modeName w.mode ++ "\"" ++
  ",\"hiddenCount\":" ++ toString w.hiddenCount ++
  ",\"urgency\":\"" ++ urgencyName (combineUrgency c.a c.b) ++ "\"}"

def renderCases : String :=
  let cases : List Case := [
    { itemCount := 50, expanded := false, threshold := 40, head := 2, tail := 6, a := .idle, b := .running },
    { itemCount := 50, expanded := true, threshold := 40, head := 2, tail := 6, a := .running, b := .needsInput },
    { itemCount := 40, expanded := false, threshold := 40, head := 2, tail := 6, a := .unread, b := .failed },
    { itemCount := 10, expanded := false, threshold := 40, head := 2, tail := 6, a := .idle, b := .idle },
    { itemCount := 100, expanded := false, threshold := 40, head := 2, tail := 6, a := .failed, b := .needsInput }
  ]
  String.intercalate "\n" (cases.map renderCase)

end Dovo.LongTurnAndGroups

def main : IO Unit := IO.println Dovo.LongTurnAndGroups.renderCases
