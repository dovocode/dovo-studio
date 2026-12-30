import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import {
  routineOptionFields,
  routineOptionLabels,
  parseRoutineOptions,
  type Automation,
} from '@dovo/protocol'
import { Button, ChoicePicker, FormField, Input } from '@dovo/studio-ui'
import { useSelectedWorkspace } from './workspace-selector'
export function RoutineOptions({
  flow,
  disabled,
  jsonMonitoringSupported = false,
  mcpMonitoringSupported = false,
  findingGroupsSupported = false,
  onSave,
}: {
  flow: Automation
  disabled: boolean
  jsonMonitoringSupported?: boolean
  mcpMonitoringSupported?: boolean
  findingGroupsSupported?: boolean
  onSave: (options: Pick<Automation, 'policy' | 'monitor'>) => void
}) {
  const uiText = useInterfaceText()

  const [fields, setFields] = useState(() => routineOptionFields(flow))
  const [error, setError] = useState('')
  const {
    automationConcurrencySupported,
    automationStartupRetrySupported,
    offlineNodeTriageSupported,
    automationFailureForkSupported,
    automationPrecheckSupported,
  } = useSelectedWorkspace((store) => ({
    automationConcurrencySupported: !!store.snapshot?.automationConcurrencySupported,
    automationStartupRetrySupported: !!store.snapshot?.automationStartupRetrySupported,
    offlineNodeTriageSupported: !!store.snapshot?.offlineNodeTriageSupported,
    automationFailureForkSupported: !!store.snapshot?.automationFailureForkSupported,
    automationPrecheckSupported: !!store.snapshot?.automationPrecheckSupported,
  }))
  return (
    <details className="studio-disclosure mt-5 border-t border-border-hairline pt-3 text-xs">
      <summary className="px-1">
        <ChevronDown aria-hidden="true" />
        Monitoring and limits
      </summary>
      <div className="space-y-3">
        <p className="text-muted-foreground">
          A source check uses a bounded HTTP GET. Automatic runs skip the agent when content is
          unchanged. An optional JSON pointer watches only that value and ignores object key order.
          Manual tests always run. Quiet hours defer successful Bot reports. Failures and approvals
          stay visible. Usage limits depend on provider reports and can overrun.
        </p>
        {automationConcurrencySupported && (
          <p className="text-muted-foreground">
            Set a concurrent run limit to queue additional runs. Use the same pool name on
            automations that share a resource. Leave both fields blank to use the default scheduling
            behavior.
          </p>
        )}
        {!automationStartupRetrySupported && (
          <p className="text-muted-foreground">
            Update this runtime to configure provider startup retry.
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(routineOptionLabels) as Array<keyof typeof routineOptionLabels>)
            .filter(
              (key) =>
                key !== 'isolateNodeRegression' ||
                (offlineNodeTriageSupported && fields.prepareFailureDraft === 'yes'),
            )
            .filter((key) => key !== 'jsonPointer' || jsonMonitoringSupported)
            .filter((key) => key !== 'prepareFailureDraft' || automationFailureForkSupported)
            .filter((key) => key !== 'matter' || findingGroupsSupported)
            .filter(
              (key) =>
                !['concurrencyLimit', 'concurrencyPool'].includes(key) ||
                automationConcurrencySupported,
            )
            .filter((key) => !['mcpServer', 'mcpUri'].includes(key) || mcpMonitoringSupported)
            .filter(
              (key) =>
                !['precheckCommand', 'precheckInvert', 'sessionReuse'].includes(key) ||
                automationPrecheckSupported,
            )
            .map((key) => (
              <FormField key={key} label={routineOptionLabels[key]}>
                {key === 'startupRetry' ||
                key === 'prepareFailureDraft' ||
                key === 'isolateNodeRegression' ? (
                  <ChoicePicker
                    aria-label={routineOptionLabels[key]}
                    value={fields[key]}
                    disabled={
                      disabled || (key === 'startupRetry' && !automationStartupRetrySupported)
                    }
                    onValueChange={(value) => setFields((f) => ({ ...f, [key]: value }))}
                  >
                    <option value="no">{uiText('No')}</option>
                    <option value="yes">
                      {key === 'isolateNodeRegression'
                        ? 'Yes, run node --test with no network'
                        : key === 'prepareFailureDraft'
                          ? 'Yes, save a draft without starting an agent'
                          : 'Yes, before provider acceptance only'}
                    </option>
                  </ChoicePicker>
                ) : key === 'sessionReuse' ? (
                  <ChoicePicker
                    aria-label={routineOptionLabels[key]}
                    value={fields[key]}
                    disabled={disabled}
                    onValueChange={(value) =>
                      setFields((f) => ({
                        ...f,
                        sessionReuse:
                          value === 'reuse-until-compact' ? 'reuse-until-compact' : 'fresh',
                      }))
                    }
                  >
                    <option value="fresh">Fresh worker every run</option>
                    <option value="reuse-until-compact">Reuse worker until compaction</option>
                  </ChoicePicker>
                ) : key === 'precheckInvert' ? (
                  <ChoicePicker
                    aria-label={routineOptionLabels[key]}
                    value={fields[key]}
                    disabled={disabled}
                    onValueChange={(value) => setFields((f) => ({ ...f, precheckInvert: value }))}
                  >
                    <option value="no">No (exit 0 runs model)</option>
                    <option value="yes">Yes (non-zero runs model)</option>
                  </ChoicePicker>
                ) : (
                  <Input
                    aria-label={routineOptionLabels[key]}
                    value={fields[key]}
                    disabled={disabled}
                    placeholder={
                      key === 'start' || key === 'end'
                        ? 'HH:mm'
                        : key === 'precheckCommand'
                          ? 'git status --porcelain | grep -q .'
                          : undefined
                    }
                    onChange={(e) => setFields((f) => ({ ...f, [key]: e.target.value }))}
                  />
                )}
              </FormField>
            ))}
        </div>
        <Button
          size="sm"
          className="mt-2"
          disabled={disabled}
          onClick={() => {
            try {
              if (fields.jsonPointer && !jsonMonitoringSupported)
                throw Error('Update this runtime to edit JSON monitoring.')
              if ((fields.mcpServer || fields.mcpUri) && !mcpMonitoringSupported)
                throw Error('Update this runtime to edit MCP monitoring.')
              onSave(parseRoutineOptions(fields))
              setError('')
            } catch (cause) {
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'Check the limits, source URL, and quiet hours.',
              )
            }
          }}
        >
          Save monitoring and limits
        </Button>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
    </details>
  )
}
