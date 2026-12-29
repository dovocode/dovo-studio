/-
  ThreadActions.lean
  Formal specification and machine-checked proofs for Dovo Studio's thread
  send / steer / queue action policy, request encoding, runtime admission, and
  automatic HTTP 409 race recovery across normal threads and Bot threads.

  Core 3-state matrix (for normal threads and active Bots):
    1. Running: Queue or Steer (never Send / SendNow; Queue only while stopping or blocked).
    2. Not running + paused queue (global queuePaused, paused head, or paused empty):
       Send now (runs only the new message, keeping held queue paused) or Queue (stages
       without starting or unpausing).
    3. Not running + no queue (empty, unpaused): Send only.
  Plus:
    - Paused Bot: Queue only (never starts until Bot is resumed).
    - Not running + unpaused nonempty queue (draining): Queue only.
    - Automatic race recovery: stale/stopping/plan-only/busy steer falls back to
      /api/tasks/message with preserveQueuePause=true; sendNow-vs-running falls back
      to /api/tasks/message with queueOnly=true (same messageId, zero manual 409 review).
-/

namespace Dovo.ThreadActions

inductive ThreadKind where
  | normal
  | bot
  deriving DecidableEq, Repr

inductive Action where
  | send
  | sendNow
  | queue
  | steer
  deriving DecidableEq, Repr

inductive ComposerMode where
  | queue
  | stage
  | direct
  | steer
  deriving DecidableEq, Repr

inductive Bucket where
  | running
  | runningStopping
  | botPaused
  | idlePausedQueue
  | idleDrainingQueue
  | idleEmpty
  deriving DecidableEq, Repr

inductive Endpoint where
  | message
  | steer
  deriving DecidableEq, Repr

inductive RaceErrorKind where
  | steerTurnFinished
  | steerTurnStopping
  | steerPlanOnly
  | steerBusy
  | steerNotReady
  | steerGoalMustQueue
  | directAgentRunning
  | nonRecoverable
  deriving DecidableEq, Repr

structure Capabilities where
  directMessageSupported : Bool
  promptQueueStagingSupported : Bool
  queuePausePreservationSupported : Bool
  deriving DecidableEq, Repr

structure PolicyInput where
  threadKind : ThreadKind
  botPaused : Bool
  running : Bool
  stopping : Bool
  queueCount : Nat
  queuePaused : Bool
  headPaused : Bool
  hasMessages : Bool
  isDraftStatus : Bool
  stagingGapActive : Bool
  hasTurnSettings : Bool
  planMode : Bool
  pendingSteer : Bool
  preferSteer : Bool
  retryMode : Option ComposerMode
  retryPreserveQueuePause : Bool
  stoppedChildResume : Bool
  caps : Capabilities
  deriving DecidableEq, Repr

structure Policy where
  bucket : Bucket
  allowedActions : List Action
  defaultAction : Action
  alternateRunningAction : Option Action
  hasPausedQueue : Bool
  canSteer : Bool
  deriving DecidableEq, Repr

structure EncodedRequest where
  endpoint : Endpoint
  sendNow : Bool := false
  queueOnly : Bool := false
  preserveQueuePause : Bool := false
  deriving DecidableEq, Repr

structure RuntimeState where
  running : Bool
  botPaused : Bool
  queueCount : Nat
  queuePaused : Bool
  headPaused : Bool
  deriving DecidableEq, Repr

structure AdmissionResult where
  accepted : Bool
  started : Bool
  startedOnlyNewMessage : Bool
  nextQueueCount : Nat
  nextQueuePaused : Bool
  deriving DecidableEq, Repr

def hasPausedQueueOf (i : PolicyInput) : Bool :=
  i.queuePaused || (decide (i.queueCount > 0) && i.headPaused) || i.stagingGapActive

def canSteerOf (i : PolicyInput) : Bool :=
  i.running && !i.stopping && !i.hasTurnSettings && !i.planMode && !i.pendingSteer

