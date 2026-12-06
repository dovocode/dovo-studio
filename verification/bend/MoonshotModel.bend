import Base

# 1. Claims Court Model
type ClaimVerdict is Data:
  Backed{}
  Contradicted{}
  Stale{}
  Unbacked{}

def verify_claim_rev(same_rev: Bool, passed: Bool) -> ClaimVerdict:
  match same_rev:
    case False{}:
      Stale{}
    case True{}:
      match passed:
        case True{}:
          Backed{}
        case False{}:
          Contradicted{}

def verify_claim(has_check: Bool, same_rev: Bool, passed: Bool) -> ClaimVerdict:
  match has_check:
    case False{}:
      Unbacked{}
    case True{}:
      verify_claim_rev(same_rev, passed)

# 2. Precedent Model (Deny-Only & Reversible)
type PrecedentDecision is Data:
  NoAction{}
  DenyAction{}

def evaluate_precedent_active(cat_match: Bool, day_match: Bool) -> PrecedentDecision:
  match cat_match:
    case False{}:
      NoAction{}
    case True{}:
      match day_match:
        case True{}:
          DenyAction{}
        case False{}:
          NoAction{}

def evaluate_precedent(revoked: Bool, cat_match: Bool, day_match: Bool) -> PrecedentDecision:
  match revoked:
    case True{}:
      NoAction{}
    case False{}:
      evaluate_precedent_active(cat_match, day_match)

# 3. On-Command Real-Phone Race Gate Model
type Winner is Data:
  NoWinner{}
  WinIos{}
  WinAndroid{}

type Device is Data:
  Ios{}
  Android{}

def release_device(current: Winner, dev: Device) -> Winner:
  match current:
    case NoWinner{}:
      match dev:
        case Ios{}:
          WinIos{}
        case Android{}:
          WinAndroid{}
    case WinIos{}:
      WinIos{}
    case WinAndroid{}:
      WinAndroid{}

# 4. Device Hub Stale-Controller Fencing
def accept_device_control(active_gen: Nat, req_gen: Nat) -> Bool:
  match active_gen:
    case 0n:
      match req_gen:
        case 0n:
          True{}
        case 1n+q:
          False{}
    case 1n+p:
      match req_gen:
        case 0n:
          False{}
        case 1n+q:
          accept_device_control(p, q)

# 5. Observation-Bound Browser & Vision Guard
def accept_observation(same_url: Bool, same_target: Bool) -> Bool:
  match same_url:
    case False{}:
      False{}
    case True{}:
      same_target

# 6. Physical-Device Release Gate & Tactile Promote Proof Gate
def can_advance_release(device_locked: Bool, all_verified: Bool) -> Bool:
  match device_locked:
    case True{}:
      False{}
    case False{}:
      all_verified

# 7. Browser Private-Tab Exclusion
def can_capture_tab(is_private: Bool, opt_in: Bool) -> Bool:
  match is_private:
    case True{}:
      False{}
    case False{}:
      opt_in
