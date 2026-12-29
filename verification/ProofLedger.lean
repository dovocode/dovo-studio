import Lean.Data.Json

namespace ProofLedger
open Lean

-- `rank` models the (command, verifiedAt) key and `tieRank` models the outputSha256 tie-breaker
-- when two checks share an identical command and timestamp.
structure Check where
  rank : Nat
  tieRank : Nat
  output : String
  deriving DecidableEq

def before (a b : Check) := decide (a.rank < b.rank ∨ (a.rank = b.rank ∧ a.tieRank ≤ b.tieRank))
def canonical (commit tree : String) (checks : List Check) :=
  (commit, tree, checks.mergeSort before)

theorem canonical_permutation (commit tree) (xs ys : List Check) (perm : xs.Perm ys)
    (consistent : ∀ a ∈ xs, ∀ b ∈ xs, a.rank = b.rank → a.tieRank = b.tieRank → a = b) :
    canonical commit tree xs = canonical commit tree ys := by
  have sorted := List.sorted_mergeSort (le := before)
    (by simp [before]; omega) (by simp [before]; omega)
  have px := List.mergeSort_perm xs before
  have py := List.mergeSort_perm ys before
  have same := List.Perm.eq_of_sorted (le := fun a b => before a b = true) (fun a b ha hb ab ba =>
    consistent a (px.subset ha) b (perm.symm.subset (py.subset hb))
      (by simp [before] at ab ba; omega)
      (by simp [before] at ab ba; omega)) (sorted xs) (sorted ys)
      (px.trans (perm.trans py.symm))
  simp [canonical, same]

def matchesRevision (commit tree expectedCommit expectedTree : String) (checks : List Check) :=
  canonical commit tree checks == canonical expectedCommit expectedTree checks

theorem reject_mismatch (c t ec et checks) (h : c ≠ ec ∨ t ≠ et) :
    matchesRevision c t ec et checks = false := by
  rcases h with h | h <;> simp [matchesRevision, canonical, h]

def trace : IO Unit := do
  -- Checks a and b share identical (command, verifiedAt) rank = 0 and must tie-break by output hash.
  let a := Check.mk 0 0 "a"
  let b := Check.mk 0 1 "b"
  let c := Check.mk 1 0 "c"
  for checks in [[a,b,c], [a,c,b], [b,a,c], [b,c,a], [c,a,b], [c,b,a]] do
    for (commit, tree) in [("a", "b"), ("c", "b"), ("a", "d"), ("c", "d")] do
      let sorted := (canonical commit tree checks).2.2
      IO.println (Json.mkObj [("checks", toJson (checks.map Check.output)),
        ("ordered", toJson (sorted.map Check.output)), ("commit", toJson commit),
        ("tree", toJson tree), ("matches", toJson (matchesRevision commit tree "a" "b" checks))]).compress

end ProofLedger

def main : IO Unit := ProofLedger.trace
