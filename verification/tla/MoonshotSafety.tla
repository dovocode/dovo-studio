---------------------------- MODULE MoonshotSafety ----------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS StrictRevisionGuard

VARIABLES
  headRev,
  checkRev,
  checkPassed,
  claimBacked,
  precedentRevoked,
  precedentDecision,
  iosState,
  androidState,
  winner

vars == <<headRev, checkRev, checkPassed, claimBacked,
          precedentRevoked, precedentDecision,
          iosState, androidState, winner>>

Init ==
  /\ headRev = 1
  /\ checkRev = 0
  /\ checkPassed = FALSE
  /\ claimBacked = FALSE
  /\ precedentRevoked = FALSE
  /\ precedentDecision = "none"
  /\ iosState = "held"
  /\ androidState = "held"
  /\ winner = "none"

\* Run a revision-bound check at current headRev
RunCheck(passed) ==
  /\ checkRev' = headRev
  /\ checkPassed' = passed
  /\ claimBacked' = passed
  /\ UNCHANGED <<headRev, precedentRevoked, precedentDecision, iosState, androidState, winner>>

\* Push a new commit; StrictRevisionGuard invalidates claimBacked immediately
PushCommit ==
  /\ headRev < 3
  /\ headRev' = headRev + 1
  /\ claimBacked' = IF StrictRevisionGuard THEN FALSE ELSE claimBacked
  /\ UNCHANGED <<checkRev, checkPassed, precedentRevoked, precedentDecision, iosState, androidState, winner>>

\* Precedent evaluation & revocation (strictly deny or none)
EvaluatePrecedent ==
  /\ precedentDecision' = IF precedentRevoked THEN "none" ELSE "deny"
  /\ UNCHANGED <<headRev, checkRev, checkPassed, claimBacked, precedentRevoked, iosState, androidState, winner>>

RevokePrecedent ==
  /\ precedentRevoked' = TRUE
  /\ precedentDecision' = "none"
  /\ UNCHANGED <<headRev, checkRev, checkPassed, claimBacked, iosState, androidState, winner>>

\* On-command physical-phone race gate release (either order, idempotent)
ReleaseIos ==
  /\ iosState = "held"
  /\ IF winner = "none"
     THEN /\ winner' = "ios" /\ iosState' = "won"
     ELSE /\ winner' = winner /\ iosState' = "lost"
  /\ UNCHANGED <<headRev, checkRev, checkPassed, claimBacked, precedentRevoked, precedentDecision, androidState>>

ReleaseAndroid ==
  /\ androidState = "held"
  /\ IF winner = "none"
     THEN /\ winner' = "android" /\ androidState' = "won"
     ELSE /\ winner' = winner /\ androidState' = "lost"
  /\ UNCHANGED <<headRev, checkRev, checkPassed, claimBacked, precedentRevoked, precedentDecision, iosState>>

ResetRaceGate ==
  /\ iosState' = "held"
  /\ androidState' = "held"
  /\ winner' = "none"
  /\ UNCHANGED <<headRev, checkRev, checkPassed, claimBacked, precedentRevoked, precedentDecision>>

Next ==
  \/ RunCheck(TRUE)
  \/ RunCheck(FALSE)
  \/ PushCommit
  \/ EvaluatePrecedent
  \/ RevokePrecedent
  \/ ReleaseIos
  \/ ReleaseAndroid
  \/ ResetRaceGate

Spec == Init /\ [][Next]_vars

\* Safety Invariants
NoStaleGreen ==
  claimBacked => (checkRev = headRev /\ checkPassed)

NeverAutoApprove ==
  precedentDecision \in {"none", "deny"}

SingleWinner ==
  ((IF iosState = "won" THEN 1 ELSE 0) + (IF androidState = "won" THEN 1 ELSE 0)) <= 1

WinnerMatchesState ==
  /\ (winner = "ios" => iosState = "won" /\ androidState # "won")
  /\ (winner = "android" => androidState = "won" /\ iosState # "won")

=============================================================================
