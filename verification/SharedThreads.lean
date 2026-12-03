import Lean

namespace Dovo.SharedThreads

inductive Writer where
  | stopped
  | active (gen : Nat)
  deriving DecidableEq, Lean.ToJson

def commitEnable (closed deleted epochMatches : Bool) (current : Writer) (nextGen : Nat) : Writer :=
  if closed || deleted || !epochMatches then current
  else .active nextGen

def canWriteHash (activeController aborted : Bool) : Bool :=
  activeController && !aborted

theorem stoppedEpochBlocksLateEnable (nextGen : Nat) :
    commitEnable false false false .stopped nextGen = .stopped := rfl

theorem deletedTaskBlocksLateEnable (epochMatches : Bool) (nextGen : Nat) :
    commitEnable false true epochMatches .stopped nextGen = .stopped := rfl

theorem disposedRuntimeBlocksLateEnable (deleted epochMatches : Bool) (current : Writer) (nextGen : Nat) :
    commitEnable true deleted epochMatches current nextGen = current := rfl

theorem supersededGenerationNeverOverwritesNewer (newer older : Nat) :
    commitEnable false false false (.active newer) older = .active newer := rfl

theorem abortedTickCannotWriteHash (activeController : Bool) :
    canWriteHash activeController true = false := by
  cases activeController <;> rfl

structure Input where
  closed : Bool
  deleted : Bool
  epochMatches : Bool
  activeController : Bool
  aborted : Bool
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let writer := commitEnable input.closed input.deleted input.epochMatches .stopped 2
  let writesHash := canWriteHash input.activeController input.aborted
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("writer", Lean.toJson writer),
    ("writesHash", Lean.toJson writesHash)
  ]

def renderCases : String :=
  let bools := [false, true]
  let inputs := bools.flatMap fun closed =>
    bools.flatMap fun deleted =>
      bools.flatMap fun epochMatches =>
        bools.map fun aborted => {
          closed := closed
          deleted := deleted
          epochMatches := epochMatches
          activeController := true
          aborted := aborted
        }
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.SharedThreads

def main : IO Unit := IO.println Dovo.SharedThreads.renderCases
