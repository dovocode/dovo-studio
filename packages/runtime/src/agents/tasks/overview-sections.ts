import { randomUUID } from 'node:crypto'
import {
  addBrowserOverviewSection,
  addPullOverviewSection,
  addThreadOverviewSection,
  addUnifiedWorkspaceSection,
  applyBrowserOverviewPreset,
  applyPullOverviewPreset,
  applyThreadOverviewPreset,
  applyUnifiedWorkspacePreset,
  browserSectionFilterFieldDefs,
  browserSectionItemKinds,
  browserSectionStatusFilters,
  cloneBrowserOverviewSections,
  clonePullOverviewSections,
  cloneThreadOverviewSections,
  cloneUnifiedWorkspaceSections,
  decode,
  defaultBrowserOverviewSections,
  defaultPullOverviewSections,
  defaultThreadOverviewSections,
  defaultUnifiedWorkspaceSections,
  findSectionFilterField,
  isBooleanFilterOperator,
  normalizeBrowserOverviewSections,
  normalizePullOverviewSections,
  normalizeSectionFilter,
  normalizeThreadOverviewSections,
  normalizeUnifiedWorkspaceSections,
  overviewSectionsToolInputSchema,
  overviewSectionSurfaces,
  pullSectionFilterFieldDefs,
  pullSectionRoles,
  pullSectionStatusFilters,
  removeBrowserOverviewSection,
  removePullOverviewSection,
  removeThreadOverviewSection,
  removeUnifiedWorkspaceSection,
  threadSectionFilterFieldDefs,
  threadSectionItemKinds,
  threadSectionStatusFilters,
  unifiedSectionFilterFieldDefs,
  unifiedSectionItemKinds,
  unifiedSectionStatusFilters,
  updateBrowserOverviewSection,
  updatePullOverviewSection,
  updateThreadOverviewSection,
  updateUnifiedWorkspaceSection,
  type BrowserOverviewSectionsConfig,
  type BrowserSectionItemKind,
  type BrowserSectionStatusFilter,
  type OverviewSectionSurface,
  type OverviewSectionToolFilter,
  type PullOverviewSectionsConfig,
  type PullSectionRole,
  type PullSectionStatusFilter,
  type SectionFilter,
  type SectionFilterFieldDef,
  type SharedOverviewSections,
  type ThreadOverviewSectionsConfig,
  type ThreadSectionItemKind,
  type ThreadSectionStatusFilter,
  type UnifiedSectionItemKind,
  type UnifiedSectionStatusFilter,
  type UnifiedWorkspaceSectionsConfig,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

function describeFields<F extends string>(defs: readonly SectionFilterFieldDef<F>[]) {
  return defs.map((def) => ({
    field: def.field,
    label: def.label,
    kind: def.kind,
    operators: [...def.operators],
    ...(def.options ? { values: def.options.map((opt) => opt.value) } : {}),
  }))
}

function surfaceSchemaDescription(surface: OverviewSectionSurface) {
  switch (surface) {
    case 'threads':
      return {
        surface,
        kinds: [...threadSectionItemKinds],
        statuses: [...threadSectionStatusFilters],
        presets: ['by-type', 'by-status'],
        filterFields: describeFields(threadSectionFilterFieldDefs),
      }
    case 'unified':
      return {
        surface,
        kinds: [...unifiedSectionItemKinds],
        statuses: [...unifiedSectionStatusFilters],
        presets: ['by-type', 'by-status'],
        filterFields: describeFields(unifiedSectionFilterFieldDefs),
      }
    case 'browser':
      return {
        surface,
        kinds: [...browserSectionItemKinds],
        statuses: [...browserSectionStatusFilters],
        presets: ['by-type', 'by-status'],
        filterFields: describeFields(browserSectionFilterFieldDefs),
      }
    case 'pulls':
      return {
        surface,
        roles: [...pullSectionRoles],
        statuses: [...pullSectionStatusFilters],
        presets: ['by-status', 'by-role'],
        filterFields: describeFields(pullSectionFilterFieldDefs),
      }
  }
}

function validateAndNormalizeFilter<F extends string>(
  raw: OverviewSectionToolFilter | null | undefined,
  defs: readonly SectionFilterFieldDef<F>[],
  surface: OverviewSectionSurface,
): SectionFilter<F> | undefined {
  if (!raw) return undefined
  if (raw.rules.length === 0) return undefined
  const validFields = defs.map((def) => def.field).join(', ')
  for (const rule of raw.rules) {
    const def = findSectionFilterField(defs, rule.field)
    if (!def) {
      throw new HttpError(
        400,
        `Unknown filter field "${rule.field}" for "${surface}" sections. Valid fields: ${validFields}.`,
      )
    }
    if (!def.operators.includes(rule.operator)) {
      throw new HttpError(
        400,
        `Operator "${rule.operator}" is not valid for "${rule.field}" on "${surface}". Valid operators: ${def.operators.join(', ')}.`,
      )
    }
    if (!isBooleanFilterOperator(rule.operator)) {
      const value = rule.value?.trim() ?? ''
      if (!value) {
        throw new HttpError(
          400,
          `Filter rule for "${rule.field}" with operator "${rule.operator}" requires a non-empty value.`,
        )
      }
      if (def.kind === 'enum' && def.options?.length) {
        const allowed = def.options.map((option) => option.value)
        if (!allowed.includes(value)) {
          throw new HttpError(
            400,
            `Value "${value}" is not valid for "${rule.field}". Allowed values: ${allowed.join(', ')}.`,
          )
        }
      }
    }
  }
  return normalizeSectionFilter(
    {
      mode: raw.mode,
      rules: raw.rules.map((rule) => ({
        field: rule.field as F,
        operator: rule.operator,
        ...(rule.value !== undefined ? { value: rule.value } : {}),
      })),
    },
    defs,
  )
}

function validateList<T extends string>(
  values: readonly string[] | undefined,
  allowed: readonly T[],
  label: string,
  fallbackAll: boolean,
): T[] | undefined {
  if (values === undefined) return fallbackAll ? [...allowed] : undefined
  if (values.length === 0) throw new HttpError(400, `${label} must include at least one entry.`)
  const out: T[] = []
  for (const raw of values) {
    if (!allowed.includes(raw as T)) {
      throw new HttpError(
        400,
        `Invalid ${label} entry "${raw}". Allowed values: ${allowed.join(', ')}.`,
      )
    }
    if (!out.includes(raw as T)) out.push(raw as T)
  }
  return out
}

function validateStatus<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  if (value === undefined) return fallback
  if (!allowed.includes(value as T)) {
    throw new HttpError(400, `Invalid status "${value}". Allowed values: ${allowed.join(', ')}.`)
  }
  return value as T
}

