------------------------ MODULE LongTurnWindow ------------------------
EXTENDS Naturals

CONSTANTS KeepTailVisibleWhenCollapsed, AllowExpandToggle
VARIABLES itemCount, expanded, latestReplyHidden, stuckCollapsed

Init ==
  /\ itemCount = 1
  /\ expanded = FALSE
  /\ latestReplyHidden = FALSE
  /\ stuckCollapsed = FALSE

StreamItem ==
  /\ itemCount < 6
  /\ itemCount' = itemCount + 1
  /\ latestReplyHidden' = (latestReplyHidden \/ (~expanded /\ itemCount' > 3 /\ ~KeepTailVisibleWhenCollapsed))
  /\ UNCHANGED <<expanded, stuckCollapsed>>

ToggleExpand ==
  /\ IF ~expanded
     THEN IF AllowExpandToggle
          THEN /\ expanded' = TRUE
               /\ UNCHANGED stuckCollapsed
          ELSE /\ UNCHANGED expanded
               /\ stuckCollapsed' = TRUE
     ELSE /\ expanded' = FALSE
          /\ UNCHANGED stuckCollapsed
  /\ UNCHANGED <<itemCount, latestReplyHidden>>

Next ==
  \/ StreamItem
  \/ ToggleExpand
  \/ UNCHANGED <<itemCount, expanded, latestReplyHidden, stuckCollapsed>>

Spec ==
  Init /\ [][Next]_<<itemCount, expanded, latestReplyHidden, stuckCollapsed>>

LatestReplyAlwaysVisible ==
  ~latestReplyHidden

ExpandIsAlwaysReversible ==
  ~stuckCollapsed
=============================================================================
