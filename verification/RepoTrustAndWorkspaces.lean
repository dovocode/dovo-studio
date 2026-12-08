/-
Formal model of Declarative `dovo.yaml` Script-Hash Trust Gate,
`sharedDirectories` Path Safety, and Multi-Repo Aligned Worktree Rollback.
Mirrors `validateSharedDirectoryPath`, `evaluateRepoScriptTrust`, and
`planAlignedWorktreeRollback` in `packages/protocol/src/scm/repo-config.ts`.
-/

namespace RepoTrustAndWorkspaces

inductive TrustDecision where
  | noScripts
  | trusted
  | needsReview
  deriving DecidableEq, Repr

def scriptTrustDecision (hasScripts : Bool) (savedHash currentHash : Nat) (hasSaved : Bool) :
    TrustDecision :=
  if !hasScripts then .noScripts
  else if hasSaved && savedHash == currentHash then .trusted
  else .needsReview

inductive DirKind where
  | safeRelativeCache
  | absolutePath
  | parentTraversal
  | gitInternal
  | emptyPath
  deriving DecidableEq, Repr

def sharedDirValid : DirKind → Bool
  | .safeRelativeCache => true
  | _ => false

structure RollbackPlan where
  committedCount : Nat
  rollbackCount : Nat
  deriving DecidableEq, Repr

def alignedCreationOutcome (createdCount : Nat) (failed : Bool) : RollbackPlan :=
  if failed then { committedCount := 0, rollbackCount := createdCount }
  else { committedCount := createdCount, rollbackCount := 0 }

theorem edited_script_invalidates_trust (h1 h2 : Nat) (hne : h1 ≠ h2) :
    scriptTrustDecision true h1 h2 true = .needsReview := by
  simp [scriptTrustDecision, hne]

theorem untrusted_repo_never_runs_scripts (h : Nat) :
    scriptTrustDecision true 0 h false = .needsReview := by
  simp [scriptTrustDecision]

theorem unsafe_shared_dir_rejected (d : DirKind) (h : d ≠ .safeRelativeCache) :
    sharedDirValid d = false := by
  cases d <;> simp [sharedDirValid] at *

theorem failed_aligned_creation_commits_zero_and_rolls_back_all (n : Nat) :
    alignedCreationOutcome n true = { committedCount := 0, rollbackCount := n } := by
  simp [alignedCreationOutcome]

private def trustStr : TrustDecision → String
  | .noScripts => "no-scripts"
  | .trusted => "trusted"
  | .needsReview => "needs-review"

private def dirStr : DirKind → String
  | .safeRelativeCache => "safeRelativeCache"
  | .absolutePath => "absolutePath"
  | .parentTraversal => "parentTraversal"
  | .gitInternal => "gitInternal"
  | .emptyPath => "emptyPath"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  for hasScripts in [false, true] do
    for hasSaved in [false, true] do
      for matchHash in [false, true] do
        let cur := if matchHash then 42 else 99
        IO.println ("{\"case\":\"trust\",\"hasScripts\":" ++ boolStr hasScripts ++
          ",\"hasSaved\":" ++ boolStr hasSaved ++
          ",\"matchHash\":" ++ boolStr matchHash ++
          ",\"expected\":\"" ++ trustStr (scriptTrustDecision hasScripts 42 cur hasSaved) ++ "\"}")
  for d in [
    DirKind.safeRelativeCache, .absolutePath, .parentTraversal, .gitInternal, .emptyPath
  ] do
    IO.println ("{\"case\":\"dir\",\"kind\":\"" ++ dirStr d ++
      "\",\"expectedValid\":" ++ boolStr (sharedDirValid d) ++ "}")
  for n in [0, 1, 3] do
    for failed in [false, true] do
      let p := alignedCreationOutcome n failed
      IO.println ("{\"case\":\"rollback\",\"created\":" ++ toString n ++
        ",\"failed\":" ++ boolStr failed ++
        ",\"expectedCommitted\":" ++ toString p.committedCount ++
        ",\"expectedRollback\":" ++ toString p.rollbackCount ++ "}")

end RepoTrustAndWorkspaces

def main : IO Unit := RepoTrustAndWorkspaces.main
