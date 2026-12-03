----------------------------- MODULE McpOAuthFlow -----------------------------
EXTENDS Naturals

CONSTANTS ClearTimerOnClaim
VARIABLES status, claimed, timerArmed, exchanging, tokensSaved, closed, finishedAtClose

vars == <<status, claimed, timerArmed, exchanging, tokensSaved, closed, finishedAtClose>>

Finished == {"connected", "failed", "expired", "cancelled"}

Init ==
  /\ status = "pending"
  /\ claimed = FALSE
  /\ timerArmed = TRUE
  /\ exchanging = FALSE
  /\ tokensSaved = FALSE
  /\ closed = FALSE
  /\ finishedAtClose = "none"

\* One callback claims the code before it awaits the token exchange.
Claim ==
  /\ ~closed
  /\ status = "pending"
  /\ ~claimed
  /\ claimed' = TRUE
  /\ exchanging' = TRUE
  /\ timerArmed' = IF ClearTimerOnClaim THEN FALSE ELSE timerArmed
  /\ UNCHANGED <<status, tokensSaved, closed, finishedAtClose>>

\* The 10-minute timer ends only a sign-in that no callback has claimed.
Expire ==
  /\ timerArmed
  /\ status = "pending"
  /\ (ClearTimerOnClaim => ~claimed)
  /\ status' = "expired"
  /\ timerArmed' = FALSE
  /\ UNCHANGED <<claimed, exchanging, tokensSaved, closed, finishedAtClose>>

\* The provider saves tokens only while the flow is still pending.
ExchangeSucceeds ==
  /\ exchanging
  /\ exchanging' = FALSE
  /\ tokensSaved' = (tokensSaved \/ status = "pending")
  /\ status' = IF status = "pending" THEN "connected" ELSE status
  /\ timerArmed' = FALSE
  /\ UNCHANGED <<claimed, closed, finishedAtClose>>

ExchangeFails ==
  /\ exchanging
  /\ exchanging' = FALSE
  /\ status' = IF status = "pending" THEN "failed" ELSE status
  /\ timerArmed' = FALSE
  /\ UNCHANGED <<claimed, tokensSaved, closed, finishedAtClose>>

\* Cancel and disconnect end a pending sign-in, including one that is exchanging.
Cancel ==
  /\ status = "pending"
  /\ status' = "cancelled"
  /\ timerArmed' = FALSE
  /\ UNCHANGED <<claimed, exchanging, tokensSaved, closed, finishedAtClose>>

\* Shutdown cancels pending sign-ins and keeps finished results.
Close ==
  /\ ~closed
  /\ closed' = TRUE
  /\ finishedAtClose' = IF status \in Finished THEN status ELSE "none"
  /\ status' = IF status = "pending" THEN "cancelled" ELSE status
  /\ timerArmed' = FALSE
  /\ UNCHANGED <<claimed, exchanging, tokensSaved>>

Next ==
  \/ Claim
  \/ Expire
  \/ ExchangeSucceeds
  \/ ExchangeFails
  \/ Cancel
  \/ Close
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

ExpiryNeverInterruptsExchange ==
  ~(status = "expired" /\ claimed)

SavedTokensMeanConnected ==
  tokensSaved => status = "connected"

ShutdownKeepsFinishedResult ==
  finishedAtClose # "none" => status = finishedAtClose
=============================================================================
