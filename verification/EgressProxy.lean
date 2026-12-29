import Lean.Data.Json

namespace EgressProxy
open Lean

inductive Mode where
  | off | strict | allowlisted
  deriving DecidableEq

structure Policy where
  mode : Mode
  blocked : Bool
  listed : Bool
  allowLocalNetwork : Bool

structure Result where
  decision : String
  protocol : String
  inject : Bool

def evaluate (p : Policy) (lan : Bool) (protocol host pattern : String) : Result :=
  if p.blocked then ⟨"blocked", protocol, false⟩
  else if p.mode == .off || p.listed || (p.allowLocalNetwork && lan) then
    ⟨"allowed", protocol, !pattern.contains '*' && pattern == host && host != ""⟩
  else if p.mode == .strict then ⟨"blocked", protocol, false⟩
  else ⟨"prompted", protocol, false⟩

theorem block_wins (p lan protocol host pattern) (h : p.blocked = true) :
    evaluate p lan protocol host pattern = ⟨"blocked", protocol, false⟩ := by
  simp [evaluate, h]

theorem local_http_preserved (p host pattern) (hb : p.blocked = false)
    (hl : p.allowLocalNetwork = true) :
    let r := evaluate p true "http" host pattern
    r.decision = "allowed" ∧ r.protocol = "http" := by
  simp [evaluate, hb, hl]

theorem wildcard_never_injects (p lan protocol host pattern) (h : pattern.contains '*' = true) :
    (evaluate p lan protocol host pattern).inject = false := by
  unfold evaluate
  repeat' first | split | simp [h]

theorem wildcard_host_never_injects (p lan protocol host pattern) (h : host.contains '*' = true) :
    (evaluate p lan protocol host pattern).inject = false := by
  by_cases same : pattern = host
  · subst pattern
    exact wildcard_never_injects p lan protocol host host h
  · unfold evaluate
    repeat' first | split | simp [same]

def trace : IO Unit := do
  for mode in [Mode.off, .strict, .allowlisted] do
    let name := match mode with
      | .off => "off"
      | .strict => "strict"
      | .allowlisted => "allowlisted"
    for (host, lan, listed) in [("api.example.org", false, true), ("other.org", false, false),
        ("192.168.1.2", true, false), ("dev.ts.net", true, false),
        ("dev.netbird.cloud", true, false), ("*.example.org", false, true)] do
      for (blocked, allowLocalNetwork, pattern) in [(true, true, host), (false, true, host),
          (false, true, "*.example.org"), (false, false, "api.example.org")] do
        let protocol := if lan then "http" else "https"
        let r := evaluate ⟨mode, blocked, listed, allowLocalNetwork⟩ lan protocol host pattern
        IO.println (Json.mkObj [("mode", toJson name), ("host", toJson host),
          ("blocked", toJson blocked), ("allowLocalNetwork", toJson allowLocalNetwork),
          ("pattern", toJson pattern), ("protocol", toJson protocol),
          ("decision", toJson r.decision), ("resultProtocol", toJson r.protocol),
          ("inject", toJson r.inject)]).compress

end EgressProxy

def main : IO Unit := EgressProxy.trace
