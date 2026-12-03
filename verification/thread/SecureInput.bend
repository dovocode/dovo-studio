import Base

type Status is Type:
  Pending{}
  Running{}
  Completed{}
  Failed{}
  Cancelled{}
  Expired{}

type State is Type:
  Input{status: Status, zeroed: Bool, deliveries: Nat}

def submit(state: State) -> State:
  match state:
    case Input{status, zeroed, deliveries}:
      match status:
        case Pending{}: Input{Running{}, True{}, (1n + deliveries : Nat)}
        case Running{}: Input{Running{}, zeroed, deliveries}
        case Completed{}: Input{Completed{}, zeroed, deliveries}
        case Failed{}: Input{Failed{}, zeroed, deliveries}
        case Cancelled{}: Input{Cancelled{}, zeroed, deliveries}
        case Expired{}: Input{Expired{}, zeroed, deliveries}

def prompt_expire(state: State) -> State:
  match state:
    case Input{status, zeroed, deliveries}:
      match status:
        case Pending{}: Input{Expired{}, True{}, deliveries}
        case Running{}: Input{Running{}, zeroed, deliveries}
        case Completed{}: Input{Completed{}, zeroed, deliveries}
        case Failed{}: Input{Failed{}, zeroed, deliveries}
        case Cancelled{}: Input{Cancelled{}, zeroed, deliveries}
        case Expired{}: Input{Expired{}, zeroed, deliveries}

def complete(state: State) -> State:
  match state:
    case Input{status, zeroed, deliveries}:
      match status:
        case Running{}: Input{Completed{}, zeroed, deliveries}
        case Pending{}: Input{Pending{}, zeroed, deliveries}
        case Completed{}: Input{Completed{}, zeroed, deliveries}
        case Failed{}: Input{Failed{}, zeroed, deliveries}
        case Cancelled{}: Input{Cancelled{}, zeroed, deliveries}
        case Expired{}: Input{Expired{}, zeroed, deliveries}

law prompt_expiry_is_inert_while_running:
  running = submit(Input{Pending{}, False{}, 0n})
  {complete(prompt_expire(running)) == Input{Completed{}, True{}, 1n} : State}

law duplicate_submit_delivers_once:
  running = submit(Input{Pending{}, False{}, 0n})
  {submit(running) == Input{Running{}, True{}, 1n} : State}

law pending_expiry_blocks_later_submit:
  expired = prompt_expire(Input{Pending{}, False{}, 0n})
  {submit(expired) == Input{Expired{}, True{}, 0n} : State}
