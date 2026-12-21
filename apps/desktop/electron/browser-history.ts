import { app } from 'electron'
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  browserProfileIdSchema,
  isPrivateBrowserProfile,
  stripOAuthSensitiveParams,
} from '@dovo/protocol'
import { damagedBrowserStoreSuffix, readBrowserProfileStore } from './browser-profile-store.js'

const visitSchema = Schema.Struct({
  visitId: Schema.String,
  visitTime: Schema.Number,
  referringVisitId: Schema.String,
  transition: Schema.String,
  isLocal: Schema.Boolean,
})
const itemSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  title: Schema.String,
  lastVisitTime: Schema.Number,
  visitCount: Schema.Number,
  typedCount: Schema.Number,
  visits: Schema.Array(visitSchema),
})
const storeSchema = Schema.Array(itemSchema)
/** Keep each saved page that is still a valid history item. */
const salvage = (value: unknown): readonly Item[] =>
  Array.isArray(value) ? value.filter((item) => Schema.is(itemSchema)(item)) : []
type Item = Schema.Schema.Type<typeof itemSchema>
export type HistoryItem = Omit<Item, 'visits'>

// Visits and title changes are appended as single journal lines next to the JSON snapshot, so a
// navigation does not rewrite the whole history. Removals append their own entry, then rewrite the
// snapshot and delete the journal. Replaying a journal over a newer snapshot gives the same result:
// a visit already present is skipped, and a removal is applied again after the visits before it.
const journalEntrySchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('visit'),
    id: Schema.String,
    url: Schema.String,
    title: Schema.String,
    transition: Schema.String,
    visitId: Schema.String,
    time: Schema.Number,
  }),
  Schema.Struct({ type: Schema.Literal('title'), url: Schema.String, title: Schema.String }),
  Schema.Struct({ type: Schema.Literal('remove'), url: Schema.String }),
  Schema.Struct({ type: Schema.Literal('removeRange'), start: Schema.Number, end: Schema.Number }),
  Schema.Struct({ type: Schema.Literal('clear') }),
])
type JournalEntry = Schema.Schema.Type<typeof journalEntrySchema>
const isJournalEntry = Schema.is(journalEntrySchema)
/** Soft idle threshold compacts off the hot path before reaching the synchronous hard cap. */
const IDLE_COMPACT_ENTRIES = 128
/** Compaction keeps the journal shorter than the 1,000 visits kept per page, so replay never
 * meets a visit that the snapshot already trimmed. */
const MAX_JOURNAL_ENTRIES = 1_000
const journalSuffix = '.journal'

const applyEntryToMap = (items: Map<string, Item>, entry: JournalEntry): void => {
  switch (entry.type) {
    case 'visit': {
      const previous = items.get(entry.url)
      if (previous?.visits.some((visit) => visit.visitId === entry.visitId)) return
      const visit = {
        visitId: entry.visitId,
        visitTime: entry.time,
        referringVisitId: '0',
        transition: entry.transition,
        isLocal: true,
      }
      const nextVisits = previous ? [...previous.visits, visit] : [visit]
      const item: Item = {
        id: previous?.id ?? entry.id,
        url: entry.url,
        title: entry.title || previous?.title || '',
        lastVisitTime: entry.time,
        visitCount: (previous?.visitCount ?? 0) + 1,
        typedCount: (previous?.typedCount ?? 0) + (entry.transition === 'typed' ? 1 : 0),
        visits: nextVisits.length > 1000 ? nextVisits.slice(-1000) : nextVisits,
      }
      items.delete(entry.url)
      items.set(entry.url, item)
      while (items.size > 50_000) {
        const oldest = items.keys().next().value
        if (oldest === undefined) break
        items.delete(oldest)
      }
      return
    }
    case 'title': {
      const previous = items.get(entry.url)
      if (previous && previous.title !== entry.title)
        items.set(entry.url, { ...previous, title: entry.title })
      return
    }
    case 'remove':
      items.delete(entry.url)
      return
    case 'removeRange': {
      for (const [url, item] of items) {
        const visits = item.visits.filter(
          (visit) => visit.visitTime < entry.start || visit.visitTime >= entry.end,
        )
        if (visits.length === item.visits.length) continue
        if (visits.length) {
          let typedCount = 0
          for (const visit of visits) if (visit.transition === 'typed') typedCount++
          items.set(url, {
            ...item,
            visits,
            visitCount: visits.length,
            typedCount,
            lastVisitTime: visits.at(-1)!.visitTime,
          })
        } else {
          items.delete(url)
        }
      }
      return
    }
    case 'clear':
      items.clear()
      return
  }
}

