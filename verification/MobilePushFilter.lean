import Lean

namespace Dovo.MobilePushFilter

inductive Mode where
  | all
  | needsYou
  deriving DecidableEq

inductive AlertKind where
  | input
  | done
  | failed
  | checksPassed
  | checksFailed
  deriving DecidableEq

def shouldDeliver (mode : Mode) (kind : AlertKind) (capabilitySupported suppressedByActiveViewer : Bool) : Bool :=
  if suppressedByActiveViewer then false
  else
    let effectiveMode := if capabilitySupported then mode else .all
    match effectiveMode with
    | .all => true
    | .needsYou =>
      match kind with
      | .input | .failed | .checksFailed => true
      | .done | .checksPassed => false

theorem activeViewerAlwaysSuppresses (mode : Mode) (kind : AlertKind) (capabilitySupported : Bool) :
    shouldDeliver mode kind capabilitySupported true = false := by
  simp [shouldDeliver]

theorem olderRuntimeFallsBackToAll (mode : Mode) (kind : AlertKind) :
    shouldDeliver mode kind false false = true := by
  simp [shouldDeliver]

theorem needsYouSuppressesRoutineDone :
    shouldDeliver .needsYou .done true false = false := rfl

theorem needsYouSuppressesChecksPassed :
    shouldDeliver .needsYou .checksPassed true false = false := rfl

theorem needsYouAlwaysDeliversInput (capabilitySupported : Bool) :
    shouldDeliver .needsYou .input capabilitySupported false = true := by
  cases capabilitySupported <;> simp [shouldDeliver]

theorem needsYouAlwaysDeliversFailures (capabilitySupported : Bool) :
    shouldDeliver .needsYou .failed capabilitySupported false = true := by
  cases capabilitySupported <;> simp [shouldDeliver]

def modeName : Mode → String
  | .all => "all"
  | .needsYou => "needs-you"

def kindName : AlertKind → String
  | .input => "input"
  | .done => "done"
  | .failed => "failed"
  | .checksPassed => "checks-passed"
  | .checksFailed => "checks-failed"

structure Case where
  mode : Mode
  kind : AlertKind
  capabilitySupported : Bool
  suppressedByActiveViewer : Bool

def renderCase (c : Case) : Lean.Json :=
  Lean.Json.mkObj [
    ("input", Lean.Json.mkObj [
      ("mode", Lean.toJson (modeName c.mode)),
      ("kind", Lean.toJson (kindName c.kind)),
      ("capabilitySupported", Lean.toJson c.capabilitySupported),
      ("suppressedByActiveViewer", Lean.toJson c.suppressedByActiveViewer)
    ]),
    ("deliver", Lean.toJson (shouldDeliver c.mode c.kind c.capabilitySupported c.suppressedByActiveViewer))
  ]

def renderCases : String :=
  let cases : List Case := [
    { mode := .needsYou, kind := .done, capabilitySupported := true, suppressedByActiveViewer := false },
    { mode := .needsYou, kind := .input, capabilitySupported := true, suppressedByActiveViewer := false },
    { mode := .needsYou, kind := .failed, capabilitySupported := true, suppressedByActiveViewer := false },
    { mode := .needsYou, kind := .checksPassed, capabilitySupported := true, suppressedByActiveViewer := false },
    { mode := .needsYou, kind := .checksFailed, capabilitySupported := true, suppressedByActiveViewer := false },
    { mode := .needsYou, kind := .done, capabilitySupported := false, suppressedByActiveViewer := false },
    { mode := .all, kind := .done, capabilitySupported := true, suppressedByActiveViewer := false },
    { mode := .all, kind := .input, capabilitySupported := true, suppressedByActiveViewer := true }
  ]
  String.intercalate "\n" (cases.map fun c => (renderCase c).compress)

end Dovo.MobilePushFilter

def main : IO Unit := IO.println Dovo.MobilePushFilter.renderCases
