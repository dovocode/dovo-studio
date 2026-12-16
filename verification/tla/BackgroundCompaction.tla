----------------------- MODULE BackgroundCompaction -----------------------
EXTENDS Naturals

CONSTANTS CheckEpochBeforeSwap, AppendDeltaBeforeSwap
VARIABLES sessionEpoch, attemptEpoch, liveMessages,
          forkState, forkSessionEpoch, forkAttemptEpoch, forkCutMessages,
          staleSwapOccurred, deltaDropped

Init ==
  /\ sessionEpoch = 1
  /\ attemptEpoch = 1
  /\ liveMessages = 1
  /\ forkState = "idle"
  /\ forkSessionEpoch = 0
  /\ forkAttemptEpoch = 0
  /\ forkCutMessages = 0
  /\ staleSwapOccurred = FALSE
  /\ deltaDropped = FALSE

StartFork ==
  /\ forkState = "idle"
  /\ forkState' = "preparing"
  /\ forkSessionEpoch' = sessionEpoch
  /\ forkAttemptEpoch' = attemptEpoch
  /\ forkCutMessages' = liveMessages
  /\ UNCHANGED <<sessionEpoch, attemptEpoch, liveMessages, staleSwapOccurred, deltaDropped>>

FinishFork ==
  /\ forkState = "preparing"
  /\ forkState' = "ready"
  /\ UNCHANGED <<sessionEpoch, attemptEpoch, liveMessages, forkSessionEpoch, forkAttemptEpoch, forkCutMessages, staleSwapOccurred, deltaDropped>>

AppendLiveMessage ==
  /\ liveMessages < 3
  /\ liveMessages' = liveMessages + 1
  /\ UNCHANGED <<sessionEpoch, attemptEpoch, forkState, forkSessionEpoch, forkAttemptEpoch, forkCutMessages, staleSwapOccurred, deltaDropped>>

AdvanceAttemptOrSession ==
  /\ attemptEpoch < 2
  /\ attemptEpoch' = attemptEpoch + 1
  /\ UNCHANGED <<sessionEpoch, liveMessages, forkState, forkSessionEpoch, forkAttemptEpoch, forkCutMessages, staleSwapOccurred, deltaDropped>>

SwapAtTurnBoundary ==
  /\ forkState = "ready"
  /\ LET epochOk == (forkSessionEpoch = sessionEpoch /\ forkAttemptEpoch = attemptEpoch)
         hasDelta == liveMessages > forkCutMessages
     IN
       IF CheckEpochBeforeSwap /\ ~epochOk
       THEN
         /\ forkState' = "idle"
         /\ UNCHANGED <<sessionEpoch, attemptEpoch, liveMessages, forkSessionEpoch, forkAttemptEpoch, forkCutMessages, staleSwapOccurred, deltaDropped>>
       ELSE
         /\ forkState' = "idle"
         /\ staleSwapOccurred' = (staleSwapOccurred \/ ~epochOk)
         /\ deltaDropped' = (deltaDropped \/ (~AppendDeltaBeforeSwap /\ hasDelta))
         /\ UNCHANGED <<sessionEpoch, attemptEpoch, liveMessages, forkSessionEpoch, forkAttemptEpoch, forkCutMessages>>

Next ==
  \/ StartFork
  \/ FinishFork
  \/ AppendLiveMessage
  \/ AdvanceAttemptOrSession
  \/ SwapAtTurnBoundary
  \/ UNCHANGED <<sessionEpoch, attemptEpoch, liveMessages, forkState, forkSessionEpoch, forkAttemptEpoch, forkCutMessages, staleSwapOccurred, deltaDropped>>

Spec ==
  Init /\ [][Next]_<<sessionEpoch, attemptEpoch, liveMessages, forkState, forkSessionEpoch, forkAttemptEpoch, forkCutMessages, staleSwapOccurred, deltaDropped>>

StaleForkNeverSwaps ==
  ~staleSwapOccurred

PostForkDeltaNeverDropped ==
  ~deltaDropped
=============================================================================
