import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  useWorkspace,
  responses,
  githubOwnersSchema,
  projectFolderSlug,
  type GithubOwners,
} from '@dovo/studio-core'
import { repositoryGitStatusSchema } from '@dovo/protocol'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Input,
  ChoicePicker,
} from '@dovo/studio-ui'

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

  const { request, connected, snapshot } = useWorkspace()
  const [available, setAvailable] = useApplicationState(false)
  const [open, setOpen] = useApplicationState(false)
  const [owner, setOwner] = useApplicationState('')
  const [owners, setOwners] = useApplicationState<GithubOwners | null>(null)
  const [ownersError, setOwnersError] = useApplicationState('')
  const [name, setName] = useApplicationState('')
  const [description, setDescription] = useApplicationState('')
  const [visibility, setVisibility] = useApplicationState<'private' | 'public'>('private')
  const [push, setPush] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false)
  const [status, setStatus] = useApplicationState('')
  const pending = useRef(false)
  const enhanced = snapshot?.projectCreationSupported === true
  useEffect(() => {
    let alive = true
    setAvailable(false)
    setStatus('')
    if (!connected || !path.trim()) return
    const timer = setTimeout(() => {
      void request('/api/scm/repositories/git-status', { path }, repositoryGitStatusSchema)
        .then((result) => {
          if (alive) setAvailable(!result.remotes.length)
        })
        .catch((error) => {
          if (alive) setStatus(String(error))
        })
    }, 300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [request, connected, path])
  useEffect(() => {
    if (!open || !connected || !enhanced) return
    let alive = true
    setOwnersError('')
    void request('/api/scm/repositories/github/owners', {}, githubOwnersSchema)
      .then((result) => {
        if (!alive) return
        setOwners(result)
        setOwner((current) => current || result.login)
      })
      .catch((error) => {
        if (alive) setOwnersError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      alive = false
    }
  }, [open, connected, enhanced, request])
  const trimmedName = name.trim()
  const fullTarget =
    enhanced && owner && trimmedName && !trimmedName.includes('/')
      ? `${owner}/${trimmedName}`
      : trimmedName
  return (
    <>
      {available && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || !connected}
          onClick={() => {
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
        >
          Create on GitHub…
        </Button>
      )}
      {open && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!pending.current) setOpen(value)
          }}
        >
          <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Create GitHub repository</DialogTitle>
            <DialogDescription className="shrink-0">
              Uses the GitHub account signed in on the runtime computer. Initializes Git if needed
              and adds origin.
            </DialogDescription>
            <form
              className="flex min-h-0 flex-1 flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (pending.current) return
                pending.current = true
                setBusy(true)
                setStatus('')
                const payload = enhanced
                  ? {
                      path,
                      name: fullTarget,
                      visibility,
                      ...(description.trim() ? { description: description.trim() } : {}),
                      ...(push ? { push: true } : {}),
                    }
                  : { path, name: trimmedName, visibility }
                void request('/api/scm/repositories/github/create', payload, responses.inspected)
                  .then(() => {
                    setAvailable(false)
                    setOpen(false)
                    setStatus(
                      push
                        ? 'GitHub repository created and pushed.'
                        : 'GitHub repository created. Stage, commit and push when ready.',
                    )
                    onCreated?.()
                  })
                  .catch((error) =>
                    setStatus(
                      `${String(error)} Check GitHub and refresh before retrying; repository creation may have completed.`,
                    ),
                  )
                  .finally(() => {
                    pending.current = false
                    setBusy(false)
                  })
              }}
            >
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
                <p className="break-all text-xs text-muted-foreground">{path}</p>
                {enhanced && owners && (
                  <label className="grid gap-1 text-xs">
                    {uiText('Owner')}
                    <ChoicePicker
                      aria-label="GitHub owner"
                      value={owner || owners.login}
                      disabled={busy}
                      onValueChange={setOwner}
                    >
                      <option value={owners.login}>{owners.login} (personal)</option>
                      {owners.organizations.map((org) => (
                        <option key={org} value={org}>
                          {org}
                        </option>
                      ))}
                    </ChoicePicker>
                  </label>
                )}
                {enhanced && ownersError && (
                  <p role="status" className="text-xs text-muted-foreground">
                    {ownersError}
                  </p>
                )}
                <label className="grid gap-1 text-xs">
                  {enhanced && owners ? 'Repository name' : 'Repository name or owner/name'}
                  <Input
                    required
                    value={name}
                    disabled={busy}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                {enhanced && (
                  <label className="grid gap-1 text-xs">
                    Description (optional)
                    <Input
                      value={description}
                      disabled={busy}
                      maxLength={350}
                      placeholder="Short repository description"
                      onChange={(event) => setDescription(event.target.value)}
                    />
                  </label>
                )}
                <ChoicePicker
                  aria-label="Repository visibility"
                  value={visibility}
                  disabled={busy}
                  onValueChange={(value) =>
                    setVisibility(value === 'public' ? 'public' : 'private')
                  }
                >
                  <option value="private">Private</option>
                  <option value="public">Public — visible to everyone</option>
                </ChoicePicker>
                {enhanced && (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox
                      checked={push}
                      disabled={busy}
                      onCheckedChange={(checked) => setPush(checked === true)}
                    />
                    Push existing commits to origin right away
                  </label>
                )}
                {status && (
                  <p role="status" className="text-xs text-muted-foreground">
                    {status}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 justify-end">
                <Button type="submit" disabled={busy || !connected || !fullTarget}>
                  {busy ? uiText('Creating…') : `Create ${visibility} repository`}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {!open && status && (
        <p role="status" className="text-xs text-muted-foreground">
          {status}
        </p>
      )}
    </>
  )
}
