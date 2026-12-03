import Base

type Mode is Type:
  Fixed{}
  Inherit{}
  Tune{}
  Maestro{}

type Draft is Type:
  Draft{scope: Bool, customized: Bool, mode: Mode}

def select_explicit(draft: Draft) -> Draft:
  match draft:
    case Draft{scope, customized, mode}: Draft{scope, True{}, Fixed{}}

def toggle_scope(draft: Draft, scope_default: Mode) -> Draft:
  match draft:
    case Draft{scope, customized, mode}:
      match customized:
        case True{}: Draft{True{}, True{}, mode}
        case False{}: Draft{True{}, False{}, scope_default}

def resolve_scope(draft: Draft, scope_default: Mode) -> Draft:
  match draft:
    case Draft{scope, customized, mode}:
      match customized:
        case True{}: Draft{False{}, True{}, mode}
        case False{}: Draft{False{}, False{}, scope_default}

def move_machine_with(customized: Bool, mode: Mode, scope: Bool, target_default: Mode) -> Draft:
  match customized:
    case True{}: Draft{scope, True{}, mode}
    case False{}:
      match mode:
        case Fixed{}:
          match scope:
            case True{}: Draft{True{}, False{}, Inherit{}}
            case False{}: Draft{False{}, False{}, target_default}
        case Inherit{}: Draft{scope, False{}, Inherit{}}
        case Tune{}: Draft{scope, False{}, Tune{}}
        case Maestro{}: Draft{scope, False{}, Maestro{}}

def move_machine(draft: Draft, target_default: Mode) -> Draft:
  match draft:
    case Draft{scope, customized, mode}:
      move_machine_with(customized, mode, scope, target_default)

law explicit_survives_scope_resolve:
  for scope: Bool
  for customized: Bool
  for mode: Mode
  for scope_default: Mode
  selected = select_explicit(Draft{scope, customized, mode})
  {resolve_scope(selected, scope_default) == Draft{False{}, True{}, Fixed{}} : Draft}

law explicit_survives_scope_toggle_and_resolve:
  for scope: Bool
  for customized: Bool
  for mode: Mode
  for scope_default: Mode
  selected = select_explicit(Draft{scope, customized, mode})
  {resolve_scope(toggle_scope(selected, scope_default), scope_default) == Draft{False{}, True{}, Fixed{}} : Draft}

law explicit_survives_machine_move:
  for scope: Bool
  for customized: Bool
  for mode: Mode
  for target_default: Mode
  selected = select_explicit(Draft{scope, customized, mode})
  {move_machine(selected, target_default) == Draft{scope, True{}, Fixed{}} : Draft}

law untouched_scope_uses_scope_default:
  for mode: Mode
  for scope_default: Mode
  {resolve_scope(Draft{True{}, False{}, mode}, scope_default) == Draft{False{}, False{}, scope_default} : Draft}
