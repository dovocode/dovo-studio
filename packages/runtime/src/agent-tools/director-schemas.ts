import { Schema } from 'effect'
import { maxValue, minValue } from '@dovo/protocol/agent-tools'

const text = (max: number) => maxValue(minValue(Schema.String, 1), max)
const id = text(200)
const optionalId = Schema.optional(id)
const worker = Schema.Struct({
  key: text(100),
  name: text(100),
  prompt: text(20000),
  agentId: optionalId,
  provider: optionalId,
  runtimeId: optionalId,
  repositoryId: optionalId,
  permission: optionalId,
  model: optionalId,
  reasoning: optionalId,
})

export const directorTools = {
  director_status_update: {
    description:
      'Show a single plain-text progress line (up to 60 characters). Pass null to clear it.',
    schema: Schema.Struct({ status: Schema.NullOr(text(60)) }),
  },
  director_notify_user: {
    description:
      'Send a deliberate user-facing update and push notification. Reuse the key on retries.',
    schema: Schema.Struct({ key: id, text: text(8000), kind: Schema.optional(text(60)) }),
  },
  director_crew_status: {
    description:
      'Read spawned Crew, managed and watched threads, human decisions, goal and Brief work items.',
    schema: Schema.Struct({}),
  },
  director_steer_thread: {
    description: 'Prompt a managed thread only while this Director owns an active, unpaused claim.',
    schema: Schema.Struct({ threadId: id, runtimeId: optionalId, message: text(20000) }),
  },
  director_notes: {
    description:
      'Read or replace private Director notes (64 KiB). Supply the last revision when replacing.',
    schema: Schema.Struct({
      action: Schema.Literals(['read', 'replace']),
      expectedRevision: Schema.optional(Schema.Int),
      markdown: Schema.optional(Schema.String),
    }),
  },
  director_goal: {
    description: 'Read or update the Director goal. Set goal to null to clear it.',
    schema: Schema.Struct({
      action: Schema.Literals(['read', 'update']),
      goal: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            kind: Schema.Literals(['metric', 'outcome']),
            title: text(240),
            status: Schema.Literals(['active', 'paused', 'achieved']),
            baseline: Schema.optional(Schema.Finite),
            current: Schema.optional(Schema.Finite),
            target: Schema.optional(Schema.Finite),
            targetOperator: Schema.optional(Schema.Literals(['gte', 'lte'])),
            unit: Schema.optional(maxValue(Schema.String, 32)),
            guardrail: Schema.optional(maxValue(Schema.String, 400)),
            acceptanceCriteria: Schema.optional(maxValue(Schema.String, 1500)),
          }),
        ),
      ),
    }),
  },
  director_dispatch_wave: {
    description:
      'Spawn 1 to 6 parallel delegated Crew in isolated worktrees. Reuse worker keys on retry. Reference work items from the bound Brief.',
    schema: Schema.Struct({
      workers: maxValue(minValue(Schema.Array(worker), 1), 6),
      briefWorkItemIds: Schema.optional(maxValue(Schema.Array(id), 50)),
    }),
  },
}

export const directorCoreTools = ['brief', 'mission_program', ...Object.keys(directorTools)]