/**
 * Valid journal entries in order. A line cut off by a crash is skipped. `incomplete` reports a last
 * record without its newline, which the next append must not continue.
 */
const readJournal = (path: string) => {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
      return { exists: false, entries: [], incomplete: false }
    throw error
  }
  const entries: JournalEntry[] = []
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const value: unknown = JSON.parse(line)
      if (isJournalEntry(value)) entries.push(value)
    } catch {
      // An interrupted append leaves a partial last line.
    }
  }
  return { exists: true, entries, incomplete: text !== '' && !text.endsWith('\n') }
}
const unlinkIfPresent = (path: string) => {
  try {
    unlinkSync(path)
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'))
      throw error
  }
}
export const historyURL = (raw: string) => {
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('Only web URLs can be added to history.')
  return stripOAuthSensitiveParams(url.href)
}
const describe = ({ visits: _visits, ...item }: Item): HistoryItem => item
const historyDirectory = () => join(app.getPath('userData'), 'browser-history')

/** Clear local profile visits without starting extensions in inactive profiles. */
export function clearBrowserHistories(
  live: ReadonlyMap<string, Pick<ReturnType<typeof createBrowserHistory>, 'clear' | 'removeRange'>>,
  since?: number,
) {
  for (const history of live.values()) {
    if (since === undefined) history.clear()
    else history.removeRange(since, Number.MAX_SAFE_INTEGER)
  }
  const handled = new Set(live.keys())
  const directory = historyDirectory()
  let files
  try {
    files = readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return
    throw error
  }
  for (const file of files) {
    if (!file.isFile()) continue
    // Damaged originals also hold visits, so Clear history removes them for every profile.
    const damaged = file.name.indexOf(`.json${damagedBrowserStoreSuffix}`)
    if (damaged > 0) {
      if (since === undefined && Schema.is(browserProfileIdSchema)(file.name.slice(0, damaged)))
        unlinkSync(join(directory, file.name))
      continue
    }
    // Remove a journal before its snapshot, so an interrupted clear cannot replay visits
    // over an empty profile.
    const store = file.name.endsWith(journalSuffix)
      ? file.name.slice(0, -journalSuffix.length)
      : file.name
    if (!store.endsWith('.json')) continue
    const profileId = store.slice(0, -5)
    if (!Schema.is(browserProfileIdSchema)(profileId) || handled.has(profileId)) continue
    handled.add(profileId)
    if (since !== undefined) {
      const history = createBrowserHistory(profileId, () => {})
      history.removeRange(since, Number.MAX_SAFE_INTEGER)
      history.dispose()
      continue
    }
    unlinkIfPresent(join(directory, `${store}${journalSuffix}`))
    unlinkIfPresent(join(directory, store))
  }
}

