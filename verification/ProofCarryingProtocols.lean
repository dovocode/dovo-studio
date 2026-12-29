import Lean.Data.Json

namespace ProofCarryingProtocols
open Lean

structure PeerGrant where
  channelId : String
  allowedTransitions : List String
  expiresAt : Nat
  revoked : Bool

def peerGrantAllowed (g : PeerGrant) (channelId transition : String) (now : Nat) : Bool :=
  !g.revoked && now < g.expiresAt && g.channelId == channelId && g.allowedTransitions.contains transition

theorem revoked_grant_denied (g : PeerGrant) (ch tr : String) (now : Nat) (h : g.revoked = true) :
    peerGrantAllowed g ch tr now = false := by
  simp [peerGrantAllowed, h]

theorem expired_grant_denied (g : PeerGrant) (ch tr : String) (now : Nat) (h : ¬(now < g.expiresAt)) :
    peerGrantAllowed g ch tr now = false := by
  simp [peerGrantAllowed, h]

theorem wrong_channel_denied (g : PeerGrant) (ch tr : String) (now : Nat) (h : (g.channelId == ch) = false) :
    peerGrantAllowed g ch tr now = false := by
  simp [peerGrantAllowed, h]

theorem disallowed_transition_denied (g : PeerGrant) (ch tr : String) (now : Nat)
    (h : g.allowedTransitions.contains tr = false) :
    peerGrantAllowed g ch tr now = false := by
  rw [peerGrantAllowed, h]
  simp

def settlementAllowed (milestoneApproved oraclePassed : Bool) (amount remainingQuota : Nat) : Bool :=
  milestoneApproved && oraclePassed && (0 < amount) && (amount ≤ remainingQuota)

theorem unapproved_milestone_blocks_settlement (oraclePassed : Bool) (amount rem : Nat) :
    settlementAllowed false oraclePassed amount rem = false := rfl

theorem failed_oracle_blocks_settlement (milestoneApproved : Bool) (amount rem : Nat) :
    settlementAllowed milestoneApproved false amount rem = false := by
  cases milestoneApproved <;> rfl

theorem refund_restores_quota (allocated amount : Nat) :
    (allocated + amount) - amount = allocated := by
  omega

def tacticImportAdmitted (trustedPeer sigValid hashValid zeroIpValid : Bool)
    (importedInWindow maxPerHour : Nat) : Bool :=
  trustedPeer && sigValid && hashValid && zeroIpValid && (importedInWindow < maxPerHour)

theorem untrusted_peer_denied (sigValid hashValid zeroIpValid : Bool) (used maxPerHour : Nat) :
    tacticImportAdmitted false sigValid hashValid zeroIpValid used maxPerHour = false := rfl

theorem bad_signature_denied (trustedPeer hashValid zeroIpValid : Bool) (used maxPerHour : Nat) :
    tacticImportAdmitted trustedPeer false hashValid zeroIpValid used maxPerHour = false := by
  cases trustedPeer <;> rfl

theorem rate_limit_enforced (trustedPeer sigValid hashValid zeroIpValid : Bool)
    (used maxPerHour : Nat) (h : ¬(used < maxPerHour)) :
    tacticImportAdmitted trustedPeer sigValid hashValid zeroIpValid used maxPerHour = false := by
  simp [tacticImportAdmitted, h]

structure ImportedCapsuleState where
  verifiedRed : Bool
  verifiedGreen : Nat
  privatePassed : Bool

def resetRemoteProofClaims : ImportedCapsuleState :=
  { verifiedRed := false, verifiedGreen := 0, privatePassed := false }

theorem imported_capsule_requires_local_verification :
    resetRemoteProofClaims.verifiedRed = false ∧
    resetRemoteProofClaims.verifiedGreen = 0 ∧
    resetRemoteProofClaims.privatePassed = false := by
  simp [resetRemoteProofClaims]

def trace : IO Unit := do
  let baseGrant := PeerGrant.mk "ch-1" ["approve_milestone", "request_clarification"] 200 false
  for revoked in [false, true] do
    for now in [100, 200] do
      for channelId in ["ch-1", "ch-2"] do
        for tr in ["approve_milestone", "release_invoice"] do
          let g := { baseGrant with revoked := revoked }
          IO.println (Json.mkObj [
            ("kind", "peer_grant"),
            ("revoked", toJson revoked),
            ("now", toJson now),
            ("expiresAt", toJson g.expiresAt),
            ("channelId", toJson channelId),
            ("transition", toJson tr),
            ("allowed", toJson (peerGrantAllowed g channelId tr now))
          ]).compress
  for approved in [false, true] do
    for oracle in [false, true] do
      for amount in [0, 500, 1200] do
        let rem := 1000
        IO.println (Json.mkObj [
          ("kind", "settlement"),
          ("milestoneApproved", toJson approved),
          ("oraclePassed", toJson oracle),
          ("amount", toJson amount),
          ("remainingQuota", toJson rem),
          ("allowed", toJson (settlementAllowed approved oracle amount rem))
        ]).compress
  for trusted in [false, true] do
    for sigValid in [false, true] do
      for zeroIp in [false, true] do
        for used in [0, 2] do
          let maxPerHour := 2
          IO.println (Json.mkObj [
            ("kind", "tactic_import"),
            ("trustedPeer", toJson trusted),
            ("signatureValid", toJson sigValid),
            ("contentHashValid", toJson true),
            ("zeroIpValid", toJson zeroIp),
            ("importedInWindow", toJson used),
            ("maxImportsPerHour", toJson maxPerHour),
            ("admitted", toJson (tacticImportAdmitted trusted sigValid true zeroIp used maxPerHour))
          ]).compress

end ProofCarryingProtocols

def main : IO Unit := ProofCarryingProtocols.trace
