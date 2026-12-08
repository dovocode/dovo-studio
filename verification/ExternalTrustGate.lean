/-
Formal model of Local-First External Connector Trust Gate ("Who can ask" + Webhook Auth).
Mirrors `evaluateExternalTriggerTrust` and webhook signature/replay verification in
`packages/protocol/src/tasks/bot-external-trust.ts`.
-/

namespace ExternalTrustGate

inductive PolicyMode where
  | ownerOnly
  | allowlist
  deriving DecidableEq, Repr

inductive Decision where
  | allow
  | queueAccessRequest
  | dropAlreadyPending
  deriving DecidableEq, Repr

def evaluateSender (mode : PolicyMode) (isOwner onAllowlist hasPending : Bool) : Decision :=
  if isOwner then .allow
  else match mode with
    | .ownerOnly => if hasPending then .dropAlreadyPending else .queueAccessRequest
    | .allowlist =>
      if onAllowlist then .allow
      else if hasPending then .dropAlreadyPending
      else .queueAccessRequest

def webhookAccepted (validSignature withinReplayWindow freshNonce : Bool) : Bool :=
  validSignature && withinReplayWindow && freshNonce

theorem unknown_sender_never_allowed (mode : PolicyMode) (hasPending : Bool) :
    evaluateSender mode false false hasPending ≠ .allow := by
  cases mode <;> cases hasPending <;> decide

theorem invalid_signature_always_rejected (w f : Bool) :
    webhookAccepted false w f = false := by
  simp [webhookAccepted]

theorem replay_nonce_always_rejected (s w : Bool) :
    webhookAccepted s w false = false := by
  simp [webhookAccepted]

theorem pending_dedup_caps_at_one (mode : PolicyMode) :
    evaluateSender mode false false true = .dropAlreadyPending := by
  cases mode <;> rfl

private def modeStr : PolicyMode → String
  | .ownerOnly => "owner-only"
  | .allowlist => "allowlist"

private def decStr : Decision → String
  | .allow => "allow"
  | .queueAccessRequest => "queueAccessRequest"
  | .dropAlreadyPending => "dropAlreadyPending"

private def boolStr (b : Bool) : String :=
  if b then "true" else "false"

def main : IO Unit := do
  for mode in [PolicyMode.ownerOnly, .allowlist] do
    for isOwner in [false, true] do
      for onList in [false, true] do
        for pending in [false, true] do
          IO.println ("{\"case\":\"sender\",\"mode\":\"" ++ modeStr mode ++
            "\",\"isOwner\":" ++ boolStr isOwner ++
            ",\"onAllowlist\":" ++ boolStr onList ++
            ",\"hasPending\":" ++ boolStr pending ++
            ",\"expected\":\"" ++ decStr (evaluateSender mode isOwner onList pending) ++ "\"}")
  for sig in [false, true] do
    for win in [false, true] do
      for fresh in [false, true] do
        IO.println ("{\"case\":\"webhook\",\"validSig\":" ++ boolStr sig ++
          ",\"withinWindow\":" ++ boolStr win ++
          ",\"freshNonce\":" ++ boolStr fresh ++
          ",\"expectedAccepted\":" ++ boolStr (webhookAccepted sig win fresh) ++ "}")

end ExternalTrustGate

def main : IO Unit := ExternalTrustGate.main
