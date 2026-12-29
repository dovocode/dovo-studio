import Lean.Data.Json

namespace ProofLedger
open Lean

-- Rank is the order of the normalized (command, verifiedAt) key.
-- A given key must identify the same check in both permutations.
structure Check where
  rank : Nat
  output : String
  deriving DecidableEq

def before (a b : Check) := decide (a.rank ≤ b.rank)
def canonical (commit tree : String) (checks : List Check) :=
  (commit, tree, checks.mergeSort before)

theorem canonical_permutation (commit tree) (xs ys : List Check) (perm : xs.Perm ys)
    (consistent : ∀ a ∈ xs, ∀ b ∈ xs, a.rank = b.rank → a = b) :
    canonical commit tree xs = canonical commit tree ys := by
  have sorted := List.sorted_mergeSort (le := before)
    (by simp [before]; omega) (by simp [before]; omega)
  have px := List.mergeSort_perm xs before
  have py := List.mergeSort_perm ys before
  have same := List.Perm.eq_of_sorted (le := fun a b => before a b = true) (fun a b ha hb ab ba =>
    consistent a (px.subset ha) b (perm.symm.subset (py.subset hb))
      (by simp [before] at ab ba; omega)) (sorted xs) (sorted ys)
      (px.trans (perm.trans py.symm))
  simp [canonical, same]

def matchesRevision (commit tree expectedCommit expectedTree : String) (checks : List Check) :=
  canonical commit tree checks == canonical expectedCommit expectedTree checks

theorem reject_mismatch (c t ec et checks) (h : c ≠ ec ∨ t ≠ et) :
    matchesRevision c t ec et checks = false := by
  rcases h with h | h <;> simp [matchesRevision, canonical, h]

def trace : IO Unit := do
  let a := Check.mk 0 "a"
  let b := Check.mk 1 "b"
  let c := Check.mk 2 "c"
  for checks in [[a,b,c], [a,c,b], [b,a,c], [b,c,a], [c,a,b], [c,b,a]] do
    for (commit, tree) in [("a", "b"), ("c", "b"), ("a", "d"), ("c", "d")] do
      let sorted := (canonical commit tree checks).2.2
      IO.println (Json.mkObj [("checks", toJson (checks.map Check.output)),
        ("ordered", toJson (sorted.map Check.output)), ("commit", toJson commit),
        ("tree", toJson tree), ("matches", toJson (matchesRevision commit tree "a" "b" checks))]).compress

end ProofLedger

def main : IO Unit := ProofLedger.trace
