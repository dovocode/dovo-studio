import Base

type Row is Type:
  Absent{}
  Active{}
  Terminated{}

type Action is Type:
  CreateNew{}
  ReuseActive{}
  ReuseTerminated{}

def subscribe_action(reloaded: Row) -> Action:
  match reloaded:
    case Absent{}: CreateNew{}
    case Active{}: ReuseActive{}
    case Terminated{}: ReuseTerminated{}

def may_start_stream(reloaded: Row) -> Bool:
  match reloaded:
    case Absent{}: False{}
    case Active{}: True{}
    case Terminated{}: False{}

law deleted_row_creates_fresh_subscription:
  {subscribe_action(Absent{}) == CreateNew{} : Action}

law terminated_row_never_starts_stream:
  {may_start_stream(Terminated{}) == False{} : Bool}

law absent_row_never_starts_stream:
  {may_start_stream(Absent{}) == False{} : Bool}

law active_row_may_start_stream:
  {may_start_stream(Active{}) == True{} : Bool}
