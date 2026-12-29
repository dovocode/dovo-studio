import Lean.Data.Json

namespace SovereignAppRollback
open Lean

def descending (x y : Nat) := decide (x ≥ y)

def down (active target : Nat) (migrations : List Nat) :=
  (migrations.filter fun v => target < v && v ≤ active).mergeSort descending

structure Release where
  version : Nat
  smokeTestPassed : Bool
  deriving DecidableEq

def plan (active : Nat) (previous : Option Nat) (history : List Release) (migrations : List Nat) :
    Option (Nat × List Nat) := do
  let target ← previous
  guard (target < active && history.contains ⟨target, true⟩)
  return (target, down active target migrations)

theorem earlier_verified (active previous history migrations target steps)
    (h : plan active previous history migrations = some (target, steps)) :
    target < active ∧ Release.mk target true ∈ history ∧ steps = down active target migrations := by
  cases previous with
  | none => contradiction
  | some v =>
    by_cases valid : v < active ∧ Release.mk v true ∈ history
    · simp [plan, guard, valid] at h
      obtain ⟨rfl, rfl⟩ := h
      exact ⟨valid.1, valid.2, rfl⟩
    · simp [plan, guard, valid] at h
      contradiction

theorem exactly_in_range (active target migrations v) :
    v ∈ down active target migrations ↔ v ∈ migrations ∧ target < v ∧ v ≤ active := by
  simp [down]

theorem unverified_rejected (active target history migrations)
    (h : Release.mk target true ∉ history) :
    plan active (some target) history migrations = none := by
  simp [plan, guard, h]

theorem strictly_descending (active target migrations) (unique : migrations.Nodup) :
    (down active target migrations).Pairwise (· > ·) := by
  have ordered := List.sorted_mergeSort (le := descending)
    (by simp [descending]; omega) (by simp [descending]; omega)
    (migrations.filter fun v => target < v && v ≤ active)
  have different : (down active target migrations).Nodup :=
    (List.mergeSort_perm _ _).nodup_iff.mpr (unique.filter _)
  exact (ordered.and different).imp fun h => by simp [descending] at h; omega

def trace : IO Unit := do
  -- Include an unverified release (version 4) to test rejecting smokeTestPassed = false.
  let history : List Release := [⟨1, true⟩, ⟨3, true⟩, ⟨4, false⟩, ⟨5, true⟩]
  let releasesJson := history.map fun r =>
    Json.mkObj [("version", toJson r.version), ("smokeTestPassed", toJson r.smokeTestPassed)]
  for previous in [none, some 1, some 2, some 3, some 4, some 5, some 6] do
    for migrations in [[], [3, 6, 1, 4, 2, 5], [5, 2]] do
      let result := plan 5 previous history migrations
      IO.println (Json.mkObj [("active", toJson 5), ("previous", toJson previous),
        ("releases", toJson releasesJson), ("migrations", toJson migrations),
        ("target", toJson (result.map Prod.fst)), ("steps", toJson (result.map Prod.snd))]).compress

end SovereignAppRollback

def main : IO Unit := SovereignAppRollback.trace
