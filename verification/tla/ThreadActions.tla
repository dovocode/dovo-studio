---- MODULE ThreadActions ----
(*
 * TLA+ specification of concurrent thread send / steer / queue transitions across
 * two clients (desktop + mobile) racing against normal and Bot thread state changes.
 *
 * Proves:
 *   1. SingleActiveTurn: at most one run executes at a time.
 *   2. NoIdleSteerDelivered: steering never applies to an idle thread.
 *   3. PausedQueueNeverSilentlyResumed: staging, running-queue, and steer-fallback
 *      never clear queuePaused or drain held items (including paused-empty queues).
 *   4. PausedBotNeverStarts: a paused Bot never starts execution.
 *   5. NoUserFacingRaceError: recoverable steer and sendNow races recover
 *      automatically using the same messageId instead of surfacing HTTP 409 review.
 *   6. AtMostOnceAdmission: retries and race fallbacks never admit a message twice.
 *)

EXTENDS Naturals

CONSTANTS
  PreservePauseOnSteerFallback,
  FallbackOnSendNowRace,
  StagePreservesPause,
  EnforceBotPauseGuard

VARIABLES
  status,                 \* "idle" | "running" | "stopping"
  activeRuns,             \* 0 | 1 | 2
  botPaused,              \* BOOLEAN
  queueCount,             \* 0..3
  queuePaused,            \* BOOLEAN
  headPaused,             \* BOOLEAN
  pendingSteer,           \* BOOLEAN
  client1Sent,            \* BOOLEAN (tracks idempotent messageId m1)
  client2Sent,            \* BOOLEAN (tracks idempotent messageId m2)
  admitted1,              \* 0..2
  admitted2,              \* 0..2
  idleSteerApplied,       \* BOOLEAN (must stay FALSE)
  silentUnpause,          \* BOOLEAN (must stay FALSE)
  startedWhileBotPaused,  \* BOOLEAN (must stay FALSE)
  userFacingRace409       \* BOOLEAN (must stay FALSE)

vars == <<status, activeRuns, botPaused, queueCount, queuePaused, headPaused,
          pendingSteer, client1Sent, client2Sent, admitted1, admitted2,
          idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

MaxQueue == 3

Init ==
  /\ status = "idle"
  /\ activeRuns = 0
  /\ botPaused \in BOOLEAN
  /\ queueCount \in {0, 1}
  /\ queuePaused \in BOOLEAN
  /\ headPaused \in IF queueCount > 0 THEN BOOLEAN ELSE {FALSE}
  /\ pendingSteer = FALSE
  /\ client1Sent = FALSE
  /\ client2Sent = FALSE
  /\ admitted1 = 0
  /\ admitted2 = 0
  /\ idleSteerApplied = FALSE
  /\ silentUnpause = FALSE
  /\ startedWhileBotPaused = FALSE
  /\ userFacingRace409 = FALSE

\* ---- Runtime background & explicit queue transitions ----

PauseQueue ==
  /\ ~queuePaused
  /\ queuePaused' = TRUE
  /\ UNCHANGED <<status, activeRuns, botPaused, queueCount, headPaused, pendingSteer,
                 client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

ResumeQueue ==
  /\ queuePaused \/ (queueCount > 0 /\ headPaused)
  /\ queuePaused' = FALSE
  /\ headPaused' = FALSE
  /\ IF status = "idle" /\ queueCount > 0 /\ ~botPaused
       THEN /\ status' = "running"
            /\ activeRuns' = activeRuns + 1
            /\ queueCount' = queueCount - 1
       ELSE /\ UNCHANGED <<status, activeRuns, queueCount>>
  /\ UNCHANGED <<botPaused, pendingSteer, client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

RemoveLastPausedItem ==
  \* Produces the paused-empty state (queuePaused = TRUE, queueCount = 0).
  /\ queueCount = 1
  /\ queuePaused
  /\ queueCount' = 0
  /\ headPaused' = FALSE
  /\ UNCHANGED <<status, activeRuns, botPaused, queuePaused, pendingSteer,
                 client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

ToggleBotPaused ==
  /\ botPaused' = ~botPaused
  /\ UNCHANGED <<status, activeRuns, queueCount, queuePaused, headPaused, pendingSteer,
                 client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

StartStopping ==
  /\ status = "running"
  /\ status' = "stopping"
  /\ queuePaused' = TRUE
  /\ UNCHANGED <<activeRuns, botPaused, queueCount, headPaused, pendingSteer,
                 client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

