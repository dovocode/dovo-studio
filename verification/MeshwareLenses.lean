import Lean.Data.Json

namespace MeshwareLenses
open Lean

structure CanonicalRecord where
  status : String
  eta : String
  unknownMargin : String
  deriving DecidableEq

structure ExternalView where
  orderStatus : String
  deliveryEta : String
  deriving DecidableEq

def forwardLens (r : CanonicalRecord) : ExternalView :=
  { orderStatus := r.status, deliveryEta := r.eta }

def backwardLens (orig : CanonicalRecord) (ext : ExternalView) : CanonicalRecord :=
  { status := ext.orderStatus, eta := ext.deliveryEta, unknownMargin := orig.unknownMargin }

theorem lens_get_put (orig : CanonicalRecord) :
    backwardLens orig (forwardLens orig) = orig := by
  cases orig
  rfl

theorem lens_preserves_unknown_field (orig : CanonicalRecord) (ext : ExternalView) :
    (backwardLens orig ext).unknownMargin = orig.unknownMargin := rfl

structure FieldRule where
  field : String
  readers : List String
  writers : List String

def fieldAllowed (rules : List FieldRule) (actor field : String) (isWrite : Bool) : Bool :=
  match rules.find? (fun r => r.field == field) with
  | none => false
  | some r => if isWrite then r.writers.contains actor else r.readers.contains actor

theorem default_deny_empty_lattice (actor field : String) (isWrite : Bool) :
    fieldAllowed [] actor field isWrite = false := rfl

def trace : IO Unit := do
  let orig := CanonicalRecord.mk "open" "2026-12-30" "margin-42"
  for nextEta in ["2026-12-30", "2026-12-31"] do
    let ext := ExternalView.mk "open" nextEta
    let updated := backwardLens orig ext
    IO.println (Json.mkObj [
      ("kind", "lens"),
      ("origStatus", toJson orig.status),
      ("origEta", toJson orig.eta),
      ("origUnknown", toJson orig.unknownMargin),
      ("nextStatus", toJson ext.orderStatus),
      ("nextEta", toJson ext.deliveryEta),
      ("resultEta", toJson updated.eta),
      ("resultUnknown", toJson updated.unknownMargin)
    ]).compress
  let rules := [
    FieldRule.mk "eta" ["owner", "vendor"] ["owner", "vendor"],
    FieldRule.mk "internalMargin" ["owner"] ["owner"]
  ]
  for actor in ["owner", "vendor"] do
    for field in ["eta", "internalMargin", "unlisted"] do
      for isWrite in [false, true] do
        IO.println (Json.mkObj [
          ("kind", "lattice"),
          ("actor", toJson actor),
          ("field", toJson field),
          ("mode", toJson (if isWrite then "write" else "read")),
          ("allowed", toJson (fieldAllowed rules actor field isWrite))
        ]).compress

end MeshwareLenses

def main : IO Unit := MeshwareLenses.trace
