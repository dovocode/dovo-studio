import Lean

namespace Dovo.TaskLauncher

inductive PasteMode where
  | dovoWebContents
  | osPaste
  | deactivateThenRetry
  | skip
  deriving DecidableEq

def isActivePopup (existsPopup destroyed visible focused : Bool) : Bool :=
  existsPopup && !destroyed && visible && focused

def resolvePasteMode (hasLiveDovo externalTarget frontmostIsSelf allowSelf : Bool) : PasteMode :=
  if hasLiveDovo then .dovoWebContents
  else if frontmostIsSelf && !allowSelf then .deactivateThenRetry
  else if externalTarget || allowSelf then .osPaste
  else .skip

theorem destroyedPopupIsNeverActive (existsPopup visible focused : Bool) :
    isActivePopup existsPopup true visible focused = false := by
  simp [isActivePopup]

theorem liveDovoWindowPastesDirectly (externalTarget frontmostIsSelf allowSelf : Bool) :
    resolvePasteMode true externalTarget frontmostIsSelf allowSelf = .dovoWebContents := rfl

theorem osPasteNeverFiresWhileSelfIsFrontmost (externalTarget : Bool) :
    resolvePasteMode false externalTarget true false ≠ .osPaste := by
  simp [resolvePasteMode]

theorem externalTargetWithFocusHandoffPastesViaOs :
    resolvePasteMode false true false false = .osPaste := rfl

def pasteModeName : PasteMode → String
  | .dovoWebContents => "dovo-webcontents"
  | .osPaste => "os-paste"
  | .deactivateThenRetry => "deactivate-then-retry"
  | .skip => "skip"

structure Input where
  existsPopup : Bool
  destroyed : Bool
  visible : Bool
  focused : Bool
  hasLiveDovo : Bool
  externalTarget : Bool
  frontmostIsSelf : Bool
  allowSelf : Bool
  deriving Lean.ToJson

def scenario (input : Input) : Lean.Json :=
  Lean.Json.mkObj [
    ("input", Lean.toJson input),
    ("activePopup", Lean.toJson (isActivePopup input.existsPopup input.destroyed input.visible input.focused)),
    ("pasteMode", Lean.toJson (pasteModeName (resolvePasteMode input.hasLiveDovo input.externalTarget input.frontmostIsSelf input.allowSelf)))
  ]

def renderCases : String :=
  let inputs : List Input := [
    { existsPopup := true, destroyed := false, visible := true, focused := true,
      hasLiveDovo := true, externalTarget := true, frontmostIsSelf := true, allowSelf := false },
    { existsPopup := true, destroyed := true, visible := true, focused := true,
      hasLiveDovo := false, externalTarget := true, frontmostIsSelf := true, allowSelf := false },
    { existsPopup := true, destroyed := false, visible := false, focused := true,
      hasLiveDovo := false, externalTarget := true, frontmostIsSelf := false, allowSelf := false },
    { existsPopup := false, destroyed := false, visible := false, focused := false,
      hasLiveDovo := false, externalTarget := false, frontmostIsSelf := false, allowSelf := false },
    { existsPopup := true, destroyed := false, visible := true, focused := false,
      hasLiveDovo := false, externalTarget := false, frontmostIsSelf := true, allowSelf := true }
  ]
  String.intercalate "\n" (inputs.map fun input => (scenario input).compress)

end Dovo.TaskLauncher

def main : IO Unit := IO.println Dovo.TaskLauncher.renderCases
