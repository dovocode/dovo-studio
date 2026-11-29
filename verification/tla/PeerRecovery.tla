------------------------------ MODULE PeerRecovery ------------------------------
EXTENDS Naturals

CONSTANTS RefreshProbeOnRecovery, RetirePendingAnswers, BoundStatsRead
VARIABLE state

ProbeInterval == 2
ProbeTimeout == 4
StatsTimeout == 2
RenewAt == 4
Slots == 1..2

Init ==
  \/ state = [kind |-> "heartbeat", now |-> 0, connected |-> TRUE,
              recoveredAt |-> 0, probeAt |-> 0, closed |-> FALSE]
  \/ state = [kind |-> "signaling", socket |-> 1,
              pending |-> {}, installing |-> {}, answered |-> {}]
  \/ state = [kind |-> "route", now |-> 1, readAt |-> 0,
              direct |-> TRUE, renewing |-> FALSE]

\* ICE may disconnect and recover entirely between two heartbeat checks.
HeartbeatNext ==
  /\ ~state.closed
  /\ \/ /\ state.now < 12
        /\ LET now == state.now + 1
               check == state.connected /\ now % ProbeInterval = 0
           IN state' = [state EXCEPT !.now = now,
                      !.probeAt = IF check /\ @ = 0 THEN now ELSE @,
                      !.closed = check /\ state.probeAt > 0 /\ now >= state.probeAt + ProbeTimeout]
     \/ /\ state.connected
        /\ state' = [state EXCEPT !.connected = FALSE]
     \/ /\ ~state.connected
        /\ state' = [state EXCEPT !.connected = TRUE, !.recoveredAt = state.now,
                    !.probeAt = IF RefreshProbeOnRecovery /\ @ > 0 THEN state.now ELSE @]
     \/ /\ state.probeAt > 0
        /\ state' = [state EXCEPT !.probeAt = 0]

\* Replacing the socket releases unfinished answers immediately, even if the
\* underlying ICE work settles later. Answers already sent may establish a tunnel.
Occupied == {attempt.slot : attempt \in state.pending \union state.answered}

SignalingNext ==
  \/ \E slot \in Slots \ Occupied :
       LET attempt == [slot |-> slot, socket |-> state.socket]
       IN /\ attempt \notin state.installing
          /\ state' = [state EXCEPT !.pending = @ \union {attempt},
                       !.installing = @ \union {attempt}]
  \/ \E attempt \in state.installing :
       state' = [state EXCEPT !.installing = @ \ {attempt}, !.pending = @ \ {attempt},
                  !.answered = IF attempt \in state.pending /\ attempt.socket = state.socket
                               THEN @ \union {attempt} ELSE @]
  \/ /\ state.socket = 1
     /\ state' = [state EXCEPT !.socket = 2,
                  !.pending = IF RetirePendingAnswers THEN {} ELSE @]

\* An old direct report loses its authority when a pending stats read times out.
StatsOverdue(now) == state.readAt > 0 /\ now >= state.readAt + StatsTimeout

RouteNext ==
  /\ ~state.renewing
  /\ \/ /\ state.readAt = 0
        /\ state' = [state EXCEPT !.readAt = state.now]
     \/ /\ state.readAt > 0
        /\ state' = [state EXCEPT !.readAt = 0,
                    !.direct = @ \/ ~(BoundStatsRead /\ StatsOverdue(state.now))]
     \/ /\ state.now < 8
        /\ LET now == state.now + 1
               direct == state.direct /\ ~(BoundStatsRead /\ StatsOverdue(now))
           IN state' = [state EXCEPT !.now = now, !.direct = direct,
               !.renewing = now >= RenewAt /\ ~direct /\
                            (state.readAt = 0 \/ StatsOverdue(now))]

Next ==
  CASE state.kind = "heartbeat" -> HeartbeatNext
    [] state.kind = "signaling" -> SignalingNext
    [] OTHER -> RouteNext

Spec == Init /\ [][Next]_state

RecoveredProbeHasFullWindow ==
  IF state.kind = "heartbeat" /\ state.closed
  THEN state.now >= state.recoveredAt + ProbeTimeout ELSE TRUE

OnlyCurrentSocketOwnsPendingAnswers ==
  IF state.kind = "signaling"
  THEN \A attempt \in state.pending : attempt.socket = state.socket ELSE TRUE

StalledRouteAllowsRenewal ==
  IF state.kind = "route" /\ state.now >= RenewAt /\ StatsOverdue(state.now)
  THEN state.renewing ELSE TRUE
=============================================================================
