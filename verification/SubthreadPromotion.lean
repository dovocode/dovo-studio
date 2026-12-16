/-
  SubthreadPromotion.lean
  Formal specification of promoting any subthread (groupedParent, sideThread,
  delegation, spawnParent, or local spawned parent watch) to a normal top-level
  thread and removing its parent link(s).
  Mirrors `packages/protocol/src/tasks/thread-promotion.ts`.
-/

namespace Dovo.SubthreadPromotion

structure Input where
  isBot : Bool
  isReplica : Bool
  isRunning : Bool
  hasGroupedParent : Bool
  hasSideThread : Bool
  hasDelegation : Bool
  hasSpawnParent : Bool
  hasParentWatch : Bool
  hasParentRoutedQuestion : Bool
  forkedFromMatchesSideParent : Bool
  deriving DecidableEq, Repr

inductive BlockReason where
  | botThread
  | replicaThread
  | runningSubthread
  | pendingParentQuestion
  deriving DecidableEq, Repr

structure AllowedPlan where
  alreadyTopLevel : Bool
  removeGroupedParent : Bool
  removeSideThread : Bool
  removeDelegation : Bool
  removeSpawnParent : Bool
  removeParentWatch : Bool
  clearForkedFrom : Bool
  detachParentWatches : Bool
  clearCoordinationDepth : Bool
  deriving DecidableEq, Repr

inductive Decision where
  | blocked (reason : BlockReason)
  | allowed (plan : AllowedPlan)
  deriving DecidableEq, Repr

def hasAnyParentLink (i : Input) : Bool :=
  i.hasGroupedParent || i.hasSideThread || i.hasDelegation || i.hasSpawnParent || i.hasParentWatch

def evaluate (i : Input) : Decision :=
  if i.isBot then
    .blocked .botThread
  else if i.isReplica then
    .blocked .replicaThread
  else if !hasAnyParentLink i then
    .allowed {
      alreadyTopLevel := true
      removeGroupedParent := false
      removeSideThread := false
      removeDelegation := false
      removeSpawnParent := false
      removeParentWatch := false
      clearForkedFrom := false
      detachParentWatches := false
      clearCoordinationDepth := false
    }
  else if i.isRunning && (i.hasSideThread || i.hasDelegation) then
    .blocked .runningSubthread
  else if i.hasParentRoutedQuestion then
    .blocked .pendingParentQuestion
  else
    .allowed {
      alreadyTopLevel := false
      removeGroupedParent := i.hasGroupedParent
      removeSideThread := i.hasSideThread
      removeDelegation := i.hasDelegation
      removeSpawnParent := i.hasSpawnParent
      removeParentWatch := i.hasParentWatch
      clearForkedFrom := i.hasSideThread && i.forkedFromMatchesSideParent
      detachParentWatches := i.hasParentWatch || i.hasDelegation || i.hasSpawnParent
      clearCoordinationDepth := i.hasDelegation || i.hasSpawnParent
    }

def applyPromotion (i : Input) : Input :=
  match evaluate i with
  | .blocked _ => i
  | .allowed plan =>
      if plan.alreadyTopLevel then
        i
      else
        {
          i with
          hasGroupedParent := false
          hasSideThread := false
          hasDelegation := false
          hasSpawnParent := false
          hasParentWatch := false
          forkedFromMatchesSideParent :=
            if plan.clearForkedFrom then false else i.forkedFromMatchesSideParent
        }

/-- An actively running sideThread or delegation subthread is never detached mid-turn. -/
theorem running_execution_subthread_blocked (i : Input)
    (hNotBot : i.isBot = false)
    (hNotReplica : i.isReplica = false)
    (hRunning : i.isRunning = true)
    (hExec : i.hasSideThread = true ∨ i.hasDelegation = true) :
    evaluate i = .blocked .runningSubthread := by
  cases hExec with
  | inl hs =>
      simp [evaluate, hasAnyParentLink, hNotBot, hNotReplica, hRunning, hs]
  | inr hd =>
      simp [evaluate, hasAnyParentLink, hNotBot, hNotReplica, hRunning, hd]

/-- A subthread with a pending parent-routed question is never promoted while it is pending. -/
theorem parent_routed_question_never_orphaned (i : Input)
    (hNotBot : i.isBot = false)
    (hNotReplica : i.isReplica = false)
    (hLinked : hasAnyParentLink i = true)
    (hNotRunningExec : (i.isRunning && (i.hasSideThread || i.hasDelegation)) = false)
    (hQ : i.hasParentRoutedQuestion = true) :
    evaluate i = .blocked .pendingParentQuestion := by
  simp [evaluate, hNotBot, hNotReplica, hLinked, hNotRunningExec, hQ]

