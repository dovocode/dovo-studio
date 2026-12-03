import Base

def shared_allowed(c1_auth: Bool, c2_joined: Bool, c2_auth: Bool) -> Bool:
  match c1_auth:
    case True{}: True{}
    case False{}:
      match c2_joined:
        case False{}: False{}
        case True{}: c2_auth

def cache_accepts(same_epoch: Bool, auto_load: Bool) -> Bool:
  match same_epoch:
    case False{}: False{}
    case True{}: auto_load

law authorized_joiner_keeps_shared_read_alive:
  {shared_allowed(False{}, True{}, True{}) == True{} : Bool}

law no_authorized_caller_stops_shared_read:
  for c2_joined: Bool
  {shared_allowed(False{}, c2_joined, False{}) == False{} : Bool}

law stale_epoch_never_populates_cache:
  for auto_load: Bool
  {cache_accepts(False{}, auto_load) == False{} : Bool}

law matching_epoch_and_autoload_populates_cache:
  {cache_accepts(True{}, True{}) == True{} : Bool}
