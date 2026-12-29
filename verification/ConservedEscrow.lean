import Lean.Data.Json

namespace ConservedEscrow
open Lean

def allocateOk (totalQuota localQuota allocated amount : Nat) : Bool :=
  0 < amount && localQuota ≤ totalQuota && allocated + amount ≤ localQuota

def isSafeProbeMethod (method : String) : Bool :=
  method == "GET" || method == "HEAD" || method == "OPTIONS"

def safeProbeOk (method : String) (hostMatches revoked : Bool) (used maxReq now expiry : Nat) : Bool :=
  isSafeProbeMethod method && hostMatches && !revoked && used < maxReq && now < expiry

def cappedShare (cap fair : Nat) : Nat := Nat.min cap fair

theorem zero_allocation_rejected (t l a : Nat) :
    allocateOk t l a 0 = false := by simp [allocateOk]

theorem local_quota_never_exceeded (t l a amt : Nat)
    (h : allocateOk t l a amt = true) :
    a + amt ≤ l ∧ l ≤ t := by
  simp only [allocateOk, Bool.and_eq_true, decide_eq_true_eq] at h
  exact ⟨h.2, h.1.2⟩

theorem mutating_post_never_allowed (hm rev u m now exp) :
    safeProbeOk "POST" hm rev u m now exp = false := by
  simp [safeProbeOk, isSafeProbeMethod]

theorem capped_share_never_exceeds_cap (cap fair : Nat) :
    cappedShare cap fair ≤ cap := Nat.min_le_left cap fair

def trace : IO Unit := do
  for (t, l, a, amt) in [(100, 60, 20, 40), (100, 60, 20, 41), (100, 60, 20, 0), (50, 60, 0, 10)] do
    IO.println (Json.mkObj [
      ("kind", "escrow"),
      ("totalQuota", toJson t),
      ("localQuota", toJson l),
      ("allocated", toJson a),
      ("amount", toJson amt),
      ("allowed", toJson (allocateOk t l a amt))
    ]).compress
  for method in ["GET", "HEAD", "POST", "DELETE"] do
    for (hostMatches, revoked, used, expiry) in [(true, false, 1, 200), (true, false, 2, 200), (true, true, 0, 200), (false, false, 0, 200), (true, false, 0, 100)] do
      IO.println (Json.mkObj [
        ("kind", "probe"),
        ("method", toJson method),
        ("hostMatches", toJson hostMatches),
        ("revoked", toJson revoked),
        ("used", toJson used),
        ("maxRequests", toJson 2),
        ("now", toJson 100),
        ("expiry", toJson expiry),
        ("allowed", toJson (safeProbeOk method hostMatches revoked used 2 100 expiry))
      ]).compress

end ConservedEscrow

def main : IO Unit := ConservedEscrow.trace
