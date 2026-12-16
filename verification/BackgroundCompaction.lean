import Lean

namespace Dovo.BackgroundCompaction

inductive Provider where
  | claude
  | codex
  | opencode
  | other
  deriving DecidableEq

inductive Phase where
  | idle
  | starting
  | preparing
  | ready
  | failed
  deriving DecidableEq

inductive StartDecision where
  | startFork
  | startNative
  | skip
  deriving DecidableEq

inductive SwapDecision where
  | swapWithDelta
  | swapDirect
  | discardStale
  | keepCurrent
  deriving DecidableEq

def decideStart (enabled : Bool) (provider : Provider) (phase : Phase) (meetsThreshold hasSession activeAttempt : Bool) : StartDecision :=
  if !enabled || !hasSession || !activeAttempt then .skip
  else if phase != .idle && phase != .failed then .skip
  else if !meetsThreshold then .skip
  else match provider with
    | .claude => .startFork
    | .codex | .opencode => .startNative
    | .other => .skip

def decideSwap (phase : Phase) (provider : Provider) (sessionMatches attemptMatches hasForkSession manualCompact nextTurnExceeds : Bool) (remainingDelta : Nat) : SwapDecision :=
  if phase != .ready then .keepCurrent
  else if provider != .claude || !hasForkSession then .discardStale
  else if !sessionMatches || !attemptMatches then .discardStale
  else if !manualCompact && !nextTurnExceeds then .keepCurrent
  else if remainingDelta > 0 then .swapWithDelta
  else .swapDirect

theorem disabledNeverStarts (provider : Provider) (phase : Phase) (meetsThreshold hasSession activeAttempt : Bool) :
    decideStart false provider phase meetsThreshold hasSession activeAttempt = .skip := by
  simp [decideStart]

theorem preparingNeverRestarts (enabled : Bool) (provider : Provider) (meetsThreshold hasSession activeAttempt : Bool) :
    decideStart enabled provider .preparing meetsThreshold hasSession activeAttempt = .skip := by
  cases enabled <;> cases hasSession <;> cases activeAttempt <;> simp [decideStart]

theorem staleSessionNeverSwaps (provider : Provider) (attemptMatches hasForkSession manualCompact nextTurnExceeds : Bool) (remainingDelta : Nat) :
    decideSwap .ready provider false attemptMatches hasForkSession manualCompact nextTurnExceeds remainingDelta = .discardStale := by
  cases provider <;> cases hasForkSession <;> simp [decideSwap]

theorem staleAttemptNeverSwaps (provider : Provider) (sessionMatches hasForkSession manualCompact nextTurnExceeds : Bool) (remainingDelta : Nat) :
    decideSwap .ready provider sessionMatches false hasForkSession manualCompact nextTurnExceeds remainingDelta = .discardStale := by
  cases provider <;> cases hasForkSession <;> cases sessionMatches <;> simp [decideSwap]

theorem positiveDeltaAlwaysAppends (manualCompact nextTurnExceeds : Bool) (n : Nat)
    (h : manualCompact = true ∨ nextTurnExceeds = true) :
    decideSwap .ready .claude true true true manualCompact nextTurnExceeds (n + 1) = .swapWithDelta := by
  cases h with
  | inl hm => subst hm; simp [decideSwap]
  | inr he => subst he; cases manualCompact <;> simp [decideSwap]

theorem failedCompactionCanRestart :
    decideStart true .claude .failed true true true = .startFork := rfl

theorem readyCompactionNeverDoubleStarts (enabled : Bool) (provider : Provider) (meetsThreshold hasSession activeAttempt : Bool) :
    decideStart enabled provider .ready meetsThreshold hasSession activeAttempt = .skip := by
  cases enabled <;> cases hasSession <;> cases activeAttempt <;> simp [decideStart]

def providerName : Provider → String
  | .claude => "claude"
  | .codex => "codex"
  | .opencode => "opencode"
  | .other => "acp"

def phaseName : Phase → String
  | .idle => "idle"
  | .starting => "starting"
  | .preparing => "preparing"
  | .ready => "ready"
  | .failed => "failed"

