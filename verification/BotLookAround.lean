/-
Formal model of Runtime-Enforced Read-Only Look Around & 7-Day Suggestion Suppression.
Mirrors `evaluateLookAroundCommand` and `isSuggestionSuppressed` in
`packages/protocol/src/tasks/bot-look-around.ts`.
-/

namespace BotLookAround

inductive CommandClass where
  | gitRead
  | gitWrite
  | ghRead
  | ghWrite
  | shellMeta
  | forbiddenFlag
  | unknownBin
  deriving DecidableEq, Repr

def commandAllowed : CommandClass → Bool
  | .gitRead => true
  | .ghRead => true
  | _ => false

inductive SuggestionStatus where
  | open_
  | accepted
  | dismissed
  deriving DecidableEq, Repr

def isSuppressed (st : SuggestionStatus) (nowMs untilMs : Nat) : Bool :=
  match st with
  | .open_ => true
  | .accepted => untilMs > nowMs
  | .dismissed => untilMs > nowMs

theorem shell_meta_always_refused : commandAllowed .shellMeta = false := rfl
theorem forbidden_flag_always_refused : commandAllowed .forbiddenFlag = false := rfl
theorem writes_always_refused :
    commandAllowed .gitWrite = false ∧ commandAllowed .ghWrite = false := by
  decide

theorem dismissed_suppressed_before_expiry (nowMs untilMs : Nat) (h : untilMs > nowMs) :
    isSuppressed .dismissed nowMs untilMs = true := by
  simp [isSuppressed, h]

theorem dismissed_allowed_after_expiry (nowMs untilMs : Nat) (h : ¬ untilMs > nowMs) :
    isSuppressed .dismissed nowMs untilMs = false := by
  simp [isSuppressed, h]

private def cmdStr : CommandClass → String
  | .gitRead => "gitRead"
  | .gitWrite => "gitWrite"
  | .ghRead => "ghRead"
  | .ghWrite => "ghWrite"
  | .shellMeta => "shellMeta"
  | .forbiddenFlag => "forbiddenFlag"
  | .unknownBin => "unknownBin"

private def statusStr : SuggestionStatus → String
  | .open_ => "open"
  | .accepted => "accepted"
  | .dismissed => "dismissed"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  for c in [
    CommandClass.gitRead, .gitWrite, .ghRead, .ghWrite,
    .shellMeta, .forbiddenFlag, .unknownBin
  ] do
    IO.println ("{\"case\":\"cmd\",\"class\":\"" ++ cmdStr c ++
      "\",\"expectedAllowed\":" ++ boolStr (commandAllowed c) ++ "}")

  for st in [SuggestionStatus.open_, .accepted, .dismissed] do
    for untilMs in [90, 100, 150] do
      IO.println ("{\"case\":\"suppress\",\"status\":\"" ++ statusStr st ++
        "\",\"nowMs\":100,\"untilMs\":" ++ toString untilMs ++
        ",\"expectedSuppressed\":" ++ boolStr (isSuppressed st 100 untilMs) ++ "}")

end BotLookAround

def main : IO Unit := BotLookAround.main