/** One store per browser profile. Previews and extension/OAuth pages are never recorded. */
export function createBrowserHistory(
  profileId: string,
  emit: (event: string, value: unknown) => void,
) {
  const directory = historyDirectory()
  const path = join(directory, `${profileId}.json`)
  const journal = `${path}${journalSuffix}`
  const write = (next: readonly Item[]) => {
    mkdirSync(directory, { recursive: true })
    const temporary = `${path}.${randomUUID()}.tmp`
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 })
    renameSync(temporary, path)
  }
  const persistent = !isPrivateBrowserProfile(profileId)
  let itemsByUrl = new Map<string, Item>()
  let sortedCache: Item[] | null = null
  let journalEntries = 0
  /** Monotonic mutation generation: guards idle async compaction from dropping newer entries. */
  let generation = 0
  let compactTimer: ReturnType<typeof setTimeout> | undefined
  let compacting = false
  let disposed = false
  /** The journal's last record has no newline, from a crash or a failed append. */
  let incomplete = false
  /** Write the snapshot, then drop the journal it now contains. */
  const compact = (next: Map<string, Item>) => {
    if (compactTimer) {
      clearTimeout(compactTimer)
      compactTimer = undefined
    }
    write([...next.values()])
    itemsByUrl = next
    sortedCache = null
    unlinkIfPresent(journal)
    journalEntries = 0
    incomplete = false
    generation++
  }
  /** Off-path idle compaction: writes snapshot asynchronously and only replaces if no mutations arrived mid-write. */
  const scheduleIdleCompact = () => {
    if (!persistent || disposed || compactTimer || compacting) return
    compactTimer = setTimeout(() => {
      compactTimer = undefined
      if (disposed || compacting || journalEntries < IDLE_COMPACT_ENTRIES) return
      compacting = true
      const capturedGeneration = generation
      const snapshot = [...itemsByUrl.values()]
      const temporary = `${path}.${randomUUID()}.tmp`
      void (async () => {
        try {
          await mkdir(directory, { recursive: true })
          await writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 })
          if (disposed || capturedGeneration !== generation) {
            await unlink(temporary).catch(() => {})
            return
          }
          await rename(temporary, path)
          if (capturedGeneration === generation) {
            await unlink(journal).catch(() => {})
            journalEntries = 0
            incomplete = false
          }
        } catch (error) {
          await unlink(temporary).catch(() => {})
          console.error('Could not compact browser history in idle pass.', error)
        } finally {
          compacting = false
          if (!disposed && journalEntries >= IDLE_COMPACT_ENTRIES) scheduleIdleCompact()
        }
      })()
    }, 1500)
    compactTimer.unref?.()
  }
  /** Append one entry on its own line, after any incomplete record. */
  const append = (entry: JournalEntry) => {
    mkdirSync(directory, { recursive: true })
    try {
      appendFileSync(journal, `${incomplete ? '\n' : ''}${JSON.stringify(entry)}\n`, {
        mode: 0o600,
      })
    } catch (error) {
      // A failed append may have written part of its line.
      incomplete = true
      throw error
    }
    incomplete = false
    journalEntries++
  }
  let journalFound = false
  if (persistent) {
    try {
      const loaded =
        readBrowserProfileStore(path, Schema.decodeUnknownSync(storeSchema), salvage, write) ?? []
      for (const item of loaded) itemsByUrl.set(item.url, item)
      const read = readJournal(journal)
      for (const entry of read.entries) applyEntryToMap(itemsByUrl, entry)
      journalEntries = read.entries.length
      incomplete = read.incomplete
      journalFound = read.exists
    } catch (error) {
      throw new Error('Browser history could not be read.', { cause: error })
    }
    // Compact any journal, including one that holds only a torn record.
    if (journalFound)
      try {
        compact(itemsByUrl)
      } catch (error) {
        // The journal stays; the next compaction or launch tries again.
        console.error('Could not compact browser history.', error)
      }
  }
  /** Journal a visit or title change. Memory changes only after the line is written. */
  const journalChange = (entry: JournalEntry) => {
    if (persistent) append(entry)
    applyEntryToMap(itemsByUrl, entry)
    sortedCache = null
    generation++
    if (persistent && journalEntries >= MAX_JOURNAL_ENTRIES) {
      try {
        compact(itemsByUrl)
      } catch (error) {
        console.error('Could not compact browser history.', error)
      }
    } else if (persistent && journalEntries >= IDLE_COMPACT_ENTRIES) {
      scheduleIdleCompact()
    }
  }
  /**
   * Remove history from disk now. The removal is journaled first: if the process stops after the
   * snapshot is written, replay re-applies it after the older visits in the journal.
   */
  const remove = (entry: JournalEntry) => {
    if (!persistent) {
      applyEntryToMap(itemsByUrl, entry)
      sortedCache = null
      return
    }
    if (journalEntries) {
      append(entry)
      applyEntryToMap(itemsByUrl, entry)
      sortedCache = null
      compact(itemsByUrl)
      return
    }
    const next = new Map(itemsByUrl)
    applyEntryToMap(next, entry)
    compact(next)
  }
  const add = (raw: string, title = '', transition = 'link') => {
    const url = historyURL(raw)
    journalChange({
      type: 'visit',
      id: randomUUID(),
      url,
      title,
      transition,
      visitId: randomUUID(),
      time: Date.now(),
    })
    emit('history.onVisited', describe(itemsByUrl.get(url)!))
  }
  const removeRange = (start: number, end: number) => {
    const before = new Set(itemsByUrl.keys())
    remove({ type: 'removeRange', start, end })
    for (const url of itemsByUrl.keys()) before.delete(url)
    emit('history.onVisitRemoved', { allHistory: false, urls: [...before] })
  }
  const tracked = new Map<Electron.WebContents, () => void>()
  const lowerCache = new WeakMap<Item, { title: string; url: string }>()
  const getLower = (item: Item) => {
    let cached = lowerCache.get(item)
    if (!cached) {
      cached = { title: item.title.toLowerCase(), url: item.url.toLowerCase() }
      lowerCache.set(item, cached)
    }
    return cached
  }
  const getSortedItems = (): readonly Item[] => {
    if (sortedCache) return sortedCache
    const list = [...itemsByUrl.values()]
    let strictlyAscending = true
    for (let i = 1; i < list.length; i++) {
      if (list[i]!.lastVisitTime <= list[i - 1]!.lastVisitTime) {
        strictlyAscending = false
        break
      }
    }
    if (strictlyAscending) list.reverse()
    else list.sort((a, b) => b.lastVisitTime - a.lastVisitTime)
    sortedCache = list
    return list
  }
  return {
    add,
    search(query: { text: string; startTime?: number; endTime?: number; maxResults?: number }) {
      const maxResults = query.maxResults ?? 100
      if (maxResults <= 0) return []
      const text = query.text.toLowerCase()
      const hasNewline = text.includes('\n')
      const startTime = query.startTime ?? Date.now() - 86400_000
      const endTime = query.endTime ?? Infinity
      const items = getSortedItems()
      const results: HistoryItem[] = []
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!
        if (item.lastVisitTime > endTime) continue
        if (item.lastVisitTime < startTime) break
        if (text) {
          const lower = getLower(item)
          if (hasNewline) {
            if (!`${lower.title}\n${lower.url}`.includes(text)) continue
          } else if (!lower.title.includes(text) && !lower.url.includes(text)) {
            continue
          }
        }
        results.push(describe(item))
        if (results.length >= maxResults) break
      }
      return results
    },
    visits(raw: string) {
      const item = itemsByUrl.get(historyURL(raw))
      return item?.visits.map((visit) => ({ ...visit, id: item.id })) ?? []
    },
    remove(raw: string) {
      const url = historyURL(raw)
      remove({ type: 'remove', url })
      emit('history.onVisitRemoved', { allHistory: false, urls: [url] })
    },
    removeRange,
    clear() {
      remove({ type: 'clear' })
      emit('history.onVisitRemoved', { allHistory: true, urls: [] })
    },
    attach(contents: Electron.WebContents) {
      if (tracked.has(contents)) return
      const record = (_event: Electron.Event, url: string) => {
        if (!/^https?:/.test(url)) return
        try {
          add(url, contents.getTitle())
        } catch (error) {
          console.error('Could not save browser history.', error)
        }
      }
      const inPage = (event: Electron.Event, url: string, main: boolean) => {
        if (main) record(event, url)
      }
      const title = (_event: Electron.Event, value: string) => {
        const item = itemsByUrl.get(contents.getURL())
        if (item && item.title !== value) {
          try {
            journalChange({ type: 'title', url: item.url, title: value })
          } catch (error) {
            console.error('Could not save browser history title.', error)
          }
        }
      }
      contents.on('did-navigate', record)
      contents.on('did-navigate-in-page', inPage)
      contents.on('page-title-updated', title)
      const detach = () => {
        contents.off('did-navigate', record)
        contents.off('did-navigate-in-page', inPage)
        contents.off('page-title-updated', title)
        tracked.delete(contents)
      }
      contents.once('destroyed', detach)
      tracked.set(contents, detach)
    },
    detach(contents: Electron.WebContents) {
      tracked.get(contents)?.()
    },
    dispose() {
      disposed = true
      if (compactTimer) {
        clearTimeout(compactTimer)
        compactTimer = undefined
      }
      for (const detach of tracked.values()) detach()
    },
  }
}
