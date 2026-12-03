------------------------- MODULE SharedThreadWriter -------------------------
EXTENDS Naturals

CONSTANTS CheckEnableEpoch
VARIABLES epoch, inFlightGen1, inFlightGen2, dbState, dbGen, taskDeleted, closed,
          stoppedSinceEnable, resurrected, regressedGen

Init ==
  /\ epoch = 0
  /\ inFlightGen1 = 0
  /\ inFlightGen2 = 0
  /\ dbState = "none"
  /\ dbGen = 0
  /\ taskDeleted = FALSE
  /\ closed = FALSE
  /\ stoppedSinceEnable = FALSE
  /\ resurrected = FALSE
  /\ regressedGen = FALSE

StartEnableGen1 ==
  /\ ~closed /\ ~taskDeleted /\ inFlightGen1 = 0 /\ inFlightGen2 = 0 /\ dbGen < 2 /\ epoch < 4
  /\ epoch' = epoch + 1
  /\ inFlightGen1' = epoch + 1
  /\ stoppedSinceEnable' = FALSE
  /\ UNCHANGED <<inFlightGen2, dbState, dbGen, taskDeleted, closed, resurrected, regressedGen>>

StartEnableGen2 ==
  /\ ~closed /\ ~taskDeleted /\ inFlightGen2 = 0 /\ epoch < 4
  /\ epoch' = epoch + 1
  /\ inFlightGen2' = epoch + 1
  /\ stoppedSinceEnable' = FALSE
  /\ UNCHANGED <<inFlightGen1, dbState, dbGen, taskDeleted, closed, resurrected, regressedGen>>

FinishEnableGen1 ==
  /\ inFlightGen1 > 0
  /\ inFlightGen1' = 0
  /\ IF CheckEnableEpoch /\ (closed \/ taskDeleted \/ inFlightGen1 # epoch)
     THEN UNCHANGED <<epoch, inFlightGen2, dbState, dbGen, taskDeleted, closed,
                      stoppedSinceEnable, resurrected, regressedGen>>
     ELSE /\ dbState' = "active"
          /\ dbGen' = 1
          /\ resurrected' = (resurrected \/ closed \/ taskDeleted \/ stoppedSinceEnable)
          /\ regressedGen' = (regressedGen \/ (dbGen = 2))
          /\ UNCHANGED <<epoch, inFlightGen2, taskDeleted, closed, stoppedSinceEnable>>

FinishEnableGen2 ==
  /\ inFlightGen2 > 0
  /\ inFlightGen2' = 0
  /\ IF CheckEnableEpoch /\ (closed \/ taskDeleted \/ inFlightGen2 # epoch)
     THEN UNCHANGED <<epoch, inFlightGen1, dbState, dbGen, taskDeleted, closed,
                      stoppedSinceEnable, resurrected, regressedGen>>
     ELSE /\ dbState' = "active"
          /\ dbGen' = 2
          /\ resurrected' = (resurrected \/ closed \/ taskDeleted \/ stoppedSinceEnable)
          /\ UNCHANGED <<epoch, inFlightGen1, taskDeleted, closed, stoppedSinceEnable, regressedGen>>

Stop ==
  /\ ~taskDeleted /\ epoch < 4
  /\ epoch' = epoch + 1
  /\ dbState' = IF dbState = "active" THEN "paused" ELSE dbState
  /\ stoppedSinceEnable' = TRUE
  /\ UNCHANGED <<inFlightGen1, inFlightGen2, dbGen, taskDeleted, closed, resurrected, regressedGen>>

DeleteTask ==
  /\ ~taskDeleted /\ epoch < 4
  /\ epoch' = epoch + 1
  /\ taskDeleted' = TRUE
  /\ dbState' = "none"
  /\ stoppedSinceEnable' = TRUE
  /\ UNCHANGED <<inFlightGen1, inFlightGen2, dbGen, closed, resurrected, regressedGen>>

Dispose ==
  /\ ~closed /\ epoch < 4
  /\ epoch' = epoch + 1
  /\ closed' = TRUE
  /\ stoppedSinceEnable' = TRUE
  /\ UNCHANGED <<inFlightGen1, inFlightGen2, dbState, dbGen, taskDeleted, resurrected, regressedGen>>

Next ==
  \/ StartEnableGen1
  \/ StartEnableGen2
  \/ FinishEnableGen1
  \/ FinishEnableGen2
  \/ Stop
  \/ DeleteTask
  \/ Dispose
  \/ UNCHANGED <<epoch, inFlightGen1, inFlightGen2, dbState, dbGen, taskDeleted, closed,
                 stoppedSinceEnable, resurrected, regressedGen>>

Spec ==
  Init /\ [][Next]_<<epoch, inFlightGen1, inFlightGen2, dbState, dbGen, taskDeleted, closed,
                     stoppedSinceEnable, resurrected, regressedGen>>

StoppedOrDeletedWriterNeverResurrects ==
  ~resurrected

OlderGenerationNeverOverwritesNewer ==
  ~regressedGen
=============================================================================
