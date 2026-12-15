-------------------------- MODULE TaskLauncher --------------------------
EXTENDS Naturals

CONSTANTS CheckDestroyedBeforeQuery, RequireFocusLeaveBeforeOsPaste
VARIABLES popupState, frontmost, queriedDestroyed, pastedIntoSelf

Init ==
  /\ popupState = "hidden"
  /\ frontmost = "external"
  /\ queriedDestroyed = FALSE
  /\ pastedIntoSelf = FALSE

OpenPopup ==
  /\ popupState \in {"hidden", "destroyed"}
  /\ popupState' = "open"
  /\ frontmost' = "self"
  /\ UNCHANGED <<queriedDestroyed, pastedIntoSelf>>

DestroyPopup ==
  /\ popupState \in {"hidden", "open"}
  /\ popupState' = "destroyed"
  /\ UNCHANGED <<frontmost, queriedDestroyed, pastedIntoSelf>>

QueryActivePopup ==
  /\ IF CheckDestroyedBeforeQuery
     THEN UNCHANGED queriedDestroyed
     ELSE queriedDestroyed' = (queriedDestroyed \/ popupState = "destroyed")
  /\ UNCHANGED <<popupState, frontmost, pastedIntoSelf>>

DeactivateToExternal ==
  /\ frontmost = "self"
  /\ popupState' = IF popupState = "open" THEN "hidden" ELSE popupState
  /\ frontmost' = "external"
  /\ UNCHANGED <<queriedDestroyed, pastedIntoSelf>>

SendOsPaste ==
  /\ IF RequireFocusLeaveBeforeOsPaste
     THEN /\ frontmost = "external"
          /\ UNCHANGED pastedIntoSelf
     ELSE pastedIntoSelf' = (pastedIntoSelf \/ frontmost = "self")
  /\ UNCHANGED <<popupState, frontmost, queriedDestroyed>>

Next ==
  \/ OpenPopup
  \/ DestroyPopup
  \/ QueryActivePopup
  \/ DeactivateToExternal
  \/ SendOsPaste
  \/ UNCHANGED <<popupState, frontmost, queriedDestroyed, pastedIntoSelf>>

Spec ==
  Init /\ [][Next]_<<popupState, frontmost, queriedDestroyed, pastedIntoSelf>>

DestroyedPopupNeverQueried ==
  ~queriedDestroyed

OsPasteNeverTargetsSelf ==
  ~pastedIntoSelf
=============================================================================
