---------------------------- MODULE ServerRestart ----------------------------
EXTENDS Naturals

CONSTANTS RequireActivationCommit, BoundStartup, RefreshProcessTicket
VARIABLE state

Deadline == 2

Init ==
  \/ state = [kind |-> "activation", phase |-> "starting", elapsed |-> 0,
              acknowledged |-> FALSE, draft |-> "saved", complete |-> FALSE]
  \/ state = [kind |-> "stream", process |-> 1, ticket |-> 1,
              previousTicket |-> 1, retry |-> "none"]

CanServe ==
  state.phase = "committed" \/ (~RequireActivationCommit /\ state.phase = "verifying")

ActivationNext ==
  \/ /\ state.phase = "starting"
     /\ state' = [state EXCEPT !.phase = "verifying"]
  \/ /\ state.phase = "starting" /\ state.elapsed < Deadline
     /\ state' = [state EXCEPT !.elapsed = @ + 1,
                        !.phase = IF BoundStartup /\ state.elapsed + 1 = Deadline
                                  THEN "stopping" ELSE @]
  \/ /\ state.phase = "verifying"
     /\ state' = [state EXCEPT !.phase = "committed"]
  \/ /\ state.phase \in {"verifying", "stopping"}
     /\ state' = [state EXCEPT !.phase = "rolledBack", !.draft = "saved"]
  \/ /\ CanServe
     /\ state' = [state EXCEPT !.complete = TRUE]
  \/ /\ CanServe
     /\ state' = [state EXCEPT !.acknowledged = TRUE, !.draft = "edited"]

\* Probe and ticket issuance both belong to the same paired runtime identity.
\* A ready process with a different instance ID needs a fresh ticket.
StreamNext ==
  \/ /\ state.process = 1 /\ state.retry = "none"
     /\ state' = [state EXCEPT !.process = 2]
  \/ /\ state.retry = "none"
     /\ state' = [state EXCEPT !.retry =
            IF RefreshProcessTicket /\ state.process # state.ticket
            THEN "refresh" ELSE "cooldown"]
  \/ /\ state.retry = "refresh"
     /\ state' = [state EXCEPT !.ticket = state.process, !.retry = "ready"]

Next == IF state.kind = "activation" THEN ActivationNext ELSE StreamNext
Spec == Init /\ [][Next]_state

AcknowledgedDraftSurvivesRollback ==
  IF state.kind = "activation" THEN state.acknowledged => state.draft = "edited" ELSE TRUE

CompletionRequiresCommit ==
  IF state.kind = "activation" THEN state.complete => state.phase = "committed" ELSE TRUE

StalledStartupStops ==
  IF state.kind = "activation" THEN state.elapsed = Deadline => state.phase # "starting"
  ELSE TRUE

OldTicketDoesNotCoolNewProcess ==
  IF state.kind = "stream" THEN state.retry = "cooldown" => state.process = state.previousTicket
  ELSE TRUE
=============================================================================
