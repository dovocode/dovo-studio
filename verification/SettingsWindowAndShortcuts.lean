/-
  SettingsWindowAndShortcuts.lean
  Formal specification for:
  1. Dedicated desktop Settings window navigation & dirty-draft protection
     (`packages/protocol/src/settings-window.ts: reduceSettingsWindowNavigation`)
  2. Display-clamped Settings window geometry recovery
     (`packages/protocol/src/settings-window.ts: clampSettingsWindowBounds`)
  3. Cross-surface global shortcut conflict detection
     (`packages/protocol/src/shortcut-conflicts.ts: detectGlobalShortcutConflicts`)
-/

namespace Dovo.SettingsWindowAndShortcuts

-- ============================================================================
-- 1. Dedicated Settings Window Navigation & Dirty-Draft Protection
-- ============================================================================

structure NavState where
  viewId : String
  entityId : Option String
  environmentId : String
  projectId : String
  dirty : Bool
  deriving DecidableEq, Repr

structure NavTarget where
  viewId : Option String
  entityId : Option String
  environmentId : Option String
  projectId : Option String
  deriving DecidableEq, Repr

structure NavResult where
  accepted : Bool
  state : NavState
  deriving DecidableEq, Repr

def resolveViewId (incoming : Option String) (current : String) : String :=
  match incoming with
  | some v => if v == "" then (if current == "" then "general" else current) else v
  | none => if current == "" then "general" else current

def reduceNav (state : NavState) (target : NavTarget) (allowDiscard : Bool) : NavResult :=
  if state.dirty && !allowDiscard then
    { accepted := false, state := state }
  else
    {
      accepted := true
      state := {
        viewId := resolveViewId target.viewId state.viewId
        entityId := target.entityId
        environmentId := target.environmentId.getD state.environmentId
        projectId := target.projectId.getD state.projectId
        dirty := false
      }
    }

/-- A live deep-link never discards unsaved settings drafts without explicit confirmation. -/
theorem dirty_draft_blocks_navigation (s : NavState) (t : NavTarget)
    (hDirty : s.dirty = true) :
    reduceNav s t false = { accepted := false, state := s } := by
  simp [reduceNav, hDirty]

/-- Accepted deep-link navigation clears dirty state and preserves current view when omitted. -/
theorem accepted_navigation_preserves_view_when_omitted (s : NavState) (t : NavTarget)
    (allowDiscard : Bool)
    (hCanLeave : s.dirty = false ∨ allowDiscard = true)
    (hNoView : t.viewId = none)
    (hCurNonEmpty : s.viewId ≠ "") :
    (reduceNav s t allowDiscard).accepted = true ∧
    (reduceNav s t allowDiscard).state.viewId = s.viewId ∧
    (reduceNav s t allowDiscard).state.dirty = false := by
  have hGuard : (s.dirty && !allowDiscard) = false := by
    cases hCanLeave with
    | inl hClean => simp [hClean]
    | inr hAllow => simp [hAllow]
  have hNeq : (s.viewId == "") = false := by
    cases h : (s.viewId == "") with
    | false => rfl
    | true => exact absurd (beq_iff_eq.mp h) hCurNonEmpty
  simp [reduceNav, hGuard, resolveViewId, hNoView, hNeq]

/-- Accepted deep-links that omit environment/project scope preserve the active target scope. -/
theorem accepted_navigation_preserves_scope_when_omitted (s : NavState) (t : NavTarget)
    (allowDiscard : Bool)
    (hCanLeave : s.dirty = false ∨ allowDiscard = true)
    (hNoEnv : t.environmentId = none)
    (hNoProj : t.projectId = none) :
    (reduceNav s t allowDiscard).state.environmentId = s.environmentId ∧
    (reduceNav s t allowDiscard).state.projectId = s.projectId := by
  have hGuard : (s.dirty && !allowDiscard) = false := by
    cases hCanLeave with
    | inl hClean => simp [hClean]
    | inr hAllow => simp [hAllow]
  simp [reduceNav, hGuard, hNoEnv, hNoProj]

-- ============================================================================
-- 2. Display-Clamped Settings Window Geometry
-- ============================================================================

structure Rect where
  x : Int
  y : Int
  width : Int
  height : Int
  deriving DecidableEq, Repr

