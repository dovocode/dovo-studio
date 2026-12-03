------------------------------ MODULE Pairing ------------------------------
EXTENDS Naturals

CONSTANTS GuardCancelConfirmed
VARIABLES code, request, device, confirmed, manualRevoked, redeems, cancelRevokedConfirmed

Init ==
  /\ code = "active"
  /\ request = "none"
  /\ device = "none"
  /\ confirmed = FALSE
  /\ manualRevoked = FALSE
  /\ redeems = 0
  /\ cancelRevokedConfirmed = FALSE

RedeemCode ==
  /\ code = "active"
  /\ code' = "used"
  /\ request' = "pending"
  /\ redeems' = redeems + 1
  /\ UNCHANGED <<device, confirmed, manualRevoked, cancelRevokedConfirmed>>

Approve ==
  /\ request = "pending"
  /\ request' = "approved"
  /\ UNCHANGED <<code, device, confirmed, manualRevoked, redeems, cancelRevokedConfirmed>>

Deny ==
  /\ request = "pending"
  /\ request' = "denied"
  /\ UNCHANGED <<code, device, confirmed, manualRevoked, redeems, cancelRevokedConfirmed>>

Claim ==
  /\ request = "approved"
  /\ device \in {"none", "provisional", "confirmed"}
  /\ device' = IF device = "none" THEN "provisional" ELSE device
  /\ UNCHANGED <<code, request, confirmed, manualRevoked, redeems, cancelRevokedConfirmed>>

Confirm ==
  /\ request = "approved"
  /\ device \in {"provisional", "confirmed"}
  /\ device' = "confirmed"
  /\ confirmed' = TRUE
  /\ UNCHANGED <<code, request, manualRevoked, redeems, cancelRevokedConfirmed>>

Cancel ==
  /\ request \in {"pending", "approved", "denied"}
  /\ (~GuardCancelConfirmed \/ ~confirmed)
  /\ request' = "denied"
  /\ device' = IF device \in {"provisional", "confirmed"} THEN "revoked" ELSE device
  /\ cancelRevokedConfirmed' = (cancelRevokedConfirmed \/ confirmed)
  /\ UNCHANGED <<code, confirmed, manualRevoked, redeems>>

Expire ==
  /\ request \in {"pending", "approved", "denied"}
  /\ request' = "expired"
  /\ device' = IF device = "provisional" /\ ~confirmed THEN "revoked" ELSE device
  /\ UNCHANGED <<code, confirmed, manualRevoked, redeems, cancelRevokedConfirmed>>

ManualRevoke ==
  /\ device \in {"provisional", "confirmed"}
  /\ device' = "revoked"
  /\ manualRevoked' = TRUE
  /\ UNCHANGED <<code, request, confirmed, redeems, cancelRevokedConfirmed>>

Next ==
  \/ RedeemCode
  \/ Approve
  \/ Deny
  \/ Claim
  \/ Confirm
  \/ Cancel
  \/ Expire
  \/ ManualRevoke
  \/ UNCHANGED <<code, request, device, confirmed, manualRevoked, redeems, cancelRevokedConfirmed>>

Spec ==
  Init /\ [][Next]_<<code, request, device, confirmed, manualRevoked, redeems, cancelRevokedConfirmed>>

ConfirmedDeviceSurvivesCancelAndExpiry ==
  /\ ~cancelRevokedConfirmed
  /\ (confirmed /\ ~manualRevoked) => device = "confirmed"

UnconfirmedDeviceRevokedOnExpiry ==
  (request = "expired" /\ ~confirmed) => device \in {"none", "revoked"}

CodeSingleUse ==
  redeems <= 1
=============================================================================