/-- Bots and read-only replicas are always rejected. -/
theorem bot_never_promoted (i : Input) (h : i.isBot = true) :
    evaluate i = .blocked .botThread := by
  simp [evaluate, h]

theorem replica_never_promoted (i : Input) (hNotBot : i.isBot = false) (h : i.isReplica = true) :
    evaluate i = .blocked .replicaThread := by
  simp [evaluate, hNotBot, h]

/-- A purely groupedParent subthread (without execution coupling or pending parent questions)
    can be promoted even while running. -/
theorem grouped_only_allowed_while_running (i : Input)
    (hNotBot : i.isBot = false)
    (hNotReplica : i.isReplica = false)
    (hGrouped : i.hasGroupedParent = true)
    (hNoSide : i.hasSideThread = false)
    (hNoDeleg : i.hasDelegation = false)
    (hNoQ : i.hasParentRoutedQuestion = false) :
    ∃ plan, evaluate i = .allowed plan ∧ plan.alreadyTopLevel = false ∧ plan.removeGroupedParent = true := by
  refine ⟨{
    alreadyTopLevel := false
    removeGroupedParent := true
    removeSideThread := false
    removeDelegation := false
    removeSpawnParent := i.hasSpawnParent
    removeParentWatch := i.hasParentWatch
    clearForkedFrom := false
    detachParentWatches := i.hasParentWatch || i.hasSpawnParent
    clearCoordinationDepth := i.hasSpawnParent
  }, ?_, rfl, rfl⟩
  simp [evaluate, hasAnyParentLink, hNotBot, hNotReplica, hGrouped, hNoSide, hNoDeleg, hNoQ]

/-- After an allowed promotion, no parent link of any kind remains on the thread. -/
theorem promoted_has_no_parent_links (i : Input) (plan : AllowedPlan)
    (h : evaluate i = .allowed plan) :
    hasAnyParentLink (applyPromotion i) = false := by
  unfold applyPromotion
  rw [h]
  by_cases hTop : plan.alreadyTopLevel = true
  · simp [hTop]
    unfold evaluate at h
    split at h
    · cases h
    · split at h
      · cases h
      · split at h
        · rename_i hNoLink
          simpa using hNoLink
        · split at h
          · cases h
          · split at h
            · cases h
            · cases h
              simp at hTop
  · simp [hTop, hasAnyParentLink]

/-- Promoting an already-promoted thread is an idempotent no-op. -/
theorem promotion_idempotent (i : Input) (plan : AllowedPlan)
    (h : evaluate i = .allowed plan) :
    applyPromotion (applyPromotion i) = applyPromotion i := by
  have hNoLink : hasAnyParentLink (applyPromotion i) = false :=
    promoted_has_no_parent_links i plan h
  have hBot : i.isBot = false := by
    cases hb : i.isBot
    · rfl
    · simp [evaluate, hb] at h
  have hRep : i.isReplica = false := by
    cases hr : i.isReplica
    · rfl
    · simp [evaluate, hBot, hr] at h
  have hNotBot : (applyPromotion i).isBot = false := by
    unfold applyPromotion
    rw [h]
    by_cases hTop : plan.alreadyTopLevel = true <;> simp [hTop, hBot]
  have hNotRep : (applyPromotion i).isReplica = false := by
    unfold applyPromotion
    rw [h]
    by_cases hTop : plan.alreadyTopLevel = true <;> simp [hTop, hRep]
  have hEvalNext :
      evaluate (applyPromotion i) =
        .allowed {
          alreadyTopLevel := true
          removeGroupedParent := false
          removeSideThread := false
          removeDelegation := false
          removeSpawnParent := false
          removeParentWatch := false
          clearForkedFrom := false
          detachParentWatches := false
          clearCoordinationDepth := false
        } := by
    simp [evaluate, hNotBot, hNotRep, hNoLink]
  rw [applyPromotion, hEvalNext]
  simp

-- JSONL fixture emitter for Lean <-> TypeScript parity tests
private def boolStr (b : Bool) : String := if b then "true" else "false"

private def blockReasonStr : BlockReason → String
  | .botThread => "bot-thread"
  | .replicaThread => "replica-thread"
  | .runningSubthread => "running-subthread"
  | .pendingParentQuestion => "pending-parent-question"

