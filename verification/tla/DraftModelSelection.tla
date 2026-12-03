------------------------ MODULE DraftModelSelection ------------------------
EXTENDS Naturals

CONSTANTS PreserveExplicitOnScopeResolve, PreserveExplicitOnScopeToggle, PreserveExplicitOnMachineMove
VARIABLES scope, customized, mode, scopeDefault, targetDefault, explicitModelChosen, autoTriggered

Modes == {"fixed", "inherit", "tune", "maestro"}
ScopeDefaults == {"inherit", "tune", "maestro"}
TargetDefaults == {"fixed", "maestro"}

Init ==
  /\ scope \in BOOLEAN
  /\ scopeDefault \in ScopeDefaults
  /\ targetDefault \in TargetDefaults
  /\ customized = FALSE
  /\ mode = IF scope THEN scopeDefault ELSE targetDefault
  /\ explicitModelChosen = FALSE
  /\ autoTriggered = FALSE

SelectExplicitModel ==
  /\ ~autoTriggered
  /\ customized' = TRUE
  /\ mode' = "fixed"
  /\ explicitModelChosen' = TRUE
  /\ UNCHANGED <<scope, scopeDefault, targetDefault, autoTriggered>>

SelectAutoMode ==
  /\ ~autoTriggered
  /\ \E m \in {"inherit", "tune", "maestro"} :
     /\ customized' = TRUE
     /\ mode' = m
     /\ explicitModelChosen' = FALSE
  /\ UNCHANGED <<scope, scopeDefault, targetDefault, autoTriggered>>

ToggleScope ==
  /\ ~autoTriggered
  /\ ~scope
  /\ scope' = TRUE
  /\ IF ~PreserveExplicitOnScopeToggle
     THEN /\ mode' = IF customized /\ mode \in {"tune", "maestro"} THEN mode ELSE scopeDefault
          /\ customized' = TRUE
     ELSE IF customized /\ mode = "fixed"
          THEN /\ mode' = "fixed"
               /\ customized' = TRUE
          ELSE IF customized /\ mode # "fixed"
               THEN /\ mode' = mode
                    /\ customized' = TRUE
               ELSE /\ mode' = scopeDefault
                    /\ customized' = FALSE
  /\ UNCHANGED <<scopeDefault, targetDefault, explicitModelChosen, autoTriggered>>

ChangeProject ==
  /\ ~autoTriggered
  /\ scope' = FALSE
  /\ IF mode = "fixed" /\ customized
     THEN /\ mode' = "fixed"
          /\ customized' = TRUE
     ELSE IF mode # "fixed"
          THEN /\ mode' = mode
               /\ customized' = customized
          ELSE /\ mode' = targetDefault
               /\ customized' = FALSE
  /\ UNCHANGED <<scopeDefault, targetDefault, explicitModelChosen, autoTriggered>>

MoveMachine ==
  /\ ~autoTriggered
  /\ IF ~PreserveExplicitOnMachineMove
     THEN /\ mode' = IF mode # "fixed" THEN mode ELSE IF scope THEN "inherit" ELSE targetDefault
          /\ customized' = IF mode # "fixed" THEN customized ELSE FALSE
     ELSE /\ mode' = IF mode # "fixed" THEN mode
                     ELSE IF customized THEN "fixed"
                     ELSE IF scope THEN "inherit" ELSE targetDefault
          /\ customized' = customized
  /\ UNCHANGED <<scope, scopeDefault, targetDefault, explicitModelChosen, autoTriggered>>

ResolveScope ==
  /\ ~autoTriggered
  /\ scope
  /\ scope' = FALSE
  /\ IF ~PreserveExplicitOnScopeResolve
     THEN mode' = IF customized /\ mode # "fixed" THEN mode ELSE scopeDefault
     ELSE mode' = IF customized THEN mode ELSE scopeDefault
  /\ UNCHANGED <<customized, scopeDefault, targetDefault, explicitModelChosen, autoTriggered>>

SendFirstTurn ==
  /\ ~scope
  /\ ~autoTriggered
  /\ autoTriggered' = (mode \in {"tune", "maestro"})
  /\ UNCHANGED <<scope, customized, mode, scopeDefault, targetDefault, explicitModelChosen>>

Next ==
  \/ SelectExplicitModel
  \/ SelectAutoMode
  \/ ToggleScope
  \/ ChangeProject
  \/ MoveMachine
  \/ ResolveScope
  \/ SendFirstTurn
  \/ UNCHANGED <<scope, customized, mode, scopeDefault, targetDefault, explicitModelChosen, autoTriggered>>

Spec ==
  Init /\ [][Next]_<<scope, customized, mode, scopeDefault, targetDefault, explicitModelChosen, autoTriggered>>

ExplicitModelNeverTriggersAuto ==
  explicitModelChosen => (~autoTriggered /\ mode = "fixed")
=============================================================================
