import Lean

namespace Dovo.McpEvents

inductive Row where
  | absent | active | terminated
  deriving DecidableEq, Lean.ToJson

inductive SubscribeAction where
  | createNew | reuseActive | reuseTerminated
  deriving DecidableEq, Lean.ToJson

def subscribeAction (reloaded : Row) : SubscribeAction :=
  match reloaded with
  | .absent => .createNew
  | .active => .reuseActive
  | .terminated => .reuseTerminated

def mayStartStream (reloaded : Row) : Bool :=
  match reloaded with
  | .active => true
  | _ => false

structure Cursor where
  offset : Nat
  offered : Nat
  ack : Nat
  deriving DecidableEq, Lean.ToJson

def readAck (c : Cursor) (requestedAck : Nat) : Cursor :=
  let bounded := min requestedAck c.offered
  { offset := c.offset, offered := max c.offered c.offset, ack := max c.ack bounded }

theorem deletedRowCreatesFreshSubscription :
    subscribeAction .absent = .createNew := rfl

theorem terminatedRowNeverStartsStream :
    mayStartStream .terminated = false := rfl

theorem absentRowNeverStartsStream :
    mayStartStream .absent = false := rfl

theorem activeRowMayStartStream :
    mayStartStream .active = true := rfl

theorem readAckPreservesBounds (c : Cursor) (requestedAck : Nat)
    (h1 : c.ack ≤ c.offered) (h2 : c.offered ≤ c.offset) :
    (readAck c requestedAck).ack ≤ (readAck c requestedAck).offered ∧
      (readAck c requestedAck).offered ≤ (readAck c requestedAck).offset := by
  simp only [readAck]
  omega

structure Input where
  reloaded : Row
  offset : Nat
  offered : Nat
  ack : Nat
  requestedAck : Nat
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  let nextCursor := readAck { offset := input.offset, offered := input.offered, ack := input.ack } input.requestedAck
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("subscribeAction", Lean.toJson (subscribeAction input.reloaded)),
    ("mayStartStream", Lean.toJson (mayStartStream input.reloaded)),
    ("nextCursor", Lean.toJson nextCursor)
  ]

def renderCases : String :=
  let inputs : List Input := [
    { reloaded := .absent, offset := 0, offered := 0, ack := 0, requestedAck := 0 },
    { reloaded := .active, offset := 3, offered := 2, ack := 1, requestedAck := 2 },
    { reloaded := .active, offset := 3, offered := 2, ack := 1, requestedAck := 5 },
    { reloaded := .terminated, offset := 3, offered := 3, ack := 2, requestedAck := 3 }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.McpEvents

def main : IO Unit := IO.println Dovo.McpEvents.renderCases
