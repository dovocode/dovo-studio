import Lean.Data.Json

namespace CounterfactualSovereignty
open Lean

inductive BeliefEffect where
  | deny
  | ask
  deriving DecidableEq

inductive Decision where
  | deny
  | ask
  | undecided
  deriving DecidableEq

def decisionStr : Decision → String
  | .deny => "deny"
  | .ask => "ask"
  | .undecided => "undecided"

structure BeliefRule where
  active : Bool
  matchesTarget : Bool
  effect : BeliefEffect

def evaluateBeliefs (rules : List BeliefRule) : Decision :=
  if rules.any (fun r => r.active && r.matchesTarget && r.effect == .deny) then .deny
  else if rules.any (fun r => r.active && r.matchesTarget && r.effect == .ask) then .ask
  else .undecided

def darkStatus (total covered : Nat) : String :=
  let clamped := Nat.min total covered
  if total == 0 || clamped == 0 then "uncovered"
  else if clamped == total then "complete"
  else "partial"

theorem deny_overrides_ask (rules : List BeliefRule)
    (h : ∃ r ∈ rules, r.active = true ∧ r.matchesTarget = true ∧ r.effect = .deny) :
    evaluateBeliefs rules = .deny := by
  have hcond : rules.any (fun r => r.active && r.matchesTarget && r.effect == .deny) = true := by
    rw [List.any_eq_true]
    obtain ⟨r, hmem, hact, hmat, heff⟩ := h
    exact ⟨r, hmem, by simp [hact, hmat, heff]⟩
  simp [evaluateBeliefs, hcond]

theorem empty_branches_never_complete (covered : Nat) :
    darkStatus 0 covered = "uncovered" := by
  simp [darkStatus]

theorem uncovered_branch_never_complete (total covered : Nat) (h : covered < total) :
    darkStatus total covered ≠ "complete" := by
  have hmin : Nat.min total covered = covered := Nat.min_eq_right (Nat.le_of_lt h)
  have hne : covered ≠ total := Nat.ne_of_lt h
  have htot : total ≠ 0 := Nat.ne_of_gt (Nat.lt_of_le_of_lt (Nat.zero_le covered) h)
  simp [darkStatus, hmin, htot, hne]
  split <;> decide

def trace : IO Unit := do
  for denyActive in [false, true] do
    for denyMatches in [false, true] do
      for askActive in [false, true] do
        for askMatches in [false, true] do
          let rules := [
            BeliefRule.mk askActive askMatches .ask,
            BeliefRule.mk denyActive denyMatches .deny
          ]
          IO.println (Json.mkObj [
            ("kind", "belief"),
            ("denyActive", toJson denyActive),
            ("denyMatches", toJson denyMatches),
            ("askActive", toJson askActive),
            ("askMatches", toJson askMatches),
            ("decision", toJson (decisionStr (evaluateBeliefs rules)))
          ]).compress
  for (total, covered) in [(0, 0), (5, 0), (5, 3), (5, 5), (5, 7)] do
    IO.println (Json.mkObj [
      ("kind", "dark"),
      ("total", toJson total),
      ("covered", toJson covered),
      ("status", toJson (darkStatus total covered))
    ]).compress

end CounterfactualSovereignty

def main : IO Unit := CounterfactualSovereignty.trace
