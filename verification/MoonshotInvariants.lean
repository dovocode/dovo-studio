/-
Formal model of Dovo Moonshot safety invariants:
1. Claims Court (no false green; revision bump turns claims stale)
2. Precedent (deny-only; revoked precedents never fire)
3. On-Command Real-Phone Race Gate (single winner, order-reversible, idempotent release)
4. Multi-Thread Treaties (disjoint edits held, overlap violated)

Mirrors `packages/protocol/src/tasks/moonshots.ts`.
-/

namespace MoonshotInvariants

-- 1. Claims Court -----------------------------------------------------------

inductive ClaimVerdict where
  | backed
  | contradicted
  | stale
  | unbacked
  deriving DecidableEq, Repr

def verifyClaim (hasCheck : Bool) (checkRev targetRev : Nat) (checkPassed : Bool) : ClaimVerdict :=
  if !hasCheck then .unbacked
  else if checkRev != targetRev then .stale
  else if checkPassed then .backed
  else .contradicted

theorem claims_no_false_green
    (hasCheck : Bool) (checkRev targetRev : Nat) (checkPassed : Bool)
    (h : verifyClaim hasCheck checkRev targetRev checkPassed = .backed) :
    hasCheck = true ∧ checkRev = targetRev ∧ checkPassed = true := by
  cases hasCheck <;> cases checkPassed
  · simp [verifyClaim] at h
  · simp [verifyClaim] at h
  · by_cases heq : checkRev = targetRev <;> simp [verifyClaim, heq] at h
  · by_cases heq : checkRev = targetRev
    · exact ⟨rfl, heq, rfl⟩
    · simp [verifyClaim, heq] at h

theorem claims_stale_after_bump
    (checkRev targetRev : Nat) (checkPassed : Bool) (hne : checkRev ≠ targetRev) :
    verifyClaim true checkRev targetRev checkPassed = .stale := by
  simp [verifyClaim, hne]

-- 2. Precedent (Deny-Only & Reversible) -------------------------------------

inductive PrecedentDecision where
  | none
  | deny
  deriving DecidableEq, Repr

def evaluatePrecedent (revoked : Bool) (categoryMatches weekdayMatches : Bool) : PrecedentDecision :=
  if revoked then .none
  else if categoryMatches && weekdayMatches then .deny
  else .none

theorem precedent_revoked_is_none (c w : Bool) :
    evaluatePrecedent true c w = .none := by
  simp [evaluatePrecedent]

theorem precedent_only_denies_or_none (r c w : Bool) :
    evaluatePrecedent r c w = .none ∨ evaluatePrecedent r c w = .deny := by
  cases r <;> cases c <;> cases w <;> simp [evaluatePrecedent]

-- 3. On-Command Real-Phone Race Gate ----------------------------------------

inductive Device where
  | ios
  | android
  deriving DecidableEq, Repr

structure RaceGate where
  winner : Option Device
  iosDone : Bool
  androidDone : Bool
  deriving DecidableEq, Repr

def initialGate : RaceGate :=
  { winner := none, iosDone := false, androidDone := false }

def releaseDevice (g : RaceGate) (d : Device) : RaceGate :=
  match d with
  | .ios =>
    if g.iosDone then g
    else { g with iosDone := true, winner := g.winner.orElse (fun _ => some .ios) }
  | .android =>
    if g.androidDone then g
    else { g with androidDone := true, winner := g.winner.orElse (fun _ => some .android) }

def winnerCount (g : RaceGate) : Nat :=
  match g.winner with
  | none => 0
  | some _ => 1

theorem race_ios_then_android :
    let g := releaseDevice (releaseDevice initialGate .ios) .android
    g.winner = some .ios ∧ winnerCount g = 1 := by
  decide

theorem race_android_then_ios :
    let g := releaseDevice (releaseDevice initialGate .android) .ios
    g.winner = some .android ∧ winnerCount g = 1 := by
  decide

theorem race_release_idempotent (g : RaceGate) (d : Device) :
    releaseDevice (releaseDevice g d) d = releaseDevice g d := by
  cases d <;> cases h1 : g.iosDone <;> cases h2 : g.androidDone <;> simp [releaseDevice, h1, h2]

-- 4. Treaties ---------------------------------------------------------------

