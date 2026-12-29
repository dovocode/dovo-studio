type Viewer = { device: string; changed: (owned: boolean, busy: boolean) => void }
type Tab = {
  taskId?: string
  lastFrame?: string
  owner?: Viewer
  viewers: Set<Viewer>
  popupOwner?: string
}
export class ViewerControl {
  private tabs = new Map<string, Tab>()
  popup(parent: string, id: string) {
    const owner = this.tabs.get(parent)?.owner
    if (owner) this.tabs.set(id, { viewers: new Set(), popupOwner: owner.device })
    return () => this.tabs.delete(id)
  }
  status(taskId: string) {
    const tab = [...this.tabs.values()]
      .filter((item) => item.taskId === taskId)
      .sort((a, b) => (b.lastFrame ?? '').localeCompare(a.lastFrame ?? ''))[0]
    return {
      controller: tab?.owner ? 'Person controlling' : 'No active controller',
      lastFrame: tab?.lastFrame,
    }
  }
  join(id: string, device: string, changed: Viewer['changed'], taskId?: string) {
    const viewer = { device, changed }
    const tab: Tab = this.tabs.get(id) ?? { viewers: new Set() }
    this.tabs.set(id, tab)
    tab.viewers.add(viewer)
    tab.taskId = taskId
    const blocked = () => !!tab.popupOwner && tab.popupOwner !== device
    changed(false, !!tab.owner || blocked())
    const notify = () => {
      for (const other of tab.viewers)
        other.changed(
          tab.owner === other,
          !!tab.owner || (!!tab.popupOwner && tab.popupOwner !== other.device),
        )
    }
    const release = () => {
      if (tab.owner === viewer) {
        tab.owner = undefined
        notify()
      }
    }
    return {
      frame: () => {
        tab.lastFrame = new Date().toISOString()
      },
      take: () => {
        if (tab.viewers.has(viewer) && !tab.owner && !blocked()) tab.owner = viewer
        notify()
      },
      release,
      owns: () => this.tabs.get(id) === tab && tab.owner === viewer,
      legacyAllowed: () => !blocked() && !tab.owner,
      leave: () => {
        tab.viewers.delete(viewer)
        release()
        if (!tab.viewers.size && !tab.popupOwner && this.tabs.get(id) === tab) this.tabs.delete(id)
      },
    }
  }
}
const registry = new WeakMap<object, ViewerControl>()
export function viewerControl(runtime: object) {
  let control = registry.get(runtime)
  if (!control) {
    control = new ViewerControl()
    registry.set(runtime, control)
  }
  return control
}
