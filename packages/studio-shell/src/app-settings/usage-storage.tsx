import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import {
  usageStorageSchema,
  usageExportSchema,
  runtimeComputerName,
  type RuntimeProfile,
  type UsageRow,
} from '@dovo/protocol'
import { formatUsageHistoryCsv } from '@dovo/studio-core'
import { Button, Input } from '@dovo/studio-ui'
import { useSelectedWorkspace, useSelectedWorkspaceExact } from '../workspace-selector'

type StorageHost = {
  profile: RuntimeProfile
  connected: boolean
  name: string
  hasSnapshot: boolean
  supported: boolean
}

export function UsageStorage({ computer }: { computer: string }) {
  const uiText = useInterfaceText()

  const hosts = useSelectedWorkspace(
    (store) =>
      store.runtimes
        .filter((entry) => computer === 'all' || computer === entry.profile.id)
        .map((entry): StorageHost => ({
          profile: entry.profile,
          connected: entry.connected,
          name: runtimeComputerName(entry),
          hasSnapshot: !!entry.snapshot,
          supported: !!entry.snapshot?.usageRetentionSupported,
        })),
    (a, b) =>
      a.length === b.length &&
      a.every(
        (item, index) =>
          item.profile === b[index]!.profile &&
          item.connected === b[index]!.connected &&
          item.name === b[index]!.name &&
          item.hasSnapshot === b[index]!.hasSnapshot &&
          item.supported === b[index]!.supported,
      ),
  )
  return (
    <section className="space-y-3 rounded-lg border p-4 text-xs">
      <h2 className="text-sm font-medium">{uiText('Stored usage history')}</h2>
      <p>
        Keep all records by default. Export stored records from any date, including records older
        than the 90-day chart. Retention cleanup deletes old usage records only. It does not delete
        threads or provider transcripts.
      </p>
      {hosts.map((entry) => (
        <StorageRow key={entry.profile.id} entry={entry} />
      ))}
    </section>
  )
}
function StorageRow({ entry }: { entry: StorageHost }) {
  const uiText = useInterfaceText()

  const readRuntime = useSelectedWorkspaceExact((store) => store.readRuntime)
  const [value, setValue] = useState<typeof usageStorageSchema.Type>()
  const [days, setDays] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [cursor, setCursor] = useState<(typeof usageExportSchema.Type)['next']>()
  const [page, setPage] = useState(1)
  const supported = entry.supported
  useEffect(() => {
    if (!entry.connected || !supported) return
    let alive = true
    void readRuntime(entry.profile, '/api/usage/storage/read', {}, usageStorageSchema).then(
      (result) => {
        if (alive) {
          setValue(result)
          setDays(result.days?.toString() ?? '')
        }
      },
      (error: unknown) => {
        if (alive) setMessage(String(error))
      },
    )
    return () => {
      alive = false
    }
  }, [entry.profile, entry.connected, supported, readRuntime])
  const act = async (operation: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await operation()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const disabled = busy || !entry.connected || !supported
  return (
    <div className="space-y-2 border-t pt-3">
      <p className="font-medium">{entry.name}</p>
      {!entry.hasSnapshot ? (
        <p role="status">{uiText('Connect to load stored history.')}</p>
      ) : !supported ? (
        <p>{uiText('Update this computer to manage stored usage history.')}</p>
      ) : (
        <>
          <p>
            {value
              ? `${value.count} records · ${value.oldest ?? 'No records'} to ${value.newest ?? 'No records'} · ${value.days === null ? 'Keep all' : `Keep ${value.days} days`}`
              : uiText('Connect to load stored history.')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-40"
              aria-label={uiText('Usage retention days')}
              type="number"
              min={1}
              max={36500}
              placeholder={uiText('Keep all')}
              value={days}
              disabled={disabled}
              onChange={(event) => setDays(event.target.value)}
            />
            <Button
              disabled={disabled}
              onClick={() =>
                void act(async () => {
                  const count = days.trim() ? Number(days) : null
                  if (count !== null && (!Number.isInteger(count) || count < 1 || count > 36500))
                    throw new Error('Enter 1 to 36500 days, or leave blank to keep all.')
                  const result = await readRuntime(
                    entry.profile,
                    '/api/usage/storage/write',
                    { days: count },
                    usageStorageSchema,
                  )
                  setValue(result)
                  setCursor(undefined)
                  setPage(1)
                  setMessage('Retention saved. Old records were deleted when a limit was set.')
                })
              }
            >
              Save retention and clean up
            </Button>
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() =>
                void act(async () => {
                  const allRecords: unknown[] = []
                  let nextCursor: (typeof usageExportSchema.Type)['next']
                  let sourceId = entry.profile.id
                  for (let i = 0; i < 200; i++) {
                    const result = await readRuntime(
                      entry.profile,
                      '/api/usage/storage/export',
                      { cursor: nextCursor },
                      usageExportSchema,
                    )
                    sourceId = result.sourceId
                    allRecords.push(...result.records)
                    nextCursor = result.next
                    if (!nextCursor) break
                  }
                  const byKey = new Map<string, UsageRow>()
                  for (const rec of allRecords) {
                    const r = rec as Record<string, unknown>
                    const model = typeof r.model === 'string' && r.model ? r.model : 'unknown'
                    const provider =
                      typeof r.provider === 'string' && r.provider ? r.provider : 'unknown'
                    const key = `${provider}\u0000${model}`
                    const prev = byKey.get(key) ?? {
                      key,
                      label: `${provider} / ${model}`,
                      turns: 0,
                      failed: 0,
                      durationMs: 0,
                      tokens: 0,
                      input: 0,
                      output: 0,
                      cacheRead: 0,
                      cacheWrite: 0,
                      tokenTurns: 0,
                      estimatedCostUsd: 0,
                      pricedTurns: 0,
                    }
                    prev.turns += 1
                    const inputTok = typeof r.inputTokens === 'number' ? r.inputTokens : 0
                    const outputTok = typeof r.outputTokens === 'number' ? r.outputTokens : 0
                    const cacheReadTok =
                      typeof r.cacheReadTokens === 'number' ? r.cacheReadTokens : 0
                    const cacheWriteTok =
                      typeof r.cacheWriteTokens === 'number' ? r.cacheWriteTokens : 0
                    prev.input += inputTok
                    prev.output += outputTok
                    prev.cacheRead += cacheReadTok
                    prev.cacheWrite += cacheWriteTok
                    prev.tokens += inputTok + outputTok + cacheReadTok + cacheWriteTok
                    if (inputTok + outputTok > 0) prev.tokenTurns += 1
                    if (typeof r.estimatedCostUsd === 'number') {
                      prev.estimatedCostUsd += r.estimatedCostUsd
                      prev.pricedTurns += 1
                    }
                    byKey.set(key, prev)
                  }
                  const csv = formatUsageHistoryCsv([...byKey.values()])
                  const url = URL.createObjectURL(
                    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
                  )
                  const link = document.createElement('a')
                  link.href = url
                  link.download = `dovo-usage-${sourceId}-all.csv`
                  link.click()
                  setTimeout(() => URL.revokeObjectURL(url), 1000)
                  setMessage(`Exported ${allRecords.length} records as CSV.`)
                })
              }
            >
              Export all (CSV)
            </Button>
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() =>
                void act(async () => {
                  const allRecords: unknown[] = []
                  let nextCursor: (typeof usageExportSchema.Type)['next']
                  let sourceId = entry.profile.id
                  for (let i = 0; i < 200; i++) {
                    const result = await readRuntime(
                      entry.profile,
                      '/api/usage/storage/export',
                      { cursor: nextCursor },
                      usageExportSchema,
                    )
                    sourceId = result.sourceId
                    allRecords.push(...result.records)
                    nextCursor = result.next
                    if (!nextCursor) break
                  }
                  const payload = JSON.stringify(
                    {
                      exportedAt: new Date().toISOString(),
                      sourceId,
                      count: allRecords.length,
                      records: allRecords,
                    },
                    null,
                    2,
                  )
                  const url = URL.createObjectURL(
                    new Blob([payload + '\n'], { type: 'application/json' }),
                  )
                  const link = document.createElement('a')
                  link.href = url
                  link.download = `dovo-usage-${sourceId}-all.json`
                  link.click()
                  setTimeout(() => URL.revokeObjectURL(url), 1000)
                  setMessage(`Exported ${allRecords.length} records as JSON.`)
                })
              }
            >
              Export all (JSON)
            </Button>
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() =>
                void act(async () => {
                  const result = await readRuntime(
                    entry.profile,
                    '/api/usage/storage/export',
                    { cursor },
                    usageExportSchema,
                  )
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(result, null, 2) + '\n'], {
                      type: 'application/json',
                    }),
                  )
                  const link = document.createElement('a')
                  link.href = url
                  link.download = `dovo-usage-${result.sourceId}-${page}.json`
                  link.click()
                  setTimeout(() => URL.revokeObjectURL(url), 1000)
                  setCursor(result.next)
                  setPage(result.next ? page + 1 : 1)
                  setMessage(
                    result.next
                      ? 'Page exported. Export the next page to continue.'
                      : 'Last page exported. The next export starts again.',
                  )
                })
              }
            >
              Export {cursor ? 'next' : 'first'} page, up to 256 records
            </Button>
          </div>
          <p>
            Clear the days field and save to turn cleanup off. Deleted records cannot be restored
            here. Export first to keep a copy.
          </p>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  )
}