def resolveActions (i : PolicyInput) : Policy :=
  let paused := hasPausedQueueOf i
  let canSteer := canSteerOf i
  if i.running then
    if i.stopping then
      { bucket := .runningStopping
        allowedActions := [.queue]
        defaultAction := .queue
        alternateRunningAction := none
        hasPausedQueue := paused
        canSteer := false }
    else
      let allowed := if canSteer then [.queue, .steer] else [.queue]
      let defAct :=
        if i.retryPreserveQueuePause || !canSteer then .queue
        else if i.preferSteer && i.queueCount == 0 then .steer
        else .queue
      let alt :=
        if canSteer then some (if defAct == .steer then .queue else .steer) else none
      { bucket := .running
        allowedActions := allowed
        defaultAction := defAct
        alternateRunningAction := alt
        hasPausedQueue := paused
        canSteer := canSteer }
  else if i.threadKind == .bot && i.botPaused then
    { bucket := .botPaused
      allowedActions := [.queue]
      defaultAction := .queue
      alternateRunningAction := none
      hasPausedQueue := paused
      canSteer := false }
  else if i.stoppedChildResume then
    let b :=
      if paused then .idlePausedQueue
      else if i.queueCount > 0 then .idleDrainingQueue
      else .idleEmpty
    { bucket := b
      allowedActions := [.send]
      defaultAction := .send
      alternateRunningAction := none
      hasPausedQueue := paused
      canSteer := false }
  else if paused then
    let canDirect := i.caps.directMessageSupported
    let canStage := i.caps.promptQueueStagingSupported
    let allowed : List Action :=
      if canDirect && canStage then [.sendNow, .queue]
      else if canDirect then [.sendNow]
      else if canStage then [.queue]
      else [.send]
    let defAct : Action :=
      if i.retryMode == some .stage && canStage then .queue
      else if i.retryMode == some .direct && canDirect then .sendNow
      else if i.retryPreserveQueuePause then
        if canStage then .queue else allowed.headD .send
      else if canDirect then
        let stagingBeforeFirstTurn :=
          i.stagingGapActive || (decide (i.queueCount > 0) && (i.isDraftStatus || !i.hasMessages))
        if stagingBeforeFirstTurn && canStage then .queue else .sendNow
      else
        allowed.headD .send
    { bucket := .idlePausedQueue
      allowedActions := allowed
      defaultAction := defAct
      alternateRunningAction := none
      hasPausedQueue := true
      canSteer := false }
  else if i.queueCount > 0 then
    { bucket := .idleDrainingQueue
      allowedActions := [.queue]
      defaultAction := .queue
      alternateRunningAction := none
      hasPausedQueue := false
      canSteer := false }
  else
    { bucket := .idleEmpty
      allowedActions := [.send]
      defaultAction := .send
      alternateRunningAction := none
      hasPausedQueue := false
      canSteer := false }

def encodeRequest (action : Action) (bucket : Bucket) (caps : Capabilities)
    (stoppedChildResume : Bool := false) : EncodedRequest :=
  match action with
  | .steer => { endpoint := .steer }
  | .sendNow => { endpoint := .message, sendNow := true }
  | .queue =>
    if bucket == .botPaused || bucket == .idlePausedQueue then
      if caps.promptQueueStagingSupported then
        { endpoint := .message, queueOnly := true }
      else if caps.queuePausePreservationSupported then
        { endpoint := .message, preserveQueuePause := true }
      else
        { endpoint := .message }
    else if caps.queuePausePreservationSupported then
      { endpoint := .message, preserveQueuePause := true }
    else
      { endpoint := .message }
  | .send =>
    if stoppedChildResume then
      { endpoint := .message }
    else if caps.queuePausePreservationSupported then
      { endpoint := .message, preserveQueuePause := true }
    else
      { endpoint := .message }

def resolveRaceFallback (action : Action) (err : RaceErrorKind) (caps : Capabilities) :
    Option EncodedRequest :=
  match action, err with
  | .steer, .steerTurnFinished
  | .steer, .steerTurnStopping
  | .steer, .steerPlanOnly
  | .steer, .steerBusy
  | .steer, .steerNotReady
  | .steer, .steerGoalMustQueue =>
    some { endpoint := .message, preserveQueuePause := caps.queuePausePreservationSupported }
  | .sendNow, .directAgentRunning =>
    if caps.promptQueueStagingSupported then
      some { endpoint := .message, queueOnly := true }
    else if caps.queuePausePreservationSupported then
      some { endpoint := .message, preserveQueuePause := true }
    else
      some { endpoint := .message }
  | _, _ => none

