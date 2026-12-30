import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  mutableArray,
  mutableStruct,
  runtimeComputerName,
  threadGuestShareSchema,
  type RuntimeOverview,
} from '@dovo/protocol'
import { useConfirmation, useStudioHost, useToast } from '@dovo/studio-core'
import { Badge, Button, SettingsGroup } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Schema } from 'effect'
import { useEffect, useEffectEvent, useState } from 'react'
import { errorText } from '../computer-settings/apply-to-computers'
import { useSelectedWorkspace } from '../workspace-selector'
import { sortSharedThreads, type SharedThreadRow } from './sharing-model'

const linksSchema = mutableStruct({
  links: mutableArray(mutableStruct({ ...threadGuestShareSchema.fields, title: Schema.String })),
})
const revokedSchema = mutableStruct({ ok: Schema.Boolean, revoked: Schema.Boolean })

/** Lists every active guest share across threads and computers. */
export function SharedThreads({ runtimes }: { runtimes: readonly RuntimeOverview[] }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const toast = useToast()
  const readRuntime = useSelectedWorkspace((store) => store.readRuntime)
  const [rows, setRows] = useState<readonly SharedThreadRow[]>()
  const [errors, setErrors] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const confirm = useConfirmation(JSON.stringify([rows?.map(({ id }) => id), busy]))
  const supported = runtimes.filter(
    (entry) => entry.connected && entry.snapshot?.sharedLinksManagerSupported,
  )
  const outdated = runtimes.filter(
    (entry) => entry.connected && entry.snapshot && !entry.snapshot.sharedLinksManagerSupported,
  )
  const read = async () => {
    const results = await Promise.allSettled(
      supported.map(async (entry) =>
        (
          await readRuntime(entry.profile, '/api/share/links/list', {}, linksSchema, 'POST')
        ).links.map((link) => ({
          ...link,
          computerId: entry.profile.id,
          computerName: runtimeComputerName(entry),
        })),
      ),
    )
    return {
      rows: sortSharedThreads(
        results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])),
      ),
      errors: results.flatMap((result, index) =>
        result.status === 'rejected'
          ? [`${runtimeComputerName(supported[index]!)}: ${errorText(result.reason)}`]
          : [],
      ),
    }
  }
  const load = useEffectEvent(async () => {
    const next = await read()
    setRows(next.rows)
    setErrors(next.errors)
  })
  const supportedIds = supported.map((entry) => entry.profile.id).join()
  useEffect(() => {
    void load()
  }, [supportedIds])
  const stop = async (shares: readonly SharedThreadRow[]) => {
    const accepted = await confirm({
      title:
        shares.length === 1
          ? uiText('Stop sharing this thread?')
          : uiText('Stop sharing {value0} threads?', { value0: shares.length }),
      description: uiText('Guests lose access now. Share the thread again to give a new code.'),
      details: shares.map(title).join('\n'),
      confirmLabel: uiText('Stop sharing'),
      destructive: true,
    })
    if (!accepted) return
    setBusy(true)
    const results = await Promise.allSettled(
      shares.map(async ({ id, computerId }) => {
        const target = supported.find((entry) => entry.profile.id === computerId)
        if (!target) throw new Error('Reconnect this computer first.')
        await readRuntime(target.profile, '/api/share/links/revoke', { id }, revokedSchema, 'POST')
      }),
    )
    const next = await read()
    setRows(next.rows)
    setErrors([
      ...results.flatMap((result, index) =>
        result.status === 'rejected'
          ? [`${title(shares[index]!)}: ${errorText(result.reason)}`]
          : [],
      ),
      ...next.errors,
    ])
    setBusy(false)
  }
  const title = (row: SharedThreadRow) => row.title || uiText('Deleted thread')
  const day = (value: string) =>
    new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <SettingsGroup
      title={uiText('Shared threads')}
      description={uiText('A guest with the code can read the thread until the share ends.')}
    >
      {rows?.map((row) => (
        <div
          key={`${row.computerId}:${row.id}`}
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
        >
          <div className="min-w-48 flex-1">
            <div className="flex flex-wrap items-center gap-2 font-medium">
              <span className="min-w-0 break-words">{title(row)}</span>
              {row.allowProposals && (
                <Badge variant="secondary">{uiText('Guests may suggest messages')}</Badge>
              )}
              {!!row.pendingCount && (
                <Badge variant="secondary">
                  {uiText('{value0} waiting for review', { value0: row.pendingCount })}
                </Badge>
              )}
            </div>
            <p className="mt-1 break-words text-muted-foreground">
              {[
                row.computerName,
                row.label,
                uiText('Shared {value0}', { value0: day(row.createdAt) }),
                uiText('Ends {value0}', { value0: day(row.expiresAt) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!!row.title && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={uiText('Open {value0}', { value0: title(row) })}
                onClick={() =>
                  void host.openThread?.({
                    runtimeId: row.computerId,
                    threadId: row.taskId,
                    title: row.title,
                  })
                }
              >
                {uiText('Open thread')}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              aria-label={uiText('Copy the guest code for {value0}', { value0: title(row) })}
              onClick={() =>
                void copyTextToClipboard(row.token).then(
                  () => toast.notify({ title: uiText('Guest code copied.') }),
                  (cause: unknown) => setErrors([errorText(cause)]),
                )
              }
            >
              {uiText('Copy guest code')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              disabled={busy}
              aria-label={uiText('Stop sharing {value0}', { value0: title(row) })}
              onClick={() => void stop([row])}
            >
              {uiText('Stop sharing')}
            </Button>
          </div>
        </div>
      ))}
      {!!rows && rows.length > 1 && (
        <div className="px-4 py-2.5">
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            disabled={busy}
            onClick={() => void stop(rows)}
          >
            {uiText('Stop sharing all {value0} threads', { value0: rows.length })}
          </Button>
        </div>
      )}
      {!rows?.length && (
        <p className="px-4 py-4 text-xs text-muted-foreground">
          {rows || !supported.length
            ? uiText('No shared threads on the computers shown.')
            : uiText('Loading…')}
        </p>
      )}
      {!!outdated.length && (
        <p className="px-4 py-2.5 text-xs text-muted-foreground">
          {uiText('Update Dovo on {value0} to list its shared threads.', {
            value0: outdated.map(runtimeComputerName).join(', '),
          })}
        </p>
      )}
      {errors.map((error) => (
        <p key={error} role="alert" className="px-4 py-2.5 text-xs text-destructive">
          {error}
        </p>
      ))}
    </SettingsGroup>
  )
}