def startDecisionName : StartDecision → String
  | .startFork => "start-fork"
  | .startNative => "start-native"
  | .skip => "skip"

def swapDecisionName : SwapDecision → String
  | .swapWithDelta => "swap-with-delta"
  | .swapDirect => "swap-direct"
  | .discardStale => "discard-stale"
  | .keepCurrent => "keep-current"

structure Case where
  enabled : Bool
  provider : Provider
  phase : Phase
  meetsThreshold : Bool
  hasSession : Bool
  activeAttempt : Bool
  sessionMatches : Bool
  attemptMatches : Bool
  hasForkSession : Bool
  manualCompact : Bool
  nextTurnExceeds : Bool
  remainingDelta : Nat

private def bStr (b : Bool) : String := if b then "true" else "false"

def renderCase (c : Case) : String :=
  let inp :=
    "{\"enabled\":" ++ bStr c.enabled ++
    ",\"provider\":\"" ++ providerName c.provider ++ "\"" ++
    ",\"phase\":\"" ++ phaseName c.phase ++ "\"" ++
    ",\"meetsThreshold\":" ++ bStr c.meetsThreshold ++
    ",\"hasSession\":" ++ bStr c.hasSession ++
    ",\"activeAttempt\":" ++ bStr c.activeAttempt ++
    ",\"sessionMatches\":" ++ bStr c.sessionMatches ++
    ",\"attemptMatches\":" ++ bStr c.attemptMatches ++
    ",\"hasForkSession\":" ++ bStr c.hasForkSession ++
    ",\"manualCompact\":" ++ bStr c.manualCompact ++
    ",\"nextTurnExceeds\":" ++ bStr c.nextTurnExceeds ++
    ",\"remainingDelta\":" ++ toString c.remainingDelta ++ "}"
  "{\"input\":" ++ inp ++
  ",\"startDecision\":\"" ++ startDecisionName (decideStart c.enabled c.provider c.phase c.meetsThreshold c.hasSession c.activeAttempt) ++ "\"" ++
  ",\"swapDecision\":\"" ++ swapDecisionName (decideSwap c.phase c.provider c.sessionMatches c.attemptMatches c.hasForkSession c.manualCompact c.nextTurnExceeds c.remainingDelta) ++ "\"}"

def renderCases : String :=
  let cases : List Case := [
    { enabled := true, provider := .claude, phase := .idle, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := true, attemptMatches := true, hasForkSession := true, manualCompact := false, nextTurnExceeds := true, remainingDelta := 0 },
    { enabled := true, provider := .codex, phase := .idle, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := true, attemptMatches := true, hasForkSession := false, manualCompact := false, nextTurnExceeds := false, remainingDelta := 0 },
    { enabled := false, provider := .claude, phase := .idle, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := true, attemptMatches := true, hasForkSession := true, manualCompact := false, nextTurnExceeds := false, remainingDelta := 0 },
    { enabled := true, provider := .claude, phase := .ready, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := true, attemptMatches := true, hasForkSession := true, manualCompact := false, nextTurnExceeds := true, remainingDelta := 3 },
    { enabled := true, provider := .claude, phase := .ready, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := false, attemptMatches := true, hasForkSession := true, manualCompact := true, nextTurnExceeds := true, remainingDelta := 2 },
    { enabled := true, provider := .claude, phase := .ready, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := true, attemptMatches := false, hasForkSession := true, manualCompact := true, nextTurnExceeds := false, remainingDelta := 0 },
    { enabled := true, provider := .claude, phase := .ready, meetsThreshold := true, hasSession := true, activeAttempt := true,
      sessionMatches := true, attemptMatches := true, hasForkSession := true, manualCompact := true, nextTurnExceeds := false, remainingDelta := 0 }
  ]
  String.intercalate "\n" (cases.map renderCase)

end Dovo.BackgroundCompaction

def main : IO Unit := IO.println Dovo.BackgroundCompaction.renderCases