/-- Runtime admission model matching `packages/runtime/src/agents/tasks/tasks.ts:sendEffect`. -/
def admitMessage (s : RuntimeState) (req : EncodedRequest) : AdmissionResult :=
  match req.endpoint with
  | .steer =>
    if s.running then
      { accepted := true
        started := false
        startedOnlyNewMessage := false
        nextQueueCount := s.queueCount
        nextQueuePaused := s.queuePaused }
    else
      { accepted := false
        started := false
        startedOnlyNewMessage := false
        nextQueueCount := s.queueCount
        nextQueuePaused := s.queuePaused }
  | .message =>
    if req.sendNow then
      if s.running then
        -- Raw HTTP rejects overlapping direct send with 409; client fallback stages safely.
        { accepted := false
          started := false
          startedOnlyNewMessage := false
          nextQueueCount := s.queueCount
          nextQueuePaused := s.queuePaused }
      else if s.botPaused then
        { accepted := true
          started := false
          startedOnlyNewMessage := false
          nextQueueCount := s.queueCount + 1
          nextQueuePaused := s.queuePaused }
      else
        { accepted := true
          started := true
          startedOnlyNewMessage := true
          nextQueueCount := s.queueCount
          nextQueuePaused := true }
    else
      let nextPaused :=
        if req.queueOnly then true
        else if !req.preserveQueuePause && !s.running then false
        else s.queuePaused
      let canStart :=
        !req.queueOnly && !s.botPaused && !s.running && !nextPaused &&
        (!req.preserveQueuePause || !(decide (s.queueCount > 0) && s.headPaused))
      if canStart then
        { accepted := true
          started := true
          startedOnlyNewMessage := s.queueCount == 0
          nextQueueCount := s.queueCount
          nextQueuePaused := nextPaused }
      else
        { accepted := true
          started := false
          startedOnlyNewMessage := false
          nextQueueCount := s.queueCount + 1
          nextQueuePaused := nextPaused }

-- ============================================================================
-- Machine-Checked Theorems
-- ============================================================================

/-- Running threads (normal or Bot) only allow Queue or Steer, never Send or SendNow. -/
theorem running_only_queue_or_steer (i : PolicyInput) (hRun : i.running = true) :
    ∀ a ∈ (resolveActions i).allowedActions, a = .queue ∨ a = .steer := by
  unfold resolveActions
  simp [hRun]
  cases i.stopping with
  | true =>
    simp
  | false =>
    cases canSteerOf i with
    | true =>
      intro a ha
      simp at ha
      exact ha
    | false =>
      simp

/-- While stopping a running turn, only Queue is allowed. -/
theorem running_stopping_only_queue (i : PolicyInput)
    (hRun : i.running = true) (hStop : i.stopping = true) :
    (resolveActions i).allowedActions = [.queue] ∧ (resolveActions i).defaultAction = .queue := by
  simp [resolveActions, hRun, hStop]

/-- An ordinary send never passes messages that already wait. Steer stays available on request. -/
theorem running_default_keeps_queue_order (i : PolicyInput)
    (hRun : i.running = true) (hQueue : i.queueCount > 0) :
    (resolveActions i).defaultAction = .queue := by
  have hNonzero : (i.queueCount == 0) = false := by simp; omega
  unfold resolveActions
  cases i.stopping <;> simp [hRun, hNonzero]

/-- Idle threads never expose Steer. -/
theorem idle_never_allows_steer (i : PolicyInput) (hIdle : i.running = false) :
    .steer ∉ (resolveActions i).allowedActions := by
  unfold resolveActions
  cases i.threadKind <;>
    cases i.botPaused <;>
    cases i.stoppedChildResume <;>
    cases hasPausedQueueOf i <;>
    cases i.caps.directMessageSupported <;>
    cases i.caps.promptQueueStagingSupported <;>
    by_cases hQ : i.queueCount > 0 <;>
    simp [hIdle, hQ]

/-- Not running + paused queue (including paused-empty!) allows SendNow or Queue on modern runtimes. -/
theorem idle_paused_only_sendNow_or_queue (i : PolicyInput)
    (hIdle : i.running = false)
    (hNotPausedBot : !(i.threadKind == .bot && i.botPaused) = true)
    (hNoChild : i.stoppedChildResume = false)
    (hPaused : hasPausedQueueOf i = true)
    (hDirect : i.caps.directMessageSupported = true)
    (hStage : i.caps.promptQueueStagingSupported = true) :
    (resolveActions i).allowedActions = [.sendNow, .queue] := by
  have hBotFalse : (i.threadKind == .bot && i.botPaused) = false := by
    cases h : (i.threadKind == .bot && i.botPaused) <;> simp_all
  simp [resolveActions, hIdle, hBotFalse, hNoChild, hPaused, hDirect, hStage]