def clampInt (lo hi val : Int) : Int :=
  if val < lo then lo else if val > hi then hi else val

def clampToDisplay (bounds display : Rect) (minWidth minHeight : Int) : Rect :=
  let maxW := if display.width < minWidth then minWidth else display.width
  let maxH := if display.height < minHeight then minHeight else display.height
  let w := clampInt minWidth maxW bounds.width
  let h := clampInt minHeight maxH bounds.height
  let slackX := if display.width - w < 0 then 0 else display.width - w
  let slackY := if display.height - h < 0 then 0 else display.height - h
  let x := clampInt display.x (display.x + slackX) bounds.x
  let y := clampInt display.y (display.y + slackY) bounds.y
  { x := x, y := y, width := w, height := h }

private theorem clampInt_bounds (lo hi val : Int) (h : lo ≤ hi) :
    lo ≤ clampInt lo hi val ∧ clampInt lo hi val ≤ hi := by
  unfold clampInt
  split <;> omega

/-- Clamping against any display at least (minWidth, minHeight) keeps width and height in range
    and places the entire Settings window inside the display work area. -/
theorem clampToDisplay_safe (bounds display : Rect) (minW minH : Int)
    (hDispW : minW ≤ display.width)
    (hDispH : minH ≤ display.height) :
    let r := clampToDisplay bounds display minW minH
    minW ≤ r.width ∧ r.width ≤ display.width ∧
    minH ≤ r.height ∧ r.height ≤ display.height ∧
    display.x ≤ r.x ∧ r.x + r.width ≤ display.x + display.width ∧
    display.y ≤ r.y ∧ r.y + r.height ≤ display.y + display.height := by
  dsimp [clampToDisplay]
  have hMaxW : (if display.width < minW then minW else display.width) = display.width := by
    split <;> omega
  have hMaxH : (if display.height < minH then minH else display.height) = display.height := by
    split <;> omega
  rw [hMaxW, hMaxH]
  have hw := clampInt_bounds minW display.width bounds.width hDispW
  have hh := clampInt_bounds minH display.height bounds.height hDispH
  have hSlackX : (if display.width - clampInt minW display.width bounds.width < 0 then 0
    else display.width - clampInt minW display.width bounds.width) =
    display.width - clampInt minW display.width bounds.width := by
    split <;> omega
  have hSlackY : (if display.height - clampInt minH display.height bounds.height < 0 then 0
    else display.height - clampInt minH display.height bounds.height) =
    display.height - clampInt minH display.height bounds.height := by
    split <;> omega
  rw [hSlackX, hSlackY]
  have hx := clampInt_bounds display.x
    (display.x + (display.width - clampInt minW display.width bounds.width))
    bounds.x (by omega)
  have hy := clampInt_bounds display.y
    (display.y + (display.height - clampInt minH display.height bounds.height))
    bounds.y (by omega)
  omega

-- ============================================================================
-- 3. Cross-Surface Global Shortcut Conflict Detection
-- ============================================================================

structure ShortcutBinding where
  id : String
  canonical : String
  deriving DecidableEq, Repr

def conflictsPair (a b : ShortcutBinding) : Bool :=
  a.id != b.id && a.canonical != "" && a.canonical == b.canonical

def hasConflictFor (b : ShortcutBinding) (all : List ShortcutBinding) : Bool :=
  all.any (fun other => conflictsPair b other)

def hasAnyConflict (all : List ShortcutBinding) : Bool :=
  all.any (fun b => hasConflictFor b all)

/-- Empty/disabled bindings never participate in any conflict. -/
theorem empty_shortcut_never_conflicts (a b : ShortcutBinding) (hEmpty : a.canonical = "") :
    conflictsPair a b = false := by
  simp [conflictsPair, hEmpty]

/-- Pairwise conflict is irreflexive on identical binding IDs. -/
theorem conflictsPair_irrefl (a : ShortcutBinding) :
    conflictsPair a a = false := by
  simp [conflictsPair]

