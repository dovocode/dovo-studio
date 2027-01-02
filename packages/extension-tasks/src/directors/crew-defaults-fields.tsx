import { useId } from 'react'
import type { Agent, DirectorCrewDefaults } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

const SAME = '__same__'

/** The Director can still choose another agent or model for one thread. */
export function CrewDefaultsFields({
  value,
  agents,
  disabled = false,
  onChange,
}: {
  value: DirectorCrewDefaults
  agents: readonly Pick<Agent, 'id' | 'name'>[]
  disabled?: boolean
  onChange: (value: DirectorCrewDefaults) => void
}) {
  const uiText = useInterfaceText()
  const modelId = useId()
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div className="space-y-1">
        <p className="font-medium text-foreground">{uiText('Crew agent')}</p>
        <Select
          value={value.agentId ?? SAME}
          disabled={disabled}
          onValueChange={(agentId) =>
            onChange({ ...value, agentId: agentId === SAME ? undefined : agentId })
          }
        >
          <SelectTrigger aria-label={uiText('Crew agent')} className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SAME}>{uiText('Same as the Director')}</SelectItem>
            {agents.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <label htmlFor={modelId} className="block font-medium text-foreground">
          {uiText('Default crew model (optional)')}
        </label>
        <Input
          id={modelId}
          value={value.model ?? ''}
          disabled={disabled}
          maxLength={200}
          placeholder={uiText('Leave blank to use computer default')}
          onChange={(event) => onChange({ ...value, model: event.target.value || undefined })}
          className="h-8 text-xs"
        />
      </div>
    </div>
  )
}