/-- Not running + no queue (empty, unpaused) allows Send ONLY. -/
theorem idle_empty_only_send (i : PolicyInput)
    (hIdle : i.running = false)
    (hNotPausedBot : !(i.threadKind == .bot && i.botPaused) = true)
    (hNoPaused : hasPausedQueueOf i = false)
    (hEmpty : i.queueCount = 0) :
    (resolveActions i).allowedActions = [.send] ∧ (resolveActions i).defaultAction = .send := by
  have hBotFalse : (i.threadKind == .bot && i.botPaused) = false := by
    cases h : (i.threadKind == .bot && i.botPaused) <;> simp_all
  cases i.stoppedChildResume <;> simp [resolveActions, hIdle, hBotFalse, hNoPaused, hEmpty]

/-- Active (unpaused) Bot threads have exact policy parity with normal threads. -/
theorem enabled_bot_matches_normal_thread (i : PolicyInput) (hUnpaused : i.botPaused = false) :
    resolveActions { i with threadKind := .bot } = resolveActions { i with threadKind := .normal } := by
  simp [resolveActions, hasPausedQueueOf, canSteerOf, hUnpaused]

/-- Paused Bot threads when idle only allow Queue and never start execution. -/
theorem paused_bot_never_starts (i : PolicyInput) (s : RuntimeState)
    (hIdle : i.running = false)
    (hBot : i.threadKind = .bot)
    (hPaused : i.botPaused = true)
    (hStateIdle : s.running = false)
    (hStateBotPaused : s.botPaused = true) :
    let p := resolveActions i
    p.allowedActions = [.queue] ∧
    (admitMessage s (encodeRequest .queue p.bucket i.caps)).started = false := by
  have hp : (resolveActions i).bucket = .botPaused := by
    simp [resolveActions, hIdle, hBot, hPaused]
  have ha : (resolveActions i).allowedActions = [.queue] := by
    simp [resolveActions, hIdle, hBot, hPaused]
  refine ⟨ha, ?_⟩
  simp only [hp]
  unfold encodeRequest admitMessage
  cases i.caps.promptQueueStagingSupported <;>
    cases i.caps.queuePausePreservationSupported <;>
    simp [hStateIdle, hStateBotPaused]

/-- Staging via Queue on a paused queue (even paused-empty!) never starts or unpauses. -/
theorem paused_queue_stage_never_starts_or_unpauses (s : RuntimeState) (caps : Capabilities)
    (hStage : caps.promptQueueStagingSupported = true) :
    let res := admitMessage s (encodeRequest .queue .idlePausedQueue caps)
    res.accepted = true ∧ res.started = false ∧ res.nextQueuePaused = true ∧
    res.nextQueueCount = s.queueCount + 1 := by
  simp [encodeRequest, admitMessage, hStage]

/-- Send now on an idle paused queue runs only the new message and keeps held queue items paused. -/
theorem direct_sendNow_runs_only_new_message_and_keeps_queue_paused (s : RuntimeState)
    (caps : Capabilities)
    (hIdle : s.running = false)
    (hActive : s.botPaused = false) :
    let res := admitMessage s (encodeRequest .sendNow .idlePausedQueue caps)
    res.accepted = true ∧ res.started = true ∧ res.startedOnlyNewMessage = true ∧
    res.nextQueueCount = s.queueCount ∧ res.nextQueuePaused = true := by
  simp [encodeRequest, admitMessage, hIdle, hActive]

/-- Recoverable steer race fallback always preserves a concurrently paused queue. -/
theorem steer_fallback_preserves_queue_pause (s : RuntimeState) (caps : Capabilities)
    (err : RaceErrorKind)
    (hPauseCap : caps.queuePausePreservationSupported = true)
    (hPaused : s.queuePaused = true)
    (hRecoverable : err = .steerTurnFinished ∨ err = .steerTurnStopping ∨ err = .steerPlanOnly ∨
      err = .steerBusy ∨ err = .steerNotReady ∨ err = .steerGoalMustQueue) :
    ∃ req, resolveRaceFallback .steer err caps = some req ∧
      (admitMessage s req).accepted = true ∧
      (admitMessage s req).nextQueuePaused = true ∧
      (admitMessage s req).started = false := by
  rcases hRecoverable with rfl | rfl | rfl | rfl | rfl | rfl <;>
    exact ⟨{ endpoint := .message, preserveQueuePause := true },
      by simp [resolveRaceFallback, hPauseCap],
      by simp [admitMessage, hPaused],
      by simp [admitMessage, hPaused],
      by simp [admitMessage, hPaused]⟩

