/-
Formal model of Dovo Studio's unified Attention & Triage Inbox projection.
Mirrors `attentionPriority`, `shouldIncludeTaskFinishedTurn`,
`isAttentionDismissed`, `projectBotHomeAttention`, and `planAttentionBulkAction`
in `packages/protocol/src/tasks/attention-inbox.ts`.
-/

namespace AttentionInbox

inductive Kind where
  | approval
  | question
  | accessRequest
  | botItemDecision
  | spendLimitHold
  | routineReview
  | reviewedActionCard
  | routineFailure
  | finishedTurn
  deriving DecidableEq, Repr

def priority : Kind → Nat
  | .approval => 0
  | .question => 0
  | .accessRequest => 1
  | .botItemDecision => 1
  | .spendLimitHold => 2
  | .routineReview => 2
  | .reviewedActionCard => 3
  | .routineFailure => 4
  | .finishedTurn => 5

inductive TaskStatus where
  | running
  | queued
  | done
  | review
  | cancelled
  deriving DecidableEq, Repr

structure TaskFlags where
  status : TaskStatus
  hasActiveRun : Bool
  archived : Bool
  settled : Bool
  snoozed : Bool
  isChildOrWorker : Bool
  unread : Bool
  deriving DecidableEq, Repr

def includeFinishedTurn (t : TaskFlags) : Bool :=
  !t.archived && !t.settled && !t.snoozed && !t.isChildOrWorker && !t.hasActiveRun &&
  (t.status == .done || t.status == .review) && t.unread

def isVisibleAfterDismiss (entryRev dismissedRev : Nat) (hasDismissed : Bool) : Bool :=
  !(hasDismissed && entryRev == dismissedRev)

def includeInBotHome (sameRuntime sameBotFamily : Bool) (k : Kind) : Bool :=
  sameRuntime && sameBotFamily && (k != .finishedTurn)

inductive BulkAction where
  | markRead
  | dismiss
  | snooze
  | settle
  deriving DecidableEq, Repr

structure BulkTarget where
  isBot : Bool
  offline : Bool
  canSettle : Bool
  canSnooze : Bool
  deriving DecidableEq, Repr

def bulkAllows (a : BulkAction) (t : BulkTarget) : Bool :=
  match a with
  | .markRead => true
  | .dismiss => true
  | .settle => !t.offline && !t.isBot && t.canSettle
  | .snooze => !t.offline && !t.isBot && t.canSnooze

theorem approval_outranks_decision_failure_finished :
    priority .approval < priority .botItemDecision ∧
    priority .botItemDecision < priority .routineFailure ∧
    priority .routineFailure < priority .finishedTurn := by
  decide

theorem active_or_child_excluded (t : TaskFlags)
    (h : t.hasActiveRun = true ∨ t.isChildOrWorker = true ∨ t.status = .running) :
    includeFinishedTurn t = false := by
  rcases h with h1 | h2 | h3
  · simp [includeFinishedTurn, h1]
  · simp [includeFinishedTurn, h2]
  · simp [includeFinishedTurn, h3]

theorem newer_revision_not_dismissed (rev1 rev2 : Nat) (h : rev1 ≠ rev2) :
    isVisibleAfterDismiss rev2 rev1 true = true := by
  simp [isVisibleAfterDismiss, Ne.symm h]

theorem bot_home_excludes_finished_turns (sr sb : Bool) :
    includeInBotHome sr sb .finishedTurn = false := by
  simp [includeInBotHome]

theorem bulk_settle_never_settles_bots (t : BulkTarget) (h : t.isBot = true) :
    bulkAllows .settle t = false := by
  simp [bulkAllows, h]

theorem bulk_snooze_never_snoozes_offline (t : BulkTarget) (h : t.offline = true) :
    bulkAllows .snooze t = false := by
  simp [bulkAllows, h]

private def kindStr : Kind → String
  | .approval => "approval"
  | .question => "question"
  | .accessRequest => "access-request"
  | .botItemDecision => "bot-item-decision"
  | .spendLimitHold => "spend-limit-hold"
  | .routineReview => "routine-review"
  | .reviewedActionCard => "reviewed-action-card"
  | .routineFailure => "routine-failure"
  | .finishedTurn => "finished-turn"

private def statusStr : TaskStatus → String
  | .running => "running"
  | .queued => "queued"
  | .done => "done"
  | .review => "review"
  | .cancelled => "cancelled"

private def actionStr : BulkAction → String
  | .markRead => "mark-read"
  | .dismiss => "dismiss"
  | .snooze => "snooze"
  | .settle => "settle"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  let kinds : List Kind := [
    .approval, .question, .accessRequest, .botItemDecision,
    .spendLimitHold, .routineReview, .reviewedActionCard, .routineFailure, .finishedTurn
  ]
  for k in kinds do
    IO.println ("{\"case\":\"priority\",\"kind\":\"" ++ kindStr k ++
      "\",\"expectedPriority\":" ++ toString (priority k) ++
      ",\"expectedBotHome\":" ++ boolStr (includeInBotHome true true k) ++ "}")

  let statuses : List TaskStatus := [.running, .queued, .done, .review, .cancelled]
  for st in statuses do
    for child in [false, true] do
      for active in [false, true] do
        let t : TaskFlags := {
          status := st, hasActiveRun := active, archived := false,
          settled := false, snoozed := false, isChildOrWorker := child, unread := true
        }
        IO.println ("{\"case\":\"finished\",\"status\":\"" ++ statusStr st ++
          "\",\"isChildOrWorker\":" ++ boolStr child ++
          ",\"hasActiveRun\":" ++ boolStr active ++
          ",\"expectedInclude\":" ++ boolStr (includeFinishedTurn t) ++ "}")

  let actions : List BulkAction := [.markRead, .dismiss, .snooze, .settle]
  for a in actions do
    for isBot in [false, true] do
      for offline in [false, true] do
        for canAct in [false, true] do
          let target : BulkTarget := {
            isBot := isBot, offline := offline, canSettle := canAct, canSnooze := canAct
          }
          IO.println ("{\"case\":\"bulk\",\"action\":\"" ++ actionStr a ++
            "\",\"isBot\":" ++ boolStr isBot ++
            ",\"offline\":" ++ boolStr offline ++
            ",\"canAct\":" ++ boolStr canAct ++
            ",\"expectedAllowed\":" ++ boolStr (bulkAllows a target) ++ "}")

end AttentionInbox

def main : IO Unit := AttentionInbox.main
