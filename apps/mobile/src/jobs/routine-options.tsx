import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { View } from 'react-native'
import {
  routineOptionFields,
  routineOptionLabels,
  parseRoutineOptions,
  type Automation,
} from '@dovo/protocol'
import { SettingsField as Field, SettingsAction as Action } from '../screens/settings-controls'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { useRuntime } from '../runtime/connection/provider'
import { SettingsChoice } from '../screens/settings-controls'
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

  const { styles } = useTheme()
  const [fields, setFields] = useState(() => routineOptionFields(flow))
  const [error, setError] = useState('')
  const { snapshot } = useRuntime()
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.text}>
        <InterfaceText>{'Monitoring and limits'}</InterfaceText>
      </Text>
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'Source checks use HTTP GET. Unchanged automatic runs skip the agent. An optional JSON pointer watches only that value and ignores object key order. Manual tests always run. Quiet hours defer successful Bot reports. Failures and approvals stay visible. Usage limits can overrun when reports arrive late.'
          }
        </InterfaceText>
      </Text>
      {!snapshot?.automationStartupRetrySupported && (
        <Text style={styles.muted}>
          {uiText('Update this runtime to configure provider startup retry.')}
        </Text>
      )}
      {snapshot?.automationConcurrencySupported && (
        <Text style={styles.muted}>
          <InterfaceText>{'Set a concurrent run limit to queue additional runs.'}</InterfaceText>
        </Text>
      )}
      {(Object.keys(routineOptionLabels) as Array<keyof typeof routineOptionLabels>)
        .filter(
          (key) =>
            key !== 'isolateNodeRegression' ||
            (snapshot?.offlineNodeTriageSupported && fields.prepareFailureDraft === 'yes'),
        )
        .filter((key) => key !== 'jsonPointer' || jsonMonitoringSupported)
        .filter((key) => key !== 'prepareFailureDraft' || snapshot?.automationFailureForkSupported)
        .filter((key) => key !== 'matter' || findingGroupsSupported)
        .filter(
          (key) =>
            !['concurrencyLimit', 'concurrencyPool'].includes(key) ||
            snapshot?.automationConcurrencySupported,
        )
        .filter((key) => !['mcpServer', 'mcpUri'].includes(key) || mcpMonitoringSupported)
        .filter(
          (key) =>
            !['precheckCommand', 'precheckInvert', 'sessionReuse'].includes(key) ||
            snapshot?.automationPrecheckSupported,
        )
        .map((key) =>
          key === 'startupRetry' ||
          key === 'prepareFailureDraft' ||
          key === 'isolateNodeRegression' ? (
            <SettingsChoice
              key={key}
              label={uiText(routineOptionLabels[key])}
              value={fields[key]}
              items={[
                { id: 'no', name: uiText('No') },
                {
                  id: 'yes',
                  name:
                    key === 'isolateNodeRegression'
                      ? uiText('Yes, run node --test with no network')
                      : key === 'prepareFailureDraft'
                        ? uiText('Yes, save a draft without starting an agent')
                        : uiText('Yes, before provider acceptance only'),
                },
              ]}
              disabled={
                disabled || (key === 'startupRetry' && !snapshot?.automationStartupRetrySupported)
              }
              onChange={(value) => setFields((f) => ({ ...f, [key]: value }))}
            />
          ) : key === 'sessionReuse' ? (
            <SettingsChoice
              key={key}
              label={uiText('Worker session reuse')}
              value={fields[key]}
              items={[
                { id: 'fresh', name: uiText('Fresh worker every run') },
                { id: 'reuse-until-compact', name: uiText('Reuse worker until compaction') },
              ]}
              disabled={disabled}
              onChange={(value) =>
                setFields((f) => ({
                  ...f,
                  sessionReuse: value === 'reuse-until-compact' ? 'reuse-until-compact' : 'fresh',
                }))
              }
            />
          ) : key === 'precheckInvert' ? (
            <SettingsChoice
              key={key}
              label={uiText('Invert precheck exit code')}
              value={fields[key]}
              items={[
                { id: 'no', name: uiText('No (exit 0 runs model)') },
                { id: 'yes', name: uiText('Yes (non-zero runs model)') },
              ]}
              disabled={disabled}
              onChange={(value) => setFields((f) => ({ ...f, precheckInvert: value }))}
            />
          ) : (
            <Field
              key={key}
              label={routineOptionLabels[key]}
              value={fields[key]}
              editable={!disabled}
              placeholder={key === 'start' || key === 'end' ? uiText('HH:mm') : undefined}
              onChangeText={(value) => setFields((f) => ({ ...f, [key]: value }))}
            />
          ),
        )}
      <Action
        label={uiText('Save monitoring and limits')}
        disabled={disabled}
        onPress={() => {
          try {
            if (fields.jsonPointer && !jsonMonitoringSupported)
              throw Error('Update this runtime to edit JSON monitoring.')
            if ((fields.mcpServer || fields.mcpUri) && !mcpMonitoringSupported)
              throw Error('Update this runtime to edit MCP monitoring.')
            onSave(parseRoutineOptions(fields))
            setError('')
          } catch {
            setError(
              uiText(
                'Check the limits, source URL, and quiet hours. Use positive limits, HH:mm and a valid time zone.',
              ),
            )
          }
        }}
      />
      {!!error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  )
}
