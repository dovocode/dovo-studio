namespace BotOrchestrator

structure Worker where
  id : Nat
  eligible : Bool
  title : String
  privateMessages : List String

structure State where
  followed : List Nat
  workers : List Worker

inductive Event where
  | follow (id : Nat)
  | detach (id : Nat)

def step (s : State) : Event → State
  | .follow id => { s with followed :=
      if s.followed.contains id then s.followed else s.followed ++ [id] }
  | .detach id => { s with followed := s.followed.filter (· != id) }

def visible (s : State) (w : Worker) : Bool := w.eligible && s.followed.contains w.id
def summary (s : State) (w : Worker) : Option (Nat × String) :=
  if visible s w then some (w.id, w.title) else none

theorem read_only (s : State) (events : List Event) :
    (events.foldl step s).workers = s.workers := by
  induction events generalizing s with
  | nil => rfl
  | cons e rest ih =>
    rw [List.foldl_cons, ih]
    cases e <;> rfl

theorem private_messages_isolated (s : State) (w : Worker) (messages : List String) :
    summary s { w with privateMessages := messages } = summary s w := rfl

theorem ineligible_hidden (s : State) (w : Worker) (h : w.eligible = false) :
    summary s w = none := by
  simp [summary, visible, h]

theorem follow_idempotent (s : State) (id : Nat) :
    step (step s (.follow id)) (.follow id) = step s (.follow id) := by
  by_cases h : id ∈ s.followed <;> simp [step, h]

theorem detached_hidden (s : State) (w : Worker) :
    summary (step s (.detach w.id)) w = none := by
  simp [summary, visible, step]

def trace : IO Unit := do
  let mut s : State := ⟨[], [⟨1, true, "One", []⟩, ⟨2, true, "Two", []⟩,
    ⟨3, false, "Archived", []⟩, ⟨4, false, "Replica", []⟩]⟩
  for event in [Event.follow 1, .follow 2, .follow 1, .detach 1, .detach 2, .follow 2,
      .follow 1, .follow 3, .follow 4, .detach 1] do
    s := step s event
    let ids := (s.workers.filter (visible s)).map Worker.id
    IO.println ("{\"followed\":" ++ toString s.followed ++ ",\"visible\":" ++
      toString ids ++ "}")

end BotOrchestrator

def main : IO Unit := BotOrchestrator.trace