/-- SendNow rejected because a turn started concurrently automatically stages without error or overlap. -/
theorem sendNow_race_falls_back_to_stage_without_error (s : RuntimeState) (caps : Capabilities)
    (hRun : s.running = true)
    (hStage : caps.promptQueueStagingSupported = true) :
    ∃ req, resolveRaceFallback .sendNow .directAgentRunning caps = some req ∧
      (admitMessage s req).accepted = true ∧
      (admitMessage s req).started = false ∧
      (admitMessage s req).nextQueuePaused = true ∧
      (admitMessage s req).nextQueueCount = s.queueCount + 1 := by
  exact ⟨{ endpoint := .message, queueOnly := true },
    by simp [resolveRaceFallback, hStage],
    by simp [admitMessage, hRun],
    by simp [admitMessage, hRun],
    by simp [admitMessage, hRun],
    by simp [admitMessage, hRun]⟩

/-- The default action is always a member of allowedActions for every possible input. -/
theorem default_action_is_always_allowed (i : PolicyInput) :
    (resolveActions i).defaultAction ∈ (resolveActions i).allowedActions := by
  unfold resolveActions
  by_cases hRun : i.running = true
  · simp [hRun]
    cases i.stopping with
    | true => simp
    | false =>
      cases canSteerOf i with
      | true =>
        cases i.retryPreserveQueuePause <;> cases i.preferSteer <;>
          by_cases hQ : i.queueCount = 0 <;> simp [hQ]
      | false =>
        simp
  · simp only [hRun]
    by_cases hBot : (i.threadKind == .bot && i.botPaused) = true
    · simp [hBot]
    · simp only [hBot]
      by_cases hChild : i.stoppedChildResume = true
      · simp [hChild]
      · simp only [hChild]
        by_cases hPaused : hasPausedQueueOf i = true
        · simp [hPaused]
          cases i.caps.directMessageSupported <;>
            cases i.caps.promptQueueStagingSupported <;>
            cases hRetry : i.retryMode with
            | none =>
              cases i.retryPreserveQueuePause <;>
                cases i.stagingGapActive <;>
                cases i.isDraftStatus <;>
                cases i.hasMessages <;>
                by_cases hQ : i.queueCount > 0 <;>
                simp [hQ]
            | some m =>
              cases m <;>
                cases i.retryPreserveQueuePause <;>
                cases i.stagingGapActive <;>
                cases i.isDraftStatus <;>
                cases i.hasMessages <;>
                by_cases hQ : i.queueCount > 0 <;>
                simp [hQ]
        · simp only [hPaused]
          by_cases hQ : i.queueCount > 0 <;> simp [hQ]

-- ============================================================================
-- Deterministic JSONL Test Vector Emitter
-- ============================================================================

def threadKindJson : ThreadKind → String
  | .normal => "\"normal\""
  | .bot => "\"bot\""

def actionJson : Action → String
  | .send => "\"send\""
  | .sendNow => "\"sendNow\""
  | .queue => "\"queue\""
  | .steer => "\"steer\""

def composerModeJson : Option ComposerMode → String
  | none => "null"
  | some .queue => "\"queue\""
  | some .stage => "\"stage\""
  | some .direct => "\"direct\""
  | some .steer => "\"steer\""

def bucketJson : Bucket → String
  | .running => "\"running\""
  | .runningStopping => "\"running_stopping\""
  | .botPaused => "\"bot_paused\""
  | .idlePausedQueue => "\"idle_paused_queue\""
  | .idleDrainingQueue => "\"idle_draining_queue\""
  | .idleEmpty => "\"idle_empty\""

def endpointJson : Endpoint → String
  | .message => "\"/api/tasks/message\""
  | .steer => "\"/api/tasks/steer\""

def raceErrorJson : RaceErrorKind → String
  | .steerTurnFinished => "\"steer_turn_finished\""
  | .steerTurnStopping => "\"steer_turn_stopping\""
  | .steerPlanOnly => "\"steer_plan_only\""
  | .steerBusy => "\"steer_busy\""
  | .steerNotReady => "\"steer_not_ready\""
  | .steerGoalMustQueue => "\"steer_goal_must_queue\""
  | .directAgentRunning => "\"direct_agent_running\""
  | .nonRecoverable => "\"non_recoverable\""

