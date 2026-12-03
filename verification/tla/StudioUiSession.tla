--------------------------- MODULE StudioUiSession ---------------------------
EXTENDS Naturals

CONSTANTS TrackDelivery, CheckRevokedSession
VARIABLES authorized, session, poll, job, deliveries,
          acceptedWhileRevoked, listedWhileRevoked, strandedAfterFailedPoll

vars == <<authorized, session, poll, job, deliveries,
          acceptedWhileRevoked, listedWhileRevoked, strandedAfterFailedPoll>>

Init ==
  /\ authorized = TRUE
  /\ session = "absent"
  /\ poll = "idle"
  /\ job = "none"
  /\ deliveries = 0
  /\ acceptedWhileRevoked = FALSE
  /\ listedWhileRevoked = FALSE
  /\ strandedAfterFailedPoll = FALSE

\* A poll checks the device first; it registers the session and waits for a job.
StartPoll ==
  /\ authorized
  /\ poll = "idle"
  /\ session' = "open"
  /\ poll' = "waiting"
  /\ UNCHANGED <<authorized, job, deliveries, acceptedWhileRevoked, listedWhileRevoked,
                 strandedAfterFailedPoll>>

\* list() runs before every command and drops sessions whose device lost access.
List ==
  /\ session = "open"
  /\ IF CheckRevokedSession /\ ~authorized
     THEN /\ session' = "absent"
          /\ job' = "none"
          /\ deliveries' = 0
          /\ UNCHANGED listedWhileRevoked
     ELSE /\ listedWhileRevoked' = (listedWhileRevoked \/ ~authorized)
          /\ UNCHANGED <<session, job, deliveries>>
  /\ UNCHANGED <<authorized, poll, acceptedWhileRevoked, strandedAfterFailedPoll>>

Command ==
  /\ session = "open"
  /\ job = "none"
  /\ (CheckRevokedSession => authorized)
  /\ job' = "queued"
  /\ acceptedWhileRevoked' = (acceptedWhileRevoked \/ ~authorized)
  /\ UNCHANGED <<authorized, session, poll, deliveries, listedWhileRevoked,
                 strandedAfterFailedPoll>>

\* A waiting poll receives the job. Without the delivered flag it receives it again.
Deliver ==
  /\ poll = "waiting"
  /\ deliveries < 2
  /\ \/ job = "queued"
     \/ (~TrackDelivery /\ job = "delivered")
  /\ job' = "delivered"
  /\ deliveries' = deliveries + 1
  /\ poll' = "returning"
  /\ UNCHANGED <<authorized, session, acceptedWhileRevoked, listedWhileRevoked,
                 strandedAfterFailedPoll>>

\* The 15-second timeout and a dropped request both end the wait without a job.
EndWait ==
  /\ poll = "waiting"
  /\ poll' = "returning"
  /\ UNCHANGED <<authorized, session, job, deliveries, acceptedWhileRevoked,
                 listedWhileRevoked, strandedAfterFailedPoll>>

\* The poll checks access again before it answers; a failure settles the command.
Return ==
  /\ poll = "returning"
  /\ poll' = "idle"
  /\ IF authorized
     THEN UNCHANGED <<job, deliveries>>
     ELSE /\ job' = "none"
          /\ deliveries' = 0
  /\ strandedAfterFailedPoll' = (strandedAfterFailedPoll \/ (~authorized /\ job' # "none"))
  /\ UNCHANGED <<authorized, session, acceptedWhileRevoked, listedWhileRevoked>>

Answer ==
  /\ authorized
  /\ poll = "idle"
  /\ job = "delivered"
  /\ job' = "none"
  /\ deliveries' = 0
  /\ UNCHANGED <<authorized, session, poll, acceptedWhileRevoked, listedWhileRevoked,
                 strandedAfterFailedPoll>>

CommandTimeout ==
  /\ job \in {"queued", "delivered"}
  /\ job' = "none"
  /\ deliveries' = 0
  /\ UNCHANGED <<authorized, session, poll, acceptedWhileRevoked, listedWhileRevoked,
                 strandedAfterFailedPoll>>

Revoke ==
  /\ authorized
  /\ authorized' = FALSE
  /\ UNCHANGED <<session, poll, job, deliveries, acceptedWhileRevoked, listedWhileRevoked,
                 strandedAfterFailedPoll>>

Next ==
  \/ StartPoll
  \/ List
  \/ Command
  \/ Deliver
  \/ EndWait
  \/ Return
  \/ Answer
  \/ CommandTimeout
  \/ Revoke
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

CommandDeliveredAtMostOnce ==
  deliveries <= 1

RevokedSessionNeitherListedNorCommanded ==
  /\ ~acceptedWhileRevoked
  /\ ~listedWhileRevoked

FailedPollSettlesCommand ==
  ~strandedAfterFailedPoll
=============================================================================
