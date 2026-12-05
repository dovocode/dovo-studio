--------------------------- MODULE BotSettingsSync ---------------------------
EXTENDS Naturals

CONSTANTS UseHostRevForToggle, AdvanceAlignedDraft, RequireAlignedBaseline
VARIABLES hostRev, externalChanged, draftOpen, draftRev,
          toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
          staleDraftOverwroteExternal

MaxRev == 4

Init ==
  /\ hostRev = 1
  /\ externalChanged = FALSE
  /\ draftOpen = FALSE
  /\ draftRev = 1
  /\ toggleBlockedByStaleDraft = FALSE
  /\ alignedDraftStaledByOwnToggle = FALSE
  /\ staleDraftOverwroteExternal = FALSE

OpenDraft ==
  /\ ~draftOpen
  /\ draftOpen' = TRUE
  /\ draftRev' = hostRev
  /\ externalChanged' = FALSE
  /\ UNCHANGED <<hostRev,
                 toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
                 staleDraftOverwroteExternal>>

ExternalChange ==
  /\ hostRev < MaxRev
  /\ hostRev' = hostRev + 1
  /\ externalChanged' = (externalChanged \/ draftOpen)
  /\ UNCHANGED <<draftOpen, draftRev,
                 toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
                 staleDraftOverwroteExternal>>

\* Immediate Bot toggle (MCP server/skill, auto-run on @mention, or pause/resume).
ImmediateToggle ==
  /\ hostRev < MaxRev
  /\ LET sentRev == IF UseHostRevForToggle \/ ~draftOpen THEN hostRev ELSE draftRev
         nextDraftRev ==
           IF draftOpen /\ AdvanceAlignedDraft /\ (~RequireAlignedBaseline \/ draftRev = hostRev)
           THEN hostRev + 1
           ELSE draftRev
     IN IF sentRev = hostRev
        THEN /\ hostRev' = hostRev + 1
             /\ draftRev' = nextDraftRev
             /\ alignedDraftStaledByOwnToggle' =
                  (alignedDraftStaledByOwnToggle \/ (draftOpen /\ draftRev = hostRev /\ nextDraftRev # hostRev + 1))
             /\ UNCHANGED <<externalChanged, draftOpen, toggleBlockedByStaleDraft, staleDraftOverwroteExternal>>
        ELSE /\ toggleBlockedByStaleDraft' = TRUE
             /\ UNCHANGED <<hostRev, externalChanged, draftOpen, draftRev,
                            alignedDraftStaledByOwnToggle, staleDraftOverwroteExternal>>

SaveDraft ==
  /\ draftOpen
  /\ hostRev < MaxRev
  /\ IF draftRev = hostRev
     THEN /\ hostRev' = hostRev + 1
          /\ draftOpen' = FALSE
          /\ draftRev' = hostRev + 1
          /\ staleDraftOverwroteExternal' = (staleDraftOverwroteExternal \/ externalChanged)
          /\ externalChanged' = FALSE
          /\ UNCHANGED <<toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle>>
     ELSE /\ UNCHANGED <<hostRev, externalChanged, draftOpen, draftRev,
                         toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
                         staleDraftOverwroteExternal>>

DiscardDraft ==
  /\ draftOpen
  /\ draftOpen' = FALSE
  /\ draftRev' = hostRev
  /\ UNCHANGED <<hostRev, externalChanged,
                 toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
                 staleDraftOverwroteExternal>>

Next ==
  \/ OpenDraft
  \/ ExternalChange
  \/ ImmediateToggle
  \/ SaveDraft
  \/ DiscardDraft
  \/ UNCHANGED <<hostRev, externalChanged, draftOpen, draftRev,
                 toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
                 staleDraftOverwroteExternal>>

Spec ==
  Init /\ [][Next]_<<hostRev, externalChanged, draftOpen, draftRev,
                     toggleBlockedByStaleDraft, alignedDraftStaledByOwnToggle,
                     staleDraftOverwroteExternal>>

ToggleNeverBlockedByStaleDraft == ~toggleBlockedByStaleDraft
AlignedDraftSurvivesOwnToggle == ~alignedDraftStaledByOwnToggle
StaleDraftNeverOverwritesExternal == ~staleDraftOverwroteExternal
=============================================================================
