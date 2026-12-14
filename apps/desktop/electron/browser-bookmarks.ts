import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isPrivateBrowserProfile } from '@dovo/protocol'

export type BookmarkNode = {
  id: string
  parentId?: string
  index?: number
  url?: string
  title: string
  dateAdded?: number
  dateGroupModified?: number
  children?: BookmarkNode[]
}

type StoredNode = {
  id: string
  parentId?: string
  url?: string
  title: string
  dateAdded: number
  dateGroupModified?: number
  children?: string[]
}

type StoredTree = {
  version: 1
  nextId: number
  nodes: Record<string, StoredNode>
}

const ROOT_IDS = new Set(['0', '1', '2'])

const parseWebUrl = (raw: string): string | undefined => {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href
  } catch {
    // Non-web URL
  }
  return undefined
}

const defaultTree = (): StoredTree => {
  const now = Date.now()
  return {
    version: 1,
    nextId: 3,
    nodes: {
      '0': { id: '0', title: '', dateAdded: now, dateGroupModified: now, children: ['1', '2'] },
      '1': {
        id: '1',
        parentId: '0',
        title: 'Bookmarks Bar',
        dateAdded: now,
        dateGroupModified: now,
        children: [],
      },
      '2': {
        id: '2',
        parentId: '0',
        title: 'Other Bookmarks',
        dateAdded: now,
        dateGroupModified: now,
        children: [],
      },
    },
  }
}