def boolJson (b : Bool) : String := if b then "true" else "false"

def actionListJson (xs : List Action) : String :=
  "[" ++ String.intercalate "," (xs.map actionJson) ++ "]"

def optActionJson : Option Action → String
  | none => "null"
  | some a => actionJson a

def encodedReqJson (r : EncodedRequest) : String :=
  "{" ++
    "\"endpoint\":" ++ endpointJson r.endpoint ++ "," ++
    "\"sendNow\":" ++ boolJson r.sendNow ++ "," ++
    "\"queueOnly\":" ++ boolJson r.queueOnly ++ "," ++
    "\"preserveQueuePause\":" ++ boolJson r.preserveQueuePause ++
  "}"

def optEncodedReqJson : Option EncodedRequest → String
  | none => "null"
  | some r => encodedReqJson r

def capsJson (c : Capabilities) : String :=
  "{" ++
    "\"directMessageSupported\":" ++ boolJson c.directMessageSupported ++ "," ++
    "\"promptQueueStagingSupported\":" ++ boolJson c.promptQueueStagingSupported ++ "," ++
    "\"queuePausePreservationSupported\":" ++ boolJson c.queuePausePreservationSupported ++
  "}"

def fullCaps : Capabilities :=
  { directMessageSupported := true
    promptQueueStagingSupported := true
    queuePausePreservationSupported := true }

def stageOnlyCaps : Capabilities :=
  { directMessageSupported := false
    promptQueueStagingSupported := true
    queuePausePreservationSupported := true }

def legacyCaps : Capabilities :=
  { directMessageSupported := false
    promptQueueStagingSupported := false
    queuePausePreservationSupported := false }

def mkInput
    (threadKind : ThreadKind := .normal)
    (botPaused : Bool := false)
    (running : Bool := false)
    (stopping : Bool := false)
    (queueCount : Nat := 0)
    (queuePaused : Bool := false)
    (headPaused : Bool := false)
    (hasMessages : Bool := true)
    (isDraftStatus : Bool := false)
    (stagingGapActive : Bool := false)
    (hasTurnSettings : Bool := false)
    (planMode : Bool := false)
    (pendingSteer : Bool := false)
    (preferSteer : Bool := false)
    (retryMode : Option ComposerMode := none)
    (retryPreserveQueuePause : Bool := false)
    (stoppedChildResume : Bool := false)
    (caps : Capabilities := fullCaps) : PolicyInput :=
  { threadKind, botPaused, running, stopping, queueCount, queuePaused, headPaused,
    hasMessages, isDraftStatus, stagingGapActive, hasTurnSettings, planMode, pendingSteer,
    preferSteer, retryMode, retryPreserveQueuePause, stoppedChildResume, caps }

def renderPolicyCase (name : String) (i : PolicyInput) : String :=
  let p := resolveActions i
  let encodings := p.allowedActions.map fun a =>
    "{" ++
      "\"action\":" ++ actionJson a ++ "," ++
      "\"request\":" ++ encodedReqJson (encodeRequest a p.bucket i.caps i.stoppedChildResume) ++
    "}"
  "{" ++
    "\"kind\":\"policy\"," ++
    "\"name\":\"" ++ name ++ "\"," ++
    "\"input\":{" ++
      "\"threadKind\":" ++ threadKindJson i.threadKind ++ "," ++
      "\"botPaused\":" ++ boolJson i.botPaused ++ "," ++
      "\"running\":" ++ boolJson i.running ++ "," ++
      "\"stopping\":" ++ boolJson i.stopping ++ "," ++
      "\"queueCount\":" ++ toString i.queueCount ++ "," ++
      "\"queuePaused\":" ++ boolJson i.queuePaused ++ "," ++
      "\"headPaused\":" ++ boolJson i.headPaused ++ "," ++
      "\"hasMessages\":" ++ boolJson i.hasMessages ++ "," ++
      "\"isDraftStatus\":" ++ boolJson i.isDraftStatus ++ "," ++
      "\"stagingGapActive\":" ++ boolJson i.stagingGapActive ++ "," ++
      "\"hasTurnSettings\":" ++ boolJson i.hasTurnSettings ++ "," ++
      "\"planMode\":" ++ boolJson i.planMode ++ "," ++
      "\"pendingSteer\":" ++ boolJson i.pendingSteer ++ "," ++
      "\"preferredRunningAction\":" ++ (if i.preferSteer then "\"steer\"" else "\"queue\"") ++ "," ++
      "\"retryMode\":" ++ composerModeJson i.retryMode ++ "," ++
      "\"retryPreserveQueuePause\":" ++ boolJson i.retryPreserveQueuePause ++ "," ++
      "\"stoppedChildResume\":" ++ boolJson i.stoppedChildResume ++ "," ++
      "\"capabilities\":" ++ capsJson i.caps ++
    "}," ++
    "\"expected\":{" ++
      "\"bucket\":" ++ bucketJson p.bucket ++ "," ++
      "\"allowedActions\":" ++ actionListJson p.allowedActions ++ "," ++
      "\"defaultAction\":" ++ actionJson p.defaultAction ++ "," ++
      "\"alternateRunningAction\":" ++ optActionJson p.alternateRunningAction ++ "," ++
      "\"hasPausedQueue\":" ++ boolJson p.hasPausedQueue ++ "," ++
      "\"canSteer\":" ++ boolJson p.canSteer ++ "," ++
      "\"encodings\":[" ++ String.intercalate "," encodings ++ "]" ++
    "}" ++
  "}"

