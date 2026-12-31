import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { nativeEffect } from '../../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../../runtime/state/application-state'
import { useEffect } from 'react'
import { View } from 'react-native'
import { AppFlatList as FlatList } from '../../ui/layout/scroll'
import { Text } from '../../ui/content/text'
import {
  githubRepositoryPageSchema,
  type GithubRepositoryChoice,
  type GithubRepositoryPage,
} from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { SettingsField as Field } from '../../screens/settings-controls'
import { useTheme } from '../../ui/theme'
export function GithubRepositoryPicker({
  onSelect,
  onClose,
}: {
  onSelect: (repository: GithubRepositoryChoice) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { call, connected, callEffect } = useRuntime()
  const [load, setLoad] = useApplicationState({
    page: 1,
  })
  const [data, setData] = useApplicationState<GithubRepositoryPage | null>(null)
  const [filter, setFilter] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(true)
  const [error, setError] = useApplicationState('')
  useEffect(() => {
    let active = true
    setBusy(true)
    setError('')
    void runClientEffect(
      callEffect('/api/scm/repositories/github/read', load, githubRepositoryPageSchema)
        .pipe(
          Effect.flatMap((result) =>
            nativeEffect(() => {
              if (active)
                setData((previous) => ({
                  ...result,
                  repositories:
                    load.page === 1
                      ? result.repositories
                      : [
                          ...new Map(
                            [...(previous?.repositories ?? []), ...result.repositories].map(
                              (repo) => [repo.fullName, repo],
                            ),
                          ).values(),
                        ],
                }))
            }),
          ),
        )
        .pipe(
          Effect.catch((error: unknown) =>
            nativeEffect(() => {
              if (active) setError(error instanceof Error ? error.message : String(error))
            }),
          ),
        )
        .pipe(
          Effect.ensuring(
            nativeEffect(() => {
              if (active) setBusy(false)
            }).pipe(Effect.orDie),
          ),
        ),
    )
    return () => {
      active = false
    }
  }, [load, call])
  const repositories =
    data?.repositories.filter((repo) =>
      `${repo.fullName} ${repo.description}`.toLowerCase().includes(filter.toLowerCase().trim()),
    ) ?? []
  return (
    <View
      style={{
        flex: 1,
        gap: 12,
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: 16,
      }}
    >
      <Text style={styles.text}>
        <InterfaceText>{'Choose a GitHub repository'}</InterfaceText>
      </Text>
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'Uses the runtime host’s GitHub login, including accessible organization repositories. Selecting fills the form; it does not start cloning.'
          }
        </InterfaceText>
      </Text>
      <Field
        label={uiText('Filter loaded repositories')}
        value={filter}
        onChangeText={setFilter}
        placeholder={uiText('Repository or organization name')}
      />
      {!!error && (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
          <Action
            label={uiText('Retry')}
            secondary
            disabled={busy || !connected}
            onPress={() =>
              setLoad({
                ...load,
              })
            }
          />
        </>
      )}
      <FlatList
        data={repositories}
        keyExtractor={(repo) => repo.fullName}
        style={{
          flex: 1,
        }}
        contentContainerStyle={{
          gap: 8,
        }}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        windowSize={7}
        renderItem={({ item: repo }) => (
          <View
            style={{
              gap: 4,
            }}
          >
            <Action
              label={`${repo.fullName} · ${repo.private ? uiText('Private') : uiText('Public')}`}
              secondary
              disabled={busy || !connected}
              onPress={() => onSelect(repo)}
            />
            {!!repo.description && (
              <Text numberOfLines={2} style={styles.muted}>
                {repo.description}
              </Text>
            )}
          </View>
        )}
        ListEmptyComponent={
          !busy && !error ? (
            <Text style={styles.muted}>
              {data?.repositories.length
                ? uiText('No matches in loaded repositories. Load more or change the filter.')
                : uiText('No accessible repositories found.')}
            </Text>
          ) : undefined
        }
      />
      {busy && (
        <Text style={styles.muted}>
          <InterfaceText>{'Loading GitHub repositories…'}</InterfaceText>
        </Text>
      )}
      {data && (
        <Text style={styles.muted}>
          <InterfaceText
            values={{
              value0: data.repositories.length,
              value1:
                data.nextPage !== null ? uiText(' · More available') : uiText(' · All loaded'),
            }}
          >
            {'{value0} loaded{value1}'}
          </InterfaceText>
        </Text>
      )}
      {data?.nextPage != null && (
        <Action
          label={uiText('Load more')}
          secondary
          disabled={busy || !connected}
          onPress={() => {
            if (data.nextPage !== null)
              setLoad({
                page: data.nextPage,
              })
          }}
        />
      )}
      <Action label={uiText('Back')} secondary onPress={onClose} />
    </View>
  )
}