FinishTurn ==
  /\ status \in {"running", "stopping"}
  /\ activeRuns > 0
  /\ pendingSteer' = FALSE
  /\ IF status = "running" /\ ~queuePaused /\ ~headPaused /\ queueCount > 0 /\ ~botPaused
       THEN \* Drain next queued item automatically in FIFO order
            /\ status' = "running"
            /\ activeRuns' = activeRuns
            /\ queueCount' = queueCount - 1
            /\ headPaused' = FALSE
       ELSE /\ status' = "idle"
            /\ activeRuns' = activeRuns - 1
            /\ UNCHANGED <<queueCount, headPaused>>
  /\ UNCHANGED <<botPaused, queuePaused, client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

CompleteSteer ==
  /\ pendingSteer
  /\ pendingSteer' = FALSE
  /\ UNCHANGED <<status, activeRuns, botPaused, queueCount, queuePaused, headPaused,
                 client1Sent, client2Sent, admitted1, admitted2,
                 idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>

\* ---- Client action helper: admits message idempotently (client 1 or client 2) ----

AdmitClient(c) ==
  IF c = 1
    THEN /\ client1Sent' = TRUE
         /\ admitted1' = IF client1Sent THEN admitted1 ELSE admitted1 + 1
         /\ UNCHANGED <<client2Sent, admitted2>>
    ELSE /\ client2Sent' = TRUE
         /\ admitted2' = IF client2Sent THEN admitted2 ELSE admitted2 + 1
         /\ UNCHANGED <<client1Sent, admitted1>>

AlreadyAdmitted(c) ==
  IF c = 1 THEN client1Sent ELSE client2Sent

\* 1. Idle + no queue: Send (always sends preserveQueuePause = TRUE so a concurrent pause is respected).
ClientSendIdleEmpty(c) ==
  /\ ~AlreadyAdmitted(c)
  /\ queueCount < MaxQueue
  /\ AdmitClient(c)
  /\ LET canStart ==
           /\ status = "idle"
           /\ ~queuePaused
           /\ ~(queueCount > 0 /\ headPaused)
           /\ IF EnforceBotPauseGuard THEN ~botPaused ELSE TRUE
     IN IF canStart
          THEN /\ status' = "running"
               /\ activeRuns' = activeRuns + 1
               /\ startedWhileBotPaused' = (startedWhileBotPaused \/ botPaused)
               /\ UNCHANGED <<queueCount, queuePaused, headPaused>>
          ELSE /\ queueCount' = queueCount + 1
               /\ UNCHANGED <<status, activeRuns, queuePaused, headPaused, startedWhileBotPaused>>
  /\ UNCHANGED <<botPaused, pendingSteer, idleSteerApplied, silentUnpause, userFacingRace409>>

\* 2. Idle + paused queue (or paused-empty): Send now (runs only new message, preserves held queue).
\*    If a run started concurrently, automatically falls back to staging with the same messageId!
ClientSendNow(c) ==
  /\ ~AlreadyAdmitted(c)
  /\ queueCount < MaxQueue
  /\ IF status = "idle"
       THEN IF EnforceBotPauseGuard /\ botPaused
              THEN \* Paused Bot never offers SendNow; if reached via stale snapshot, stages safely.
                   /\ AdmitClient(c)
                   /\ queueCount' = queueCount + 1
                   /\ queuePaused' = TRUE
                   /\ UNCHANGED <<status, activeRuns, headPaused, startedWhileBotPaused, userFacingRace409>>
              ELSE /\ AdmitClient(c)
                   /\ status' = "running"
                   /\ activeRuns' = activeRuns + 1
                   /\ queuePaused' = TRUE
                   /\ startedWhileBotPaused' = (startedWhileBotPaused \/ botPaused)
                   /\ UNCHANGED <<queueCount, headPaused, userFacingRace409>>
       ELSE \* Race: turn started while client clicked SendNow!
            IF FallbackOnSendNowRace
              THEN \* Automatic fallback: re-submit same messageId with queueOnly = TRUE!
                   /\ AdmitClient(c)
                   /\ queueCount' = queueCount + 1
                   /\ queuePaused' = TRUE
                   /\ UNCHANGED <<status, activeRuns, headPaused, startedWhileBotPaused, userFacingRace409>>
              ELSE \* Broken behavior: dump HTTP 409 onto user!
                   /\ userFacingRace409' = TRUE
                   /\ UNCHANGED <<status, activeRuns, queueCount, queuePaused, headPaused,
                                  client1Sent, client2Sent, admitted1, admitted2, startedWhileBotPaused>>
  /\ UNCHANGED <<botPaused, pendingSteer, idleSteerApplied, silentUnpause>>