def renderRaceCase (name : String) (action : Action) (err : RaceErrorKind)
    (caps : Capabilities) (s : RuntimeState) : String :=
  let fb := resolveRaceFallback action err caps
  let admissionJson :=
    match fb with
    | none => "null"
    | some req =>
      let res := admitMessage s req
      "{" ++
        "\"accepted\":" ++ boolJson res.accepted ++ "," ++
        "\"started\":" ++ boolJson res.started ++ "," ++
        "\"startedOnlyNewMessage\":" ++ boolJson res.startedOnlyNewMessage ++ "," ++
        "\"nextQueueCount\":" ++ toString res.nextQueueCount ++ "," ++
        "\"nextQueuePaused\":" ++ boolJson res.nextQueuePaused ++
      "}"
  "{" ++
    "\"kind\":\"race\"," ++
    "\"name\":\"" ++ name ++ "\"," ++
    "\"action\":" ++ actionJson action ++ "," ++
    "\"errorKind\":" ++ raceErrorJson err ++ "," ++
    "\"capabilities\":" ++ capsJson caps ++ "," ++
    "\"runtimeState\":{" ++
      "\"running\":" ++ boolJson s.running ++ "," ++
      "\"botPaused\":" ++ boolJson s.botPaused ++ "," ++
      "\"queueCount\":" ++ toString s.queueCount ++ "," ++
      "\"queuePaused\":" ++ boolJson s.queuePaused ++ "," ++
      "\"headPaused\":" ++ boolJson s.headPaused ++
    "}," ++
    "\"expectedFallback\":" ++ optEncodedReqJson fb ++ "," ++
    "\"expectedAdmission\":" ++ admissionJson ++
  "}"

