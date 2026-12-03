---------------------------- MODULE SecureInput ----------------------------
EXTENDS Naturals

CONSTANTS ClearPromptTimerOnSubmit
VARIABLES status, secretZeroed, promptTimerActive, deliveries, abortedByPromptExpiry

Init ==
  /\ status = "pending"
  /\ secretZeroed = FALSE
  /\ promptTimerActive = TRUE
  /\ deliveries = 0
  /\ abortedByPromptExpiry = FALSE

Submit ==
  /\ status = "pending"
  /\ status' = "running"
  /\ secretZeroed' = TRUE
  /\ promptTimerActive' = ~ClearPromptTimerOnSubmit
  /\ deliveries' = deliveries + 1
  /\ UNCHANGED abortedByPromptExpiry

ReplaySameSubmit ==
  /\ status \in {"running", "completed", "failed", "cancelled", "expired"}
  /\ UNCHANGED <<status, secretZeroed, promptTimerActive, deliveries, abortedByPromptExpiry>>

PromptTimerFires ==
  /\ promptTimerActive
  /\ status \in {"pending", "running"}
  /\ abortedByPromptExpiry' = (abortedByPromptExpiry \/ (status = "running"))
  /\ status' = "expired"
  /\ secretZeroed' = TRUE
  /\ promptTimerActive' = FALSE
  /\ UNCHANGED deliveries

CommandCompletes ==
  /\ status = "running"
  /\ status' = "completed"
  /\ promptTimerActive' = FALSE
  /\ UNCHANGED <<secretZeroed, deliveries, abortedByPromptExpiry>>

CommandFails ==
  /\ status = "running"
  /\ status' = "failed"
  /\ promptTimerActive' = FALSE
  /\ UNCHANGED <<secretZeroed, deliveries, abortedByPromptExpiry>>

Cancel ==
  /\ status \in {"pending", "running"}
  /\ status' = "cancelled"
  /\ secretZeroed' = TRUE
  /\ promptTimerActive' = FALSE
  /\ UNCHANGED <<deliveries, abortedByPromptExpiry>>

Next ==
  \/ Submit
  \/ ReplaySameSubmit
  \/ PromptTimerFires
  \/ CommandCompletes
  \/ CommandFails
  \/ Cancel
  \/ UNCHANGED <<status, secretZeroed, promptTimerActive, deliveries, abortedByPromptExpiry>>

Spec ==
  Init /\ [][Next]_<<status, secretZeroed, promptTimerActive, deliveries, abortedByPromptExpiry>>

ExpiryNeverAbortsRunningDelivery ==
  ~abortedByPromptExpiry

AtMostOneDelivery ==
  deliveries <= 1

SecretZeroedOnceNotPending ==
  status # "pending" => secretZeroed
=============================================================================
