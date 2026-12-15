-------------------------- MODULE LiveSyncDecode --------------------------
EXTENDS Naturals

CONSTANTS CatchFilterThrows, SurfaceBaselineError
VARIABLES phase, online, attempts, surfacedError, silentConnectingLoop

Init ==
  /\ phase = "connecting"
  /\ online = FALSE
  /\ attempts = 0
  /\ surfacedError = FALSE
  /\ silentConnectingLoop = FALSE

ReceiveValidBaseline ==
  /\ attempts < 3
  /\ phase' = "live"
  /\ online' = TRUE
  /\ attempts' = attempts + 1
  /\ surfacedError' = FALSE
  /\ UNCHANGED silentConnectingLoop

ReceiveBaselineSchemaError ==
  /\ ~online
  /\ attempts < 3
  /\ attempts' = attempts + 1
  /\ IF SurfaceBaselineError
     THEN /\ phase' = "errored"
          /\ surfacedError' = TRUE
          /\ UNCHANGED silentConnectingLoop
     ELSE /\ phase' = "connecting"
          /\ surfacedError' = FALSE
          /\ silentConnectingLoop' = TRUE
  /\ UNCHANGED online

ReceiveBaselineFilterThrow ==
  /\ ~online
  /\ attempts < 3
  /\ attempts' = attempts + 1
  /\ IF CatchFilterThrows /\ SurfaceBaselineError
     THEN /\ phase' = "errored"
          /\ surfacedError' = TRUE
          /\ UNCHANGED silentConnectingLoop
     ELSE /\ phase' = "connecting"
          /\ surfacedError' = FALSE
          /\ silentConnectingLoop' = TRUE
  /\ UNCHANGED online

ReceiveDeltaGapWhileLive ==
  /\ online
  /\ attempts < 3
  /\ attempts' = attempts + 1
  /\ phase' = "reconnecting"
  /\ online' = FALSE
  /\ UNCHANGED <<surfacedError, silentConnectingLoop>>

Next ==
  \/ ReceiveValidBaseline
  \/ ReceiveBaselineSchemaError
  \/ ReceiveBaselineFilterThrow
  \/ ReceiveDeltaGapWhileLive
  \/ UNCHANGED <<phase, online, attempts, surfacedError, silentConnectingLoop>>

Spec ==
  Init /\ [][Next]_<<phase, online, attempts, surfacedError, silentConnectingLoop>>

NoSilentConnectingLoop ==
  ~silentConnectingLoop
=============================================================================
