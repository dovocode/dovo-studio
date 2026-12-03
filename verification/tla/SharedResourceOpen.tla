-------------------------- MODULE SharedResourceOpen --------------------------
EXTENDS Naturals

\* One shared startup per resource: a simulator preview or a terminal opened by ensure().
CONSTANTS MultiCallerAuth, GuardActiveListenerExpiry
VARIABLES starting, started, c1Joined, c2Joined, c1Authorized, c2Authorized,
          listeners, idleTimer, joinerFailedFromInitiator, startedWithoutCaller,
          killedWhileWatched

vars == <<starting, started, c1Joined, c2Joined, c1Authorized, c2Authorized,
          listeners, idleTimer, joinerFailedFromInitiator, startedWithoutCaller,
          killedWhileWatched>>

Init ==
  /\ starting = FALSE
  /\ started = FALSE
  /\ c1Joined = FALSE
  /\ c2Joined = FALSE
  /\ c1Authorized = TRUE
  /\ c2Authorized = TRUE
  /\ listeners = 0
  /\ idleTimer = FALSE
  /\ joinerFailedFromInitiator = FALSE
  /\ startedWithoutCaller = FALSE
  /\ killedWhileWatched = FALSE

StartC1 ==
  /\ ~starting /\ ~started /\ c1Authorized
  /\ starting' = TRUE
  /\ c1Joined' = TRUE
  /\ UNCHANGED <<started, c2Joined, c1Authorized, c2Authorized, listeners, idleTimer,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

JoinC2 ==
  /\ starting /\ ~c2Joined /\ c2Authorized
  /\ c2Joined' = TRUE
  /\ UNCHANGED <<starting, started, c1Joined, c1Authorized, c2Authorized, listeners, idleTimer,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

\* The initiator cancels its request or its device loses access.
DropC1 ==
  /\ c1Authorized
  /\ c1Authorized' = FALSE
  /\ UNCHANGED <<starting, started, c1Joined, c2Joined, c2Authorized, listeners, idleTimer,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

DropC2 ==
  /\ c2Authorized
  /\ c2Authorized' = FALSE
  /\ UNCHANGED <<starting, started, c1Joined, c2Joined, c1Authorized, listeners, idleTimer,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

\* Startup checks access when it finishes. Returning callers arm the idle timer.
FinishStartup ==
  /\ starting
  /\ LET anyCaller == (c1Joined /\ c1Authorized) \/ (c2Joined /\ c2Authorized)
         allowed == IF MultiCallerAuth THEN anyCaller ELSE c1Authorized
     IN /\ starting' = FALSE
        /\ started' = allowed
        /\ idleTimer' = allowed
        /\ c1Joined' = FALSE
        /\ c2Joined' = FALSE
        /\ joinerFailedFromInitiator' =
             (joinerFailedFromInitiator \/ (c2Joined /\ c2Authorized /\ ~allowed))
        /\ startedWithoutCaller' = (startedWithoutCaller \/ (allowed /\ ~anyCaller))
        /\ UNCHANGED <<c1Authorized, c2Authorized, listeners, killedWhileWatched>>

Attach ==
  /\ started /\ listeners = 0
  /\ listeners' = 1
  /\ idleTimer' = FALSE
  /\ UNCHANGED <<starting, started, c1Joined, c2Joined, c1Authorized, c2Authorized,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

Detach ==
  /\ listeners = 1
  /\ listeners' = 0
  /\ idleTimer' = TRUE
  /\ UNCHANGED <<starting, started, c1Joined, c2Joined, c1Authorized, c2Authorized,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

\* Another open call returns the running preview and re-arms the idle timer.
Reopen ==
  /\ started
  /\ idleTimer' = IF GuardActiveListenerExpiry /\ listeners > 0 THEN idleTimer ELSE TRUE
  /\ UNCHANGED <<starting, started, c1Joined, c2Joined, c1Authorized, c2Authorized, listeners,
                 joinerFailedFromInitiator, startedWithoutCaller, killedWhileWatched>>

IdleClose ==
  /\ idleTimer
  /\ killedWhileWatched' = (killedWhileWatched \/ listeners > 0)
  /\ started' = FALSE
  /\ listeners' = 0
  /\ idleTimer' = FALSE
  /\ UNCHANGED <<starting, c1Joined, c2Joined, c1Authorized, c2Authorized,
                 joinerFailedFromInitiator, startedWithoutCaller>>

Next ==
  \/ StartC1
  \/ JoinC2
  \/ DropC1
  \/ DropC2
  \/ FinishStartup
  \/ Attach
  \/ Detach
  \/ Reopen
  \/ IdleClose
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

AuthorizedJoinerSucceedsWhenInitiatorDrops ==
  ~joinerFailedFromInitiator

StartupNeedsAuthorizedCaller ==
  ~startedWithoutCaller

WatchedPreviewNeverIdleClosed ==
  ~killedWhileWatched
=============================================================================
