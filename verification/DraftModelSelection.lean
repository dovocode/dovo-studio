import Lean

namespace Dovo.DraftModelSelection

inductive Mode where
  | fixed | inherit | tune | maestro
  deriving DecidableEq, Lean.ToJson

structure Draft where
  scope : Bool
  customized : Bool
  mode : Mode
  deriving DecidableEq, Lean.ToJson

def selectExplicit (draft : Draft) : Draft :=
  { draft with customized := true, mode := .fixed }

def toggleScope (draft : Draft) (scopeDefault : Mode) : Draft :=
  if draft.customized then
    { draft with scope := true }
  else
    { scope := true, customized := false, mode := scopeDefault }

def resolveScope (draft : Draft) (scopeDefault : Mode) : Draft :=
  if draft.customized then
    { draft with scope := false }
  else
    { scope := false, customized := false, mode := scopeDefault }

def moveMachine (draft : Draft) (targetDefault : Mode) : Draft :=
  if draft.customized then
    draft
  else
    match draft.mode with
    | .fixed =>
      if draft.scope then { draft with mode := .inherit }
      else { draft with mode := targetDefault }
    | other => { draft with mode := other }

theorem explicitSurvivesScopeResolve (draft : Draft) (scopeDefault : Mode) :
    resolveScope (selectExplicit draft) scopeDefault =
      { scope := false, customized := true, mode := .fixed } := rfl

theorem explicitSurvivesScopeToggleAndResolve (draft : Draft) (scopeDefault : Mode) :
    resolveScope (toggleScope (selectExplicit draft) scopeDefault) scopeDefault =
      { scope := false, customized := true, mode := .fixed } := rfl

theorem explicitSurvivesMachineMove (draft : Draft) (targetDefault : Mode) :
    moveMachine (selectExplicit draft) targetDefault =
      { scope := draft.scope, customized := true, mode := .fixed } := rfl

theorem untouchedScopeUsesScopeDefault (mode scopeDefault : Mode) :
    resolveScope { scope := true, customized := false, mode := mode } scopeDefault =
      { scope := false, customized := false, mode := scopeDefault } := rfl

structure Input where
  initialScope : Bool
  customized : Bool
  initialMode : Mode
  scopeDefault : Mode
  targetDefault : Mode
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let initial : Draft := {
    scope := input.initialScope
    customized := input.customized
    mode := input.initialMode
  }
  let toggled := toggleScope initial input.scopeDefault
  let resolved := resolveScope toggled input.scopeDefault
  let moved := moveMachine initial input.targetDefault
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("afterToggleScope", Lean.toJson toggled),
    ("afterResolveScope", Lean.toJson resolved),
    ("afterMoveMachine", Lean.toJson moved)
  ]

def renderCases : String :=
  let bools := [false, true]
  let modes := [Mode.fixed, Mode.inherit, Mode.tune, Mode.maestro]
  let defaults := [Mode.tune, Mode.maestro]
  let inputs := bools.flatMap fun initialScope =>
    bools.flatMap fun customized =>
      modes.flatMap fun initialMode =>
        defaults.map fun scopeDefault => {
          initialScope := initialScope
          customized := customized
          initialMode := initialMode
          scopeDefault := scopeDefault
          targetDefault := if scopeDefault == .tune then .maestro else .tune
        }
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.DraftModelSelection

def main : IO Unit := IO.println Dovo.DraftModelSelection.renderCases
