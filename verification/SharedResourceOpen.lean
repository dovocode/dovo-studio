import Lean

namespace Dovo.SharedResourceOpen

/-- What happens to a caller while the shared startup runs. -/
inductive Caller where
  | keeps | cancels | revoked
  deriving DecidableEq, Lean.ToJson

inductive Joiner where
  | none | authorized | revoked
  deriving DecidableEq, Lean.ToJson

inductive Outcome where
  | opened | denied | absent
  deriving DecidableEq, Lean.ToJson

def keepsAccess : Caller → Bool
  | .keeps => true
  | _ => false

def joinerAccess : Joiner → Bool
  | .authorized => true
  | _ => false

/-- Startup continues while at least one waiting caller keeps access. -/
def sharedAllowed (initiator : Caller) (joiner : Joiner) : Bool :=
  keepsAccess initiator || joinerAccess joiner

/-- Each caller is checked again before it receives the shared resource. -/
def outcome (allowed own : Bool) : Outcome :=
  if allowed && own then .opened else .denied

def joinerOutcome (initiator : Caller) (joiner : Joiner) : Outcome :=
  match joiner with
  | .none => .absent
  | _ => outcome (sharedAllowed initiator joiner) (joinerAccess joiner)

/-- Another open call re-arms the idle timer only for an unwatched preview. -/
def rearmIdle (listeners : Nat) (armed : Bool) : Bool :=
  if listeners == 0 then true else armed

theorem authorizedJoinerSurvivesCancelledInitiator :
    joinerOutcome .cancels .authorized = .opened := rfl

theorem authorizedJoinerSurvivesRevokedInitiator :
    joinerOutcome .revoked .authorized = .opened := rfl

theorem noAuthorizedCallerStopsStartup (initiator : Caller) (h : initiator ≠ .keeps) :
    sharedAllowed initiator .revoked = false := by
  cases initiator <;> simp_all [sharedAllowed, keepsAccess, joinerAccess]

theorem watchedPreviewKeepsNoIdleTimer (listeners : Nat) (h : listeners ≠ 0) :
    rearmIdle listeners false = false := by
  simp [rearmIdle, h]

theorem unwatchedPreviewArmsIdleTimer : rearmIdle 0 false = true := rfl

structure Input where
  resource : String
  initiator : Caller
  joiner : Joiner
  deriving Lean.ToJson

structure Final where
  initiator : Outcome
  joiner : Outcome
  started : Bool
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let allowed := sharedAllowed input.initiator input.joiner
  let final : Final := {
    initiator := outcome allowed (keepsAccess input.initiator),
    joiner := joinerOutcome input.initiator input.joiner,
    started := allowed
  }
  Lean.Json.mkObj [("input", Lean.toJson input), ("final", Lean.toJson final)]

def inputs : List Input :=
  let joiners : List Joiner := [.none, .authorized, .revoked]
  let previews := [Caller.keeps, .cancels, .revoked].flatMap fun initiator =>
    joiners.map fun joiner => { resource := "preview", initiator, joiner }
  -- A terminal opening has no cancel signal; only access can change while it starts.
  let terminals := [Caller.keeps, .revoked].flatMap fun initiator =>
    joiners.map fun joiner => { resource := "terminal", initiator, joiner }
  previews ++ terminals

def renderCases : String :=
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.SharedResourceOpen

def main : IO Unit := IO.println Dovo.SharedResourceOpen.renderCases
