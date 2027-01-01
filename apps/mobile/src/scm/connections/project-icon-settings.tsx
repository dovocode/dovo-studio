import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { Image, Pressable, View } from 'react-native'
import { Schema } from 'effect'
import {
  projectIcon,
  projectIconColor,
  projectIconInitials,
  projectIconChoices,
  sharedProjectKey,
  scopedSettingsResultSchema,
  type Repository,
} from '@dovo/protocol'
import { useEffect, useState } from 'react'
import { Field } from '../../ui/controls/field'
import { useRuntime } from '../../runtime/connection/provider'
import { useAction } from '../../ui/controls/use-action'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { Sheet } from '../../ui/layout/sheet'

export function ProjectIconSettings({ repository }: { repository: Repository }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const { call, refresh, connected } = useRuntime()
  const { busy, error, act } = useAction()
  const [picker, setPicker] = useState(false)
  const [name, setName] = useState(repository.name)
  useEffect(() => setName(repository.name), [repository.id, repository.name])
  const saveName = (reset = false) =>
    act(async () => {
      const scope = { scope: 'project', repositoryId: repository.id }
      const current = await call('/api/agents/settings/read', scope, scopedSettingsResultSchema)
      await call(
        '/api/agents/settings/save',
        {
          ...scope,
          projectKey: sharedProjectKey(repository),
          before: current.value,
          after: { ...current.value, projectName: reset ? null : name.trim() },
        },
        scopedSettingsResultSchema,
      )
      await refresh()
    })
  const save = (data?: string) =>
    act(async () => {
      await call(
        '/api/scm/repositories/icon',
        { repositoryId: repository.id, expectedGitIdentity: repository.gitIdentity, data },
        Schema.Struct({ ok: Schema.Literal(true) }),
      )
      await refresh()
      setPicker(false)
    })
  const choose = () =>
    act(async () => {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'image/*',
        copyToCacheDirectory: true,
      })
      if (result.canceled) return
      const file = new File(result.assets[0].uri)
      if (file.size > 2 * 1024 * 1024) throw new Error('Choose an image smaller than 2 MB.')
      await call(
        '/api/scm/repositories/icon',
        {
          repositoryId: repository.id,
          expectedGitIdentity: repository.gitIdentity,
          data: await file.base64(),
        },
        Schema.Struct({ ok: Schema.Literal(true) }),
      )
      await refresh()
    })
  const icon = projectIcon(repository)
  return (
    <View style={{ gap: 8 }}>
      {sharedProjectKey(repository) && (
        <View style={{ gap: 8 }}>
          <Field
            label={uiText('Shared project name')}
            value={name}
            maxLength={200}
            onChangeText={setName}
            editable={connected && !busy}
          />
          <Text style={styles.muted}>
            <InterfaceText values={{ value0: repository.localName ?? repository.name }}>
              {'Shared across paired computers with the same Git remote. Local checkout: {value0}.'}
            </InterfaceText>
          </Text>
          <View style={styles.row}>
            <Action
              label={uiText('Save name')}
              disabled={!connected || busy || !name.trim()}
              onPress={() => saveName()}
            />
            {repository.sharedName && (
              <Action
                secondary
                label={uiText('Use local name')}
                disabled={!connected || busy}
                onPress={() => saveName(true)}
              />
            )}
          </View>
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {icon ? (
          <Image
            accessible
            accessibilityLabel={repository.name}
            source={{ uri: icon }}
            style={{ width: 32, height: 32, borderRadius: 7 }}
          />
        ) : (
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 7,
              backgroundColor: projectIconColor(repository),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: colors.onSaturated, fontSize: 13, fontWeight: '700' }}>
              {projectIconInitials(repository)}
            </Text>
          </View>
        )}
        <Text style={[styles.text, { flex: 1 }]}>
          <InterfaceText>{'Project icon'}</InterfaceText>
        </Text>
      </View>
      <Text style={styles.muted}>
        {sharedProjectKey(repository)
          ? uiText('Icons sync across paired computers with the same Git remote.')
          : uiText('This project’s icon stays on this computer.')}
      </Text>
      <View style={styles.row}>
        <Action
          secondary
          label={uiText('Choose image')}
          disabled={!connected || busy}
          onPress={choose}
        />
        {!repository.iconOverride && repository.discoveredIcon && sharedProjectKey(repository) && (
          <Action
            secondary
            label={uiText('Share detected icon')}
            disabled={!connected || busy}
            onPress={() => save(repository.discoveredIcon?.split(',')[1])}
          />
        )}
        <Action
          secondary
          label={uiText('Icon or emoji')}
          disabled={!connected || busy}
          onPress={() => setPicker(true)}
        />
        {repository.iconOverride && (
          <Action
            secondary
            label={uiText('Reset to detected')}
            disabled={!connected || busy}
            onPress={() => save()}
          />
        )}
      </View>
      {picker && (
        <Sheet title={uiText('Choose project icon')} busy={busy} onClose={() => setPicker(false)}>
          {(['icon', 'emoji'] as const).map((kind) => (
            <View key={kind} style={{ gap: 8, marginBottom: 16 }}>
              <Text style={styles.text}>{kind === 'icon' ? uiText('Icons') : uiText('Emoji')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {projectIconChoices
                  .filter((choice) => choice.kind === kind)
                  .map((choice) => (
                    <Pressable
                      key={choice.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${kind === 'icon' ? uiText('Icon') : uiText('Emoji')}: ${choice.label}`}
                      disabled={!connected || busy}
                      onPress={() => save(choice.data.split(',')[1])}
                      style={{
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Image
                        accessible={false}
                        source={{ uri: choice.data }}
                        style={{ width: 32, height: 32 }}
                      />
                    </Pressable>
                  ))}
              </View>
            </View>
          ))}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </Sheet>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
