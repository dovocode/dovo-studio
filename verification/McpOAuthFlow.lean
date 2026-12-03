import Lean

namespace Dovo.McpOAuthFlow

inductive Status where
  | pending | connected | failed | expired | cancelled
  deriving DecidableEq, Lean.ToJson

structure State where
  status : Status
  claimed : Bool
  timerArmed : Bool
  signedIn : Bool
  deriving DecidableEq, Lean.ToJson

def start : State := { status := .pending, claimed := false, timerArmed := true, signedIn := false }

/-- Claiming the code clears the expiry timer before the exchange starts. -/
def claim (state : State) : State :=
  if state.status == .pending && !state.claimed then
    { state with claimed := true, timerArmed := false }
  else state

/-- The timer expires only a sign-in that no callback has claimed. -/
def expire (state : State) : State :=
  if state.timerArmed && state.status == .pending && !state.claimed then
    { state with status := .expired, timerArmed := false }
  else state

/-- The provider saves tokens only while the flow is still pending. -/
def exchange (succeeds : Bool) (state : State) : State :=
  if state.claimed && state.status == .pending then
    if succeeds then { state with status := .connected, signedIn := true }
    else { state with status := .failed }
  else state

/-- Shutdown cancels a pending sign-in and keeps a finished result. -/
def close (state : State) : State :=
  if state.status == .pending then { state with status := .cancelled, timerArmed := false }
  else state

theorem expiryDuringExchangeIsInert : expire (claim start) = claim start := rfl

theorem exchangeAfterExpiryWindowConnects :
    exchange true (expire (claim start)) =
      { status := .connected, claimed := true, timerArmed := false, signedIn := true } := rfl

theorem expiryBeforeClaimEndsSignIn :
    exchange true (claim (expire start)) =
      { status := .expired, claimed := false, timerArmed := false, signedIn := false } := rfl

theorem closeKeepsConnectedFlow :
    close (exchange true (claim start)) = exchange true (claim start) := rfl

theorem closeCancelsPendingFlow :
    close start = { status := .cancelled, claimed := false, timerArmed := false,
                    signedIn := false } := rfl

theorem closeKeepsFinished (state : State) (h : state.status ≠ .pending) :
    close state = state := by
  simp [close, h]

structure Input where
  expiryAt : String
  exchange : String
  deriving Lean.ToJson

structure Final where
  state : Status
  signedIn : Bool
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let beforeClaim := if input.expiryAt == "before-claim" then expire start else start
  let claimed := claim beforeClaim
  let duringExchange := if input.expiryAt == "during-exchange" then expire claimed else claimed
  let final := exchange (input.exchange == "succeeds") duringExchange
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("final", Lean.toJson ({ state := final.status, signedIn := final.signedIn } : Final))
  ]

def renderCases : String :=
  let inputs : List Input := [
    { expiryAt := "never", exchange := "succeeds" },
    { expiryAt := "never", exchange := "fails" },
    { expiryAt := "before-claim", exchange := "succeeds" },
    { expiryAt := "before-claim", exchange := "fails" },
    { expiryAt := "during-exchange", exchange := "succeeds" },
    { expiryAt := "during-exchange", exchange := "fails" }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.McpOAuthFlow

def main : IO Unit := IO.println Dovo.McpOAuthFlow.renderCases
