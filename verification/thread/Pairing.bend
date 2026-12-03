import Base

type Device is Type:
  NoDevice{}
  Provisional{}
  Confirmed{}
  Revoked{}

type Request is Type:
  Pending{}
  Approved{}
  Denied{}
  Expired{}

type State is Type:
  Pair{request: Request, device: Device, confirmed: Bool}

def confirm(state: State) -> State:
  match state:
    case Pair{request, device, confirmed}:
      match request:
        case Approved{}:
          match device:
            case Provisional{}: Pair{Approved{}, Confirmed{}, True{}}
            case Confirmed{}: Pair{Approved{}, Confirmed{}, True{}}
            case NoDevice{}: Pair{Approved{}, NoDevice{}, confirmed}
            case Revoked{}: Pair{Approved{}, Revoked{}, confirmed}
        case Pending{}: Pair{Pending{}, device, confirmed}
        case Denied{}: Pair{Denied{}, device, confirmed}
        case Expired{}: Pair{Expired{}, device, confirmed}

def cancel_with(confirmed: Bool, request: Request, device: Device) -> State:
  match confirmed:
    case True{}: Pair{request, device, True{}}
    case False{}:
      match device:
        case Provisional{}: Pair{Denied{}, Revoked{}, False{}}
        case NoDevice{}: Pair{Denied{}, NoDevice{}, False{}}
        case Confirmed{}: Pair{Denied{}, Confirmed{}, False{}}
        case Revoked{}: Pair{Denied{}, Revoked{}, False{}}

def cancel(state: State) -> State:
  match state:
    case Pair{request, device, confirmed}:
      cancel_with(confirmed, request, device)

def expire_with(confirmed: Bool, device: Device) -> State:
  match confirmed:
    case True{}: Pair{Expired{}, device, True{}}
    case False{}:
      match device:
        case Provisional{}: Pair{Expired{}, Revoked{}, False{}}
        case NoDevice{}: Pair{Expired{}, NoDevice{}, False{}}
        case Confirmed{}: Pair{Expired{}, Confirmed{}, False{}}
        case Revoked{}: Pair{Expired{}, Revoked{}, False{}}

def expire(state: State) -> State:
  match state:
    case Pair{request, device, confirmed}:
      expire_with(confirmed, device)

law cancel_after_confirm_keeps_device:
  confirmed = confirm(Pair{Approved{}, Provisional{}, False{}})
  {cancel(confirmed) == Pair{Approved{}, Confirmed{}, True{}} : State}

law expire_after_confirm_keeps_device:
  confirmed = confirm(Pair{Approved{}, Provisional{}, False{}})
  {expire(confirmed) == Pair{Expired{}, Confirmed{}, True{}} : State}

law cancel_unconfirmed_provisional_revokes_device:
  {cancel(Pair{Approved{}, Provisional{}, False{}}) == Pair{Denied{}, Revoked{}, False{}} : State}

law expire_unconfirmed_provisional_revokes_device:
  {expire(Pair{Approved{}, Provisional{}, False{}}) == Pair{Expired{}, Revoked{}, False{}} : State}
