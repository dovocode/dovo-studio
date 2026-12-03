import Base

type DeliveryKind is Type:
  FollowUp{}
  Chain{}

type Outcome is Type:
  Rejected{}
  Accepted{}
  SpendHeld{}

type Disposition is Type:
  Pending{}
  Delivered{}
  Failed{}

type State is Type:
  Delivery{disposition: Disposition, queue_paused: Bool, spend_pause: Bool}

def finish(outcome: Outcome, stopping: Bool, kind: DeliveryKind) -> State:
  match outcome:
    case SpendHeld{}: Delivery{Pending{}, False{}, True{}}
    case Accepted{}:
      match stopping:
        case True{}: Delivery{Pending{}, False{}, False{}}
        case False{}: Delivery{Delivered{}, False{}, False{}}
    case Rejected{}:
      match stopping:
        case True{}: Delivery{Pending{}, False{}, False{}}
        case False{}:
          match kind:
            case FollowUp{}: Delivery{Failed{}, False{}, False{}}
            case Chain{}: Delivery{Failed{}, True{}, False{}}

law shutdown_preserves_scheduled_follow_up:
  {finish(Rejected{}, True{}, FollowUp{}) == Delivery{Pending{}, False{}, False{}} : State}

law shutdown_preserves_chain:
  {finish(Rejected{}, True{}, Chain{}) == Delivery{Pending{}, False{}, False{}} : State}

law spend_pause_preserves_chain:
  {finish(SpendHeld{}, False{}, Chain{}) == Delivery{Pending{}, False{}, True{}} : State}

law accepted_follow_up_is_delivered:
  {finish(Accepted{}, False{}, FollowUp{}) == Delivery{Delivered{}, False{}, False{}} : State}

law accepted_chain_is_delivered:
  {finish(Accepted{}, False{}, Chain{}) == Delivery{Delivered{}, False{}, False{}} : State}

law failed_chain_pauses_queue:
  {finish(Rejected{}, False{}, Chain{}) == Delivery{Failed{}, True{}, False{}} : State}

law failed_follow_up_keeps_queue_state:
  {finish(Rejected{}, False{}, FollowUp{}) == Delivery{Failed{}, False{}, False{}} : State}