function repositionSection<T extends { id: string }>(
  sections: readonly T[],
  sectionId: string,
  targetIndex: number,
): { sections: T[]; index: number } {
  const from = sections.findIndex((entry) => entry.id === sectionId)
  if (from < 0) throw new HttpError(404, `Section "${sectionId}" was not found.`)
  const clamped = Math.max(0, Math.min(sections.length - 1, targetIndex))
  if (clamped === from) return { sections: [...sections], index: from }
  const next = [...sections]
  const [item] = next.splice(from, 1)
  next.splice(clamped, 0, item!)
  return { sections: next, index: clamped }
}

function resolveCreationIndex(
  length: number,
  currentIndex: number,
  placement: 'top' | 'bottom' | 'default' | undefined,
  explicitIndex: number | undefined,
  hasFilter: boolean,
): number {
  if (explicitIndex !== undefined) return Math.max(0, Math.min(length - 1, explicitIndex))
  if (placement === 'top') return 0
  if (placement === 'bottom') return length - 1
  if (placement === 'default') return currentIndex
  // Filtered sections default to top so first-match ordering lets them claim items before broad defaults.
  return hasFilter ? 0 : currentIndex
}

function resolveMoveIndex(
  length: number,
  currentIndex: number,
  direction: 'up' | 'down' | 'top' | 'bottom' | undefined,
  explicitIndex: number | undefined,
): number {
  if (explicitIndex !== undefined) return Math.max(0, Math.min(length - 1, explicitIndex))
  if (direction === 'top') return 0
  if (direction === 'bottom') return length - 1
  if (direction === 'up') return Math.max(0, currentIndex - 1)
  if (direction === 'down') return Math.min(length - 1, currentIndex + 1)
  throw new HttpError(
    400,
    'Specify either direction ("up", "down", "top", "bottom") or index for action="move_section".',
  )
}

