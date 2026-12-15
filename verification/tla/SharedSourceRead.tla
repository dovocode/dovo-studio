-------------------------- MODULE SharedSourceRead --------------------------
EXTENDS Naturals

CONSTANTS MultiCallerAuth, CheckCacheEpoch, UseGuardCanonicalKey, IgnorePresentationTicks
VARIABLES policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
          c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator,
          cacheKeyMismatch, spuriousRestart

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
  /\ cacheKeyMismatch = FALSE
  /\ spuriousRestart = FALSE

StartReadC1 ==
  /\ ~inFlight /\ c1Authorized
  /\ inFlight' = TRUE
  /\ readCapturedEpoch' = policyEpoch
  /\ c1Joined' = TRUE
  /\ UNCHANGED <<policyEpoch, c2Joined, c1Authorized, c2Authorized, cacheStale,
                 joinerFailedFromInitiator, cacheKeyMismatch, spuriousRestart>>

JoinReadC2 ==
  /\ inFlight /\ ~c2Joined /\ c2Authorized
  /\ c2Joined' = TRUE
  /\ cacheKeyMismatch' = (cacheKeyMismatch \/ ~UseGuardCanonicalKey)
  /\ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c1Authorized,
                 c2Authorized, cacheStale, joinerFailedFromInitiator, spuriousRestart>>

PresentationSnapshotTick ==
  /\ inFlight
  /\ spuriousRestart' = (spuriousRestart \/ ~IgnorePresentationTicks)
  /\ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
                 c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator, cacheKeyMismatch>>

RevokeC1 ==
  /\ c1Authorized
  /\ c1Authorized' = FALSE
  /\ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
                 c2Authorized, cacheStale, joinerFailedFromInitiator, cacheKeyMismatch, spuriousRestart>>

ResetPolicy ==
  /\ policyEpoch < 2
  /\ policyEpoch' = policyEpoch + 1
  /\ UNCHANGED <<inFlight, readCapturedEpoch, c1Joined, c2Joined, c1Authorized,
                 c2Authorized, cacheStale, joinerFailedFromInitiator, cacheKeyMismatch, spuriousRestart>>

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
        /\ UNCHANGED <<policyEpoch, readCapturedEpoch, c1Authorized, c2Authorized,
                       cacheKeyMismatch, spuriousRestart>>

Next ==
  \/ StartReadC1
  \/ JoinReadC2
  \/ PresentationSnapshotTick
  \/ RevokeC1
  \/ ResetPolicy
  \/ FinishRead
  \/ UNCHANGED <<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
                 c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator,
                 cacheKeyMismatch, spuriousRestart>>

Spec ==
  Init /\ [][Next]_<<policyEpoch, inFlight, readCapturedEpoch, c1Joined, c2Joined,
                     c1Authorized, c2Authorized, cacheStale, joinerFailedFromInitiator,
                     cacheKeyMismatch, spuriousRestart>>

AuthorizedJoinerSucceedsWhenInitiatorRevoked ==
  ~joinerFailedFromInitiator

PreResetReadNeverPopulatesCache ==
  ~cacheStale

SharedReadUsesCanonicalKey ==
  ~cacheKeyMismatch

StableTargetNeverRestarts ==
  ~spuriousRestart
=============================================================================
