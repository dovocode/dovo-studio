import { WorkbenchDetailRoute } from '../../../../../../shell/workbench'
import { WorkItemRoute } from '../../../../../../scm/work/work-item-route'

export default function WorkRoute() {
  return (
    <WorkbenchDetailRoute tab="issues" bottomInset="scroll">
      <WorkItemRoute mode="issues" />
    </WorkbenchDetailRoute>
  )
}
