import Base
import ./MoonshotModel.bend as MoonshotModel

# LAW 1: A check on a mismatched revision is always Stale (never a false green Backed).
law claim_stale_on_mismatch:
  for passed: Bool
  {MoonshotModel.verify_claim(True{}, False{}, passed) == MoonshotModel.Stale{} : MoonshotModel.ClaimVerdict}

# LAW 2: A revoked precedent always evaluates to NoAction.
law precedent_revoked_is_none:
  for cat_match: Bool
  for day_match: Bool
  {MoonshotModel.evaluate_precedent(True{}, cat_match, day_match) == MoonshotModel.NoAction{} : MoonshotModel.PrecedentDecision}

# LAW 3: Releasing iOS then Android gives WinIos.
law race_ios_first_wins:
  {MoonshotModel.release_device(MoonshotModel.release_device(MoonshotModel.NoWinner{}, MoonshotModel.Ios{}), MoonshotModel.Android{}) == MoonshotModel.WinIos{} : MoonshotModel.Winner}

# LAW 4: Releasing Android then iOS flips the winner to WinAndroid.
law race_android_first_wins:
  {MoonshotModel.release_device(MoonshotModel.release_device(MoonshotModel.NoWinner{}, MoonshotModel.Android{}), MoonshotModel.Ios{}) == MoonshotModel.WinAndroid{} : MoonshotModel.Winner}

# LAW 5: Once a winner is decided, releasing any device again never changes the winner.
law race_ios_winner_sticky:
  for dev: MoonshotModel.Device
  {MoonshotModel.release_device(MoonshotModel.WinIos{}, dev) == MoonshotModel.WinIos{} : MoonshotModel.Winner}

# LAW 6: A stale controller from generation 0 is always rejected once generation advances.
law device_stale_gen0_rejected:
  for g: Nat
  {MoonshotModel.accept_device_control(1n+g, 0n) == False{} : Bool}

# LAW 7: An observation action after a URL change is always rejected.
law observation_url_change_rejected:
  for same_target: Bool
  {MoonshotModel.accept_observation(False{}, same_target) == False{} : Bool}

# LAW 8: A locked physical device always pauses release advancement.
law locked_device_pauses_release:
  for all_verified: Bool
  {MoonshotModel.can_advance_release(True{}, all_verified) == False{} : Bool}

# LAW 9: Private browser tabs are never captured by Rewind or Region Bindings.
law private_tab_never_captured:
  for opt_in: Bool
  {MoonshotModel.can_capture_tab(True{}, opt_in) == False{} : Bool}
