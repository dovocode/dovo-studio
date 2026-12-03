import Lean

namespace Dovo.SourceReadings

def sharedAllowed (c1Auth c2Joined c2Auth : Bool) : Bool :=
  c1Auth || (c2Joined && c2Auth)

def cacheAccepts (capturedEpoch currentEpoch : Nat) (autoLoad : Bool) : Bool :=
  decide (capturedEpoch = currentEpoch) && autoLoad

theorem authorizedJoinerKeepsSharedReadAlive :
    sharedAllowed false true true = true := rfl

theorem noAuthorizedCallerStopsSharedRead (c2Joined : Bool) :
    sharedAllowed false c2Joined false = false := by
  cases c2Joined <;> rfl

theorem staleEpochNeverPopulatesCache {captured current : Nat} (stale : captured ≠ current)
    (autoLoad : Bool) :
    cacheAccepts captured current autoLoad = false := by
  simp [cacheAccepts, stale]

theorem matchingEpochAndAutoLoadPopulatesCache (epoch : Nat) :
    cacheAccepts epoch epoch true = true := by
  simp [cacheAccepts]

structure Input where
  c1Auth : Bool
  c2Joined : Bool
  c2Auth : Bool
  capturedEpoch : Nat
  currentEpoch : Nat
  autoLoad : Bool
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("sharedAllowed", Lean.toJson (sharedAllowed input.c1Auth input.c2Joined input.c2Auth)),
    ("cacheAccepts", Lean.toJson (cacheAccepts input.capturedEpoch input.currentEpoch input.autoLoad))
  ]

def renderCases : String :=
  let inputs : List Input := [
    { c1Auth := true, c2Joined := false, c2Auth := false, capturedEpoch := 1, currentEpoch := 1, autoLoad := true },
    { c1Auth := false, c2Joined := true, c2Auth := true, capturedEpoch := 1, currentEpoch := 1, autoLoad := true },
    { c1Auth := false, c2Joined := true, c2Auth := false, capturedEpoch := 1, currentEpoch := 1, autoLoad := true },
    { c1Auth := true, c2Joined := true, c2Auth := true, capturedEpoch := 1, currentEpoch := 2, autoLoad := true },
    { c1Auth := true, c2Joined := false, c2Auth := false, capturedEpoch := 2, currentEpoch := 2, autoLoad := false }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.SourceReadings

def main : IO Unit := IO.println Dovo.SourceReadings.renderCases
