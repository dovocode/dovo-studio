import Lean

namespace Dovo.AgentWidgetsAndStacks

inductive WidgetActionKind where
  | openUrl
  | sendPrompt
  | runAutomation
  | mutateWidget
  deriving DecidableEq

inductive WidgetAuthResult where
  | allowed
  | rejectUnauthenticated
  | rejectUnsafeUrl
  | rejectThreadMismatch
  | rejectMissingTarget
  deriving DecidableEq

def authorizeWidget (authenticated : Bool) (kind : WidgetActionKind)
    (urlSafe threadMatchesWidget targetExists : Bool) : WidgetAuthResult :=
  if !authenticated then .rejectUnauthenticated
  else match kind with
    | .mutateWidget => if targetExists then .allowed else .rejectMissingTarget
    | .openUrl => if urlSafe then .allowed else .rejectUnsafeUrl
    | .sendPrompt =>
      if !threadMatchesWidget then .rejectThreadMismatch
      else if !targetExists then .rejectMissingTarget
      else .allowed
    | .runAutomation => if targetExists then .allowed else .rejectMissingTarget

def canMergeStack (hasCycle hasClosedAncestor allChecksPassing allMergeable : Bool) : Bool :=
  !hasCycle && !hasClosedAncestor && allChecksPassing && allMergeable

theorem unauthenticatedWidgetAlwaysRejected (kind : WidgetActionKind) (urlSafe threadMatches targetExists : Bool) :
    authorizeWidget false kind urlSafe threadMatches targetExists = .rejectUnauthenticated := by
  simp [authorizeWidget]

theorem crossThreadPromptAlwaysRejected (urlSafe targetExists : Bool) :
    authorizeWidget true .sendPrompt urlSafe false targetExists = .rejectThreadMismatch := by
  simp [authorizeWidget]

theorem unsafeWidgetUrlAlwaysRejected (threadMatches targetExists : Bool) :
    authorizeWidget true .openUrl false threadMatches targetExists = .rejectUnsafeUrl := by
  simp [authorizeWidget]

theorem cycleNeverMerges (hasClosedAncestor allChecksPassing allMergeable : Bool) :
    canMergeStack true hasClosedAncestor allChecksPassing allMergeable = false := by
  simp [canMergeStack]

theorem closedAncestorNeverMerges (hasCycle allChecksPassing allMergeable : Bool) :
    canMergeStack hasCycle true allChecksPassing allMergeable = false := by
  cases hasCycle <;> simp [canMergeStack]

theorem failingChecksNeverMerge (hasCycle hasClosedAncestor allMergeable : Bool) :
    canMergeStack hasCycle hasClosedAncestor false allMergeable = false := by
  cases hasCycle <;> cases hasClosedAncestor <;> simp [canMergeStack]

def actionKindName : WidgetActionKind → String
  | .openUrl => "open-url"
  | .sendPrompt => "send-prompt"
  | .runAutomation => "run-automation"
  | .mutateWidget => "mutate-widget"

def authResultName : WidgetAuthResult → String
  | .allowed => "allowed"
  | .rejectUnauthenticated => "unauthenticated"
  | .rejectUnsafeUrl => "unsafe-url"
  | .rejectThreadMismatch => "thread-mismatch"
  | .rejectMissingTarget => "missing-target"

structure Case where
  authenticated : Bool
  kind : WidgetActionKind
  urlSafe : Bool
  threadMatchesWidget : Bool
  targetExists : Bool
  hasCycle : Bool
  hasClosedAncestor : Bool
  allChecksPassing : Bool
  allMergeable : Bool

def renderCase (c : Case) : Lean.Json :=
  Lean.Json.mkObj [
    ("input", Lean.Json.mkObj [
      ("authenticated", Lean.toJson c.authenticated),
      ("kind", Lean.toJson (actionKindName c.kind)),
      ("urlSafe", Lean.toJson c.urlSafe),
      ("threadMatchesWidget", Lean.toJson c.threadMatchesWidget),
      ("targetExists", Lean.toJson c.targetExists),
      ("hasCycle", Lean.toJson c.hasCycle),
      ("hasClosedAncestor", Lean.toJson c.hasClosedAncestor),
      ("allChecksPassing", Lean.toJson c.allChecksPassing),
      ("allMergeable", Lean.toJson c.allMergeable)
    ]),
    ("widgetAuth", Lean.toJson (authResultName (authorizeWidget c.authenticated c.kind c.urlSafe c.threadMatchesWidget c.targetExists))),
    ("stackMergeAllowed", Lean.toJson (canMergeStack c.hasCycle c.hasClosedAncestor c.allChecksPassing c.allMergeable))
  ]

def renderCases : String :=
  let cases : List Case := [
    { authenticated := false, kind := .sendPrompt, urlSafe := true, threadMatchesWidget := true, targetExists := true,
      hasCycle := false, hasClosedAncestor := false, allChecksPassing := true, allMergeable := true },
    { authenticated := true, kind := .sendPrompt, urlSafe := true, threadMatchesWidget := false, targetExists := true,
      hasCycle := true, hasClosedAncestor := false, allChecksPassing := true, allMergeable := true },
    { authenticated := true, kind := .openUrl, urlSafe := false, threadMatchesWidget := true, targetExists := true,
      hasCycle := false, hasClosedAncestor := true, allChecksPassing := true, allMergeable := true },
    { authenticated := true, kind := .sendPrompt, urlSafe := true, threadMatchesWidget := true, targetExists := true,
      hasCycle := false, hasClosedAncestor := false, allChecksPassing := false, allMergeable := true },
    { authenticated := true, kind := .runAutomation, urlSafe := true, threadMatchesWidget := true, targetExists := true,
      hasCycle := false, hasClosedAncestor := false, allChecksPassing := true, allMergeable := true },
    { authenticated := true, kind := .mutateWidget, urlSafe := true, threadMatchesWidget := true, targetExists := true,
      hasCycle := false, hasClosedAncestor := false, allChecksPassing := true, allMergeable := false }
  ]
  String.intercalate "\n" (cases.map fun c => (renderCase c).compress)

end Dovo.AgentWidgetsAndStacks

def main : IO Unit := IO.println Dovo.AgentWidgetsAndStacks.renderCases