export function createBrowserBookmarks(
  profileId: string,
  emit: (name: string, ...args: unknown[]) => void,
) {
  const persistent = !isPrivateBrowserProfile(profileId)
  const filePath = persistent
    ? join(app.getPath('userData'), 'browser-bookmarks', `${profileId}.json`)
    : undefined

  const load = (): StoredTree => {
    if (!filePath) return defaultTree()
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<StoredTree>
      if (
        parsed?.version === 1 &&
        typeof parsed.nextId === 'number' &&
        parsed.nodes &&
        parsed.nodes['0'] &&
        parsed.nodes['1'] &&
        parsed.nodes['2']
      ) {
        return parsed as StoredTree
      }
    } catch {
      // Fresh profile or unreadable file starts with default root folders.
    }
    return defaultTree()
  }

  const state = load()

  const save = () => {
    if (!filePath) return
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const temporary = `${filePath}.${randomUUID()}.tmp`
      writeFileSync(temporary, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 })
      renameSync(temporary, filePath)
    } catch {
      // Keep in-memory state consistent even if disk write fails.
    }
  }

  const indexOf = (node: StoredNode): number | undefined => {
    if (!node.parentId) return undefined
    const parent = state.nodes[node.parentId]
    if (!parent?.children) return undefined
    const idx = parent.children.indexOf(node.id)
    return idx >= 0 ? idx : undefined
  }

  const toPublic = (
    node: StoredNode,
    includeChildren: boolean,
    knownIndex?: number,
    indexLookup?: Map<string, Map<string, number>>,
    visited?: Set<string>,
  ): BookmarkNode => {
    const out: BookmarkNode = {
      id: node.id,
      title: node.title,
      dateAdded: node.dateAdded,
    }
    if (node.parentId !== undefined) out.parentId = node.parentId
    let idx = knownIndex
    if (idx === undefined && node.parentId) {
      if (indexLookup) {
        let parentMap = indexLookup.get(node.parentId)
        if (!parentMap) {
          parentMap = new Map()
          const parentChildren = state.nodes[node.parentId]?.children
          if (parentChildren) {
            for (let i = 0; i < parentChildren.length; i++) parentMap.set(parentChildren[i]!, i)
          }
          indexLookup.set(node.parentId, parentMap)
        }
        idx = parentMap.get(node.id)
      } else {
        idx = indexOf(node)
      }
    }
    if (idx !== undefined) out.index = idx
    if (node.url !== undefined) out.url = node.url
    if (node.dateGroupModified !== undefined) out.dateGroupModified = node.dateGroupModified
    if (includeChildren && node.children) {
      const seen = visited ?? new Set<string>([node.id])
      const children: BookmarkNode[] = []
      for (let i = 0; i < node.children.length; i++) {
        const childId = node.children[i]!
        if (seen.has(childId)) continue
        const child = state.nodes[childId]
        if (!child) continue
        seen.add(childId)
        children.push(toPublic(child, true, i, indexLookup, seen))
      }
      out.children = children
    }
    return out
  }

  const requireNode = (id: string) => {
    const node = state.nodes[id]
    if (!node) throw new Error(`Can't find bookmark for id ${id}.`)
    return node
  }

  const isDescendant = (ancestorId: string, candidateId: string): boolean => {
    const seen = new Set<string>([candidateId])
    let cursor = state.nodes[candidateId]
    while (cursor?.parentId) {
      if (cursor.parentId === ancestorId) return true
      if (seen.has(cursor.parentId)) return false
      seen.add(cursor.parentId)
      cursor = state.nodes[cursor.parentId]
    }
    return false
  }

  return {
    get(idOrIds: string | readonly string[]) {
      const ids = typeof idOrIds === 'string' ? [idOrIds] : idOrIds
      return ids.map((id) => toPublic(requireNode(id), false))
    },
    getChildren(id: string) {
      const node = requireNode(id)
      const children = node.children ?? []
      const result: BookmarkNode[] = []
      for (let i = 0; i < children.length; i++) {
        const child = state.nodes[children[i]!]
        if (child) result.push(toPublic(child, false, i))
      }
      return result
    },
    getRecent(numberOfItems: number) {
      if (numberOfItems <= 0) return []
      const indexLookup = new Map<string, Map<string, number>>()
      return Object.values(state.nodes)
        .filter((node) => node.url !== undefined)
        .sort((a, b) => b.dateAdded - a.dateAdded)
        .slice(0, numberOfItems)
        .map((node) => toPublic(node, false, undefined, indexLookup))
    },
    getTree() {
      return [toPublic(state.nodes['0']!, true)]
    },
    getSubTree(id: string) {
      return [toPublic(requireNode(id), true)]
    },
    search(query: string | { query?: string; url?: string; title?: string }) {
      const text = (typeof query === 'string' ? query : query.query)?.trim().toLowerCase()
      const exactUrl =
        typeof query === 'object' && query.url !== undefined
          ? (parseWebUrl(query.url) ?? query.url)
          : undefined
      const exactTitle = typeof query === 'object' ? query.title : undefined
      const hasSpace = !!text && text.includes(' ')
      const indexLookup = new Map<string, Map<string, number>>()
      const results: BookmarkNode[] = []
      for (const node of Object.values(state.nodes)) {
        if (ROOT_IDS.has(node.id)) continue
        if (exactUrl !== undefined && node.url !== exactUrl) continue
        if (exactTitle !== undefined && node.title !== exactTitle) continue
        if (text) {
          const titleMatch = node.title.toLowerCase().includes(text)
          const urlMatch = !titleMatch && !!node.url && node.url.toLowerCase().includes(text)
          if (!titleMatch && !urlMatch) {
            if (!hasSpace || !`${node.title} ${node.url ?? ''}`.toLowerCase().includes(text))
              continue
          }
        }
        results.push(toPublic(node, false, undefined, indexLookup))
      }
      return results
    },
    create(details: { parentId?: string; index?: number; title?: string; url?: string }) {
      const parentId = details.parentId ?? '2'
      const parent = requireNode(parentId)
      if (!parent.children) throw new Error('Can only create bookmarks inside a folder.')
      let normalizedUrl: string | undefined
      if (details.url !== undefined) {
        normalizedUrl = parseWebUrl(details.url)
        if (!normalizedUrl) throw new Error('Only http and https URLs can be bookmarked.')
      }
      const now = Date.now()
      const id = String(state.nextId++)
      const node: StoredNode = {
        id,
        parentId,
        title: details.title ?? '',
        dateAdded: now,
        ...(normalizedUrl !== undefined
          ? { url: normalizedUrl }
          : { dateGroupModified: now, children: [] }),
      }
      const insertAt =
        details.index !== undefined
          ? Math.max(0, Math.min(details.index, parent.children.length))
          : parent.children.length
      state.nodes[id] = node
      parent.children.splice(insertAt, 0, id)
      parent.dateGroupModified = now
      save()
      const created = toPublic(node, false, insertAt)
      emit('bookmarks.onCreated', id, created)
      return created
    },
    update(id: string, changes: { title?: string; url?: string }) {
      if (ROOT_IDS.has(id)) throw new Error('Cannot modify root bookmark folders.')
      const node = requireNode(id)
      if (changes.url !== undefined) {
        if (node.children) throw new Error('Cannot set a URL on a bookmark folder.')
        const normalized = parseWebUrl(changes.url)
        if (!normalized) throw new Error('Only http and https URLs can be bookmarked.')
        node.url = normalized
      }
      if (changes.title !== undefined) node.title = changes.title
      save()
      const updated = toPublic(node, false)
      emit('bookmarks.onChanged', id, {
        title: updated.title,
        ...(updated.url !== undefined ? { url: updated.url } : {}),
      })
      return updated
    },
    move(id: string, destination: { parentId?: string; index?: number }) {
      if (ROOT_IDS.has(id)) throw new Error('Cannot move root bookmark folders.')
      const node = requireNode(id)
      const oldParentId = node.parentId!
      const oldParent = requireNode(oldParentId)
      const oldIndex = oldParent.children!.indexOf(id)
      const newParentId = destination.parentId ?? oldParentId
      if (newParentId === id || isDescendant(id, newParentId))
        throw new Error('Cannot move a folder into itself or its descendant.')
      const newParent = requireNode(newParentId)
      if (!newParent.children) throw new Error('Destination parent must be a folder.')
      if (oldIndex >= 0) oldParent.children!.splice(oldIndex, 1)
      const targetIndex =
        destination.index !== undefined
          ? Math.max(0, Math.min(destination.index, newParent.children.length))
          : newParent.children.length
      newParent.children.splice(targetIndex, 0, id)
      node.parentId = newParentId
      const now = Date.now()
      oldParent.dateGroupModified = now
      newParent.dateGroupModified = now
      save()
      const moved = toPublic(node, false, targetIndex)
      emit('bookmarks.onMoved', id, {
        parentId: newParentId,
        index: targetIndex,
        oldParentId,
        oldIndex,
      })
      return moved
    },
    remove(id: string, recursive: boolean) {
      if (ROOT_IDS.has(id)) throw new Error('Cannot remove root bookmark folders.')
      const node = requireNode(id)
      if (!recursive && node.children && node.children.length > 0)
        throw new Error('Cannot remove a non-empty folder; use removeTree instead.')
      const parentId = node.parentId!
      const parent = requireNode(parentId)
      const index = parent.children!.indexOf(id)
      const snapshot = toPublic(node, true, index >= 0 ? index : undefined)
      if (index >= 0) parent.children!.splice(index, 1)
      const deleted = new Set<string>()
      const deleteRecursive = (targetId: string) => {
        if (deleted.has(targetId)) return
        deleted.add(targetId)
        const target = state.nodes[targetId]
        if (!target) return
        for (const childId of target.children ?? []) deleteRecursive(childId)
        delete state.nodes[targetId]
      }
      deleteRecursive(id)
      parent.dateGroupModified = Date.now()
      save()
      emit('bookmarks.onRemoved', id, { parentId, index, node: snapshot })
    },
  }
}
