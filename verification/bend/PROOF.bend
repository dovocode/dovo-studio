import Base
import ./MoonshotModel.bend as MoonshotModel
import ./LAWS.bend as LAWS

def LAWS.claim_stale_on_mismatch(passed):
  match passed:
    case True{}:
      {==}
    case False{}:
      {==}

def LAWS.precedent_revoked_is_none(cat_match, day_match):
  match cat_match:
    case True{}:
      match day_match:
        case True{}:
          {==}
        case False{}:
          {==}
    case False{}:
      match day_match:
        case True{}:
          {==}
        case False{}:
          {==}

def LAWS.race_ios_first_wins():
  {==}

def LAWS.race_android_first_wins():
  {==}

def LAWS.race_ios_winner_sticky(dev):
  match dev:
    case MoonshotModel.Ios{}:
      {==}
    case MoonshotModel.Android{}:
      {==}

def LAWS.device_stale_gen0_rejected(g):
  match g:
    case 0n:
      {==}
    case 1n+p:
      {==}

def LAWS.observation_url_change_rejected(same_target):
  match same_target:
    case True{}:
      {==}
    case False{}:
      {==}

def LAWS.locked_device_pauses_release(all_verified):
  match all_verified:
    case True{}:
      {==}
    case False{}:
      {==}

def LAWS.private_tab_never_captured(opt_in):
  match opt_in:
    case True{}:
      {==}
    case False{}:
      {==}

def main() -> U32:
  0