function readSurfaceConfig(
  shared: SharedOverviewSections | undefined,
  surface: OverviewSectionSurface,
):
  | ThreadOverviewSectionsConfig
  | UnifiedWorkspaceSectionsConfig
  | BrowserOverviewSectionsConfig
  | PullOverviewSectionsConfig {
  switch (surface) {
    case 'threads':
      return shared?.threads
        ? cloneThreadOverviewSections(normalizeThreadOverviewSections(shared.threads.sections))
        : cloneThreadOverviewSections(defaultThreadOverviewSections)
    case 'unified':
      return shared?.unified
        ? cloneUnifiedWorkspaceSections(normalizeUnifiedWorkspaceSections(shared.unified.sections))
        : cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
    case 'browser':
      return shared?.browser
        ? cloneBrowserOverviewSections(normalizeBrowserOverviewSections(shared.browser.sections))
        : cloneBrowserOverviewSections(defaultBrowserOverviewSections)
    case 'pulls':
      return shared?.pulls
        ? clonePullOverviewSections(normalizePullOverviewSections(shared.pulls.sections))
        : clonePullOverviewSections(defaultPullOverviewSections)
  }
}

function saveSurfaceConfig(
  s: Services,
  surface: OverviewSectionSurface,
  sections:
    | ThreadOverviewSectionsConfig
    | UnifiedWorkspaceSectionsConfig
    | BrowserOverviewSectionsConfig
    | PullOverviewSectionsConfig,
) {
  const existing = s.defaults.get().sharedOverviewSections?.[surface]
  const entry = {
    sections,
    updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
    changeId: randomUUID(),
  }
  const patch: SharedOverviewSections = { [surface]: entry } as SharedOverviewSections
  const merged = s.defaults.mergeOverviewSections(patch)
  s.store.bumpRevision()
  return merged[surface]!
}

