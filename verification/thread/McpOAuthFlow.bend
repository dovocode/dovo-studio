import Base

type Status is Type:
  Pending{}
  Connected{}
  Failed{}
  Expired{}
  Cancelled{}

type State is Type:
  Flow{status: Status, claimed: Bool, timer: Bool, signed_in: Bool}

def claim(state: State) -> State:
  match state:
    case Flow{status, claimed, timer, signed_in}:
      match status:
        case Pending{}:
          match claimed:
            case False{}: Flow{Pending{}, True{}, False{}, signed_in}
            case True{}: Flow{Pending{}, True{}, timer, signed_in}
        case Connected{}: Flow{Connected{}, claimed, timer, signed_in}
        case Failed{}: Flow{Failed{}, claimed, timer, signed_in}
        case Expired{}: Flow{Expired{}, claimed, timer, signed_in}
        case Cancelled{}: Flow{Cancelled{}, claimed, timer, signed_in}

def expire_pending(timer: Bool, claimed: Bool, signed_in: Bool) -> State:
  match timer:
    case False{}: Flow{Pending{}, claimed, False{}, signed_in}
    case True{}:
      match claimed:
        case True{}: Flow{Pending{}, True{}, True{}, signed_in}
        case False{}: Flow{Expired{}, False{}, False{}, signed_in}

def expire(state: State) -> State:
  match state:
    case Flow{status, claimed, timer, signed_in}:
      match status:
        case Pending{}: expire_pending(timer, claimed, signed_in)
        case Connected{}: Flow{Connected{}, claimed, timer, signed_in}
        case Failed{}: Flow{Failed{}, claimed, timer, signed_in}
        case Expired{}: Flow{Expired{}, claimed, timer, signed_in}
        case Cancelled{}: Flow{Cancelled{}, claimed, timer, signed_in}

def exchange_succeeds(state: State) -> State:
  match state:
    case Flow{status, claimed, timer, signed_in}:
      match status:
        case Pending{}:
          match claimed:
            case True{}: Flow{Connected{}, True{}, timer, True{}}
            case False{}: Flow{Pending{}, False{}, timer, signed_in}
        case Connected{}: Flow{Connected{}, claimed, timer, signed_in}
        case Failed{}: Flow{Failed{}, claimed, timer, signed_in}
        case Expired{}: Flow{Expired{}, claimed, timer, signed_in}
        case Cancelled{}: Flow{Cancelled{}, claimed, timer, signed_in}

def close(state: State) -> State:
  match state:
    case Flow{status, claimed, timer, signed_in}:
      match status:
        case Pending{}: Flow{Cancelled{}, claimed, False{}, signed_in}
        case Connected{}: Flow{Connected{}, claimed, timer, signed_in}
        case Failed{}: Flow{Failed{}, claimed, timer, signed_in}
        case Expired{}: Flow{Expired{}, claimed, timer, signed_in}
        case Cancelled{}: Flow{Cancelled{}, claimed, timer, signed_in}

def start() -> State:
  Flow{Pending{}, False{}, True{}, False{}}

law claim_clears_expiry_timer:
  {claim(start()) == Flow{Pending{}, True{}, False{}, False{}} : State}

law expiry_during_exchange_is_inert:
  {expire(claim(start())) == claim(start()) : State}

law exchange_after_expiry_window_connects:
  {exchange_succeeds(expire(claim(start()))) == Flow{Connected{}, True{}, False{}, True{}} : State}

law expiry_before_claim_ends_sign_in:
  {exchange_succeeds(claim(expire(start()))) == Flow{Expired{}, False{}, False{}, False{}} : State}

law close_keeps_connected_flow:
  {close(exchange_succeeds(claim(start()))) == Flow{Connected{}, True{}, False{}, True{}} : State}

law close_cancels_pending_flow:
  {close(start()) == Flow{Cancelled{}, False{}, False{}, False{}} : State}
