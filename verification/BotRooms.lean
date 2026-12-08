/-
Formal model of Owner-Only Cross-Computer Bot Rooms:
durable mutation deduplication, hop-depth cap, fail-closed member dispatch,
and owner-only posting across desktop, web, and mobile.
Mirrors `planBotRoomDispatches` in `packages/protocol/src/tasks/bot-rooms.ts`.
-/

namespace BotRooms

def maxMentionDepth : Nat := 3

inductive MemberState where
  | active
  | paused
  | offline
  | removed
  deriving DecidableEq, Repr

inductive DispatchOutcome where
  | queued
  | paused
  | offline
  | removed
  deriving DecidableEq, Repr

def memberDispatch : MemberState → DispatchOutcome
  | .active => .queued
  | .paused => .paused
  | .offline => .offline
  | .removed => .removed

inductive PostGate where
  | rejectedNonOwner
  | duplicateSkipped
  | depthCapped
  | dispatchAllowed
  deriving DecidableEq, Repr

def evaluatePost (isOwner duplicateMutation : Bool) (depth : Nat) : PostGate :=
  if !isOwner && depth == 0 then .rejectedNonOwner
  else if duplicateMutation then .duplicateSkipped
  else if depth > maxMentionDepth then .depthCapped
  else .dispatchAllowed

theorem non_owner_root_post_rejected :
    evaluatePost false false 0 = .rejectedNonOwner := rfl

theorem duplicate_mutation_never_re_dispatches (isOwner : Bool) (depth : Nat)
    (h : isOwner = true ∨ depth > 0) :
    evaluatePost isOwner true depth = .duplicateSkipped := by
  rcases h with ho | hd
  · simp [evaluatePost, ho]
  · have hne : depth ≠ 0 := Nat.ne_of_gt hd
    simp [evaluatePost, hne]

theorem depth_over_max_capped (depth : Nat) (h : depth > maxMentionDepth) :
    evaluatePost true false depth = .depthCapped := by
  simp [evaluatePost, h]

theorem unavailable_member_fails_closed (s : MemberState) (h : s ≠ .active) :
    memberDispatch s ≠ .queued := by
  cases s <;> simp [memberDispatch] at *

private def stateStr : MemberState → String
  | .active => "active"
  | .paused => "paused"
  | .offline => "offline"
  | .removed => "removed"

private def outStr : DispatchOutcome → String
  | .queued => "queued"
  | .paused => "paused"
  | .offline => "offline"
  | .removed => "removed"

private def gateStr : PostGate → String
  | .rejectedNonOwner => "rejectedNonOwner"
  | .duplicateSkipped => "duplicateSkipped"
  | .depthCapped => "depthCapped"
  | .dispatchAllowed => "dispatchAllowed"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  for isOwner in [false, true] do
    for dup in [false, true] do
      for depth in [0, 1, 3, 4] do
        IO.println ("{\"case\":\"post\",\"isOwner\":" ++ boolStr isOwner ++
          ",\"duplicate\":" ++ boolStr dup ++
          ",\"depth\":" ++ toString depth ++
          ",\"expectedGate\":\"" ++ gateStr (evaluatePost isOwner dup depth) ++ "\"}")
  for s in [MemberState.active, .paused, .offline, .removed] do
    IO.println ("{\"case\":\"member\",\"state\":\"" ++ stateStr s ++
      "\",\"expectedOutcome\":\"" ++ outStr (memberDispatch s) ++ "\"}")

end BotRooms

def main : IO Unit := BotRooms.main
