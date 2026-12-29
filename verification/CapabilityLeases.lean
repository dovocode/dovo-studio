import Lean.Data.Json

namespace CapabilityLeases
open Lean

inductive Request where
  | edit (path : String)
  | command (text : String)
  | hardPrompt (kind : String)

structure Scope where
  directories : List String
  commands : List String

-- Directory rules model normalized "directory/**" globs.
def covers (s : Scope) : Request → Bool
  | .edit path => s.directories.any fun dir => path.startsWith (dir ++ "/")
  | .command text => s.commands.any fun cmd => text == cmd || text.startsWith (cmd ++ " ")
  | .hardPrompt _ => false

def grants (s : Scope) (r : Request) (high revoked : Bool) (now expiry : Nat) :=
  !high && !revoked && now < expiry && covers s r

theorem high_never_grants (s r revoked now expiry) :
    grants s r true revoked now expiry = false := by simp [grants]

theorem revoked_never_grants (s r high now expiry) :
    grants s r high true now expiry = false := by simp [grants]

theorem expired_never_grants (s r high revoked now expiry) (h : expiry ≤ now) :
    grants s r high revoked now expiry = false := by simp [grants, Nat.not_lt.mpr h]

theorem narrowing_cannot_add_grants (small large : Scope) (r high revoked now expiry)
    (paths : small.directories ⊆ large.directories)
    (commands : small.commands ⊆ large.commands)
    (h : grants small r high revoked now expiry) :
    grants large r high revoked now expiry := by
  cases r <;> simp only [grants, Bool.and_eq_true, covers, List.any_eq_true] at h ⊢
  · obtain ⟨active, dir, mem, matchesDir⟩ := h
    exact ⟨active, dir, paths mem, matchesDir⟩
  · obtain ⟨active, cmd, mem, matchesCmd⟩ := h
    exact ⟨active, cmd, commands mem, matchesCmd⟩
  · exact h

def trace : IO Unit := do
  for s in [Scope.mk ["apps/desktop", "apps/mobile"] ["pnpm test", "pnpm build", "git"],
            Scope.mk ["apps/desktop"] ["pnpm test", "git"]] do
    for (r, high) in [(Request.edit "apps/desktop/src/a.ts", false),
        (.edit "apps/mobile/app.ts", false), (.edit "apps/desktop-old/a.ts", false),
        (.edit "apps/desktop/.env", true), (.command "pnpm test", false),
        (.command "pnpm test src", false), (.command "pnpm testing", false),
        (.command "pnpm build", false), (.command "git push", true),
        (.hardPrompt "git_push", true), (.hardPrompt "db_migration", true),
        (.hardPrompt "secret_access", true), (.hardPrompt "deploy", true),
        (.hardPrompt "external_send", true)] do
      for (revoked, expiry) in [(false, 101), (false, 100), (false, 99), (true, 101)] do
        let request := match r with
          | .edit p => Json.mkObj [("kind", "file_edit"), ("path", toJson p)]
          | .command c => Json.mkObj [("kind", "command"), ("command", toJson c)]
          | .hardPrompt kind => Json.mkObj [("kind", toJson kind)]
        IO.println (Json.mkObj [
          ("globs", toJson (s.directories.map (· ++ "/**"))), ("commands", toJson s.commands),
          ("request", request), ("high", toJson high), ("revoked", toJson revoked),
          ("now", toJson 100), ("expiry", toJson expiry),
          ("allowed", toJson (grants s r high revoked 100 expiry))]).compress

end CapabilityLeases

def main : IO Unit := CapabilityLeases.trace
