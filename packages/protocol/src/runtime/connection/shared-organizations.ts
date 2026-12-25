import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../../shared/schema.js'
import { resourceSettingsSchema } from '../../shared/resources.js'
import { organizationIdSchema, organizationNameSchema, type Repository } from '../../workspace.js'

const revision = {
  updatedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  changeId: maxValue(minValue(Schema.String, 1), 100),
}
const nameSchema = mutableStruct({
  id: organizationIdSchema,
  name: organizationNameSchema,
  ...revision,
})
const resourcesSchema = mutableStruct({
  id: organizationIdSchema,
  resources: Schema.NullOr(resourceSettingsSchema),
  ...revision,
})
const projectSchema = mutableStruct({
  id: maxValue(Schema.String.check(Schema.isPattern(/^[^/\s]+\/[^\r\n]+$/)), 590),
  organizationId: Schema.NullOr(organizationIdSchema),
  ...revision,
})

export const sharedOrganizationsSchema = mutableStruct({
  names: maxValue(mutableArray(nameSchema), 300),
  resources: maxValue(mutableArray(resourcesSchema), 300),
  projects: maxValue(mutableArray(projectSchema), 300),
})
export type SharedOrganizations = typeof sharedOrganizationsSchema.Type
export const emptySharedOrganizations = (): SharedOrganizations => ({
  names: [],
  resources: [],
  projects: [],
})

type Row = { id: string; updatedAt: number; changeId: string }
const newerRow = (row: Row, current: Row | undefined) =>
  !current ||
  row.updatedAt > current.updatedAt ||
  (row.updatedAt === current.updatedAt && row.changeId > current.changeId)
function newerRows<T extends Row>(local: readonly T[], remote: readonly T[]) {
  const known = new Map(remote.map((row) => [row.id, row]))
  return local.filter((row) => newerRow(row, known.get(row.id)))
}
function mergeRows<T extends Row>(rows: readonly T[]) {
  const result = new Map<string, T>()
  for (const row of rows) {
    if (newerRow(row, result.get(row.id))) result.set(row.id, row)
  }
  return [...result.values()].sort((left, right) => left.id.localeCompare(right.id, 'en'))
}

export function mergeSharedOrganizations(left: SharedOrganizations, right: SharedOrganizations) {
  return {
    names: mergeRows([...left.names, ...right.names]),
    resources: mergeRows([...left.resources, ...right.resources]),
    projects: mergeRows([...left.projects, ...right.projects]),
  }
}

/** Rows which the other computer does not have yet. Every runtime merges a partial list. */
export function pendingSharedOrganizations(
  local: SharedOrganizations,
  remote: SharedOrganizations,
): SharedOrganizations | undefined {
  const pending = {
    names: newerRows(local.names, remote.names),
    resources: newerRows(local.resources, remote.resources),
    projects: newerRows(local.projects, remote.projects),
  }
  return pending.names.length || pending.resources.length || pending.projects.length
    ? pending
    : undefined
}

export function organizationGitIdentity(repository?: Repository) {
  return repository && !repository.kind && !repository.gitIdentityError
    ? repository.gitIdentity
    : undefined
}
