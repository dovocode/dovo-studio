import Lean

namespace Dovo.TerminalBrowserOpen

inductive Scheme where
  | http
  | https
  | disallowed
  deriving DecidableEq

inductive Route where
  | threadBrowser
  | externalLink
  | reject
  deriving DecidableEq

def resolveRoute (scheme : Scheme) (hasControlChars hasBrowserWorkspace : Bool) : Route :=
  if hasControlChars then .reject
  else match scheme with
    | .http | .https => if hasBrowserWorkspace then .threadBrowser else .externalLink
    | .disallowed => .reject

def shouldUseGitRepo (hasProject repoPresent repoIsHomeOrAncestor : Bool) : Bool :=
  if !repoPresent then false
  else if hasProject then true
  else !repoIsHomeOrAncestor

theorem unsafeSchemeAlwaysRejected (hasControlChars hasBrowserWorkspace : Bool) :
    resolveRoute .disallowed hasControlChars hasBrowserWorkspace = .reject := by
  cases hasControlChars <;> simp [resolveRoute]

theorem controlCharsAlwaysRejected (scheme : Scheme) (hasBrowserWorkspace : Bool) :
    resolveRoute scheme true hasBrowserWorkspace = .reject := by
  simp [resolveRoute]

theorem httpSupportedInBrowserWorkspace :
    resolveRoute .http false true = .threadBrowser := rfl

theorem noProjectNeverUsesHomeOrAncestorGit (repoPresent : Bool) :
    shouldUseGitRepo false repoPresent true = false := by
  cases repoPresent <;> simp [shouldUseGitRepo]

theorem projectThreadKeepsItsGitRepo :
    shouldUseGitRepo true true true = true := rfl

def routeName : Route → String
  | .threadBrowser => "thread-browser"
  | .externalLink => "external-link"
  | .reject => "reject"

structure Case where
  rawUrl : String
  scheme : Scheme
  hasControlChars : Bool
  hasBrowserWorkspace : Bool
  hasProject : Bool
  repoRoot : String
  homeDir : String
  repoIsHomeOrAncestor : Bool

private def bStr (b : Bool) : String := if b then "true" else "false"

def renderCase (c : Case) : String :=
  let inp :=
    "{\"rawUrl\":\"" ++ c.rawUrl ++ "\"" ++
    ",\"hasBrowserWorkspace\":" ++ bStr c.hasBrowserWorkspace ++
    ",\"hasProject\":" ++ bStr c.hasProject ++
    ",\"repoRoot\":\"" ++ c.repoRoot ++ "\"" ++
    ",\"homeDir\":\"" ++ c.homeDir ++ "\"}"
  "{\"input\":" ++ inp ++
  ",\"route\":\"" ++ routeName (resolveRoute c.scheme c.hasControlChars c.hasBrowserWorkspace) ++ "\"" ++
  ",\"useGitRepo\":" ++ bStr (shouldUseGitRepo c.hasProject (!c.repoRoot.isEmpty) c.repoIsHomeOrAncestor) ++ "}"

def renderCases : String :=
  let cases : List Case := [
    { rawUrl := "http://127.0.0.1:5173/login", scheme := .http, hasControlChars := false, hasBrowserWorkspace := true,
      hasProject := false, repoRoot := "/home/dominic", homeDir := "/home/dominic", repoIsHomeOrAncestor := true },
    { rawUrl := "https://github.com/login/device", scheme := .https, hasControlChars := false, hasBrowserWorkspace := false,
      hasProject := false, repoRoot := "/home", homeDir := "/home/dominic", repoIsHomeOrAncestor := true },
    { rawUrl := "javascript:alert(1)", scheme := .disallowed, hasControlChars := false, hasBrowserWorkspace := true,
      hasProject := false, repoRoot := "/home/dominic/code/app", homeDir := "/home/dominic", repoIsHomeOrAncestor := false },
    { rawUrl := "file:///etc/passwd", scheme := .disallowed, hasControlChars := false, hasBrowserWorkspace := true,
      hasProject := true, repoRoot := "/home/dominic", homeDir := "/home/dominic", repoIsHomeOrAncestor := true },
    { rawUrl := "http://100.64.0.1:3000/app", scheme := .http, hasControlChars := false, hasBrowserWorkspace := true,
      hasProject := false, repoRoot := "", homeDir := "/home/dominic", repoIsHomeOrAncestor := false }
  ]
  String.intercalate "\n" (cases.map renderCase)

end Dovo.TerminalBrowserOpen

def main : IO Unit := IO.println Dovo.TerminalBrowserOpen.renderCases
