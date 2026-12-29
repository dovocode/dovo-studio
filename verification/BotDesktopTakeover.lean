namespace BotDesktopTakeover

structure State where
  viewer : Bool := false
  human : Bool := false
  stale : Bool := false
  deriving Repr

inductive Event where
  | open | take | disconnect | handback | emptyFrame | image | click
  deriving Repr

def canObserve (s : State) := !s.viewer && !s.human
def canClick (s : State) := canObserve s && !s.stale

def step (s : State) : Event → State
  | .open => { s with viewer := true }
  | .take => if s.viewer then { s with human := true, stale := true } else s
  | .disconnect => { s with viewer := false }
  | .handback => if s.viewer then { s with human := false } else s
  | .image => if canObserve s then { s with stale := false } else s
  | .emptyFrame | .click => s

theorem human_pauses_cua (s : State) (h : s.human = true) :
    canObserve s = false ∧ canClick s = false ∧ canClick (step s .disconnect) = false := by
  simp [step, canClick, canObserve, h]

theorem handback_requires_fresh_frame (s : State) :
    let returned := (((step s .open |> fun v => step v .take) |> fun v => step v .handback)
      |> fun v => step v .disconnect)
    canClick (step returned .emptyFrame) = false ∧ canClick (step returned .image) = true := by
  simp [step, canClick, canObserve]

def name : Event → String
  | .open => "open"
  | .take => "take"
  | .disconnect => "disconnect"
  | .handback => "handback"
  | .emptyFrame => "emptyFrame"
  | .image => "image"
  | .click => "click"

def trace (events : List Event) : IO Unit := do
  let mut state : State := {}
  for event in events do
    state := step state event
    IO.println ("{\"event\":\"" ++ name event ++ "\",\"canClick\":" ++
      toString (canClick state) ++ ",\"canObserve\":" ++ toString (canObserve state) ++ "}")

end BotDesktopTakeover

def main : IO Unit := BotDesktopTakeover.trace [
  .click, .open, .disconnect, .open, .take, .disconnect, .open,
  .handback, .disconnect, .emptyFrame, .image, .click]
