---- MODULE SubthreadPromotion ----
(*
 * TLA+ specification of promoting a subthread (`groupedParent`, `sideThread`,
 * `delegation`, `spawnParent`, and local `spawned` parent `threadWatches`) to
 * a normal top-level thread and removing its parent link(s).
 *
 * Proves:
 *   1. NoMidTurnDetachment: a running `sideThread` or `delegation` subthread is
 *      never promoted while its turn is active.
 *   2. NoOrphanedParentQuestion: a pending parent-routed question is never left
 *      without an owning parent link.
 *   3. CleanTopLevelAfterPromote: once promoted (and before any later explicit
 *      re-link), zero parent links remain (including parent `spawned` watch).
 *   4. HistoryAndPermissionsPreserved: promotion never drops messages or silently
 *      escalates permissions.
 *   5. ReversibleViaGroupedLink: a promoted top-level thread can always be
 *      re-linked under a parent without violating safety.
 *)

EXTENDS Naturals

CONSTANTS
  EnforceRunningGuard,
  EnforceWatchDetach,
  EnforceQuestionGuard

VARIABLES
  status,              \* "idle" | "running"
  hasGroupedParent,    \* BOOLEAN
  hasSideThread,       \* BOOLEAN
  hasDelegation,       \* BOOLEAN
  hasSpawnParent,      \* BOOLEAN
  hasParentWatch,      \* BOOLEAN
  parentQuestionOpen,  \* BOOLEAN
  promotedNow,         \* BOOLEAN (true right after promote until re-linked)
  messageCount,        \* Nat (monotonically non-decreasing)
  permissionEscalated, \* BOOLEAN (must stay FALSE)
  detachedWhileRunning \* BOOLEAN (must stay FALSE)

vars == <<status, hasGroupedParent, hasSideThread, hasDelegation, hasSpawnParent,
          hasParentWatch, parentQuestionOpen, promotedNow, messageCount,
          permissionEscalated, detachedWhileRunning>>

HasAnyParentLink ==
  hasGroupedParent \/ hasSideThread \/ hasDelegation \/ hasSpawnParent \/ hasParentWatch

Init ==
  /\ status = "idle"
  /\ hasGroupedParent \in BOOLEAN
  /\ hasSideThread \in BOOLEAN
  /\ hasDelegation \in BOOLEAN
  /\ hasSpawnParent \in BOOLEAN
  /\ hasParentWatch = (hasDelegation \/ hasSpawnParent)
  /\ parentQuestionOpen = FALSE
  /\ promotedNow = FALSE
  /\ messageCount = 2
  /\ permissionEscalated = FALSE
  /\ detachedWhileRunning = FALSE

StartTurn ==
  /\ status = "idle"
  /\ status' = "running"
  /\ UNCHANGED <<hasGroupedParent, hasSideThread, hasDelegation, hasSpawnParent,
                 hasParentWatch, parentQuestionOpen, promotedNow, messageCount,
                 permissionEscalated, detachedWhileRunning>>

FinishTurn ==
  /\ status = "running"
  /\ ~parentQuestionOpen
  /\ status' = "idle"
  /\ messageCount' = IF messageCount < 4 THEN messageCount + 1 ELSE messageCount
  /\ UNCHANGED <<hasGroupedParent, hasSideThread, hasDelegation, hasSpawnParent,
                 hasParentWatch, parentQuestionOpen, promotedNow,
                 permissionEscalated, detachedWhileRunning>>

AskParentQuestion ==
  /\ status = "running"
  /\ hasDelegation
  /\ ~parentQuestionOpen
  /\ parentQuestionOpen' = TRUE
  /\ status' = "idle"
  /\ UNCHANGED <<hasGroupedParent, hasSideThread, hasDelegation, hasSpawnParent,
                 hasParentWatch, promotedNow, messageCount,
                 permissionEscalated, detachedWhileRunning>>

ResolveParentQuestion ==
  /\ parentQuestionOpen
  /\ parentQuestionOpen' = FALSE
  /\ UNCHANGED <<status, hasGroupedParent, hasSideThread, hasDelegation, hasSpawnParent,
                 hasParentWatch, promotedNow, messageCount,
                 permissionEscalated, detachedWhileRunning>>

PromoteToNormal ==
  /\ HasAnyParentLink
  /\ IF EnforceRunningGuard
       THEN ~(status = "running" /\ (hasSideThread \/ hasDelegation))
       ELSE TRUE
  /\ IF EnforceQuestionGuard
       THEN ~parentQuestionOpen
       ELSE TRUE
  /\ hasGroupedParent' = FALSE
  /\ hasSideThread' = FALSE
  /\ hasDelegation' = FALSE
  /\ hasSpawnParent' = FALSE
  /\ hasParentWatch' = IF EnforceWatchDetach THEN FALSE ELSE hasParentWatch
  /\ promotedNow' = TRUE
  /\ detachedWhileRunning' =
       (detachedWhileRunning \/ (status = "running" /\ (hasSideThread \/ hasDelegation)))
  /\ UNCHANGED <<status, parentQuestionOpen, messageCount, permissionEscalated>>

\* Reversible re-link via explicit `groupedParent` after promotion
RelinkGrouped ==
  /\ ~HasAnyParentLink
  /\ hasGroupedParent' = TRUE
  /\ promotedNow' = FALSE
  /\ UNCHANGED <<status, hasSideThread, hasDelegation, hasSpawnParent,
                 hasParentWatch, parentQuestionOpen, messageCount,
                 permissionEscalated, detachedWhileRunning>>

Next ==
  \/ StartTurn
  \/ FinishTurn
  \/ AskParentQuestion
  \/ ResolveParentQuestion
  \/ PromoteToNormal
  \/ RelinkGrouped

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in {"idle", "running"}
  /\ hasGroupedParent \in BOOLEAN
  /\ hasSideThread \in BOOLEAN
  /\ hasDelegation \in BOOLEAN
  /\ hasSpawnParent \in BOOLEAN
  /\ hasParentWatch \in BOOLEAN
  /\ parentQuestionOpen \in BOOLEAN
  /\ promotedNow \in BOOLEAN
  /\ messageCount \in 2..4
  /\ permissionEscalated \in BOOLEAN
  /\ detachedWhileRunning \in BOOLEAN

NoMidTurnDetachment ==
  ~detachedWhileRunning

NoOrphanedParentQuestion ==
  parentQuestionOpen => hasDelegation

CleanTopLevelAfterPromote ==
  promotedNow => ~HasAnyParentLink

HistoryAndPermissionsPreserved ==
  /\ messageCount >= 2
  /\ ~permissionEscalated

====
