import Lean

namespace Dovo.McpOAuthRefresh

inductive RefreshAction where
  | none
  | refreshNow
  | schedule
  deriving DecidableEq

def planRefresh (connected revoked hasRefreshToken inFlight hasExpiry : Bool)
    (remainingMs leadMs retryBackoffMs : Nat) : RefreshAction :=
  if !connected || revoked || !hasRefreshToken || inFlight || !hasExpiry then .none
  else if retryBackoffMs > 0 then .schedule
  else if remainingMs <= leadMs then .refreshNow
  else .schedule

theorem revokedNeverRefreshes (connected hasRefreshToken inFlight hasExpiry : Bool)
    (remainingMs leadMs retryBackoffMs : Nat) :
    planRefresh connected true hasRefreshToken inFlight hasExpiry remainingMs leadMs retryBackoffMs = .none := by
  cases connected <;> simp [planRefresh]

theorem disconnectedNeverRefreshes (revoked hasRefreshToken inFlight hasExpiry : Bool)
    (remainingMs leadMs retryBackoffMs : Nat) :
    planRefresh false revoked hasRefreshToken inFlight hasExpiry remainingMs leadMs retryBackoffMs = .none := by
  simp [planRefresh]

theorem inFlightNeverDuplicates (connected revoked hasRefreshToken hasExpiry : Bool)
    (remainingMs leadMs retryBackoffMs : Nat) :
    planRefresh connected revoked hasRefreshToken true hasExpiry remainingMs leadMs retryBackoffMs = .none := by
  cases connected <;> cases revoked <;> cases hasRefreshToken <;> simp [planRefresh]

theorem noRefreshTokenNeverRefreshes (connected revoked inFlight hasExpiry : Bool)
    (remainingMs leadMs retryBackoffMs : Nat) :
    planRefresh connected revoked false inFlight hasExpiry remainingMs leadMs retryBackoffMs = .none := by
  cases connected <;> cases revoked <;> simp [planRefresh]

theorem backoffAlwaysSchedulesInsteadOfTightLoop (remainingMs leadMs backoff : Nat) :
    planRefresh true false true false true remainingMs leadMs (backoff + 1) = .schedule := by
  simp [planRefresh]

theorem expiredGrantWithoutBackoffRefreshesImmediately (leadMs : Nat) :
    planRefresh true false true false true 0 leadMs 0 = .refreshNow := by
  simp [planRefresh]

theorem reconnectedGrantResumesScheduling (leadMs extra : Nat) :
    planRefresh true false true false true (leadMs + extra + 1) leadMs 0 = .schedule := by
  have h : ¬ (leadMs + extra + 1 ≤ leadMs) := by omega
  simp [planRefresh, h]

def actionName : RefreshAction → String
  | .none => "none"
  | .refreshNow => "refresh-now"
  | .schedule => "schedule"

structure Input where
  connected : Bool
  revoked : Bool
  hasRefreshToken : Bool
  inFlight : Bool
  hasExpiry : Bool
  remainingMs : Nat
  leadMs : Nat
  retryBackoffMs : Nat
  deriving Lean.ToJson

private def bStr (b : Bool) : String := if b then "true" else "false"

def renderCase (i : Input) : String :=
  let inp :=
    "{\"connected\":" ++ bStr i.connected ++
    ",\"revoked\":" ++ bStr i.revoked ++
    ",\"hasRefreshToken\":" ++ bStr i.hasRefreshToken ++
    ",\"inFlight\":" ++ bStr i.inFlight ++
    ",\"hasExpiry\":" ++ bStr i.hasExpiry ++
    ",\"remainingMs\":" ++ toString i.remainingMs ++
    ",\"leadMs\":" ++ toString i.leadMs ++
    ",\"retryBackoffMs\":" ++ toString i.retryBackoffMs ++ "}"
  "{\"input\":" ++ inp ++
  ",\"action\":\"" ++ actionName (planRefresh i.connected i.revoked i.hasRefreshToken i.inFlight i.hasExpiry i.remainingMs i.leadMs i.retryBackoffMs) ++ "\"}"

def renderCases : String :=
  let inputs : List Input := [
    { connected := true, revoked := false, hasRefreshToken := true, inFlight := false, hasExpiry := true,
      remainingMs := 600000, leadMs := 300000, retryBackoffMs := 0 },
    { connected := true, revoked := false, hasRefreshToken := true, inFlight := false, hasExpiry := true,
      remainingMs := 120000, leadMs := 300000, retryBackoffMs := 0 },
    { connected := true, revoked := true, hasRefreshToken := true, inFlight := false, hasExpiry := true,
      remainingMs := 60000, leadMs := 300000, retryBackoffMs := 0 },
    { connected := true, revoked := false, hasRefreshToken := true, inFlight := true, hasExpiry := true,
      remainingMs := 60000, leadMs := 300000, retryBackoffMs := 0 },
    { connected := true, revoked := false, hasRefreshToken := false, inFlight := false, hasExpiry := true,
      remainingMs := 60000, leadMs := 300000, retryBackoffMs := 0 },
    { connected := true, revoked := false, hasRefreshToken := true, inFlight := false, hasExpiry := true,
      remainingMs := 0, leadMs := 300000, retryBackoffMs := 30000 },
    { connected := false, revoked := false, hasRefreshToken := true, inFlight := false, hasExpiry := true,
      remainingMs := 60000, leadMs := 300000, retryBackoffMs := 0 }
  ]
  String.intercalate "\n" (inputs.map renderCase)

end Dovo.McpOAuthRefresh

def main : IO Unit := IO.println Dovo.McpOAuthRefresh.renderCases