\* 3. Idle + paused queue OR paused Bot: Stage / Add to queue (queueOnly = TRUE).
ClientStage(c) ==
  /\ ~AlreadyAdmitted(c)
  /\ queueCount < MaxQueue
  /\ AdmitClient(c)
  /\ IF StagePreservesPause
       THEN /\ queueCount' = queueCount + 1
            /\ queuePaused' = TRUE
            /\ UNCHANGED <<status, activeRuns, headPaused, silentUnpause, startedWhileBotPaused>>
       ELSE \* Broken behavior (P0 Bug #4): omitting queueOnly/preserveQueuePause unpauses!
            /\ IF queuePaused /\ status = "idle"
                 THEN /\ silentUnpause' = TRUE
                      /\ queuePaused' = FALSE
                      /\ headPaused' = FALSE
                      /\ IF ~botPaused
                           THEN /\ status' = "running"
                                /\ activeRuns' = activeRuns + 1
                                /\ UNCHANGED <<queueCount>>
                           ELSE /\ queueCount' = queueCount + 1
                                /\ UNCHANGED <<status, activeRuns>>
                      /\ UNCHANGED <<startedWhileBotPaused>>
                 ELSE /\ queueCount' = queueCount + 1
                      /\ UNCHANGED <<status, activeRuns, queuePaused, headPaused, silentUnpause, startedWhileBotPaused>>
  /\ UNCHANGED <<botPaused, pendingSteer, idleSteerApplied, userFacingRace409>>

\* 4. Running (or stale running snapshot): Steer with automatic race fallback.
ClientSteer(c) ==
  /\ ~AlreadyAdmitted(c)
  /\ queueCount < MaxQueue
  /\ IF status = "running" /\ ~pendingSteer
       THEN \* Live turn accepts steer natively.
            /\ AdmitClient(c)
            /\ pendingSteer' = TRUE
            /\ UNCHANGED <<status, activeRuns, queueCount, queuePaused, headPaused,
                           idleSteerApplied, silentUnpause, startedWhileBotPaused, userFacingRace409>>
       ELSE \* Recoverable race: turn finished, stopping, or steer already pending.
            /\ AdmitClient(c)
            /\ IF PreservePauseOnSteerFallback
                 THEN \* Fallback to /api/tasks/message with preserveQueuePause = TRUE
                      LET canStart ==
                            /\ status = "idle"
                            /\ ~queuePaused
                            /\ ~(queueCount > 0 /\ headPaused)
                            /\ IF EnforceBotPauseGuard THEN ~botPaused ELSE TRUE
                      IN IF canStart
                           THEN /\ status' = "running"
                                /\ activeRuns' = activeRuns + 1
                                /\ startedWhileBotPaused' = (startedWhileBotPaused \/ botPaused)
                                /\ UNCHANGED <<queueCount, queuePaused, headPaused, silentUnpause>>
                           ELSE /\ queueCount' = queueCount + 1
                                /\ UNCHANGED <<status, activeRuns, queuePaused, headPaused,
                                               silentUnpause, startedWhileBotPaused>>
                 ELSE \* Broken behavior (P0 Bug #6): fallback omits preserveQueuePause, waking paused queue!
                      IF status = "idle" /\ queuePaused
                        THEN /\ silentUnpause' = TRUE
                             /\ queuePaused' = FALSE
                             /\ headPaused' = FALSE
                             /\ IF ~botPaused
                                  THEN /\ status' = "running"
                                       /\ activeRuns' = activeRuns + 1
                                       /\ UNCHANGED <<queueCount>>
                                  ELSE /\ queueCount' = queueCount + 1
                                       /\ UNCHANGED <<status, activeRuns>>
                             /\ UNCHANGED <<startedWhileBotPaused>>
                        ELSE /\ queueCount' = queueCount + 1
                             /\ UNCHANGED <<status, activeRuns, queuePaused, headPaused,
                                            silentUnpause, startedWhileBotPaused>>
            /\ UNCHANGED <<pendingSteer, idleSteerApplied, userFacingRace409>>
  /\ UNCHANGED <<botPaused>>

\* 5. Idempotent replay of an already-admitted messageId is always a safe no-op.
ClientReplay(c) ==
  /\ AlreadyAdmitted(c)
  /\ UNCHANGED vars

Next ==
  \/ PauseQueue
  \/ ResumeQueue
  \/ RemoveLastPausedItem
  \/ ToggleBotPaused
  \/ StartStopping
  \/ FinishTurn
  \/ CompleteSteer
  \/ \E c \in {1, 2} :
       \/ ClientSendIdleEmpty(c)
       \/ ClientSendNow(c)
       \/ ClientStage(c)
       \/ ClientSteer(c)
       \/ ClientReplay(c)

Spec == Init /\ [][Next]_vars

\* ---- Invariants ----

SingleActiveTurn == activeRuns <= 1
NoIdleSteerDelivered == ~idleSteerApplied
PausedQueueNeverSilentlyResumed == ~silentUnpause
PausedBotNeverStarts == ~startedWhileBotPaused
NoUserFacingRaceError == ~userFacingRace409
AtMostOnceAdmission == admitted1 <= 1 /\ admitted2 <= 1

====
