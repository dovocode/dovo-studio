----------------------------- MODULE BotWakeups -----------------------------
EXTENDS Naturals

CONSTANTS EnforceBackoff, PreserveRevisionOnTick
VARIABLES now, enabled, failures, retryAfter, botPaused,
          hostRev, draftOpen, draftRev,
          retriedDuringBackoff, draftStaledByTick

MaxTime == 12
MaxFailures == 5

Init ==
  /\ now = 1
  /\ enabled = TRUE
  /\ failures = 0
  /\ retryAfter = 0
  /\ botPaused = FALSE
  /\ hostRev = 1
  /\ draftOpen = FALSE
  /\ draftRev = 1
  /\ retriedDuringBackoff = FALSE
  /\ draftStaledByTick = FALSE

AdvanceClock ==
  /\ now < MaxTime
  /\ now' = now + 1
  /\ UNCHANGED <<enabled, failures, retryAfter, botPaused, hostRev, draftOpen, draftRev,
                 retriedDuringBackoff, draftStaledByTick>>

OpenDraft ==
  /\ ~draftOpen
  /\ draftOpen' = TRUE
  /\ draftRev' = hostRev
  /\ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev,
                 retriedDuringBackoff, draftStaledByTick>>

CloseDraft ==
  /\ draftOpen
  /\ draftOpen' = FALSE
  /\ draftRev' = hostRev
  /\ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev,
                 retriedDuringBackoff, draftStaledByTick>>

ToggleBotPause ==
  /\ botPaused' = ~botPaused
  /\ UNCHANGED <<now, enabled, failures, retryAfter, hostRev, draftOpen, draftRev,
                 retriedDuringBackoff, draftStaledByTick>>

TickFail ==
  /\ enabled
  /\ ~botPaused
  /\ (~EnforceBackoff \/ now >= retryAfter)
  /\ failures < MaxFailures
  /\ LET nextFailures == failures + 1
         nextHostRev == IF PreserveRevisionOnTick THEN hostRev ELSE hostRev + 1
     IN /\ failures' = nextFailures
        /\ enabled' = (nextFailures < MaxFailures)
        /\ retryAfter' = IF nextFailures < MaxFailures THEN now + 2 ELSE 0
        /\ hostRev' = nextHostRev
        /\ retriedDuringBackoff' = (retriedDuringBackoff \/ (retryAfter > 0 /\ now < retryAfter))
        /\ draftStaledByTick' = (draftStaledByTick \/ (draftOpen /\ draftRev = hostRev /\ nextHostRev # hostRev))
        /\ UNCHANGED <<now, botPaused, draftOpen, draftRev>>

TickSuccess ==
  /\ enabled
  /\ ~botPaused
  /\ (~EnforceBackoff \/ now >= retryAfter)
  /\ LET nextHostRev == IF PreserveRevisionOnTick THEN hostRev ELSE hostRev + 1
     IN /\ failures' = 0
        /\ retryAfter' = 0
        /\ hostRev' = nextHostRev
        /\ retriedDuringBackoff' = (retriedDuringBackoff \/ (retryAfter > 0 /\ now < retryAfter))
        /\ draftStaledByTick' = (draftStaledByTick \/ (draftOpen /\ draftRev = hostRev /\ nextHostRev # hostRev))
        /\ UNCHANGED <<now, enabled, botPaused, draftOpen, draftRev>>

Reenable ==
  /\ ~enabled
  /\ enabled' = TRUE
  /\ failures' = 0
  /\ retryAfter' = 0
  /\ UNCHANGED <<now, botPaused, hostRev, draftOpen, draftRev,
                 retriedDuringBackoff, draftStaledByTick>>

Next ==
  \/ AdvanceClock
  \/ OpenDraft
  \/ CloseDraft
  \/ ToggleBotPause
  \/ TickFail
  \/ TickSuccess
  \/ Reenable
  \/ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev, draftOpen, draftRev,
                 retriedDuringBackoff, draftStaledByTick>>

Spec ==
  Init /\ [][Next]_<<now, enabled, failures, retryAfter, botPaused, hostRev, draftOpen, draftRev,
                     retriedDuringBackoff, draftStaledByTick>>

NoRetryStormDuringBackoff == ~retriedDuringBackoff
BoundedConsecutiveFailures == failures <= MaxFailures /\ (failures = MaxFailures => ~enabled)
DraftNotStaledByWakeupTick == ~draftStaledByTick
=============================================================================
