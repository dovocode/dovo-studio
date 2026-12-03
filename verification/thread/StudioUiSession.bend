import Base

type Job is Type:
  NoJob{}
  Queued{}
  Delivered{}

type Outcome is Type:
  NotSent{}
  Waiting{}
  Resolved{}
  Rejected{}
  Unavailable{}

type State is Type:
  Session{authorized: Bool, listed: Bool, job: Job, outcome: Outcome}

def settle_job(job: Job, outcome: Outcome) -> Outcome:
  match job:
    case NoJob{}: outcome
    case Queued{}: Rejected{}
    case Delivered{}: Rejected{}

def list(state: State) -> State:
  match state:
    case Session{authorized, listed, job, outcome}:
      match authorized:
        case True{}: Session{True{}, listed, job, outcome}
        case False{}: Session{False{}, False{}, NoJob{}, settle_job(job, outcome)}

def queue_command(state: State) -> State:
  match state:
    case Session{authorized, listed, job, outcome}:
      match listed:
        case False{}: Session{authorized, False{}, job, Unavailable{}}
        case True{}:
          match job:
            case NoJob{}: Session{authorized, True{}, Queued{}, Waiting{}}
            case Queued{}: Session{authorized, True{}, Queued{}, outcome}
            case Delivered{}: Session{authorized, True{}, Delivered{}, outcome}

def command(state: State) -> State:
  queue_command(list(state))

def deliver(state: State) -> State:
  match state:
    case Session{authorized, listed, job, outcome}:
      match job:
        case Queued{}: Session{authorized, listed, Delivered{}, outcome}
        case NoJob{}: Session{authorized, listed, NoJob{}, outcome}
        case Delivered{}: Session{authorized, listed, Delivered{}, outcome}

def finish_poll(state: State) -> State:
  match state:
    case Session{authorized, listed, job, outcome}:
      match authorized:
        case True{}: Session{True{}, listed, job, outcome}
        case False{}: Session{False{}, listed, NoJob{}, settle_job(job, outcome)}

law delivered_job_is_not_dispatched_again:
  {deliver(Session{True{}, True{}, Delivered{}, Waiting{}}) == Session{True{}, True{}, Delivered{}, Waiting{}} : State}

law queued_job_is_dispatched_once:
  {deliver(Session{True{}, True{}, Queued{}, Waiting{}}) == Session{True{}, True{}, Delivered{}, Waiting{}} : State}

law revoked_session_is_not_listed:
  for job: Job
  {list(Session{False{}, True{}, job, NotSent{}}) == Session{False{}, False{}, NoJob{}, settle_job(job, NotSent{})} : State}

law revoked_session_refuses_command:
  {command(Session{False{}, True{}, NoJob{}, NotSent{}}) == Session{False{}, False{}, NoJob{}, Unavailable{}} : State}

law failed_poll_rejects_delivered_command:
  {finish_poll(Session{False{}, True{}, Delivered{}, Waiting{}}) == Session{False{}, True{}, NoJob{}, Rejected{}} : State}
