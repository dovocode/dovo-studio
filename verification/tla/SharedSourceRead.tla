-------------------------- MODULE SharedSourceRead --------------------------
EXTENDS Naturals

CONSTANTS MultiCallerAuth, CheckCacheEpoch
VARIABLES policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
          c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator

Init ==
  /\ policyEpoch = 0
  /\ inFlight = FALSE
  /\ readCapturedEpoch = 0
  /\ c1Joined = FALSE
  /\ c2Joined = FALSE
  /\ c1Authorized = TRUE
  /\ c2Authorized = TRUE
  /\ cacheStale = FALSE
  /\ joinerFailedFromInitiator = FALSE

StartReadC1 ==
  /\ ~inFlight /\ c1Authorized
  /\ inFlight' = TRUE
  /\ readCapturedEpoch' = policyEpoch
  /\ c1Joined' = TRUE
  /\ UNCHANGED <<policyEpoch, c2Joined, c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator>>

JoinReadC2 ==
  /\ inFlight /\ ~c2Joined /\ c2Authorized
  /\ c2Joined' = TRUE
  /\ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator>>

RevokeC1 ==
  /\ c1Authorized
  /\ c1Authorized' = FALSE
  /\ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined, c2Authorized, cacheStale, joinerFailedFromInitiator>>

ResetPolicy ==
  /\ policyEpoch < 2
  /\ policyEpoch' = policyEpoch + 1
  /\ UNCHANGED <<inFlight, readCapturedEpoch, c1Joined, c2Joined, c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator>>

FinishRead ==
  /\ inFlight
  /\ LET sharedAllowed ==
           IF MultiCallerAuth
           THEN (c1Joined /\ c1Authorized) \/ (c2Joined /\ c2Authorized)
           ELSE c1Authorized
     IN /\ inFlight' = FALSE
        /\ c1Joined' = FALSE
        /\ c2Joined' = FALSE
        /\ joinerFailedFromInitiator' =
             (joinerFailedFromInitiator \/ (c2Joined /\ c2Authorized /\ ~sharedAllowed))
        /\ cacheStale' =
             (cacheStale \/ (sharedAllowed /\ (~CheckCacheEpoch) /\ (readCapturedEpoch # policyEpoch)))
        /\ UNCHANGED <<policyEpoch, readCapturedEpoch, c1Authorized, c2Authorized>>

Next ==
  \/ StartReadC1
  \/ JoinReadC2
  \/ RevokeC1
  \/ ResetPolicy
  \/ FinishRead
  \/ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
                 c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator>>

Spec ==
  Init /\ [][Next]_<<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
                     c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator>>

AuthorizedJoinerSucceedsWhenInitiatorRevoked ==
  ~joinerFailedFromInitiator

PreResetReadNeverPopulatesCache ==
  ~cacheStale
=============================================================================
