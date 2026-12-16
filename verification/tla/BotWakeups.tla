----------------------------- MODULE BotWakeups -----------------------------
EXTENDS Naturals

CONSTANTS EnforceBackoff, PreserveRevisionOnTick, EnforceClaimRevision
VARIABLES now, enabled, failures, retryAfter, botPaused,
          hostRev, draftOpen, draftRev,
          wakeupRev, claimPending, claimRev,
          retriedDuringBackoff, draftStaledByTick,
          staleOutcomeCommitted, deferralIncreasedFailures

MaxTime == 10
MaxFailures == 5
MaxWakeupRev == 3

vars == <<now, enabled, failures, retryAfter, botPaused,
          hostRev, draftOpen, draftRev,
          wakeupRev, claimPending, claimRev,
          retriedDuringBackoff, draftStaledByTick,
          staleOutcomeCommitted, deferralIncreasedFailures>>

Init ==
  /\ now = 1
  /\ enabled = TRUE
  /\ failures = 0
  /\ retryAfter = 0
  /\ botPaused = FALSE
  /\ hostRev = 1
  /\ draftOpen = FALSE
  /\ draftRev = 1
  /\ wakeupRev = 1
  /\ claimPending = FALSE
  /\ claimRev = 0
  /\ retriedDuringBackoff = FALSE
  /\ draftStaledByTick = FALSE
  /\ staleOutcomeCommitted = FALSE
  /\ deferralIncreasedFailures = FALSE

AdvanceClock ==
  /\ now < MaxTime
  /\ now' = now + 1
  /\ UNCHANGED <<enabled, failures, retryAfter, botPaused, hostRev, draftOpen, draftRev,
                 wakeupRev, claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

OpenDraft ==
  /\ ~draftOpen
  /\ draftOpen' = TRUE
  /\ draftRev' = hostRev
  /\ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev,
                 wakeupRev, claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

CloseDraft ==
  /\ draftOpen
  /\ draftOpen' = FALSE
  /\ draftRev' = hostRev
  /\ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev,
                 wakeupRev, claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

ToggleBotPause ==
  /\ botPaused' = ~botPaused
  /\ UNCHANGED <<now, enabled, failures, retryAfter, hostRev, draftOpen, draftRev,
                 wakeupRev, claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

\* Human edits or pauses the wake-up concurrently, bumping its configuration revision.
EditOrPauseWakeup ==
  /\ wakeupRev < MaxWakeupRev
  /\ wakeupRev' = wakeupRev + 1
  /\ enabled' = FALSE
  /\ failures' = 0
  /\ retryAfter' = 0
  /\ UNCHANGED <<now, botPaused, hostRev, draftOpen, draftRev,
                 claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

\* Scheduler claims a due occurrence before async send.
ClaimDispatch ==
  /\ ~claimPending
  /\ enabled
  /\ ~botPaused
  /\ (~EnforceBackoff \/ now >= retryAfter)
  /\ failures < MaxFailures
  /\ claimPending' = TRUE
  /\ claimRev' = wakeupRev
  /\ retriedDuringBackoff' = (retriedDuringBackoff \/ (retryAfter > 0 /\ now < retryAfter))
  /\ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev, draftOpen, draftRev,
                 wakeupRev, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

\* Quiet-hours, busy-bot, or spend-pause deferral preserves failure count and enabled status.
DeferDispatch ==
  /\ ~claimPending
  /\ enabled
  /\ ~botPaused
  /\ (~EnforceBackoff \/ now >= retryAfter)
  /\ deferralIncreasedFailures' = deferralIncreasedFailures
  /\ UNCHANGED <<now, enabled, failures, retryAfter, botPaused, hostRev, draftOpen, draftRev,
                 wakeupRev, claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick, staleOutcomeCommitted>>

CommitFail ==
  /\ claimPending
  /\ LET isStale == (~enabled \/ claimRev # wakeupRev)
         apply == (~EnforceClaimRevision \/ ~isStale)
         nextFailures == IF apply THEN (IF failures < MaxFailures THEN failures + 1 ELSE failures) ELSE failures
         nextHostRev == IF ~apply \/ PreserveRevisionOnTick THEN hostRev ELSE hostRev + 1
     IN /\ claimPending' = FALSE
        /\ claimRev' = 0
        /\ failures' = nextFailures
        /\ enabled' = IF apply THEN (nextFailures < MaxFailures) ELSE enabled
        /\ retryAfter' = IF apply THEN (IF nextFailures < MaxFailures THEN now + 2 ELSE 0) ELSE retryAfter
        /\ hostRev' = nextHostRev
        /\ staleOutcomeCommitted' = (staleOutcomeCommitted \/ (apply /\ isStale))
        /\ draftStaledByTick' = (draftStaledByTick \/ (draftOpen /\ draftRev = hostRev /\ nextHostRev # hostRev))
        /\ UNCHANGED <<now, botPaused, draftOpen, draftRev, wakeupRev,
                       retriedDuringBackoff, deferralIncreasedFailures>>

CommitSuccess ==
  /\ claimPending
  /\ LET isStale == (~enabled \/ claimRev # wakeupRev)
         apply == (~EnforceClaimRevision \/ ~isStale)
         nextHostRev == IF ~apply \/ PreserveRevisionOnTick THEN hostRev ELSE hostRev + 1
     IN /\ claimPending' = FALSE
        /\ claimRev' = 0
        /\ failures' = IF apply THEN 0 ELSE failures
        /\ enabled' = IF apply THEN TRUE ELSE enabled
        /\ retryAfter' = IF apply THEN 0 ELSE retryAfter
        /\ hostRev' = nextHostRev
        /\ staleOutcomeCommitted' = (staleOutcomeCommitted \/ (apply /\ isStale))
        /\ draftStaledByTick' = (draftStaledByTick \/ (draftOpen /\ draftRev = hostRev /\ nextHostRev # hostRev))
        /\ UNCHANGED <<now, botPaused, draftOpen, draftRev, wakeupRev,
                       retriedDuringBackoff, deferralIncreasedFailures>>

Reenable ==
  /\ ~enabled
  /\ wakeupRev < MaxWakeupRev
  /\ enabled' = TRUE
  /\ wakeupRev' = wakeupRev + 1
  /\ failures' = 0
  /\ retryAfter' = 0
  /\ UNCHANGED <<now, botPaused, hostRev, draftOpen, draftRev,
                 claimPending, claimRev,
                 retriedDuringBackoff, draftStaledByTick,
                 staleOutcomeCommitted, deferralIncreasedFailures>>

Next ==
  \/ AdvanceClock
  \/ OpenDraft
  \/ CloseDraft
  \/ ToggleBotPause
  \/ EditOrPauseWakeup
  \/ ClaimDispatch
  \/ DeferDispatch
  \/ CommitFail
  \/ CommitSuccess
  \/ Reenable
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

NoRetryStormDuringBackoff == ~retriedDuringBackoff
BoundedConsecutiveFailures == failures <= MaxFailures /\ (failures = MaxFailures => ~enabled)
DraftNotStaledByWakeupTick == ~draftStaledByTick
NoStaleOutcomeCommit == ~staleOutcomeCommitted
NoFailureOnDeferral == ~deferralIncreasedFailures
=============================================================================
