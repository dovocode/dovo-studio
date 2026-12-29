import Lean.Data.Json

namespace TacticCommons
open Lean

def acceptVerification (validCapsule redOnBase greenFirst greenSecond privateSuite : Bool) : Bool :=
  validCapsule && redOnBase && greenFirst && greenSecond && privateSuite

def autoRetireFork (obligations : List Bool) : Bool :=
  !obligations.isEmpty && obligations.all id

def proverTokenValid (isBlindScope revoked : Bool) (now expiry : Nat) : Bool :=
  isBlindScope && !revoked && now < expiry

theorem invalid_capsule_never_accepts (r g1 g2 p) :
    acceptVerification false r g1 g2 p = false := by simp [acceptVerification]

theorem green_base_never_accepts (v g1 g2 p) :
    acceptVerification v false g1 g2 p = false := by simp [acceptVerification]

theorem flaky_second_run_never_accepts (v r g1 p) :
    acceptVerification v r g1 false p = false := by simp [acceptVerification]

theorem private_suite_failure_never_accepts (v r g1 g2) :
    acceptVerification v r g1 g2 false = false := by simp [acceptVerification]

theorem empty_fork_never_auto_retires :
    autoRetireFork [] = false := by simp [autoRetireFork]

theorem full_runtime_token_never_proves (revoked now expiry) :
    proverTokenValid false revoked now expiry = false := by simp [proverTokenValid]

def trace : IO Unit := do
  for validCapsule in [false, true] do
    for redOnBase in [false, true] do
      for greenFirst in [false, true] do
        for greenSecond in [false, true] do
          for privateSuite in [false, true] do
            IO.println (Json.mkObj [
              ("kind", "verify"),
              ("validCapsule", toJson validCapsule),
              ("redOnBase", toJson redOnBase),
              ("greenFirst", toJson greenFirst),
              ("greenSecond", toJson greenSecond),
              ("privateSuitePassed", toJson privateSuite),
              ("accepted", toJson (acceptVerification validCapsule redOnBase greenFirst greenSecond privateSuite))
            ]).compress
  for obligations in [[], [true], [true, false], [true, true]] do
    IO.println (Json.mkObj [
      ("kind", "fork"),
      ("obligations", toJson obligations),
      ("retire", toJson (autoRetireFork obligations))
    ]).compress
  for (isBlind, scopeName) in [(true, "blind_prover"), (false, "runtime_full")] do
    for (revoked, expiry) in [(false, 200), (false, 100), (true, 200)] do
      IO.println (Json.mkObj [
        ("kind", "prover"),
        ("scope", toJson scopeName),
        ("revoked", toJson revoked),
        ("now", toJson 100),
        ("expiry", toJson expiry),
        ("valid", toJson (proverTokenValid isBlind revoked 100 expiry))
      ]).compress

end TacticCommons

def main : IO Unit := TacticCommons.trace