def policyCases : List (String × PolicyInput) :=
  [ ("normal_idle_empty", mkInput)
  , ("bot_active_idle_empty", mkInput (threadKind := .bot))
  , ("bot_paused_idle_empty", mkInput (threadKind := .bot) (botPaused := true))
  , ("normal_running_prefer_queue", mkInput (running := true))
  , ("normal_running_prefer_steer", mkInput (running := true) (preferSteer := true))
  , ("bot_active_running_prefer_steer", mkInput (threadKind := .bot) (running := true) (preferSteer := true))
  , ("bot_active_running_prefer_queue", mkInput (threadKind := .bot) (running := true))
  , ("normal_running_stopping", mkInput (running := true) (stopping := true) (preferSteer := true))
  , ("normal_running_turn_settings", mkInput (running := true) (hasTurnSettings := true) (preferSteer := true))
  , ("normal_running_plan_mode", mkInput (running := true) (planMode := true) (preferSteer := true))
  , ("normal_running_pending_steer", mkInput (running := true) (pendingSteer := true) (preferSteer := true))
  , ("normal_running_retry_preserve_pause", mkInput (running := true) (preferSteer := true) (retryPreserveQueuePause := true))
  , ("normal_running_prefer_steer_with_queue", mkInput (running := true) (queueCount := 1) (preferSteer := true))
  , ("normal_idle_paused_nonempty", mkInput (queueCount := 2) (queuePaused := true))
  , ("bot_active_idle_paused_nonempty", mkInput (threadKind := .bot) (queueCount := 2) (queuePaused := true))
  , ("normal_idle_head_paused", mkInput (queueCount := 2) (headPaused := true))
  , ("normal_idle_paused_empty", mkInput (queueCount := 0) (queuePaused := true))
  , ("bot_active_idle_paused_empty", mkInput (threadKind := .bot) (queueCount := 0) (queuePaused := true))
  , ("normal_draft_paused_staging_before_first_turn", mkInput (queueCount := 1) (queuePaused := true) (hasMessages := false) (isDraftStatus := true))
  , ("normal_idle_paused_staging_gap", mkInput (queueCount := 0) (stagingGapActive := true))
  , ("normal_idle_paused_stage_only_runtime", mkInput (queueCount := 1) (queuePaused := true) (caps := stageOnlyCaps))
  , ("normal_idle_paused_legacy_runtime", mkInput (queueCount := 1) (queuePaused := true) (caps := legacyCaps))
  , ("normal_idle_draining_queue", mkInput (queueCount := 2) (queuePaused := false) (headPaused := false))
  , ("normal_idle_stopped_child_resume", mkInput (queueCount := 1) (queuePaused := true) (stoppedChildResume := true))
  , ("normal_idle_paused_retry_stage", mkInput (queueCount := 1) (queuePaused := true) (retryMode := some .stage))
  , ("normal_idle_paused_retry_direct", mkInput (queueCount := 1) (queuePaused := true) (hasMessages := false) (isDraftStatus := true) (retryMode := some .direct))
  ]

def raceCases : List (String × Action × RaceErrorKind × Capabilities × RuntimeState) :=
  [ ("steer_finished_into_idle_unpaused", .steer, .steerTurnFinished, fullCaps,
      { running := false, botPaused := false, queueCount := 0, queuePaused := false, headPaused := false })
  , ("steer_finished_into_idle_paused", .steer, .steerTurnFinished, fullCaps,
      { running := false, botPaused := false, queueCount := 1, queuePaused := true, headPaused := false })
  , ("steer_finished_into_paused_empty", .steer, .steerTurnFinished, fullCaps,
      { running := false, botPaused := false, queueCount := 0, queuePaused := true, headPaused := false })
  , ("steer_while_stopping", .steer, .steerTurnStopping, fullCaps,
      { running := true, botPaused := false, queueCount := 0, queuePaused := true, headPaused := false })
  , ("steer_while_plan_only", .steer, .steerPlanOnly, fullCaps,
      { running := true, botPaused := false, queueCount := 0, queuePaused := false, headPaused := false })
  , ("steer_while_busy", .steer, .steerBusy, fullCaps,
      { running := true, botPaused := false, queueCount := 1, queuePaused := false, headPaused := false })
  , ("steer_provider_not_ready", .steer, .steerNotReady, fullCaps,
      { running := true, botPaused := false, queueCount := 0, queuePaused := false, headPaused := false })
  , ("steer_goal_must_queue", .steer, .steerGoalMustQueue, fullCaps,
      { running := true, botPaused := false, queueCount := 0, queuePaused := false, headPaused := false })
  , ("sendNow_while_agent_started", .sendNow, .directAgentRunning, fullCaps,
      { running := true, botPaused := false, queueCount := 1, queuePaused := true, headPaused := false })
  , ("sendNow_while_agent_started_no_stage_cap", .sendNow, .directAgentRunning,
      { directMessageSupported := true, promptQueueStagingSupported := false, queuePausePreservationSupported := true },
      { running := true, botPaused := false, queueCount := 1, queuePaused := true, headPaused := false })
  , ("steer_non_recoverable", .steer, .nonRecoverable, fullCaps,
      { running := false, botPaused := false, queueCount := 0, queuePaused := false, headPaused := false })
  , ("sendNow_non_recoverable", .sendNow, .nonRecoverable, fullCaps,
      { running := false, botPaused := false, queueCount := 1, queuePaused := true, headPaused := false })
  ]

def main : IO Unit := do
  for (name, input) in policyCases do
    IO.println (renderPolicyCase name input)
  for (name, action, err, caps, state) in raceCases do
    IO.println (renderRaceCase name action err caps state)

end Dovo.ThreadActions

def main : IO Unit := Dovo.ThreadActions.main
