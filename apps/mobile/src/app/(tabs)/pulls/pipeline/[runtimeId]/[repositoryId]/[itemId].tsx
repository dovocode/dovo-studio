import { WorkbenchDetailRoute } from '../../../../../../shell/workbench'
import { WorkItemRoute } from '../../../../../../scm/work/work-item-route'

export default function WorkRoute() {
  return (
    <WorkbenchDetailRoute tab="pulls" bottomInset="scroll">
      <WorkItemRoute mode="pipelines" />
    </WorkbenchDetailRoute>
  )
}
