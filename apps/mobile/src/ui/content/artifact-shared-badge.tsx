import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ArtifactReference } from '@dovo/protocol'
import { useEncryptedPublication } from '@dovo/studio-core'
import { useMobileAccount } from '../../runtime/connection/account-provider'
import { Text } from './text'
import { useTheme } from '../theme'

export function ArtifactSharedBadge({
  artifact,
}: {
  artifact: Pick<ArtifactReference, 'id' | 'revision'>
}) {
  const uiText = useInterfaceText()

  const account = useMobileAccount()
  const encrypted = useEncryptedPublication(
    account.client,
    `${artifact.id}:${artifact.revision}`,
    !!account.directory,
  )
  const { colors, styles } = useTheme()
  const versions = account.publications?.filter((item) => item.sourceId === artifact.id) ?? []
  const current = versions.find((item) => item.revision === artifact.revision)
  const latest = versions.reduce((max, item) => Math.max(max, item.revision), 0)
  if (!account.directory) return null
  const label = [
    encrypted.error && uiText('Could not check encrypted sharing status'),
    encrypted.shared && uiText('Encrypted copy · v{version}', { version: artifact.revision }),
    latest > 0 && uiText('Unencrypted copy · v{version}', { version: current?.revision ?? latest }),
  ]
    .filter(Boolean)
    .join(' · ')
  if (!label) return null
  return (
    <Text
      accessibilityLabel={label}
      style={[
        styles.muted,
        {
          alignSelf: 'flex-start',
          borderRadius: 6,
          paddingHorizontal: 8,
          paddingVertical: 4,
          backgroundColor: colors.selection,
          color: latest || encrypted.error ? colors.warning : colors.text,
        },
      ]}
    >
      {label}
    </Text>
  )
}
