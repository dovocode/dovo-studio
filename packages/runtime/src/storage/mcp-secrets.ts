import { createHmac } from 'node:crypto'
import { isExternalSecretUri } from '@dovo/protocol'
import { HttpError } from '../errors.js'

const prefix = 'dovo-stored-secret:'
const container = (key: string) => key === 'envValues' || key === 'headerValues'

const emptySecrets = new Map<string, string>()

// Only literal MCP credentials are projected. The private workspace stays on the host.
export class McpSecrets {
  private readonly publicCache = new WeakMap<object, unknown>()
  private readonly privateObjects = new WeakSet<object>()
  private readonly secretCache = new WeakMap<object, Map<string, string>>()
  constructor(private readonly key: string) {}
  private reference(value: string) {
    return prefix + createHmac('sha256', this.key).update(value).digest('hex')
  }
  private visit(value: unknown, transform: (value: string) => string, sensitive = false): unknown {
    if (!sensitive && value && typeof value === 'object' && this.privateObjects.has(value))
      return value
    if (sensitive && typeof value === 'string') return transform(value)
    if (Array.isArray(value)) {
      let changed = false
      let next: unknown[] | undefined
      for (let i = 0; i < value.length; i++) {
        const entry = value[i]
        const visited = this.visit(entry, transform, sensitive)
        if (visited !== entry) {
          if (!next) next = value.slice()
          next[i] = visited
          changed = true
        }
      }
      return changed ? next! : value
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>
      let next: Record<string, unknown> | undefined
      for (const key in record) {
        if (!Object.hasOwn(record, key)) continue
        const entry = record[key]
        const visited = this.visit(entry, transform, sensitive || container(key))
        if (visited !== entry) {
          if (!next) next = { ...record }
          next[key] = visited
        }
      }
      return next ?? value
    }
    return value
  }
  public(value: unknown) {
    if (value && typeof value === 'object') {
      const cached = this.publicCache.get(value)
      if (cached !== undefined) return cached
      const projected = this.project(value)
      this.publicCache.set(value, projected)
      return projected
    }
    return value
  }
  private project(value: unknown, sensitive = false): unknown {
    if (sensitive && typeof value === 'string') {
      return isExternalSecretUri(value) ? value : this.reference(value)
    }
    if (Array.isArray(value)) {
      let next: unknown[] | undefined
      for (let i = 0; i < value.length; i++) {
        const entry = value[i]
        const projected = sensitive ? this.project(entry, true) : this.public(entry)
        if (projected !== entry) {
          if (!next) next = value.slice()
          next[i] = projected
        }
      }
      return next ?? value
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>
      let next: Record<string, unknown> | undefined
      for (const key in record) {
        if (!Object.hasOwn(record, key)) continue
        const entry = record[key]
        const projected =
          sensitive || container(key) ? this.project(entry, true) : this.public(entry)
        if (projected !== entry) {
          if (!next) next = { ...record }
          next[key] = projected
        }
      }
      return next ?? value
    }
    return value
  }
  private collect(value: unknown, sensitive = false): Map<string, string> {
    if (sensitive && typeof value === 'string') {
      return isExternalSecretUri(value) ? emptySecrets : new Map([[this.reference(value), value]])
    }
    if (!value || typeof value !== 'object') return emptySecrets
    this.privateObjects.add(value)
    const cached = sensitive ? undefined : this.secretCache.get(value)
    if (cached) return cached
    let secrets: Map<string, string> | undefined
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const found = this.collect(value[i], sensitive)
        if (found.size > 0) {
          secrets ??= new Map()
          for (const [reference, secret] of found) secrets.set(reference, secret)
        }
      }
    } else {
      const record = value as Record<string, unknown>
      for (const key in record) {
        if (!Object.hasOwn(record, key)) continue
        const found = this.collect(record[key], sensitive || container(key))
        if (found.size > 0) {
          secrets ??= new Map()
          for (const [reference, secret] of found) secrets.set(reference, secret)
        }
      }
    }
    const result = secrets ?? emptySecrets
    if (!sensitive) this.secretCache.set(value, result)
    return result
  }
  restore(value: unknown, workspace: unknown, allowMissing = false) {
    const secrets = this.collect(workspace)
    return this.visit(value, (secret) => {
      if (!secret.startsWith(prefix)) return secret
      const stored = secrets.get(secret)
      if (stored === undefined && allowMissing) return secret
      if (stored === undefined)
        throw new HttpError(409, 'Stored MCP value changed. Refresh and enter the value again.')
      return stored
    })
  }
  /** Restore literal MCP secrets from multiple cached root objects without allocating a wrapper. */
  restoreFrom(value: unknown, sources: readonly unknown[], allowMissing = false) {
    let secrets: Map<string, string> = emptySecrets
    for (const source of sources) {
      const found = this.collect(source)
      if (found.size === 0) continue
      if (secrets === emptySecrets) secrets = found
      else {
        const merged = new Map(secrets)
        for (const [reference, secret] of found) merged.set(reference, secret)
        secrets = merged
      }
    }
    return this.visit(value, (secret) => {
      if (!secret.startsWith(prefix)) return secret
      const stored = secrets.get(secret)
      if (stored === undefined && allowMissing) return secret
      if (stored === undefined)
        throw new HttpError(409, 'Stored MCP value changed. Refresh and enter the value again.')
      return stored
    })
  }
}
