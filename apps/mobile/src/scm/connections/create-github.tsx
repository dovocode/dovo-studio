import { useEffect, useRef } from 'react'
import { View } from 'react-native'
import { Effect } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  githubOwnersSchema,
  projectFolderSlug,
  repositoryGitStatusSchema,
  responses,
  type GithubOwners,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { useApplicationState } from '../../runtime/state/application-state'
import { mobileWorkflow, nativeEffect } from '../../runtime/state/native-effect'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Switch } from '../../ui/controls/switch'
import { useAction } from '../../ui/controls/use-action'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

export function CreateGithub({
  path,
  defaultName,
  disabled = false,
  onCreated,
}: {
  path: string
  defaultName?: string
  disabled?: boolean
  onCreated?: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { connected, snapshot, callEffect, readEffect } = useRuntime()
  const { busy, error, act } = useAction()
  const [available, setAvailable] = useApplicationState(false)
  const [open, setOpen] = useApplicationState(false)
  const [owner, setOwner] = useApplicationState('')
  const [owners, setOwners] = useApplicationState<GithubOwners | null>(null)
  const [ownersError, setOwnersError] = useApplicationState('')
  const [name, setName] = useApplicationState('')
  const [description, setDescription] = useApplicationState('')
  const [visibility, setVisibility] = useApplicationState<'private' | 'public'>('private')
  const [push, setPush] = useApplicationState(false)
  const [status, setStatus] = useApplicationState('')
  const pending = useRef(false)
  const enhanced = snapshot?.projectCreationSupported === true

  useEffect(() => {
    let alive = true
    setAvailable(false)
    setStatus('')
    if (!connected || !path.trim()) return
    const timer = setTimeout(() => {
      void runClientEffect(
        readEffect('/api/scm/repositories/git-status', { path }, repositoryGitStatusSchema).pipe(
          Effect.flatMap((result) =>
            nativeEffect(() => {
              if (alive) setAvailable(!result.remotes.length)
            }),
          ),
          Effect.catch((cause: unknown) =>
            nativeEffect(() => {
              if (alive) setStatus(cause instanceof Error ? cause.message : String(cause))
            }),
          ),
        ),
      )
    }, 300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [connected, path, readEffect])

  useEffect(() => {
    if (!open || !connected || !enhanced) return
    let alive = true
    setOwnersError('')
    void runClientEffect(
      readEffect('/api/scm/repositories/github/owners', {}, githubOwnersSchema).pipe(
        Effect.flatMap((result) =>
          nativeEffect(() => {
            if (!alive) return
            setOwners(result)
            setOwner((current) => current || result.login)
          }),
        ),
        Effect.catch((cause: unknown) =>
          nativeEffect(() => {
            if (alive) setOwnersError(cause instanceof Error ? cause.message : String(cause))
          }),
        ),
      ),
    )
    return () => {
      alive = false
    }
  }, [open, connected, enhanced, readEffect])

  const trimmedName = name.trim()
  const fullTarget =
    enhanced && owner && trimmedName && !trimmedName.includes('/')
      ? `${owner}/${trimmedName}`
      : trimmedName

  return (
    <>
      {available && (
        <Action
          secondary
          label={uiText('Create on GitHub…')}
          disabled={disabled || !connected || busy}
          onPress={() => {
            const raw =
              defaultName?.trim() ||
              path
                .replace(/[\\/]+$/, '')
                .split(/[\\/]/)
                .at(-1) ||
              ''
            setName(raw ? projectFolderSlug(raw) : '')
            setDescription('')
            setPush(false)
            setStatus('')
            setOpen(true)
          }}
        />
      )}
      {open && (
        <Sheet
          title={uiText('Create GitHub repository')}
          busy={busy}
          onClose={() => {
            if (!pending.current) setOpen(false)
          }}
        >
          <Text style={styles.muted}>
            {uiText(
              'Uses the GitHub account signed in on the runtime computer. Initializes Git if needed and adds origin.',
            )}
          </Text>
          <Text style={styles.muted} numberOfLines={2}>
            {path}
          </Text>
          {enhanced && owners && (
            <Choice
              label={uiText('GitHub owner')}
              value={owner || owners.login}
              disabled={busy}
              onChange={setOwner}
              items={[
                { id: owners.login, name: `${owners.login} (${uiText('personal')})` },
                ...owners.organizations.map((org) => ({ id: org, name: org })),
              ]}
            />
          )}
          {enhanced && !!ownersError && <Text style={styles.muted}>{ownersError}</Text>}
          <Field
            label={
              enhanced && owners
                ? uiText('Repository name')
                : uiText('Repository name or owner/name')
            }
            value={name}
            onChangeText={setName}
            editable={!busy}
            autoCorrect={false}
          />
          {enhanced && (
            <Field
              label={uiText('Description (optional)')}
              value={description}
              onChangeText={setDescription}
              editable={!busy}
              placeholder={uiText('Short repository description')}
            />
          )}
          <Choice
            label={uiText('Visibility')}
            value={visibility}
            disabled={busy}
            onChange={(value) => setVisibility(value === 'public' ? 'public' : 'private')}
            items={[
              { id: 'private', name: uiText('Private') },
              { id: 'public', name: uiText('Public — visible to everyone') },
            ]}
          />
          {enhanced && (
            <View
              style={[
                styles.row,
                { alignItems: 'center', justifyContent: 'space-between', gap: 12 },
              ]}
            >
              <Text style={[styles.muted, { flex: 1 }]}>
                {uiText('Push existing commits to origin right away')}
              </Text>
              <Switch
                accessibilityLabel={uiText('Push existing commits to origin right away')}
                value={push}
                disabled={busy}
                onValueChange={setPush}
              />
            </View>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <Action
            label={
              busy
                ? uiText('Creating…')
                : visibility === 'public'
                  ? uiText('Create public repository')
                  : uiText('Create private repository')
            }
            disabled={busy || !connected || !fullTarget}
            onPress={() =>
              act(() =>
                mobileWorkflow(function* () {
                  pending.current = true
                  try {
                    const payload = enhanced
                      ? {
                          path,
                          name: fullTarget,
                          visibility,
                          ...(description.trim() ? { description: description.trim() } : {}),
                          ...(push ? { push: true } : {}),
                        }
                      : { path, name: trimmedName, visibility }
                    yield* callEffect(
                      '/api/scm/repositories/github/create',
                      payload,
                      responses.inspected,
                    )
                    setAvailable(false)
                    setOpen(false)
                    setStatus(
                      push
                        ? uiText('GitHub repository created and pushed.')
                        : uiText('GitHub repository created. Stage, commit and push when ready.'),
                    )
                    onCreated?.()
                  } finally {
                    pending.current = false
                  }
                }),
              )
            }
          />
        </Sheet>
      )}
      {!open && !!status && <Text style={styles.muted}>{status}</Text>}
    </>
  )
}
