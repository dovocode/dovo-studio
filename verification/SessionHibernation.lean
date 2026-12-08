/-
Formal model of Safe Idle Session Hibernation.
Mirrors `evaluateHibernationEligibility` in `packages/protocol/src/tasks/session-hibernation.ts`.
-/

namespace SessionHibernation

structure State where
  enabled : Bool
  turnDone : Bool
  hasPendingHumanInput : Bool
  hasActiveChildrenOrTerminals : Bool
  hasActiveViewer : Bool
  providerSupportsResume : Bool
  idleMet : Bool
  deriving DecidableEq, Repr

def canHibernate (s : State) : Bool :=
  s.enabled && s.turnDone && !s.hasPendingHumanInput &&
  !s.hasActiveChildrenOrTerminals && !s.hasActiveViewer &&
  s.providerSupportsResume && s.idleMet

theorem disabled_never_hibernates (s : State) (h : s.enabled = false) :
    canHibernate s = false := by
  simp [canHibernate, h]

theorem pending_input_blocks_hibernation (s : State) (h : s.hasPendingHumanInput = true) :
    canHibernate s = false := by
  simp [canHibernate, h]

theorem active_children_block_hibernation (s : State) (h : s.hasActiveChildrenOrTerminals = true) :
    canHibernate s = false := by
  simp [canHibernate, h]

theorem active_viewer_blocks_hibernation (s : State) (h : s.hasActiveViewer = true) :
    canHibernate s = false := by
  simp [canHibernate, h]

theorem missing_resume_blocks_hibernation (s : State) (h : s.providerSupportsResume = false) :
    canHibernate s = false := by
  simp [canHibernate, h]

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  for en in [false, true] do
    for done in [false, true] do
      for pending in [false, true] do
        for child in [false, true] do
          for viewer in [false, true] do
            for resume in [false, true] do
              let s : State := {
                enabled := en, turnDone := done, hasPendingHumanInput := pending,
                hasActiveChildrenOrTerminals := child, hasActiveViewer := viewer,
                providerSupportsResume := resume, idleMet := true
              }
              IO.println ("{\"enabled\":" ++ boolStr en ++
                ",\"turnDone\":" ++ boolStr done ++
                ",\"pending\":" ++ boolStr pending ++
                ",\"children\":" ++ boolStr child ++
                ",\"viewer\":" ++ boolStr viewer ++
                ",\"resume\":" ++ boolStr resume ++
                ",\"expectedEligible\":" ++ boolStr (canHibernate s) ++ "}")

end SessionHibernation

def main : IO Unit := SessionHibernation.main
