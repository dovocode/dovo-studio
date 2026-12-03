import Lean

namespace Dovo.SecureInput

inductive Status where
  | pending | running | completed | failed | cancelled | expired
  deriving DecidableEq, Lean.ToJson

structure State where
  status : Status := .pending
  zeroed : Bool := false
  deliveries : Nat := 0
  deriving DecidableEq, Lean.ToJson

def submit (state : State) : State :=
  match state.status with
  | .pending => { status := .running, zeroed := true, deliveries := state.deliveries + 1 }
  | _ => state

def promptExpire (state : State) : State :=
  match state.status with
  | .pending => { state with status := .expired, zeroed := true }
  | _ => state

def complete (state : State) : State :=
  match state.status with
  | .running => { state with status := .completed }
  | _ => state

def cancel (state : State) : State :=
  match state.status with
  | .pending => { state with status := .cancelled, zeroed := true }
  | .running => { state with status := .cancelled }
  | _ => state

theorem promptExpiryIsInertWhileRunning :
    complete (promptExpire (submit {})) = { status := .completed, zeroed := true, deliveries := 1 } := rfl

theorem duplicateSubmitDeliversOnce :
    submit (submit {}) = { status := .running, zeroed := true, deliveries := 1 } := rfl

theorem pendingExpiryBlocksLaterSubmit :
    submit (promptExpire {}) = { status := .expired, zeroed := true, deliveries := 0 } := rfl

theorem completedIsTerminal (state : State) (done : state.status = .completed) :
    submit state = state ∧ promptExpire state = state ∧ cancel state = state := by
  simp [submit, promptExpire, cancel, done]

structure Input where
  expireBeforeSubmit : Bool
  expireWhileRunning : Bool
  duplicateSubmit : Bool
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let s0 : State := {}
  let s1 := if input.expireBeforeSubmit then promptExpire s0 else s0
  let s2 := submit s1
  let s3 := if input.duplicateSubmit then submit s2 else s2
  let s4 := if input.expireWhileRunning then promptExpire s3 else s3
  let s5 := complete s4
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("final", Lean.toJson s5)
  ]

def renderCases : String :=
  let bools := [false, true]
  let inputs := bools.flatMap fun expireBeforeSubmit =>
    bools.flatMap fun expireWhileRunning =>
      bools.map fun duplicateSubmit => {
        expireBeforeSubmit := expireBeforeSubmit
        expireWhileRunning := expireWhileRunning
        duplicateSubmit := duplicateSubmit
      }
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.SecureInput

def main : IO Unit := IO.println Dovo.SecureInput.renderCases