private def linksJson (p : AllowedPlan) : String :=
  let items :=
    (if p.removeGroupedParent then ["\"groupedParent\""] else []) ++
    (if p.removeSideThread then ["\"sideThread\""] else []) ++
    (if p.removeDelegation then ["\"delegation\""] else []) ++
    (if p.removeSpawnParent then ["\"spawnParent\""] else []) ++
    (if p.removeParentWatch then ["\"parentWatch\""] else [])
  "[" ++ String.intercalate "," items ++ "]"

private def caseToJson (i : Input) : String :=
  let inp :=
    "{\"isBot\":" ++ boolStr i.isBot ++
    ",\"isReplica\":" ++ boolStr i.isReplica ++
    ",\"isRunning\":" ++ boolStr i.isRunning ++
    ",\"hasGroupedParent\":" ++ boolStr i.hasGroupedParent ++
    ",\"hasSideThread\":" ++ boolStr i.hasSideThread ++
    ",\"hasDelegation\":" ++ boolStr i.hasDelegation ++
    ",\"hasSpawnParent\":" ++ boolStr i.hasSpawnParent ++
    ",\"hasParentWatch\":" ++ boolStr i.hasParentWatch ++
    ",\"hasParentRoutedQuestion\":" ++ boolStr i.hasParentRoutedQuestion ++
    ",\"forkedFromMatchesSideParent\":" ++ boolStr i.forkedFromMatchesSideParent ++ "}"
  let out :=
    match evaluate i with
    | .blocked r =>
        "{\"allowed\":false,\"reason\":\"" ++ blockReasonStr r ++ "\"}"
    | .allowed p =>
        "{\"allowed\":true,\"alreadyTopLevel\":" ++ boolStr p.alreadyTopLevel ++
        ",\"linksToRemove\":" ++ linksJson p ++
        ",\"clearForkedFrom\":" ++ boolStr p.clearForkedFrom ++
        ",\"detachParentWatches\":" ++ boolStr p.detachParentWatches ++
        ",\"clearCoordinationDepth\":" ++ boolStr p.clearCoordinationDepth ++ "}"
  "{\"input\":" ++ inp ++ ",\"expected\":" ++ out ++ "}"

private def sampleCases : List Input := [
  -- 1. Bot blocked
  { isBot := true, isReplica := false, isRunning := false, hasGroupedParent := true, hasSideThread := false, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 2. Replica blocked
  { isBot := false, isReplica := true, isRunning := false, hasGroupedParent := true, hasSideThread := false, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 3. Already top-level (idempotent no-op)
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := false, hasSideThread := false, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 4. Running sideThread blocked
  { isBot := false, isReplica := false, isRunning := true, hasGroupedParent := false, hasSideThread := true, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := true },
  -- 5. Running delegation blocked
  { isBot := false, isReplica := false, isRunning := true, hasGroupedParent := false, hasSideThread := false, hasDelegation := true, hasSpawnParent := false, hasParentWatch := true, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 6. Idle delegation with pending parent-routed question blocked
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := false, hasSideThread := false, hasDelegation := true, hasSpawnParent := false, hasParentWatch := true, hasParentRoutedQuestion := true, forkedFromMatchesSideParent := false },
  -- 7. Running groupedParent-only allowed
  { isBot := false, isReplica := false, isRunning := true, hasGroupedParent := true, hasSideThread := false, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 8. Idle sideThread with matching forkedFrom clears both
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := false, hasSideThread := true, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := true },
  -- 9. Idle sideThread without matching forkedFrom keeps forkedFrom
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := false, hasSideThread := true, hasDelegation := false, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 10. Idle delegation + spawnParent + parentWatch detaches all
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := false, hasSideThread := false, hasDelegation := true, hasSpawnParent := true, hasParentWatch := true, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 11. SpawnParent-only with watch detaches watch & clears coordinationDepth
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := false, hasSideThread := false, hasDelegation := false, hasSpawnParent := true, hasParentWatch := true, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := false },
  -- 12. Combined groupedParent + sideThread + delegation (idle) clears all
  { isBot := false, isReplica := false, isRunning := false, hasGroupedParent := true, hasSideThread := true, hasDelegation := true, hasSpawnParent := false, hasParentWatch := false, hasParentRoutedQuestion := false, forkedFromMatchesSideParent := true }
]

def main : IO Unit := do
  let lines := sampleCases.map caseToJson
  IO.FS.writeFile "verification/subthread-promotion-cases.jsonl" (String.intercalate "\n" lines ++ "\n")
  IO.println s!"Wrote {lines.length} subthread promotion verification cases."

end Dovo.SubthreadPromotion

def main : IO Unit := Dovo.SubthreadPromotion.main
