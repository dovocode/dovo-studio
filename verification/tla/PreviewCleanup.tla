---- MODULE PreviewCleanup ----
CONSTANTS CheckCurrentTab, CheckMediaAtClose, CheckUseAtClose, KeepReselectedTab, UseIdleCloseForSettled
VARIABLES tab, probe, retain, playing, stoppedMedia, uses
vars == <<tab, probe, retain, playing, stoppedMedia, uses>>

Init ==
  /\ tab \in {"inactivePreview", "settled"}
  /\ probe = "idle"
  /\ retain = FALSE
  /\ playing = FALSE /\ stoppedMedia = FALSE
  /\ uses = {}

StartProbe ==
  /\ tab = "inactivePreview" \/ (tab = "settled" /\ ~UseIdleCloseForSettled)
  /\ probe = "idle"
  /\ probe' = "pending"
  /\ UNCHANGED <<tab, retain, playing, stoppedMedia, uses>>

StartConditionalClose ==
  /\ tab = "inactivePreview" \/ (tab = "settled" /\ UseIdleCloseForSettled)
  /\ probe = "idle"
  /\ probe' = "conditional"
  /\ UNCHANGED <<tab, retain, playing, stoppedMedia, uses>>

Reselect ==
  /\ tab \in {"inactivePreview", "settled"}
  /\ probe # "closing"
  /\ tab' = IF tab = "settled" THEN "regular" ELSE "selectedPreview"
  /\ retain' = TRUE
  /\ UNCHANGED <<probe, playing, stoppedMedia, uses>>

Promote ==
  /\ tab \in {"inactivePreview", "selectedPreview"}
  /\ probe # "closing"
  /\ tab' = "regular"
  /\ retain' = TRUE
  /\ UNCHANGED <<probe, playing, stoppedMedia, uses>>

FinishProbe ==
  /\ probe = "pending"
  /\ IF ~CheckCurrentTab \/ tab \in {"inactivePreview", "settled"}
     THEN IF playing
          THEN /\ tab' = IF tab = "settled" THEN tab ELSE "regular"
               /\ probe' = "finished"
          ELSE /\ tab' = tab /\ probe' = "closing"
     ELSE /\ tab' = tab /\ probe' = "finished"
  /\ UNCHANGED <<retain, playing, stoppedMedia, uses>>

StartMedia ==
  /\ tab # "closed" /\ probe # "hostClosed" /\ ~playing
  /\ playing' = TRUE
  /\ UNCHANGED <<tab, probe, retain, stoppedMedia, uses>>

ChangeUse ==
  /\ tab # "closed" /\ probe # "hostClosed"
  /\ \E use \in {"viewer", "command"} :
     uses' = IF use \in uses THEN uses \ {use} ELSE uses \union {use}
  /\ UNCHANGED <<tab, probe, retain, playing, stoppedMedia>>

FinishClose ==
  /\ probe = "closing"
  /\ probe' = "finished"
  /\ IF tab # "settled" /\ ((CheckMediaAtClose /\ playing) \/ (CheckUseAtClose /\ uses # {}))
     THEN /\ tab' = "regular" /\ stoppedMedia' = stoppedMedia
     ELSE /\ tab' = "closed" /\ stoppedMedia' = playing
  /\ UNCHANGED <<retain, playing, uses>>

\* A selection can land on either side of the host commit. The app waits for the
\* reply before attaching the selected viewer, which can open the saved address.
CommitConditionalClose ==
  /\ probe = "conditional"
  /\ IF (CheckMediaAtClose /\ playing) \/ (CheckUseAtClose /\ uses # {})
     THEN /\ probe' = "hostKept" /\ stoppedMedia' = stoppedMedia
     ELSE /\ probe' = "hostClosed" /\ stoppedMedia' = playing
  /\ UNCHANGED <<tab, retain, playing, uses>>

ApplyConditionalReply ==
  /\ probe \in {"hostKept", "hostClosed"}
  /\ probe' = "finished"
  /\ tab' = CASE probe = "hostKept" /\ tab = "settled" -> tab
              [] probe = "hostKept" \/ (KeepReselectedTab /\ retain) -> "regular"
              [] OTHER -> "closed"
  /\ UNCHANGED <<retain, playing, stoppedMedia, uses>>

Next ==
  \/ StartProbe
  \/ StartConditionalClose
  \/ Reselect
  \/ Promote
  \/ FinishProbe
  \/ StartMedia
  \/ ChangeUse
  \/ FinishClose
  \/ CommitConditionalClose
  \/ ApplyConditionalReply
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars
RetainedTabStaysOpen == retain => tab # "closed"
CleanupPreservesPlayingMedia == ~stoppedMedia
ActivePreviewStaysOpen == uses # {} => tab # "closed" /\ probe # "hostClosed"
====
