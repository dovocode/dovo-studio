import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect } from 'react'
import { Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import { branchesSchema, defaultWorktreeBase } from '@dovo/protocol'
import { useApplicationState } from '../../runtime/state/application-state'
import { useRuntime } from '../../runtime/connection/provider'
import { connectionStatusText } from '../../runtime/connection/runtime-support'
import { Choice } from '../../ui/controls/choice'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function WorktreeBasePicker({
  repositoryId,
  value,
  fromOrigin = false,
  onChange,
}: {
  repositoryId: string
  value?: string
  fromOrigin?: boolean
  onChange: (value: string) => void
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const runtime = useRuntime()
  const { callEffect, connected } = runtime
  const [data, setData] = useApplicationState<Schema.Schema.Type<typeof branchesSchema> | null>(
    null,
  )
  const [error, setError] = useApplicationState('')
  useEffect(() => {
    let active = true
    setData(null)
    setError('')
    if (!connected) return
    void runClientEffect(callEffect('/api/scm/branches', { repositoryId }, branchesSchema)).then(
      (result) => {
        if (active) setData(result)
      },
      (error: unknown) => {
        if (active) setError(String(error))
      },
    )
    return () => {
      active = false
    }
  }, [repositoryId, callEffect, connected])
  return (
    <>
      <Choice
        label={uiText('Create worktree from branch')}
        disabled={!data}
        value={
          data?.branches.find((branch) => branch.ref === value || branch.name === value)?.ref ??
          value ??
          (data &&
            defaultWorktreeBase(data.branches, data.current, fromOrigin, data.originDefault)) ??
          ''
        }
        items={data?.branches.map((branch) => ({ id: branch.ref, name: branch.name })) ?? []}
        onChange={onChange}
      />
      {!data && !error && (
        <Text style={styles.muted}>
          {connected ? uiText('Loading branches…') : connectionStatusText(runtime, uiText)}
        </Text>
      )}
      {data && !data.branches.length && (
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'No commits yet. An empty starting commit will be created only on the new task branch.'
            }
          </InterfaceText>
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </>
  )
}
