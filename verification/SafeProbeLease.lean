import Lean.Data.Json

namespace SafeProbeLease
open Lean

def isSafeProbeMethod (method : String) : Bool :=
  method == "GET" || method == "HEAD" || method == "OPTIONS"

def safeProbeOk (method : String) (hostMatches revoked : Bool) (used maxReq now expiry : Nat) : Bool :=
  isSafeProbeMethod method && hostMatches && !revoked && used < maxReq && now < expiry

theorem mutating_post_never_allowed (hm rev u m now exp) :
    safeProbeOk "POST" hm rev u m now exp = false := by
  simp [safeProbeOk, isSafeProbeMethod]

theorem mutating_delete_never_allowed (hm rev u m now exp) :
    safeProbeOk "DELETE" hm rev u m now exp = false := by
  simp [safeProbeOk, isSafeProbeMethod]

theorem revoked_lease_never_allowed (method hm u m now exp) :
    safeProbeOk method hm true u m now exp = false := by
  simp [safeProbeOk]

def trace : IO Unit := do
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

end SafeProbeLease

def main : IO Unit := SafeProbeLease.trace
