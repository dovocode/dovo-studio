import Lean

namespace Dovo.Pairing

inductive Device where
  | none | provisional | confirmed | revoked
  deriving DecidableEq, Lean.ToJson

inductive Request where
  | pending | approved | denied | expired
  deriving DecidableEq, Lean.ToJson

structure State where
  request : Request
  device : Device
  confirmed : Bool
  deriving DecidableEq, Lean.ToJson

def confirm (state : State) : State :=
  match state.request, state.device with
  | .approved, .provisional => { state with device := .confirmed, confirmed := true }
  | .approved, .confirmed => { state with device := .confirmed, confirmed := true }
  | _, _ => state

def cancel (state : State) : State :=
  if state.confirmed then state
  else
    match state.device with
    | .provisional => { request := .denied, device := .revoked, confirmed := false }
    | other => { request := .denied, device := other, confirmed := false }

def expire (state : State) : State :=
  if state.confirmed then { state with request := .expired }
  else
    match state.device with
    | .provisional => { request := .expired, device := .revoked, confirmed := false }
    | other => { request := .expired, device := other, confirmed := false }

theorem cancelAfterConfirmKeepsDevice :
    cancel (confirm { request := .approved, device := .provisional, confirmed := false }) =
      { request := .approved, device := .confirmed, confirmed := true } := rfl

theorem expireAfterConfirmKeepsDevice :
    expire (confirm { request := .approved, device := .provisional, confirmed := false }) =
      { request := .expired, device := .confirmed, confirmed := true } := rfl

theorem cancelUnconfirmedProvisionalRevokesDevice :
    cancel { request := .approved, device := .provisional, confirmed := false } =
      { request := .denied, device := .revoked, confirmed := false } := rfl

theorem expireUnconfirmedProvisionalRevokesDevice :
    expire { request := .approved, device := .provisional, confirmed := false } =
      { request := .expired, device := .revoked, confirmed := false } := rfl

structure Input where
  confirmedFirst : Bool
  action : String
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let start : State := { request := .approved, device := .provisional, confirmed := false }
  let afterConfirm := if input.confirmedFirst then confirm start else start
  let final :=
    if input.action == "cancel" then cancel afterConfirm
    else expire afterConfirm
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("final", Lean.toJson final)
  ]

def renderCases : String :=
  let inputs : List Input := [
    { confirmedFirst := false, action := "cancel" },
    { confirmedFirst := false, action := "expire" },
    { confirmedFirst := true, action := "cancel" },
    { confirmedFirst := true, action := "expire" }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.Pairing

def main : IO Unit := IO.println Dovo.Pairing.renderCases
