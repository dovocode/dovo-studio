------------------------ MODULE McpEventSubscription ------------------------
EXTENDS Naturals

CONSTANTS ReloadAfterClientAcquire
VARIABLES row, streamActive, subscribing, preAwaitRow, offset, offered, ack, ghostReturn

Init ==
  /\ row = "absent"
  /\ streamActive = FALSE
  /\ subscribing = FALSE
  /\ preAwaitRow = "absent"
  /\ offset = 0
  /\ offered = 0
  /\ ack = 0
  /\ ghostReturn = FALSE

StartSubscribe ==
  /\ ~subscribing
  /\ subscribing' = TRUE
  /\ preAwaitRow' = row
  /\ UNCHANGED <<row, streamActive, offset, offered, ack, ghostReturn>>

FinishSubscribe ==
  /\ subscribing
  /\ subscribing' = FALSE
  /\ LET seen == IF ReloadAfterClientAcquire THEN row ELSE preAwaitRow
     IN IF seen # "absent"
        THEN /\ streamActive' = (streamActive \/ (seen = "active"))
             /\ ghostReturn' = (ghostReturn \/ (row = "absent") \/ (seen = "active" /\ row = "terminated"))
             /\ UNCHANGED <<row, preAwaitRow, offset, offered, ack>>
        ELSE /\ row' = "active"
             /\ streamActive' = TRUE
             /\ offset' = 0
             /\ offered' = 0
             /\ ack' = 0
             /\ UNCHANGED <<preAwaitRow, ghostReturn>>

ReconcileDelete ==
  /\ row # "absent"
  /\ row' = "absent"
  /\ streamActive' = FALSE
  /\ offset' = 0
  /\ offered' = 0
  /\ ack' = 0
  /\ UNCHANGED <<subscribing, preAwaitRow, ghostReturn>>

StreamTerminate ==
  /\ row = "active" /\ streamActive
  /\ row' = "terminated"
  /\ streamActive' = FALSE
  /\ UNCHANGED <<subscribing, preAwaitRow, offset, offered, ack, ghostReturn>>

PushEvent ==
  /\ row = "active" /\ streamActive /\ offset < 3
  /\ offset' = offset + 1
  /\ UNCHANGED <<row, streamActive, subscribing, preAwaitRow, offered, ack, ghostReturn>>

ReadAck ==
  /\ ~subscribing /\ row # "absent"
  /\ \E a \in 0..offered :
     /\ ack' = IF a > ack THEN a ELSE ack
     /\ offered' = IF offset > offered THEN offset ELSE offered
  /\ UNCHANGED <<row, streamActive, subscribing, preAwaitRow, offset, ghostReturn>>

Next ==
  \/ StartSubscribe
  \/ FinishSubscribe
  \/ ReconcileDelete
  \/ StreamTerminate
  \/ PushEvent
  \/ ReadAck
  \/ UNCHANGED <<row, streamActive, subscribing, preAwaitRow, offset, offered, ack, ghostReturn>>

Spec ==
  Init /\ [][Next]_<<row, streamActive, subscribing, preAwaitRow, offset, offered, ack, ghostReturn>>

NoGhostStatusForDeletedSubscription ==
  ~ghostReturn

NoStreamForMissingOrTerminated ==
  streamActive => row = "active"

AckWithinOffered ==
  ack <= offered /\ offered <= offset
=============================================================================
