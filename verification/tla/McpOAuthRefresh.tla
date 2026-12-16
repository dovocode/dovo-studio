------------------------ MODULE McpOAuthRefresh ------------------------
EXTENDS Naturals

CONSTANTS CheckRevokedBeforeRefresh, EnforceSingleFlight
VARIABLES grantState, inFlightCount, revokedRefreshAttempted, duplicateRefreshAttempted

Init ==
  /\ grantState = "connected"
  /\ inFlightCount = 0
  /\ revokedRefreshAttempted = FALSE
  /\ duplicateRefreshAttempted = FALSE

StartRefresh ==
  /\ IF CheckRevokedBeforeRefresh
     THEN grantState = "connected"
     ELSE TRUE
  /\ IF EnforceSingleFlight
     THEN inFlightCount = 0
     ELSE inFlightCount < 2
  /\ revokedRefreshAttempted' = (revokedRefreshAttempted \/ grantState = "revoked")
  /\ duplicateRefreshAttempted' = (duplicateRefreshAttempted \/ inFlightCount >= 1)
  /\ inFlightCount' = inFlightCount + 1
  /\ UNCHANGED <<grantState>>

FinishRefresh ==
  /\ inFlightCount > 0
  /\ inFlightCount' = inFlightCount - 1
  /\ UNCHANGED <<grantState, revokedRefreshAttempted, duplicateRefreshAttempted>>

DisconnectAndRevoke ==
  /\ grantState = "connected"
  /\ grantState' = "revoked"
  /\ UNCHANGED <<inFlightCount, revokedRefreshAttempted, duplicateRefreshAttempted>>

Next ==
  \/ StartRefresh
  \/ FinishRefresh
  \/ DisconnectAndRevoke
  \/ UNCHANGED <<grantState, inFlightCount, revokedRefreshAttempted, duplicateRefreshAttempted>>

Spec ==
  Init /\ [][Next]_<<grantState, inFlightCount, revokedRefreshAttempted, duplicateRefreshAttempted>>

RevokedGrantNeverRefreshes ==
  ~revokedRefreshAttempted

AtMostOneRefreshInFlight ==
  ~duplicateRefreshAttempted /\ inFlightCount <= 1
=============================================================================