inductive TreatyStatus where
  | signed
  | held
  | violated
  deriving DecidableEq, Repr

def evaluateTreaty (overlap : Bool) : TreatyStatus :=
  if overlap then .violated else .held

theorem treaty_disjoint_held : evaluateTreaty false = .held := rfl
theorem treaty_overlap_violated : evaluateTreaty true = .violated := rfl

-- 5. Device Hub Stale-Controller Fencing ------------------------------------

def acceptDeviceControl (activeGen reqGen : Nat) : Bool :=
  activeGen == reqGen

theorem stale_controller_rejected (activeGen reqGen : Nat) (h : reqGen < activeGen) :
    acceptDeviceControl activeGen reqGen = false := by
  have hne : activeGen ≠ reqGen := Nat.ne_of_gt h
  simp [acceptDeviceControl, hne]

-- 6. Observation-Bound Browser & Vision Guard -------------------------------

def acceptObservation (sameUrl sameViewport sameTarget notExpired : Bool) : Bool :=
  sameUrl && sameViewport && sameTarget && notExpired

theorem observation_mismatch_rejected
    (sameUrl sameViewport sameTarget notExpired : Bool)
    (h : acceptObservation sameUrl sameViewport sameTarget notExpired = true) :
    sameUrl = true ∧ sameViewport = true ∧ sameTarget = true ∧ notExpired = true := by
  cases sameUrl <;> cases sameViewport <;> cases sameTarget <;> cases notExpired <;>
    simp [acceptObservation] at h
  exact ⟨rfl, rfl, rfl, rfl⟩

-- 7. Physical-Device Release Gate & Tactile Remote Proof Gate ---------------

def canAdvanceDeviceRelease (linuxOk macSigned deviceOk deviceLocked : Bool) : Bool :=
  linuxOk && macSigned && deviceOk && !deviceLocked

theorem locked_device_blocks_release (linuxOk macSigned deviceOk : Bool) :
    canAdvanceDeviceRelease linuxOk macSigned deviceOk true = false := by
  cases linuxOk <;> cases macSigned <;> cases deviceOk <;> rfl

def canUnlockTactilePromote (proofPassed exactRevision : Bool) : Bool :=
  proofPassed && exactRevision

theorem tactile_promote_requires_exact_proof (proofPassed exactRevision : Bool)
    (h : canUnlockTactilePromote proofPassed exactRevision = true) :
    proofPassed = true ∧ exactRevision = true := by
  cases proofPassed <;> cases exactRevision <;> simp [canUnlockTactilePromote] at h
  exact ⟨rfl, rfl⟩

-- 8. Browser Private-Tab Exclusion & Thread-Space Reversibility -------------

def canCaptureBrowserTab (isPrivate optIn : Bool) : Bool :=
  !isPrivate && optIn

theorem private_tab_never_captured (optIn : Bool) :
    canCaptureBrowserTab true optIn = false := by
  cases optIn <;> rfl

inductive TabSpaceState where
  | active
  | settled
  deriving DecidableEq, Repr

def settleTab (_ : TabSpaceState) : TabSpaceState := .settled
def wakeTab (_ : TabSpaceState) : TabSpaceState := .active

theorem thread_space_reversible (s : TabSpaceState) :
    wakeTab (settleTab s) = .active := rfl

-- JSONL case emitter for regression parity ----------------------------------

private def verdictStr : ClaimVerdict → String
  | .backed => "backed"
  | .contradicted => "contradicted"
  | .stale => "stale"
  | .unbacked => "unbacked"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def cases : List String :=
  [false, true].flatMap fun hasCheck =>
    [1, 2].flatMap fun checkRev =>
      [1, 2].flatMap fun targetRev =>
        [false, true].map fun checkPassed =>
          let v := verifyClaim hasCheck checkRev targetRev checkPassed
          "{\"hasCheck\":" ++ boolStr hasCheck ++
          ",\"checkRev\":" ++ toString checkRev ++
          ",\"targetRev\":" ++ toString targetRev ++
          ",\"checkPassed\":" ++ boolStr checkPassed ++
          ",\"verdict\":\"" ++ verdictStr v ++ "\"}"

end MoonshotInvariants

def main : IO Unit :=
  for line in MoonshotInvariants.cases do
    IO.println line
