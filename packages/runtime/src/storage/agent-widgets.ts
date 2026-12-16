import type Database from 'better-sqlite3'
import {
  agentWidgetSchema,
  applyAgentWidgetMutation,
  authorizeAgentWidgetInteraction,
  decode,
  upsertAgentWidgetRequestSchema,
  type AgentWidget,
  type AgentWidgetInteraction,
  type UpsertAgentWidgetRequest,
  type WidgetAuthorizationOutcome,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

/** SQLite-backed store for agent-made interactive Home Screen widgets. */
export class AgentWidgetStore {
  private _revision = 0
  private cache?: AgentWidget[]
  private readonly listStmt: Database.Statement<[], { payload: string }>
  private readonly getStmt: Database.Statement<[string], { payload: string }>
  private readonly upsertStmt: Database.Statement<[string, string, string]>
  private readonly deleteStmt: Database.Statement<[string]>

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS agent_widgets (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    this.listStmt = db.prepare('SELECT payload FROM agent_widgets ORDER BY updated_at DESC')
    this.getStmt = db.prepare('SELECT payload FROM agent_widgets WHERE id = ?')
    this.upsertStmt = db.prepare(
      'INSERT INTO agent_widgets (id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    )
    this.deleteStmt = db.prepare('DELETE FROM agent_widgets WHERE id = ?')
  }

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.cache = undefined
    this._revision++
  }

  list(): AgentWidget[] {
    if (!this.cache) {
      this.cache = this.listStmt
        .all()
        .map((row) => decode(agentWidgetSchema, JSON.parse(row.payload)))
    }
    return this.cache
  }

  get(id: string): AgentWidget | undefined {
    const row = this.getStmt.get(id)
    return row ? decode(agentWidgetSchema, JSON.parse(row.payload)) : undefined
  }

  upsert(input: UpsertAgentWidgetRequest, runtimeId?: string): AgentWidget {
    const parsed = decode(upsertAgentWidgetRequestSchema, input)
    const now = new Date().toISOString()
    const widget = decode(agentWidgetSchema, {
      ...parsed,
      ...(runtimeId ? { runtimeId } : {}),
      updatedAt: now,
    })
    this.upsertStmt.run(widget.id, JSON.stringify(widget), now)
    this.invalidate()
    return widget
  }

  remove(id: string): boolean {
    const res = this.deleteStmt.run(id)
    if (res.changes > 0) this.invalidate()
    return res.changes > 0
  }

  /**
   * Authorize and apply a widget interaction. Checklist toggles and counter steps persist
   * immediately; button effects (`open-url`, `send-prompt`, `run-automation`) return the
   * verified action payload for the caller to execute.
   */
  interact(input: {
    interaction: AgentWidgetInteraction
    authenticated: boolean
    threadExists: (taskId: string) => boolean
    automationExists: (flowId: string) => boolean
  }): {
    outcome: WidgetAuthorizationOutcome
    widget: AgentWidget
  } {
    const widget = this.get(input.interaction.widgetId)
    if (!widget) throw new HttpError(404, 'Widget not found.')
    const element = widget.elements.find((el) => el.id === input.interaction.elementId)
    const buttonTaskId =
      element?.kind === 'button' && element.action.kind === 'send-prompt'
        ? element.action.taskId
        : undefined
    const buttonFlowId =
      element?.kind === 'button' && element.action.kind === 'run-automation'
        ? element.action.flowId
        : undefined

    const outcome = authorizeAgentWidgetInteraction({
      widget,
      interaction: input.interaction,
      authenticated: input.authenticated,
      threadExists: buttonTaskId ? input.threadExists(buttonTaskId) : false,
      automationExists: buttonFlowId ? input.automationExists(buttonFlowId) : false,
    })

    if (!outcome.allowed) {
      return { outcome, widget }
    }
    if (
      outcome.effect === 'mutate-widget' &&
      (input.interaction.kind === 'toggle-checklist' || input.interaction.kind === 'step-counter')
    ) {
      const now = new Date().toISOString()
      const next = applyAgentWidgetMutation(widget, input.interaction, now)
      this.upsertStmt.run(next.id, JSON.stringify(next), now)
      this.invalidate()
      return { outcome, widget: next }
    }
    return { outcome, widget }
  }
}
