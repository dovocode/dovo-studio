import Base

type Caller is Type:
  Keeps{}
  Cancels{}
  Revoked{}

type Joiner is Type:
  NoJoiner{}
  Authorized{}
  JoinerRevoked{}

type Outcome is Type:
  Opened{}
  Denied{}
  Absent{}

def keeps_access(caller: Caller) -> Bool:
  match caller:
    case Keeps{}: True{}
    case Cancels{}: False{}
    case Revoked{}: False{}

def joiner_access(joiner: Joiner) -> Bool:
  match joiner:
    case NoJoiner{}: False{}
    case Authorized{}: True{}
    case JoinerRevoked{}: False{}

def either(left: Bool, right: Bool) -> Bool:
  match left:
    case True{}: True{}
    case False{}: right

def shared_allowed(initiator: Caller, joiner: Joiner) -> Bool:
  either(keeps_access(initiator), joiner_access(joiner))

def outcome(allowed: Bool, own: Bool) -> Outcome:
  match allowed:
    case False{}: Denied{}
    case True{}:
      match own:
        case True{}: Opened{}
        case False{}: Denied{}

def joiner_outcome(initiator: Caller, joiner: Joiner) -> Outcome:
  match joiner:
    case NoJoiner{}: Absent{}
    case Authorized{}: outcome(shared_allowed(initiator, Authorized{}), True{})
    case JoinerRevoked{}: outcome(shared_allowed(initiator, JoinerRevoked{}), False{})

def rearm_idle(watched: Bool, armed: Bool) -> Bool:
  match watched:
    case True{}: armed
    case False{}: True{}

law authorized_joiner_survives_cancelled_initiator:
  {joiner_outcome(Cancels{}, Authorized{}) == Opened{} : Outcome}

law authorized_joiner_survives_revoked_initiator:
  {joiner_outcome(Revoked{}, Authorized{}) == Opened{} : Outcome}

law no_authorized_caller_stops_startup:
  {shared_allowed(Revoked{}, JoinerRevoked{}) == False{} : Bool}

law cancelled_initiator_alone_stops_startup:
  {shared_allowed(Cancels{}, NoJoiner{}) == False{} : Bool}

law watched_preview_keeps_no_idle_timer:
  {rearm_idle(True{}, False{}) == False{} : Bool}

law unwatched_preview_arms_idle_timer:
  for armed: Bool
  {rearm_idle(False{}, armed) == True{} : Bool}
