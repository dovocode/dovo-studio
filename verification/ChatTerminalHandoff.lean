/-
Formal model of Chat <-> Interactive Terminal (PTY) Handoff mutual exclusion.
Mirrors `canStructuredChatSend`, `transitionChatToPty`, and `transitionPtyToChat`
in `packages/protocol/src/tasks/chat-terminal-handoff.ts`.
-/

namespace ChatTerminalHandoff

inductive Owner where
  | structuredChat
  | interactivePty
  deriving DecidableEq, Repr

def canChatSend : Owner → Bool
  | .structuredChat => true
  | .interactivePty => false

def canPtyWrite : Owner → Bool
  | .structuredChat => false
  | .interactivePty => true

def toPty (o : Owner) (idle queueReady supportsResume : Bool) : Option Owner :=
  match o with
  | .structuredChat =>
    if idle && queueReady && supportsResume then some .interactivePty else none
  | .interactivePty => none

def toChat (o : Owner) (ptyExited watermarkCommitted : Bool) : Option Owner :=
  match o with
  | .interactivePty =>
    if ptyExited && watermarkCommitted then some .structuredChat else none
  | .structuredChat => none

theorem strict_mutual_exclusion (o : Owner) :
    !(canChatSend o && canPtyWrite o) = true := by
  cases o <;> rfl

theorem active_turn_blocks_pty_handoff (q r : Bool) :
    toPty .structuredChat false q r = none := by
  simp [toPty]

theorem running_pty_blocks_chat_return (w : Bool) :
    toChat .interactivePty false w = none := by
  simp [toChat]

theorem uncommitted_watermark_blocks_chat_return (e : Bool) :
    toChat .interactivePty e false = none := by
  simp [toChat]

private def ownerStr : Owner → String
  | .structuredChat => "structured-chat"
  | .interactivePty => "interactive-pty"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  for o in [Owner.structuredChat, .interactivePty] do
    for idle in [false, true] do
      for q in [false, true] do
        for r in [false, true] do
          IO.println ("{\"case\":\"toPty\",\"owner\":\"" ++ ownerStr o ++
            "\",\"idle\":" ++ boolStr idle ++
            ",\"queueReady\":" ++ boolStr q ++
            ",\"supportsResume\":" ++ boolStr r ++
            ",\"expectedOk\":" ++ boolStr (toPty o idle q r).isSome ++ "}")
    for exited in [false, true] do
      for wm in [false, true] do
        IO.println ("{\"case\":\"toChat\",\"owner\":\"" ++ ownerStr o ++
          "\",\"ptyExited\":" ++ boolStr exited ++
          ",\"watermarkCommitted\":" ++ boolStr wm ++
          ",\"expectedOk\":" ++ boolStr (toChat o exited wm).isSome ++ "}")

end ChatTerminalHandoff

def main : IO Unit := ChatTerminalHandoff.main