/-- Pairwise conflict is symmetric. -/
theorem conflictsPair_symm (a b : ShortcutBinding) :
    conflictsPair a b = conflictsPair b a := by
  unfold conflictsPair
  by_cases hId : a.id = b.id
  · simp [hId]
  · have hId1 : (a.id == b.id) = false := by
      cases h : (a.id == b.id) with
      | false => rfl
      | true => exact absurd (beq_iff_eq.mp h) hId
    have hId2 : (b.id == a.id) = false := by
      cases h : (b.id == a.id) with
      | false => rfl
      | true => exact absurd (beq_iff_eq.mp h) (Ne.symm hId)
    have hNe1 : (a.id != b.id) = true := by simp [bne, hId1]
    have hNe2 : (b.id != a.id) = true := by simp [bne, hId2]
    by_cases hCan : a.canonical = b.canonical
    · simp [hNe1, hNe2, hCan]
    · have hC1 : (a.canonical == b.canonical) = false := by
        cases h : (a.canonical == b.canonical) with
        | false => rfl
        | true => exact absurd (beq_iff_eq.mp h) hCan
      have hC2 : (b.canonical == a.canonical) = false := by
        cases h : (b.canonical == a.canonical) with
        | false => rfl
        | true => exact absurd (beq_iff_eq.mp h) (Ne.symm hCan)
      simp [hNe1, hNe2, hC1, hC2]

/-- Clearing either binding in a two-binding set resolves any conflict between them. -/
theorem clearing_one_resolves_pair_conflict (a b : ShortcutBinding) :
    hasAnyConflict [a, { b with canonical := "" }] = false := by
  simp [hasAnyConflict, hasConflictFor, conflictsPair]

-- ============================================================================
-- Version-independent JSONL Fixture Emitter (Lean <-> TypeScript Parity)
-- ============================================================================

private def boolStr (b : Bool) : String := if b then "true" else "false"

private def optStr (o : Option String) : String :=
  match o with
  | none => "null"
  | some s => "\"" ++ s ++ "\""

private def navCaseJson (s : NavState) (t : NavTarget) (allowDiscard : Bool) : String :=
  let r := reduceNav s t allowDiscard
  "{\"kind\":\"nav\"" ++
  ",\"state\":{\"viewId\":\"" ++ s.viewId ++ "\",\"entityId\":" ++ optStr s.entityId ++
    ",\"environmentId\":\"" ++ s.environmentId ++ "\",\"projectId\":\"" ++ s.projectId ++
    "\",\"dirty\":" ++ boolStr s.dirty ++ "}" ++
  ",\"target\":{\"viewId\":" ++ optStr t.viewId ++ ",\"entityId\":" ++ optStr t.entityId ++
    ",\"environmentId\":" ++ optStr t.environmentId ++ ",\"projectId\":" ++ optStr t.projectId ++ "}" ++
  ",\"allowDiscard\":" ++ boolStr allowDiscard ++
  ",\"expected\":{\"accepted\":" ++ boolStr r.accepted ++
    ",\"viewId\":\"" ++ r.state.viewId ++ "\",\"entityId\":" ++ optStr r.state.entityId ++
    ",\"environmentId\":\"" ++ r.state.environmentId ++ "\",\"projectId\":\"" ++ r.state.projectId ++
    "\",\"dirty\":" ++ boolStr r.state.dirty ++ "}}"

private def rectJson (r : Rect) : String :=
  "{\"x\":" ++ toString r.x ++ ",\"y\":" ++ toString r.y ++
  ",\"width\":" ++ toString r.width ++ ",\"height\":" ++ toString r.height ++ "}"

private def boundsCaseJson (bounds display : Rect) (minW minH : Int) : String :=
  let r := clampToDisplay bounds display minW minH
  "{\"kind\":\"bounds\"" ++
  ",\"bounds\":" ++ rectJson bounds ++
  ",\"display\":" ++ rectJson display ++
  ",\"minWidth\":" ++ toString minW ++ ",\"minHeight\":" ++ toString minH ++
  ",\"expected\":" ++ rectJson r ++ "}"