/** Execute the `overview_sections` MCP tool call from an active agent run. */
export function runOverviewSectionsTool(
  s: Services,
  _callerTaskId: string,
  rawPayload: unknown,
  readOnly = false,
): unknown {
  const bodyObj =
    rawPayload && typeof rawPayload === 'object' && 'command' in rawPayload
      ? (rawPayload as { command: unknown }).command
      : rawPayload
  const cmd = decode(overviewSectionsToolInputSchema, bodyObj)

  if (cmd.action === 'list') {
    const shared = s.defaults.get().sharedOverviewSections
    if (cmd.surface) {
      return {
        surface: cmd.surface,
        sections: readSurfaceConfig(shared, cmd.surface),
        updatedAt: shared?.[cmd.surface]?.updatedAt ?? null,
        schema: surfaceSchemaDescription(cmd.surface),
      }
    }
    return {
      surfaces: Object.fromEntries(
        overviewSectionSurfaces.map((surface) => [
          surface,
          {
            sections: readSurfaceConfig(shared, surface),
            updatedAt: shared?.[surface]?.updatedAt ?? null,
            schema: surfaceSchemaDescription(surface),
          },
        ]),
      ),
    }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] overview_sections.${cmd.action} requires write access.`)
  }

  const surface = cmd.surface
  if (!surface) {
    throw new HttpError(
      400,
      `surface ("threads", "unified", "browser", or "pulls") is required for action="${cmd.action}".`,
    )
  }

  const shared = s.defaults.get().sharedOverviewSections

  if (cmd.action === 'reset') {
    const next =
      surface === 'threads'
        ? cloneThreadOverviewSections(defaultThreadOverviewSections)
        : surface === 'unified'
          ? cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
          : surface === 'browser'
            ? cloneBrowserOverviewSections(defaultBrowserOverviewSections)
            : clonePullOverviewSections(defaultPullOverviewSections)
    const saved = saveSurfaceConfig(s, surface, next)
    return { ok: true, surface, sections: saved.sections, updatedAt: saved.updatedAt }
  }

  if (cmd.action === 'set_pin_on_top') {
    if (typeof cmd.pinAllOnTop !== 'boolean') {
      throw new HttpError(400, 'pinAllOnTop (boolean) is required for action="set_pin_on_top".')
    }
    const current = readSurfaceConfig(shared, surface)
    const next = { ...current, pinAllOnTop: cmd.pinAllOnTop }
    const saved = saveSurfaceConfig(s, surface, next)
    return { ok: true, surface, sections: saved.sections, updatedAt: saved.updatedAt }
  }

  if (cmd.action === 'apply_preset') {
    if (!cmd.preset) throw new HttpError(400, 'preset is required for action="apply_preset".')
    let next:
      | ThreadOverviewSectionsConfig
      | UnifiedWorkspaceSectionsConfig
      | BrowserOverviewSectionsConfig
      | PullOverviewSectionsConfig
    if (surface === 'pulls') {
      if (cmd.preset !== 'by-status' && cmd.preset !== 'by-role') {
        throw new HttpError(400, 'Pull request sections support presets "by-status" and "by-role".')
      }
      next = applyPullOverviewPreset(
        readSurfaceConfig(shared, 'pulls') as PullOverviewSectionsConfig,
        cmd.preset,
      )
    } else {
      if (cmd.preset !== 'by-type' && cmd.preset !== 'by-status') {
        throw new HttpError(400, `${surface} sections support presets "by-type" and "by-status".`)
      }
      next =
        surface === 'threads'
          ? applyThreadOverviewPreset(
              readSurfaceConfig(shared, 'threads') as ThreadOverviewSectionsConfig,
              cmd.preset,
            )
          : surface === 'unified'
            ? applyUnifiedWorkspacePreset(
                readSurfaceConfig(shared, 'unified') as UnifiedWorkspaceSectionsConfig,
                cmd.preset,
              )
            : applyBrowserOverviewPreset(
                readSurfaceConfig(shared, 'browser') as BrowserOverviewSectionsConfig,
                cmd.preset,
              )
    }
    const saved = saveSurfaceConfig(s, surface, next)
    return { ok: true, surface, sections: saved.sections, updatedAt: saved.updatedAt }
  }

  if (cmd.action === 'remove_section') {
    if (!cmd.sectionId) {
      throw new HttpError(400, 'sectionId is required for action="remove_section".')
    }
    const current = readSurfaceConfig(shared, surface)
    if (!current.sections.some((entry) => entry.id === cmd.sectionId)) {
      throw new HttpError(404, `Section "${cmd.sectionId}" was not found on "${surface}".`)
    }
    if (current.sections.length <= 1) {
      throw new HttpError(400, 'Cannot remove the last remaining section.')
    }
    const next =
      surface === 'threads'
        ? removeThreadOverviewSection(current as ThreadOverviewSectionsConfig, cmd.sectionId)
        : surface === 'unified'
          ? removeUnifiedWorkspaceSection(current as UnifiedWorkspaceSectionsConfig, cmd.sectionId)
          : surface === 'browser'
            ? removeBrowserOverviewSection(current as BrowserOverviewSectionsConfig, cmd.sectionId)
            : removePullOverviewSection(current as PullOverviewSectionsConfig, cmd.sectionId)
    const saved = saveSurfaceConfig(s, surface, next)
    return {
      ok: true,
      surface,
      removedId: cmd.sectionId,
      sections: saved.sections,
      updatedAt: saved.updatedAt,
    }
  }

  if (cmd.action === 'move_section') {
    if (!cmd.sectionId) {
      throw new HttpError(400, 'sectionId is required for action="move_section".')
    }
    const current = readSurfaceConfig(shared, surface)
    const currentIndex = current.sections.findIndex((entry) => entry.id === cmd.sectionId)
    if (currentIndex < 0) {
      throw new HttpError(404, `Section "${cmd.sectionId}" was not found on "${surface}".`)
    }
    const targetIndex = resolveMoveIndex(
      current.sections.length,
      currentIndex,
      cmd.direction,
      cmd.index,
    )
    const moved = repositionSection(
      current.sections as readonly { id: string }[],
      cmd.sectionId,
      targetIndex,
    )
    const next = { ...current, sections: moved.sections } as typeof current
    const saved = saveSurfaceConfig(s, surface, next)
    return {
      ok: true,
      surface,
      sectionId: cmd.sectionId,
      index: moved.index,
      sections: saved.sections,
      updatedAt: saved.updatedAt,
    }
  }

  if (cmd.action === 'create_section') {
    const name = cmd.name?.trim()
    if (!name) throw new HttpError(400, 'name is required for action="create_section".')

    if (surface === 'threads') {
      const current = readSurfaceConfig(shared, 'threads') as ThreadOverviewSectionsConfig
      const kinds = validateList<ThreadSectionItemKind>(
        cmd.kinds,
        threadSectionItemKinds,
        'kinds',
        true,
      )!
      const status = validateStatus<ThreadSectionStatusFilter>(
        cmd.status,
        threadSectionStatusFilters,
        'all',
      )
      const filter = validateAndNormalizeFilter(cmd.filter, threadSectionFilterFieldDefs, 'threads')
      const added = addThreadOverviewSection(current, {
        name,
        kinds,
        status,
        enabled: cmd.enabled ?? true,
        ...(filter ? { filter } : {}),
      })
      const existingIds = new Set(current.sections.map((entry) => entry.id))
      const created = added.sections.find((entry) => !existingIds.has(entry.id))
      if (!created) throw new HttpError(400, 'Could not create section.')
      const createdIdx = added.sections.findIndex((entry) => entry.id === created.id)
      const targetIdx = resolveCreationIndex(
        added.sections.length,
        createdIdx,
        cmd.placement,
        cmd.index,
        Boolean(filter),
      )
      const placed = repositionSection(added.sections, created.id, targetIdx)
      const saved = saveSurfaceConfig(s, 'threads', { ...added, sections: placed.sections })
      return {
        ok: true,
        surface,
        created,
        index: placed.index,
        sections: saved.sections,
        updatedAt: saved.updatedAt,
      }
    }

    if (surface === 'unified') {
      const current = readSurfaceConfig(shared, 'unified') as UnifiedWorkspaceSectionsConfig
      const kinds = validateList<UnifiedSectionItemKind>(
        cmd.kinds,
        unifiedSectionItemKinds,
        'kinds',
        true,
      )!
      const status = validateStatus<UnifiedSectionStatusFilter>(
        cmd.status,
        unifiedSectionStatusFilters,
        'all',
      )
      const filter = validateAndNormalizeFilter(
        cmd.filter,
        unifiedSectionFilterFieldDefs,
        'unified',
      )
      const added = addUnifiedWorkspaceSection(current, {
        name,
        kinds,
        status,
        enabled: cmd.enabled ?? true,
        ...(cmd.collapsedByDefault !== undefined
          ? { collapsedByDefault: cmd.collapsedByDefault }
          : {}),
        ...(filter ? { filter } : {}),
      })
      const existingIds = new Set(current.sections.map((entry) => entry.id))
      const created = added.sections.find((entry) => !existingIds.has(entry.id))
      if (!created) throw new HttpError(400, 'Could not create section.')
      const createdIdx = added.sections.findIndex((entry) => entry.id === created.id)
      const targetIdx = resolveCreationIndex(
        added.sections.length,
        createdIdx,
        cmd.placement,
        cmd.index,
        Boolean(filter),
      )
      const placed = repositionSection(added.sections, created.id, targetIdx)
      const saved = saveSurfaceConfig(s, 'unified', { ...added, sections: placed.sections })
      return {
        ok: true,
        surface,
        created,
        index: placed.index,
        sections: saved.sections,
        updatedAt: saved.updatedAt,
      }
    }

    if (surface === 'browser') {
      const current = readSurfaceConfig(shared, 'browser') as BrowserOverviewSectionsConfig
      const kinds = validateList<BrowserSectionItemKind>(
        cmd.kinds,
        browserSectionItemKinds,
        'kinds',
        true,
      )!
      const status = validateStatus<BrowserSectionStatusFilter>(
        cmd.status,
        browserSectionStatusFilters,
        'active',
      )
      const filter = validateAndNormalizeFilter(
        cmd.filter,
        browserSectionFilterFieldDefs,
        'browser',
      )
      let added = addBrowserOverviewSection(current, {
        name,
        kinds,
        status,
        ...(filter ? { filter } : {}),
      })
      const existingIds = new Set(current.sections.map((entry) => entry.id))
      let created = added.sections.find((entry) => !existingIds.has(entry.id))
      if (!created) throw new HttpError(400, 'Could not create section.')
      if (cmd.enabled === false) {
        added = updateBrowserOverviewSection(added, created.id, { enabled: false })
        created = added.sections.find((entry) => entry.id === created!.id)!
      }
      const createdIdx = added.sections.findIndex((entry) => entry.id === created.id)
      const targetIdx = resolveCreationIndex(
        added.sections.length,
        createdIdx,
        cmd.placement,
        cmd.index,
        Boolean(filter),
      )
      const placed = repositionSection(added.sections, created.id, targetIdx)
      const saved = saveSurfaceConfig(s, 'browser', { ...added, sections: placed.sections })
      return {
        ok: true,
        surface,
        created,
        index: placed.index,
        sections: saved.sections,
        updatedAt: saved.updatedAt,
      }
    }

    const current = readSurfaceConfig(shared, 'pulls') as PullOverviewSectionsConfig
    const roles = validateList<PullSectionRole>(cmd.roles, pullSectionRoles, 'roles', true)!
    const status = validateStatus<PullSectionStatusFilter>(
      cmd.status,
      pullSectionStatusFilters,
      'all',
    )
    const filter = validateAndNormalizeFilter(cmd.filter, pullSectionFilterFieldDefs, 'pulls')
    let added = addPullOverviewSection(current, {
      name,
      roles,
      status,
      ...(filter ? { filter } : {}),
    })
    const existingIds = new Set(current.sections.map((entry) => entry.id))
    let created = added.sections.find((entry) => !existingIds.has(entry.id))
    if (!created) throw new HttpError(400, 'Could not create section.')
    if (cmd.enabled === false) {
      added = updatePullOverviewSection(added, created.id, { enabled: false })
      created = added.sections.find((entry) => entry.id === created!.id)!
    }
    const createdIdx = added.sections.findIndex((entry) => entry.id === created.id)
    const targetIdx = resolveCreationIndex(
      added.sections.length,
      createdIdx,
      cmd.placement,
      cmd.index,
      Boolean(filter),
    )
    const placed = repositionSection(added.sections, created.id, targetIdx)
    const saved = saveSurfaceConfig(s, 'pulls', { ...added, sections: placed.sections })
    return {
      ok: true,
      surface,
      created,
      index: placed.index,
      sections: saved.sections,
      updatedAt: saved.updatedAt,
    }
  }

  if (cmd.action === 'update_section') {
    if (!cmd.sectionId) {
      throw new HttpError(400, 'sectionId is required for action="update_section".')
    }
    if (cmd.name !== undefined && !cmd.name.trim()) {
      throw new HttpError(400, 'Section name cannot be empty.')
    }

    if (surface === 'threads') {
      const current = readSurfaceConfig(shared, 'threads') as ThreadOverviewSectionsConfig
      if (!current.sections.some((entry) => entry.id === cmd.sectionId)) {
        throw new HttpError(404, `Section "${cmd.sectionId}" was not found on "threads".`)
      }
      const kinds = validateList<ThreadSectionItemKind>(
        cmd.kinds,
        threadSectionItemKinds,
        'kinds',
        false,
      )
      const status =
        cmd.status !== undefined
          ? validateStatus<ThreadSectionStatusFilter>(cmd.status, threadSectionStatusFilters, 'all')
          : undefined
      const filterPatch =
        cmd.filter !== undefined
          ? {
              filter: validateAndNormalizeFilter(
                cmd.filter,
                threadSectionFilterFieldDefs,
                'threads',
              ),
            }
          : {}
      const next = updateThreadOverviewSection(current, cmd.sectionId, {
        ...(cmd.name !== undefined ? { name: cmd.name } : {}),
        ...(kinds ? { kinds } : {}),
        ...(status ? { status } : {}),
        ...(cmd.enabled !== undefined ? { enabled: cmd.enabled } : {}),
        ...filterPatch,
      })
      const saved = saveSurfaceConfig(s, 'threads', next)
      return {
        ok: true,
        surface,
        updated: saved.sections.sections.find((entry) => entry.id === cmd.sectionId),
        sections: saved.sections,
        updatedAt: saved.updatedAt,
      }
    }

    if (surface === 'unified') {
      const current = readSurfaceConfig(shared, 'unified') as UnifiedWorkspaceSectionsConfig
      if (!current.sections.some((entry) => entry.id === cmd.sectionId)) {
        throw new HttpError(404, `Section "${cmd.sectionId}" was not found on "unified".`)
      }
      const kinds = validateList<UnifiedSectionItemKind>(
        cmd.kinds,
        unifiedSectionItemKinds,
        'kinds',
        false,
      )
      const status =
        cmd.status !== undefined
          ? validateStatus<UnifiedSectionStatusFilter>(
              cmd.status,
              unifiedSectionStatusFilters,
              'all',
            )
          : undefined
      const filterPatch =
        cmd.filter !== undefined
          ? {
              filter: validateAndNormalizeFilter(
                cmd.filter,
                unifiedSectionFilterFieldDefs,
                'unified',
              ),
            }
          : {}
      const next = updateUnifiedWorkspaceSection(current, cmd.sectionId, {
        ...(cmd.name !== undefined ? { name: cmd.name } : {}),
        ...(kinds ? { kinds } : {}),
        ...(status ? { status } : {}),
        ...(cmd.enabled !== undefined ? { enabled: cmd.enabled } : {}),
        ...(cmd.collapsedByDefault !== undefined
          ? { collapsedByDefault: cmd.collapsedByDefault }
          : {}),
        ...filterPatch,
      })
      const saved = saveSurfaceConfig(s, 'unified', next)
      return {
        ok: true,
        surface,
        updated: saved.sections.sections.find((entry) => entry.id === cmd.sectionId),
        sections: saved.sections,
        updatedAt: saved.updatedAt,
      }
    }

    if (surface === 'browser') {
      const current = readSurfaceConfig(shared, 'browser') as BrowserOverviewSectionsConfig
      if (!current.sections.some((entry) => entry.id === cmd.sectionId)) {
        throw new HttpError(404, `Section "${cmd.sectionId}" was not found on "browser".`)
      }
      const kinds = validateList<BrowserSectionItemKind>(
        cmd.kinds,
        browserSectionItemKinds,
        'kinds',
        false,
      )
      const status =
        cmd.status !== undefined
          ? validateStatus<BrowserSectionStatusFilter>(
              cmd.status,
              browserSectionStatusFilters,
              'active',
            )
          : undefined
      const filterPatch =
        cmd.filter !== undefined
          ? {
              filter: validateAndNormalizeFilter(
                cmd.filter,
                browserSectionFilterFieldDefs,
                'browser',
              ),
            }
          : {}
      const next = updateBrowserOverviewSection(current, cmd.sectionId, {
        ...(cmd.name !== undefined ? { name: cmd.name } : {}),
        ...(kinds ? { kinds } : {}),
        ...(status ? { status } : {}),
        ...(cmd.enabled !== undefined ? { enabled: cmd.enabled } : {}),
        ...filterPatch,
      })
      const saved = saveSurfaceConfig(s, 'browser', next)
      return {
        ok: true,
        surface,
        updated: saved.sections.sections.find((entry) => entry.id === cmd.sectionId),
        sections: saved.sections,
        updatedAt: saved.updatedAt,
      }
    }

    const current = readSurfaceConfig(shared, 'pulls') as PullOverviewSectionsConfig
    if (!current.sections.some((entry) => entry.id === cmd.sectionId)) {
      throw new HttpError(404, `Section "${cmd.sectionId}" was not found on "pulls".`)
    }
    const roles = validateList<PullSectionRole>(cmd.roles, pullSectionRoles, 'roles', false)
    const status =
      cmd.status !== undefined
        ? validateStatus<PullSectionStatusFilter>(cmd.status, pullSectionStatusFilters, 'all')
        : undefined
    const filterPatch =
      cmd.filter !== undefined
        ? {
            filter: validateAndNormalizeFilter(cmd.filter, pullSectionFilterFieldDefs, 'pulls'),
          }
        : {}
    const next = updatePullOverviewSection(current, cmd.sectionId, {
      ...(cmd.name !== undefined ? { name: cmd.name } : {}),
      ...(roles ? { roles } : {}),
      ...(status ? { status } : {}),
      ...(cmd.enabled !== undefined ? { enabled: cmd.enabled } : {}),
      ...filterPatch,
    })
    const saved = saveSurfaceConfig(s, 'pulls', next)
    return {
      ok: true,
      surface,
      updated: saved.sections.sections.find((entry) => entry.id === cmd.sectionId),
      sections: saved.sections,
      updatedAt: saved.updatedAt,
    }
  }

  throw new HttpError(400, 'Unknown overview_sections action.')
}
