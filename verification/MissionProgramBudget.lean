import Lean.Data.Json

namespace MissionProgramBudget
open Lean

inductive Status where
  | active | paused | killed
  deriving DecidableEq

structure Budget where
  spendCap : Nat
  retryCap : Nat
  spent : Nat
  retries : Nat

inductive Decision where
  | blocked | pairedDeviceApproval | halt | allow
  deriving DecidableEq

-- Spend is in cents. A gated action has no autonomous transition.
def gate (status : Status) (paused gated : Bool) (b : Budget) (cost : Nat) (retry : Bool) :=
  if status != .active || paused then Decision.blocked
  else if gated then .pairedDeviceApproval
  else if b.spent + cost > b.spendCap || (retry && b.retries + 1 > b.retryCap) then .halt
  else .allow

theorem paused_or_killed (s paused gated b cost retry) (h : s ≠ .active ∨ paused = true) :
    gate s paused gated b cost retry = .blocked := by
  rcases h with h | h <;> simp [gate, h]

theorem constitutional_gate (b cost retry) :
    gate .active false true b cost retry = .pairedDeviceApproval := rfl

theorem allowed_within_budget (s paused gated b cost retry)
    (valid : b.retries ≤ b.retryCap)
    (h : gate s paused gated b cost retry = .allow) :
    b.spent + cost ≤ b.spendCap ∧ b.retries + (if retry then 1 else 0) ≤ b.retryCap := by
  unfold gate at h
  split at h <;> try contradiction
  split at h <;> try contradiction
  split at h
  · contradiction
  · rename_i within
    cases retry <;> simp at within ⊢ <;> omega

def decisionName : Decision → String
  | .blocked => "blocked_paused"
  | .pairedDeviceApproval => "require_human_approval"
  | .halt => "halt_budget"
  | .allow => "allow"

def trace : IO Unit := do
  for (status, paused) in [(Status.active, false), (.paused, false), (.killed, false),
      (.active, true)] do
    let name := match status with
      | .active => "active"
      | .paused => "paused"
      | .killed => "killed"
    for action in ["autonomous_step", "merge", "deploy", "billing", "secret_change", "external_send"] do
      for (cost, retries, retry) in [(25, 1, true), (26, 1, false), (0, 2, true), (0, 2, false)] do
        let b : Budget := ⟨100, 2, 75, retries⟩
        let result := gate status paused (action != "autonomous_step") b cost retry
        IO.println (Json.mkObj [("status", toJson name), ("paused", toJson paused),
          ("action", toJson action), ("cost", toJson cost), ("retries", toJson retries),
          ("retry", toJson retry), ("decision", toJson (decisionName result))]).compress

end MissionProgramBudget

def main : IO Unit := MissionProgramBudget.trace
