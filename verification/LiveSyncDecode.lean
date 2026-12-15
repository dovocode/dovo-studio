import Lean

namespace Dovo.LiveSyncDecode

inductive DecodeKind where
  | ok
  | schemaError
  | filterThrow
  deriving DecidableEq

inductive TypedDecode where
  | success
  | validationError
  deriving DecidableEq

def classifyDecode : DecodeKind → TypedDecode
  | .ok => .success
  | .schemaError => .validationError
  | .filterThrow => .validationError

def surfacesBaselineError (online : Bool) (decode : DecodeKind) : Bool :=
  !online && decide (classifyDecode decode = .validationError)

inductive EntryState where
  | connecting
  | live
  | errored
  deriving DecidableEq

def nextEntryState (current : EntryState) (online : Bool) (decode : DecodeKind) : EntryState :=
  match classifyDecode decode with
  | .success => .live
  | .validationError =>
      if surfacesBaselineError online decode then .errored else current

theorem filterThrowBecomesValidationError :
    classifyDecode .filterThrow = .validationError := rfl

theorem baselineFailureNeverStaysConnecting (decode : DecodeKind) (failed : decode ≠ .ok) :
    nextEntryState .connecting false decode = .errored := by
  cases decode with
  | ok => contradiction
  | schemaError => rfl
  | filterThrow => rfl

theorem onlineDeltaFailurePreservesRecoveryWithoutSpuriousBaselineError (decode : DecodeKind)
    (failed : decode ≠ .ok) :
    surfacesBaselineError true decode = false := by
  cases decode with
  | ok => contradiction
  | schemaError => rfl
  | filterThrow => rfl

theorem validBaselineRecoversFromError (online : Bool) :
    nextEntryState .errored online .ok = .live := rfl

def decodeKindName : DecodeKind → String
  | .ok => "ok"
  | .schemaError => "schemaError"
  | .filterThrow => "filterThrow"

def entryStateName : EntryState → String
  | .connecting => "connecting"
  | .live => "live"
  | .errored => "errored"

def scenario (current : EntryState) (online : Bool) (decode : DecodeKind) : Lean.Json :=
  Lean.Json.mkObj [
    ("input", Lean.Json.mkObj [
      ("current", Lean.toJson (entryStateName current)),
      ("online", Lean.toJson online),
      ("decode", Lean.toJson (decodeKindName decode))
    ]),
    ("validationError", Lean.toJson (decide (classifyDecode decode = .validationError))),
    ("surfacesBaselineError", Lean.toJson (surfacesBaselineError online decode)),
    ("nextState", Lean.toJson (entryStateName (nextEntryState current online decode)))
  ]

def renderCases : String :=
  let cases : List (EntryState × Bool × DecodeKind) := [
    (.connecting, false, .ok),
    (.connecting, false, .schemaError),
    (.connecting, false, .filterThrow),
    (.live, true, .schemaError),
    (.live, true, .filterThrow),
    (.errored, false, .ok),
    (.errored, false, .filterThrow)
  ]
  String.intercalate "\n" (cases.map fun (c, o, d) => (scenario c o d).compress)

end Dovo.LiveSyncDecode

def main : IO Unit := IO.println Dovo.LiveSyncDecode.renderCases
