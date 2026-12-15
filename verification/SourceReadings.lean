import Lean

namespace Dovo.SourceReadings

def sharedAllowed (c1Auth c2Joined c2Auth : Bool) : Bool :=
  c1Auth || (c2Joined && c2Auth)

def cacheAccepts (capturedEpoch currentEpoch : Nat) (autoLoad : Bool) : Bool :=
  decide (capturedEpoch = currentEpoch) && autoLoad

def canonicalIdentity (resolved guard : Option Nat) : Option Nat :=
  match resolved with
  | some value => some value
  | none => guard

def workTargetRestartRequired
    (sameScope sameConnected : Bool)
    (prevId nextId prevDest nextDest : Option Nat) : Bool :=
  let idChanged :=
    match prevId with
    | none => false
    | some _ => decide (prevId ≠ nextId)
  let destChanged :=
    match prevDest with
    | none => false
    | some _ => decide (prevDest ≠ nextDest)
  !sameScope || !sameConnected || idChanged || destChanged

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

theorem preAndPostDiscoveryShareCanonicalKey (guard : Nat) :
    canonicalIdentity none (some guard) = canonicalIdentity (some guard) (some guard) := rfl

theorem initialIdentityResolutionNeverRestarts (id dest : Nat) :
    workTargetRestartRequired true true none (some id) none (some dest) = false := rfl

theorem identicalTargetNeverRestarts (id dest : Option Nat) :
    workTargetRestartRequired true true id id dest dest = false := by
  cases id <;> cases dest <;> simp [workTargetRestartRequired]

theorem changedVerifiedIdentityRestarts {prev next : Nat} (diff : prev ≠ next)
    (dest : Option Nat) :
    workTargetRestartRequired true true (some prev) (some next) dest dest = true := by
  cases dest <;> simp [workTargetRestartRequired, diff]

structure Input where
  c1Auth : Bool
  c2Joined : Bool
  c2Auth : Bool
  capturedEpoch : Nat
  currentEpoch : Nat
  autoLoad : Bool
  sameScope : Bool
  sameConnected : Bool
  prevId : Option Nat
  nextId : Option Nat
  guardId : Option Nat
  prevDest : Option Nat
  nextDest : Option Nat
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let preKey := canonicalIdentity input.prevId input.guardId
  let postKey := canonicalIdentity input.nextId input.guardId
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("sharedAllowed", Lean.toJson (sharedAllowed input.c1Auth input.c2Joined input.c2Auth)),
    ("cacheAccepts", Lean.toJson (cacheAccepts input.capturedEpoch input.currentEpoch input.autoLoad)),
    ("canonicalKeyMatches", Lean.toJson (decide (preKey = postKey))),
    ("restartRequired", Lean.toJson (workTargetRestartRequired input.sameScope input.sameConnected input.prevId input.nextId input.prevDest input.nextDest))
  ]

def renderCases : String :=
  let inputs : List Input := [
    { c1Auth := true, c2Joined := false, c2Auth := false, capturedEpoch := 1, currentEpoch := 1, autoLoad := true,
      sameScope := true, sameConnected := true, prevId := none, nextId := some 1, guardId := some 1, prevDest := none, nextDest := some 10 },
    { c1Auth := false, c2Joined := true, c2Auth := true, capturedEpoch := 1, currentEpoch := 1, autoLoad := true,
      sameScope := true, sameConnected := true, prevId := some 1, nextId := some 1, guardId := some 1, prevDest := some 10, nextDest := some 10 },
    { c1Auth := false, c2Joined := true, c2Auth := false, capturedEpoch := 1, currentEpoch := 1, autoLoad := true,
      sameScope := true, sameConnected := true, prevId := some 1, nextId := some 2, guardId := some 1, prevDest := some 10, nextDest := some 10 },
    { c1Auth := true, c2Joined := true, c2Auth := true, capturedEpoch := 1, currentEpoch := 2, autoLoad := true,
      sameScope := false, sameConnected := true, prevId := some 1, nextId := some 1, guardId := some 1, prevDest := some 10, nextDest := some 10 },
    { c1Auth := true, c2Joined := false, c2Auth := false, capturedEpoch := 2, currentEpoch := 2, autoLoad := false,
      sameScope := true, sameConnected := false, prevId := some 1, nextId := some 1, guardId := some 1, prevDest := some 10, nextDest := some 10 },
    { c1Auth := true, c2Joined := true, c2Auth := true, capturedEpoch := 2, currentEpoch := 2, autoLoad := true,
      sameScope := true, sameConnected := true, prevId := some 1, nextId := some 1, guardId := some 1, prevDest := some 10, nextDest := some 20 }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.SourceReadings

def main : IO Unit := IO.println Dovo.SourceReadings.renderCases