private def shortcutCaseJson (bindings : List ShortcutBinding) : String :=
  let items := bindings.map (fun b =>
    "{\"id\":\"" ++ b.id ++ "\",\"canonical\":\"" ++ b.canonical ++ "\"}")
  let conflicting := bindings.filter (fun b => hasConflictFor b bindings)
  let conflictIds := conflicting.map (fun b => "\"" ++ b.id ++ "\"")
  "{\"kind\":\"shortcuts\"" ++
  ",\"bindings\":[" ++ String.intercalate "," items ++ "]" ++
  ",\"expected\":{\"hasConflict\":" ++ boolStr (hasAnyConflict bindings) ++
    ",\"conflictingIds\":[" ++ String.intercalate "," conflictIds ++ "]}}"

private def navCases : List String := [
  -- 1. Dirty draft blocks live deep-link without confirmation
  navCaseJson
    { viewId := "agents", entityId := none, environmentId := "mac-1", projectId := "proj-a", dirty := true }
    { viewId := some "launcher-settings", entityId := some "tab:clipboard", environmentId := some "mac-2", projectId := some "" }
    false,
  -- 2. Dirty draft proceeds when user confirms discard
  navCaseJson
    { viewId := "agents", entityId := none, environmentId := "mac-1", projectId := "proj-a", dirty := true }
    { viewId := some "launcher-settings", entityId := some "tab:clipboard", environmentId := some "mac-2", projectId := some "" }
    true,
  -- 3. Clean deep-link without viewId preserves current view and scope
  navCaseJson
    { viewId := "shortcuts", entityId := none, environmentId := "mac-1", projectId := "proj-a", dirty := false }
    { viewId := none, entityId := some "setting:System-wide dictation", environmentId := none, projectId := none }
    false,
  -- 4. Clean deep-link with empty current view falls back to general
  navCaseJson
    { viewId := "", entityId := none, environmentId := "", projectId := "", dirty := false }
    { viewId := none, entityId := none, environmentId := some "mac-1", projectId := none }
    false
]

private def boundsCases : List String := [
  -- 1. Secondary monitor unplugged: x=2600 clamped inside 1440x900 display
  boundsCaseJson { x := 2600, y := 120, width := 1200, height := 800 } { x := 0, y := 0, width := 1440, height := 900 } 740 520,
  -- 2. Negative off-screen origin and oversized dimensions clamped to display
  boundsCaseJson { x := -500, y := -200, width := 2000, height := 1400 } { x := 0, y := 0, width := 1280, height := 800 } 740 520,
  -- 3. Below minimum dimensions bumped up to minimum and kept in display
  boundsCaseJson { x := 100, y := 100, width := 400, height := 300 } { x := 0, y := 0, width := 1440, height := 900 } 740 520,
  -- 4. Offset secondary display with negative coordinates stays inside that display
  boundsCaseJson { x := -1900, y := 40, width := 1040, height := 720 } { x := -1920, y := 0, width := 1920, height := 1080 } 740 520
]

private def shortcutCases : List String := [
  -- 1. Distinct global shortcuts have zero conflicts
  shortcutCaseJson [
    { id := "launcher:new-thread", canonical := "meta+shift+space" },
    { id := "palette:shortcut", canonical := "alt+space" },
    { id := "palette:dictationShortcut", canonical := "ctrl+shift+d" }
  ],
  -- 2. Thread launcher and Command palette sharing a chord collide
  shortcutCaseJson [
    { id := "launcher:new-thread", canonical := "meta+shift+space" },
    { id := "palette:shortcut", canonical := "meta+shift+space" },
    { id := "palette:historyShortcut", canonical := "meta+shift+v" }
  ],
  -- 3. Multiple disabled/empty shortcuts never collide
  shortcutCaseJson [
    { id := "launcher:new-thread", canonical := "" },
    { id := "palette:shortcut", canonical := "" },
    { id := "command:c1", canonical := "" }
  ],
  -- 4. Command and app shortcuts sharing a chord collide while distinct palette shortcut stays clean
  shortcutCaseJson [
    { id := "palette:shortcut", canonical := "alt+space" },
    { id := "command:c1", canonical := "meta+alt+k" },
    { id := "app:cursor", canonical := "meta+alt+k" }
  ]
]

def main : IO Unit := do
  let lines := navCases ++ boundsCases ++ shortcutCases
  IO.println (String.intercalate "\n" lines)

end Dovo.SettingsWindowAndShortcuts

def main : IO Unit := Dovo.SettingsWindowAndShortcuts.main
