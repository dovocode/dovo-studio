namespace ModelMentionReasoning

inductive Query where
  | model | picker | effort (level : String) | effortOnly
  deriving DecidableEq

def resolve (available : List String) : Query → List String
  | .model | .effortOnly => []
  | .picker => available
  | .effort word => available.filter (·.startsWith word)

theorem never_invents_effort (available : List String) (q : Query) (level : String)
    (h : level ∈ resolve available q) : level ∈ available := by
  cases q <;> simp [resolve] at h <;> first | exact h | exact h.1

theorem no_override_without_model (available : List String) :
    resolve available .effortOnly = [] := rfl

theorem legacy_has_no_overrides (q : Query) : resolve [] q = [] := by
  cases q <;> rfl

def prompt : Query → String
  | .model => "Atlas"
  | .picker => "Atlas:"
  | .effort level => "Atlas " ++ level
  | .effortOnly => "high"

def array (levels : List String) := "[" ++ String.intercalate "," (levels.map reprStr) ++ "]"

def trace : IO Unit := do
  for available in [[], ["low"], ["low", "high"]] do
    for q in [Query.model, .picker, .effort "high", .effort "hi", .effort "low",
        .effort "ultra", .effortOnly] do
      IO.println ("{\"available\":" ++ array available ++ ",\"query\":" ++
        reprStr (prompt q) ++ ",\"levels\":" ++ array (resolve available q) ++ "}")

end ModelMentionReasoning

def main : IO Unit := ModelMentionReasoning.trace
