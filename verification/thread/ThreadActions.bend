import Base

type ThreadKind is Type:
  Normal{}
  ActiveBot{}
  PausedBot{}

type RunState is Type:
  Idle{}
  Running{}
  Stopping{}

type QueueState is Type:
  EmptyUnpaused{}
  PausedEmpty{}
  PausedNonEmpty{}
  DrainingNonEmpty{}

type ActionSet is Type:
  SendOnly{}
  QueueOnly{}
  QueueOrSteer{}
  SendNowOrQueue{}

type Race is Type:
  SteerFinished{}
  SteerStopping{}
  SteerBusy{}
  SendNowWhileRunning{}

type Request is Type:
  MsgSend{}
  MsgSendNow{}
  MsgStage{}
  MsgQueuePreservePause{}
  SteerReq{}

type Outcome is Type:
  StartedNewOnly{queue_paused: Bool}
  StagedPaused{}
  QueuedPreservePause{queue_paused: Bool}

def allowed(run: RunState, kind: ThreadKind, queue: QueueState) -> ActionSet:
  match run:
    case Running{}: QueueOrSteer{}
    case Stopping{}: QueueOnly{}
    case Idle{}:
      match kind:
        case PausedBot{}: QueueOnly{}
        case Normal{}:
          match queue:
            case EmptyUnpaused{}: SendOnly{}
            case PausedEmpty{}: SendNowOrQueue{}
            case PausedNonEmpty{}: SendNowOrQueue{}
            case DrainingNonEmpty{}: QueueOnly{}
        case ActiveBot{}:
          match queue:
            case EmptyUnpaused{}: SendOnly{}
            case PausedEmpty{}: SendNowOrQueue{}
            case PausedNonEmpty{}: SendNowOrQueue{}
            case DrainingNonEmpty{}: QueueOnly{}

def fallback(race: Race) -> Request:
  match race:
    case SteerFinished{}: MsgQueuePreservePause{}
    case SteerStopping{}: MsgQueuePreservePause{}
    case SteerBusy{}: MsgQueuePreservePause{}
    case SendNowWhileRunning{}: MsgStage{}

def apply_request(req: Request, queue_paused: Bool) -> Outcome:
  match req:
    case MsgSend{}: StartedNewOnly{False{}}
    case MsgSendNow{}: StartedNewOnly{True{}}
    case MsgStage{}: StagedPaused{}
    case MsgQueuePreservePause{}: QueuedPreservePause{queue_paused}
    case SteerReq{}: QueuedPreservePause{queue_paused}

law running_allows_queue_or_steer:
  for kind: ThreadKind
  for queue: QueueState
  {allowed(Running{}, kind, queue) == QueueOrSteer{} : ActionSet}

law stopping_allows_queue_only:
  for kind: ThreadKind
  for queue: QueueState
  {allowed(Stopping{}, kind, queue) == QueueOnly{} : ActionSet}

law idle_paused_empty_allows_send_now_or_queue:
  {allowed(Idle{}, Normal{}, PausedEmpty{}) == SendNowOrQueue{} : ActionSet}

law idle_paused_nonempty_allows_send_now_or_queue:
  {allowed(Idle{}, ActiveBot{}, PausedNonEmpty{}) == SendNowOrQueue{} : ActionSet}

law idle_empty_allows_send_only:
  {allowed(Idle{}, ActiveBot{}, EmptyUnpaused{}) == SendOnly{} : ActionSet}

law active_bot_matches_normal_thread:
  for run: RunState
  for queue: QueueState
  {allowed(run, ActiveBot{}, queue) == allowed(run, Normal{}, queue) : ActionSet}

law paused_bot_idle_allows_queue_only:
  for queue: QueueState
  {allowed(Idle{}, PausedBot{}, queue) == QueueOnly{} : ActionSet}

law steer_fallback_preserves_queue_pause:
  for paused: Bool
  {apply_request(fallback(SteerFinished{}), paused) == QueuedPreservePause{paused} : Outcome}

law send_now_race_stages_without_unpausing:
  for paused: Bool
  {apply_request(fallback(SendNowWhileRunning{}), paused) == StagedPaused{} : Outcome}

law send_now_keeps_queue_paused:
  for paused: Bool
  {apply_request(MsgSendNow{}, paused) == StartedNewOnly{True{}} : Outcome}
