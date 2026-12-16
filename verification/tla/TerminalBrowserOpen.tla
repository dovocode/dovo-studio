---------------------- MODULE TerminalBrowserOpen ----------------------
EXTENDS Naturals

CONSTANTS EnforceSafeScheme, ReleaseTokenOnTerminalExit
VARIABLES terminalState, tokenValid, unsafeUrlOpened, releasedTokenAccepted

Init ==
  /\ terminalState = "running"
  /\ tokenValid = TRUE
  /\ unsafeUrlOpened = FALSE
  /\ releasedTokenAccepted = FALSE

ExitTerminal ==
  /\ terminalState = "running"
  /\ terminalState' = "exited"
  /\ tokenValid' = IF ReleaseTokenOnTerminalExit THEN FALSE ELSE tokenValid
  /\ UNCHANGED <<unsafeUrlOpened, releasedTokenAccepted>>

SubmitSafeUrl ==
  /\ tokenValid
  /\ releasedTokenAccepted' = (releasedTokenAccepted \/ terminalState = "exited")
  /\ UNCHANGED <<terminalState, tokenValid, unsafeUrlOpened>>

SubmitUnsafeUrl ==
  /\ tokenValid
  /\ IF EnforceSafeScheme
     THEN UNCHANGED <<unsafeUrlOpened, releasedTokenAccepted>>
     ELSE /\ unsafeUrlOpened' = TRUE
          /\ releasedTokenAccepted' = (releasedTokenAccepted \/ terminalState = "exited")
  /\ UNCHANGED <<terminalState, tokenValid>>

Next ==
  \/ ExitTerminal
  \/ SubmitSafeUrl
  \/ SubmitUnsafeUrl
  \/ UNCHANGED <<terminalState, tokenValid, unsafeUrlOpened, releasedTokenAccepted>>

Spec ==
  Init /\ [][Next]_<<terminalState, tokenValid, unsafeUrlOpened, releasedTokenAccepted>>

UnsafeUrlNeverRoutedToBrowser ==
  ~unsafeUrlOpened

ReleasedTerminalTokenNeverAccepted ==
  ~releasedTokenAccepted
=============================================================================
