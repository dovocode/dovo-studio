/-
Formal model of Safe Bot Import: hard secret-file refusal, paused-routine invariant,
and incremental update preserving owner edits.
Mirrors `classifyBotImportPath` and `mergeBotImportUpdate` in
`packages/protocol/src/tasks/bot-import.ts`.
-/

namespace BotImport

inductive PathKind where
  | normalMarkdown
  | envFile
  | privateKey
  | sshKey
  | credentialFile
  | sqliteDb
  | traversal
  | oversized
  deriving DecidableEq, Repr

def pathAllowed : PathKind → Bool
  | .normalMarkdown => true
  | _ => false

def importedRoutineEnabled (_upstreamEnabled : Bool) : Bool :=
  false

inductive FieldOrigin where
  | ownerEdited
  | unchangedSinceLastImport
  | firstImport
  deriving DecidableEq, Repr

inductive MergeDecision where
  | keepOwner
  | applyIncoming
  deriving DecidableEq, Repr

def mergeField (origin : FieldOrigin) : MergeDecision :=
  match origin with
  | .ownerEdited => .keepOwner
  | .unchangedSinceLastImport => .applyIncoming
  | .firstImport => .applyIncoming

theorem secret_paths_always_refused (k : PathKind) (h : k ≠ .normalMarkdown) :
    pathAllowed k = false := by
  cases k <;> simp [pathAllowed] at *

theorem imported_routines_always_paused (u : Bool) :
    importedRoutineEnabled u = false := by
  rfl

theorem owner_edits_always_preserved :
    mergeField .ownerEdited = .keepOwner := by
  rfl

private def pathStr : PathKind → String
  | .normalMarkdown => "normalMarkdown"
  | .envFile => "envFile"
  | .privateKey => "privateKey"
  | .sshKey => "sshKey"
  | .credentialFile => "credentialFile"
  | .sqliteDb => "sqliteDb"
  | .traversal => "traversal"
  | .oversized => "oversized"

private def originStr : FieldOrigin → String
  | .ownerEdited => "ownerEdited"
  | .unchangedSinceLastImport => "unchangedSinceLastImport"
  | .firstImport => "firstImport"

private def decStr : MergeDecision → String
  | .keepOwner => "keepOwner"
  | .applyIncoming => "applyIncoming"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  let kinds : List PathKind := [
    .normalMarkdown, .envFile, .privateKey, .sshKey,
    .credentialFile, .sqliteDb, .traversal, .oversized
  ]
  for k in kinds do
    IO.println ("{\"case\":\"path\",\"kind\":\"" ++ pathStr k ++
      "\",\"expectedAllowed\":" ++ boolStr (pathAllowed k) ++ "}")

  for up in [false, true] do
    IO.println ("{\"case\":\"routine\",\"upstreamEnabled\":" ++ boolStr up ++
      ",\"expectedEnabled\":" ++ boolStr (importedRoutineEnabled up) ++ "}")

  for o in [FieldOrigin.ownerEdited, .unchangedSinceLastImport, .firstImport] do
    IO.println ("{\"case\":\"merge\",\"origin\":\"" ++ originStr o ++
      "\",\"expectedDecision\":\"" ++ decStr (mergeField o) ++ "\"}")

end BotImport

def main : IO Unit := BotImport.main
