import Base

type Writer is Type:
  Stopped{}
  Active{gen: Nat}

def commit_enable(closed: Bool, deleted: Bool, epoch_matches: Bool, current: Writer, next_gen: Nat) -> Writer:
  match closed:
    case True{}: current
    case False{}:
      match deleted:
        case True{}: current
        case False{}:
          match epoch_matches:
            case False{}: current
            case True{}: Active{next_gen}

def can_write_hash(active_controller: Bool, aborted: Bool) -> Bool:
  match active_controller:
    case False{}: False{}
    case True{}:
      match aborted:
        case True{}: False{}
        case False{}: True{}

law stopped_epoch_blocks_late_enable:
  for next_gen: Nat
  {commit_enable(False{}, False{}, False{}, Stopped{}, next_gen) == Stopped{} : Writer}

law deleted_task_blocks_late_enable:
  for epoch_matches: Bool
  for next_gen: Nat
  {commit_enable(False{}, True{}, epoch_matches, Stopped{}, next_gen) == Stopped{} : Writer}

law disposed_runtime_blocks_late_enable:
  for deleted: Bool
  for epoch_matches: Bool
  for current: Writer
  for next_gen: Nat
  {commit_enable(True{}, deleted, epoch_matches, current, next_gen) == current : Writer}

law superseded_generation_never_overwrites_newer:
  for newer: Nat
  for older: Nat
  {commit_enable(False{}, False{}, False{}, Active{newer}, older) == Active{newer} : Writer}

law aborted_tick_cannot_write_hash:
  for active_controller: Bool
  {can_write_hash(active_controller, True{}) == False{} : Bool}
