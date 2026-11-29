---------------------------- MODULE RoutePreference ----------------------------
EXTENDS Naturals

CONSTANTS UsePreferenceDeadline, RecoverVerifiedLan
VARIABLE state

PreferenceDeadline == 2

Choose(preferred, alternate, elapsed) ==
  IF preferred = "verified" THEN "preferred"
  ELSE IF alternate = "verified" /\
          (preferred = "failed" \/ (UsePreferenceDeadline /\ elapsed >= PreferenceDeadline))
       THEN "alternate" ELSE "none"

Init ==
  \/ state = [kind |-> "direct", preferred |-> "pending", alternate |-> "pending",
              elapsed |-> 0, selected |-> "none"]
  \/ state = [kind |-> "fallback", lan |-> "probing", peer |-> "pending", selected |-> "none"]

Update(preferred, alternate, elapsed) ==
  state' = [kind |-> "direct", preferred |-> preferred, alternate |-> alternate, elapsed |-> elapsed,
            selected |-> Choose(preferred, alternate, elapsed)]

DirectNext ==
  /\ state.selected = "none"
  /\ \/ /\ state.elapsed < PreferenceDeadline
        /\ Update(state.preferred, state.alternate, state.elapsed + 1)
     \/ /\ state.preferred = "pending"
        /\ \E result \in {"verified", "failed"} : Update(result, state.alternate, state.elapsed)
     \/ /\ state.alternate = "pending"
        /\ \E result \in {"verified", "failed"} : Update(state.preferred, result, state.elapsed)

\* Background LAN verification may finish while an unsent request waits for WebRTC.
FallbackNext ==
  /\ state.peer = "pending"
  /\ \/ /\ state.lan = "probing"
        /\ \E result \in {"verified", "failed"} : state' = [state EXCEPT !.lan = result]
     \/ /\ state.lan = "verified"
        /\ state' = [state EXCEPT !.lan = "stale"]
     \/ state' = [state EXCEPT !.peer = "ready", !.selected = "peer"]
     \/ state' = [state EXCEPT !.peer = "failed",
                   !.selected = IF RecoverVerifiedLan /\ state.lan = "verified"
                                THEN "lan" ELSE "none"]

Next == IF state.kind = "direct" THEN DirectNext ELSE FallbackNext

Spec == Init /\ [][Next]_state

VerifiedAlternateProceeds ==
  IF state.kind = "direct" THEN
    (state.elapsed >= PreferenceDeadline /\ state.alternate = "verified") => state.selected # "none"
  ELSE TRUE

PreferredHasHeadStart ==
  IF state.kind = "direct" THEN
    (state.elapsed < PreferenceDeadline /\ state.preferred = "pending") => state.selected = "none"
  ELSE TRUE

PeerFailureUsesVerifiedLan ==
  IF state.kind = "fallback" THEN
    (state.peer = "failed" /\ state.lan = "verified") <=> state.selected = "lan"
  ELSE TRUE
===============================================================================
