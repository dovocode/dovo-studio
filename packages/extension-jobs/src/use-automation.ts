import { useApplicationState } from '@dovo/studio-core/state'
import { createTask, type Automation } from '@dovo/studio-core'
import { randomUUID } from '@dovo/protocol'
import { duplicateAutomation } from './automation-helpers'
import { validateGraph } from './graph'
import { useSelectedWorkspace } from './workspace-selector'

export function useAutomation(automationId: string) {
  const { workspace, setWorkspace } = useSelectedWorkspace((store) => ({
    workspace: store.workspace,
    setWorkspace: store.setWorkspace,
  }))
  const [selectedNode, selectNode] = useApplicationState<string | null>(null)
  const [messages, setMessages] = useApplicationState<string[]>([])
  const flow = workspace.automations.find((item) => item.id === automationId)
  function update(transform: (current: Automation) => Automation) {
    if (!flow) return
    setMessages([])
    setWorkspace((current) => ({
      ...current,
      automations: current.automations.map((item) =>
        item.id === flow.id ? transform(item) : item,
      ),
    }))
  }
  function duplicate(): Automation | undefined {
    if (!flow) return undefined
    const copy = duplicateAutomation(flow, randomUUID())
    setWorkspace((current) => ({
      ...current,
      automations: [copy, ...current.automations],
    }))
    setMessages([`Created duplicate "${copy.name}" (paused by default).`])
    return copy
  }
  function drafts() {
    if (!flow) return
    const errors = validateGraph(flow, workspace)
    if (errors.length) {
      setMessages(errors)
      return
    }
    const tasks = flow.nodes
      .filter((node) => node.data.kind === 'task')
      .map((node) =>
        createTask({
          title: node.data.label,
          objective: node.data.objective,
          agentId: node.data.agentId,
          harness: node.data.harness,
          agentOverrides: node.data.agentOverrides,
          repositoryId: node.data.repositoryId,
          origin: flow.id,
          execution: node.data.execution,
          linkedCheckouts: node.data.linkedCheckouts,
        }),
      )
    setWorkspace((current) => ({
      ...current,
      tasks: [...tasks, ...current.tasks],
    }))
    setMessages([
      `Created ${tasks.length} thread draft${tasks.length === 1 ? '' : 's'}. No work has executed; graph order and review gates apply when a runtime is connected.`,
    ])
  }
  return {
    workspace,
    flow,
    selectedNode,
    selectNode,
    messages,
    setMessages,
    update,
    duplicate,
    drafts,
  }
}
