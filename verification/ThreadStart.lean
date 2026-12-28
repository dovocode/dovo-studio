import Lean

namespace Dovo.ThreadStart

inductive Admission where
  | create
  | replay
  | reject
  deriving DecidableEq

inductive Bootstrap where
  | absent
  | present (fingerprint : Nat)
  | deleted

def admitStart (stored : Bootstrap) (fingerprint : Nat) : Admission :=
  match stored with
  | .absent => .create
  | .present saved => if saved = fingerprint then .replay else .reject
  | .deleted => .reject

theorem matchingStartReplays (fingerprint : Nat) :
    admitStart (.present fingerprint) fingerprint = .replay := by
  simp [admitStart]

theorem conflictingStartPreservesExistingDraft {saved requested : Nat}
    (different : saved ≠ requested) :
    admitStart (.present saved) requested = .reject := by
  simp [admitStart, different]

theorem deletedThreadCannotBeRecreated (fingerprint : Nat) :
    admitStart .deleted fingerprint = .reject := rfl

/-- Within one computer's workspace, an overview may omit the transcript. -/
structure Snapshot where
  thread : String
  messages : List String
  queued : List String
  consumed : List String
  deriving Lean.ToJson

def confirms (thread message : String) (s : Snapshot) : Bool :=
  decide (s.thread = thread ∧
    (message ∈ s.messages ∨ message ∈ s.queued ∨ message ∈ s.consumed))

theorem anotherThreadCannotConfirm (thread message : String) (s : Snapshot)
    (h : s.thread ≠ thread) : confirms thread message s = false := by
  simp [confirms, h]

theorem unrelatedMessagesCannotConfirm (thread message : String) (s : Snapshot)
    (hm : message ∉ s.messages) (hq : message ∉ s.queued) (hc : message ∉ s.consumed) :
    confirms thread message s = false := by
  simp [confirms, hm, hq, hc]

theorem consumedBeforeHistoryIsEnough (s : Snapshot) (message : String)
    (h : message ∈ s.consumed) : confirms s.thread message s = true := by
  simp [confirms, h]

/-- Each event is a matching snapshot, successful send, or unrelated update.
    Count transitions out of the temporary composer, including across retries. -/
inductive Event where
  | snapshot (s : Snapshot)
  | accepted
  | failed

def accepts (thread message : String) : Event → Bool
  | .snapshot s => confirms thread message s
  | .accepted => true
  | .failed => false

def commits (thread message : String) (committed : Bool) : List Event → Nat
  | [] => 0
  | event :: rest =>
    let accepted := accepts thread message event
    (if !committed && accepted then 1 else 0) +
      commits thread message (committed || accepted) rest

theorem noSecondCommit (thread message : String) (events : List Event) :
    commits thread message true events = 0 := by
  induction events with
  | nil => rfl
  | cons _ _ ih => simp [commits, ih]

theorem exactlyOneCommitIffAccepted (thread message : String) (events : List Event) :
    commits thread message false events =
      if events.any (accepts thread message) then 1 else 0 := by
  induction events with
  | nil => rfl
  | cons event rest ih =>
    cases h : accepts thread message event <;> simp [commits, h, ih, noSecondCommit]

def confirmationCases : List Lean.Json :=
  let variants := [[], ["first"], ["other"]]
  ["draft", "other"].flatMap fun thread =>
  variants.flatMap fun messages =>
  variants.flatMap fun queued =>
  variants.map fun consumed =>
    let s : Snapshot := ⟨thread, messages, queued, consumed⟩
    Lean.Json.mkObj [
      ("snapshot", Lean.toJson s),
      ("confirmed", Lean.toJson (confirms "draft" "first" s))
    ]

inductive Parent where
  | available
  | reserved
  | archived
  | deleted
  deriving DecidableEq

inductive Context where
  | snapshot
  | committedHead
  deriving DecidableEq

def sideContext (busy : Bool) : Context :=
  if busy then .committedHead else .snapshot

def sideMayCommit (parent : Parent) (context : Context) (busy : Bool) : Bool :=
  decide (parent = .available) && (decide (context = .committedHead) || !busy)

theorem busyParentUsesCommittedHead : sideContext true = .committedHead := rfl

theorem parentMustStillBeAvailable {parent : Parent} (unavailable : parent ≠ .available)
    (context : Context) (busy : Bool) :
    sideMayCommit parent context busy = false := by
  simp [sideMayCommit, unavailable]

theorem snapshotCannotCommitAfterParentStarts :
    sideMayCommit .available .snapshot true = false := rfl

theorem committedHeadRemainsAvailableWhileParentRuns :
    sideMayCommit .available .committedHead true = true := rfl

def sideMayStart (parentExists capturedWrite currentWrite wantsWrite : Bool) : Bool :=
  parentExists && (!wantsWrite || (capturedWrite && currentWrite))

theorem narrowedParentBlocksSideWrite :
    sideMayStart true true false true = false := rfl

theorem narrowedParentStillAllowsSideRead :
    sideMayStart true true false false = true := rfl

def forkMayCommit (source : Parent) (deleted : Bool) : Bool :=
  decide (source = .available) && !deleted

theorem deletedForkCannotCommit (source : Parent) :
    forkMayCommit source true = false := by simp [forkMayCommit]

theorem forkCannotCommitAfterSourceDeletion :
    forkMayCommit .deleted false = false := rfl

/-- An independent fork has provenance but no parent execution dependency. -/
def forkMayStart (committed : Bool) (_ : Parent) : Bool := committed

theorem independentForkCanStartAfterSourceDeletion :
    forkMayStart true .deleted = true := rfl

/-- The caller passes the current live, non-retiring parent run at admission. -/
def childMayStart (owner : Nat) (liveParent : Option Nat) : Bool :=
  decide (liveParent = some owner)

theorem childCannotStartAfterItsParentEnds (owner : Nat) :
    childMayStart owner none = false := rfl

theorem childCannotJoinADifferentParentRun {owner live : Nat} (different : live ≠ owner) :
    childMayStart owner (some live) = false := by
  simp [childMayStart, different]

theorem childCanStartUnderItsOwnLiveParent (owner : Nat) :
    childMayStart owner (some owner) = true := by simp [childMayStart]

end Dovo.ThreadStart

def main : IO Unit := do
  for item in Dovo.ThreadStart.confirmationCases do
    IO.println item.compress
