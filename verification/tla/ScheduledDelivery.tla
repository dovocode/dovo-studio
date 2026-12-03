------------------------ MODULE ScheduledDelivery ------------------------

CONSTANTS GuardShutdown, GuardSpendPause
VARIABLES kind, inFlight, stopping, outcome, disposition, queuePaused

Init ==
  /\ kind \in {"followUp", "chain"}
  /\ inFlight = TRUE
  /\ stopping = FALSE
  /\ outcome = "rejected"
  /\ disposition = "pending"
  /\ queuePaused = FALSE

Shutdown ==
  /\ inFlight
  /\ ~stopping
  /\ stopping' = TRUE
  /\ UNCHANGED <<kind, inFlight, outcome, disposition, queuePaused>>

AcceptSubmission ==
  /\ inFlight
  /\ outcome = "rejected"
  /\ outcome' = "accepted"
  /\ UNCHANGED <<kind, inFlight, stopping, disposition, queuePaused>>

HoldForSpend ==
  /\ inFlight
  /\ kind = "chain"
  /\ outcome = "rejected"
  /\ outcome' = "spendHeld"
  /\ UNCHANGED <<kind, inFlight, stopping, disposition, queuePaused>>

FinishAttempt ==
  /\ inFlight
  /\ inFlight' = FALSE
  /\ disposition' =
       IF (GuardShutdown /\ stopping) \/ (GuardSpendPause /\ outcome = "spendHeld")
       THEN "pending"
       ELSE IF outcome = "accepted" THEN "delivered" ELSE "failed"
  /\ queuePaused' = (kind = "chain" /\ disposition' = "failed")
  /\ UNCHANGED <<kind, stopping, outcome>>

Next ==
  \/ Shutdown
  \/ AcceptSubmission
  \/ HoldForSpend
  \/ FinishAttempt
  \/ UNCHANGED <<kind, inFlight, stopping, outcome, disposition, queuePaused>>

Spec ==
  Init /\ [][Next]_<<kind, inFlight, stopping, outcome, disposition, queuePaused>>

ShutdownPreservesPendingDelivery ==
  stopping => (disposition = "pending" /\ ~queuePaused)

SpendPausePreservesChain ==
  outcome = "spendHeld" => (disposition = "pending" /\ ~queuePaused)

AcceptedSubmissionIsNotFailed ==
  outcome = "accepted" => disposition # "failed"

OnlyFailedChainPausesQueue ==
  queuePaused <=> (kind = "chain" /\ disposition = "failed")
=============================================================================
