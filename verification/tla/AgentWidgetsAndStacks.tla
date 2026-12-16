--------------------- MODULE AgentWidgetsAndStacks ---------------------
EXTENDS Naturals

CONSTANTS EnforceWidgetOwnerThread, EnforceWidgetAuth, RetargetChildBeforeParentMerge
VARIABLES pr1State, pr2State, pr2Base, pr3Base,
          crossThreadDispatched, unauthenticatedMutated, childAutoClosed

Init ==
  /\ pr1State = "open"
  /\ pr2State = "open"
  /\ pr2Base = "pr1-branch"
  /\ pr3Base = "pr2-branch"
  /\ crossThreadDispatched = FALSE
  /\ unauthenticatedMutated = FALSE
  /\ childAutoClosed = FALSE

TriggerCrossThreadWidgetButton ==
  /\ IF EnforceWidgetOwnerThread
     THEN UNCHANGED crossThreadDispatched
     ELSE crossThreadDispatched' = TRUE
  /\ UNCHANGED <<pr1State, pr2State, pr2Base, pr3Base, unauthenticatedMutated, childAutoClosed>>

TriggerUnauthenticatedWidgetMutation ==
  /\ IF EnforceWidgetAuth
     THEN UNCHANGED unauthenticatedMutated
     ELSE unauthenticatedMutated' = TRUE
  /\ UNCHANGED <<pr1State, pr2State, pr2Base, pr3Base, crossThreadDispatched, childAutoClosed>>

RetargetPr2ToMain ==
  /\ pr1State = "open"
  /\ pr2Base = "pr1-branch"
  /\ pr2Base' = "main"
  /\ UNCHANGED <<pr1State, pr2State, pr3Base, crossThreadDispatched, unauthenticatedMutated, childAutoClosed>>

MergePr1 ==
  /\ pr1State = "open"
  /\ IF RetargetChildBeforeParentMerge
     THEN /\ pr2Base = "main"
          /\ pr1State' = "merged"
          /\ UNCHANGED childAutoClosed
     ELSE /\ pr1State' = "merged"
          /\ childAutoClosed' = (childAutoClosed \/ pr2Base = "pr1-branch")
  /\ UNCHANGED <<pr2State, pr2Base, pr3Base, crossThreadDispatched, unauthenticatedMutated>>

RetargetPr3ToMain ==
  /\ pr1State = "merged"
  /\ pr2State = "open"
  /\ pr3Base = "pr2-branch"
  /\ pr3Base' = "main"
  /\ UNCHANGED <<pr1State, pr2State, pr2Base, crossThreadDispatched, unauthenticatedMutated, childAutoClosed>>

MergePr2 ==
  /\ pr1State = "merged"
  /\ pr2State = "open"
  /\ IF RetargetChildBeforeParentMerge
     THEN /\ pr3Base = "main"
          /\ pr2State' = "merged"
          /\ UNCHANGED childAutoClosed
     ELSE /\ pr2State' = "merged"
          /\ childAutoClosed' = (childAutoClosed \/ pr3Base = "pr2-branch")
  /\ UNCHANGED <<pr1State, pr2Base, pr3Base, crossThreadDispatched, unauthenticatedMutated>>

FailPr2Merge ==
  /\ pr1State = "merged"
  /\ pr2State = "open"
  /\ pr2State' = "failed"
  /\ UNCHANGED <<pr1State, pr2Base, pr3Base, crossThreadDispatched, unauthenticatedMutated, childAutoClosed>>

Next ==
  \/ TriggerCrossThreadWidgetButton
  \/ TriggerUnauthenticatedWidgetMutation
  \/ RetargetPr2ToMain
  \/ MergePr1
  \/ RetargetPr3ToMain
  \/ MergePr2
  \/ FailPr2Merge
  \/ UNCHANGED <<pr1State, pr2State, pr2Base, pr3Base, crossThreadDispatched, unauthenticatedMutated, childAutoClosed>>

Spec ==
  Init /\ [][Next]_<<pr1State, pr2State, pr2Base, pr3Base, crossThreadDispatched, unauthenticatedMutated, childAutoClosed>>

CrossThreadWidgetPromptNeverDispatched ==
  ~crossThreadDispatched

UnauthorizedWidgetNeverMutates ==
  ~unauthenticatedMutated

ParentNeverMergedBeforeChildRetargeted ==
  ~childAutoClosed
=============================================================================
