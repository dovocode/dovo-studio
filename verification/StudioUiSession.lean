import Lean

namespace Dovo.StudioUiSession

inductive Job where
  | none | queued | delivered
  deriving DecidableEq, Lean.ToJson

inductive Outcome where
  | notSent | waiting | resolved | rejected | unavailable
  deriving DecidableEq, Lean.ToJson

structure State where
  authorized : Bool
  listed : Bool
  job : Job
  /-- The waiting poll holds the job but has not answered the client yet. -/
  handed : Bool
  /-- Polls that answered the client with the job. -/
  deliveries : Nat
  outcome : Outcome
  deriving DecidableEq, Lean.ToJson

def active (state : State) : Bool := state.job != .none

/-- The command fails now; no later poll may deliver or answer it. -/
def settle (state : State) : State :=
  if active state then { state with job := .none, handed := false, outcome := .rejected }
  else state

def revoke (state : State) : State := { state with authorized := false }

/-- `list()` drops a session whose device lost access. -/
def list (state : State) : State :=
  if state.authorized then state else settle { state with listed := false }

def command (state : State) : State :=
  let current := list state
  if !current.listed then { current with outcome := .unavailable }
  else if active current then current
  else { current with job := .queued, outcome := .waiting }

/-- A waiting poll receives a job only while it is queued, so it is delivered once. -/
def deliver (state : State) : State :=
  match state.job with
  | .queued => { state with job := .delivered, handed := true }
  | _ => state

/-- The poll checks the device again before it answers; a failed check answers with an error. -/
def finishPoll (state : State) : State :=
  if !state.authorized then settle state
  else if state.handed then { state with handed := false, deliveries := state.deliveries + 1 }
  else state

def poll (state : State) : State := finishPoll (deliver state)

def answer (state : State) : State :=
  if state.authorized && state.job == .delivered then
    { state with job := .none, outcome := .resolved }
  else state

def start : State :=
  { authorized := true, listed := true, job := .none, handed := false, deliveries := 0,
    outcome := .notSent }

def firstPoll : State := poll (command start)

theorem secondPollDoesNotRedeliver : poll firstPoll = firstPoll := rfl

theorem firstPollDeliversOnce : firstPoll.deliveries = 1 := rfl

theorem revokedSessionRefusesCommand :
    command (revoke start) =
      { authorized := false, listed := false, job := .none, handed := false, deliveries := 0,
        outcome := .unavailable } := rfl

theorem revokedAfterDeliveryRejectsCommand :
    finishPoll (revoke (deliver (command start))) =
      { authorized := false, listed := true, job := .none, handed := false, deliveries := 0,
        outcome := .rejected } := rfl

theorem answeredCommandResolves :
    answer (poll firstPoll) =
      { authorized := true, listed := true, job := .none, handed := false, deliveries := 1,
        outcome := .resolved } := rfl

theorem deliverDeliveredIsInert (state : State) (h : state.job = .delivered) :
    deliver state = state := by
  simp [deliver, h]

structure Input where
  revokeAt : String
  secondPoll : Bool
  deriving Lean.ToJson

structure Final where
  deliveries : Nat
  listed : Bool
  outcome : Outcome
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let beforeCommand := if input.revokeAt == "before-command" then revoke start else start
  let delivered := deliver (command beforeCommand)
  let afterDelivery :=
    if input.revokeAt == "after-delivery" then revoke delivered else delivered
  let firstReturned := finishPoll afterDelivery
  let secondPolled :=
    if input.secondPoll && firstReturned.authorized then poll firstReturned else firstReturned
  let final := list (answer secondPolled)
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("final", Lean.toJson
      ({ deliveries := final.deliveries, listed := final.listed, outcome := final.outcome }
        : Final))
  ]

def renderCases : String :=
  let inputs : List Input := [
    { revokeAt := "never", secondPoll := false },
    { revokeAt := "never", secondPoll := true },
    { revokeAt := "before-command", secondPoll := false },
    { revokeAt := "before-command", secondPoll := true },
    { revokeAt := "after-delivery", secondPoll := false },
    { revokeAt := "after-delivery", secondPoll := true }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.StudioUiSession

def main : IO Unit := IO.println Dovo.StudioUiSession.renderCases
