------------------------ MODULE MobilePushFilter ------------------------
EXTENDS Naturals

CONSTANTS EnforceActiveViewerSuppression, EnforceNeedsYouFilter, EnforceOlderRuntimeFallback
VARIABLES mode, capabilitySupported, viewerActive,
          pushedWhileViewerActive, donePushedInNeedsYou, inputDroppedOnOlderRuntime

Init ==
  /\ mode = "all"
  /\ capabilitySupported = TRUE
  /\ viewerActive = FALSE
  /\ pushedWhileViewerActive = FALSE
  /\ donePushedInNeedsYou = FALSE
  /\ inputDroppedOnOlderRuntime = FALSE

ToggleMode ==
  /\ mode' = IF mode = "all" THEN "needs-you" ELSE "all"
  /\ UNCHANGED <<capabilitySupported, viewerActive, pushedWhileViewerActive, donePushedInNeedsYou, inputDroppedOnOlderRuntime>>

SwitchRuntimeCapability ==
  /\ capabilitySupported' = ~capabilitySupported
  /\ UNCHANGED <<mode, viewerActive, pushedWhileViewerActive, donePushedInNeedsYou, inputDroppedOnOlderRuntime>>

ToggleViewerFocus ==
  /\ viewerActive' = ~viewerActive
  /\ UNCHANGED <<mode, capabilitySupported, pushedWhileViewerActive, donePushedInNeedsYou, inputDroppedOnOlderRuntime>>

DeliverDoneAlert ==
  /\ LET viewerBlocks == EnforceActiveViewerSuppression /\ viewerActive
         effectiveMode == IF capabilitySupported THEN mode ELSE "all"
         modeBlocks == EnforceNeedsYouFilter /\ effectiveMode = "needs-you"
         delivered == ~viewerBlocks /\ ~modeBlocks
     IN
       /\ pushedWhileViewerActive' = (pushedWhileViewerActive \/ (delivered /\ viewerActive))
       /\ donePushedInNeedsYou' = (donePushedInNeedsYou \/ (delivered /\ capabilitySupported /\ mode = "needs-you"))
       /\ UNCHANGED <<mode, capabilitySupported, viewerActive, inputDroppedOnOlderRuntime>>

DeliverInputAlert ==
  /\ LET viewerBlocks == EnforceActiveViewerSuppression /\ viewerActive
         brokenOlderDrop == ~EnforceOlderRuntimeFallback /\ ~capabilitySupported /\ mode = "needs-you"
         delivered == ~viewerBlocks /\ ~brokenOlderDrop
     IN
       /\ pushedWhileViewerActive' = (pushedWhileViewerActive \/ (delivered /\ viewerActive))
       /\ inputDroppedOnOlderRuntime' = (inputDroppedOnOlderRuntime \/ (~viewerActive /\ ~capabilitySupported /\ ~delivered))
       /\ UNCHANGED <<mode, capabilitySupported, viewerActive, donePushedInNeedsYou>>

Next ==
  \/ ToggleMode
  \/ SwitchRuntimeCapability
  \/ ToggleViewerFocus
  \/ DeliverDoneAlert
  \/ DeliverInputAlert
  \/ UNCHANGED <<mode, capabilitySupported, viewerActive, pushedWhileViewerActive, donePushedInNeedsYou, inputDroppedOnOlderRuntime>>

Spec ==
  Init /\ [][Next]_<<mode, capabilitySupported, viewerActive, pushedWhileViewerActive, donePushedInNeedsYou, inputDroppedOnOlderRuntime>>

ActiveViewerAlwaysSuppressesPush ==
  ~pushedWhileViewerActive

NeedsYouSuppressesDoneOnSupportedRuntime ==
  ~donePushedInNeedsYou

OlderRuntimeNeverSilentlyDropsInput ==
  ~inputDroppedOnOlderRuntime
=============================================================================
