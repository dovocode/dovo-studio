import { Schema } from 'effect'
import { maxValue, mutableArray, mutableStruct } from './schema.js'

export const SECTION_FILTER_MAX_RULES = 20
export const SECTION_FILTER_MAX_VALUE_LENGTH = 200

export const sectionFilterModes = ['all', 'any'] as const
export type SectionFilterMode = (typeof sectionFilterModes)[number]

export const sectionFilterModeLabels: Record<SectionFilterMode, string> = {
  all: 'All rules',
  any: 'Any rule',
}

export const sectionFilterOperators = [
  'is',
  'is-not',
  'contains',
  'not-contains',
  'matches',
  'not-matches',
  'is-true',
  'is-false',
] as const
export type SectionFilterOperator = (typeof sectionFilterOperators)[number]

export const sectionFilterTextOperators = [
  'is',
  'is-not',
  'contains',
  'not-contains',
  'matches',
  'not-matches',
] as const satisfies readonly SectionFilterOperator[]

export const sectionFilterEnumOperators = [
  'is',
  'is-not',
] as const satisfies readonly SectionFilterOperator[]

export const sectionFilterBooleanOperators = [
  'is-true',
  'is-false',
] as const satisfies readonly SectionFilterOperator[]

export const sectionFilterOperatorLabels: Record<SectionFilterOperator, string> = {
  is: 'is',
  'is-not': 'is not',
  contains: 'contains',
  'not-contains': 'does not contain',
  matches: 'matches',
  'not-matches': 'does not match',
  'is-true': 'Yes',
  'is-false': 'No',
}

export type SectionFilterFieldKind = 'text' | 'enum' | 'boolean'

export type SectionFilterOption = {
  readonly value: string
  readonly label: string
}

export type SectionFilterFieldDef<F extends string = string> = {
  readonly field: F
  readonly label: string
  readonly kind: SectionFilterFieldKind
  readonly operators: readonly SectionFilterOperator[]
  readonly options?: readonly SectionFilterOption[]
  readonly placeholder?: string
}

export type SectionFilterRule<F extends string = string> = {
  field: F
  operator: SectionFilterOperator
  value?: string
}

export type SectionFilter<F extends string = string> = {
  mode: SectionFilterMode
  rules: SectionFilterRule<F>[]
}

export type SectionFilterItemValue = string | readonly string[] | boolean | null | undefined

export type SectionFilterSuggestions<F extends string = string> = Partial<
  Record<F, readonly string[]>
>

export function isBooleanFilterOperator(operator: SectionFilterOperator): boolean {
  return operator === 'is-true' || operator === 'is-false'
}

export function isWildcardFilterOperator(operator: SectionFilterOperator): boolean {
  return operator === 'matches' || operator === 'not-matches'
}

export function makeSectionFilterSchema<const Fields extends readonly [string, ...string[]]>(
  fields: Fields,
) {
  const ruleSchema = mutableStruct({
    field: Schema.Literals(fields),
    operator: Schema.Literals(sectionFilterOperators),
    value: Schema.optional(maxValue(Schema.String, SECTION_FILTER_MAX_VALUE_LENGTH)),
  })
  return mutableStruct({
    mode: Schema.Literals(sectionFilterModes),
    rules: maxValue(mutableArray(ruleSchema), SECTION_FILTER_MAX_RULES),
  })
}

/** Case-insensitive glob matching supporting `*` (zero or more chars) and `?` (one char). */
export function matchGlob(pattern: string, candidate: string): boolean {
  const p = pattern.toLowerCase()
  const s = candidate.toLowerCase()
  let pi = 0
  let si = 0
  let starPi = -1
  let starSi = 0
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
      pi += 1
      si += 1
    } else if (pi < p.length && p[pi] === '*') {
      starPi = pi
      starSi = si
      pi += 1
    } else if (starPi >= 0) {
      pi = starPi + 1
      starSi += 1
      si = starSi
    } else {
      return false
    }
  }
  while (pi < p.length && p[pi] === '*') pi += 1
  return pi === p.length
}

/** Safely extract the lowercase hostname from a URL string. */
export function extractUrlHostname(raw?: string | null): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined
  try {
    const parsed = new URL(value)
    return parsed.hostname ? parsed.hostname.toLowerCase() : undefined
  } catch {
    return undefined
  }
}

export function findSectionFilterField<F extends string>(
  fieldDefs: readonly SectionFilterFieldDef<F>[],
  field: string,
): SectionFilterFieldDef<F> | undefined {
  return fieldDefs.find((entry) => entry.field === field)
}

export function defaultSectionFilterRule<F extends string>(
  fieldDefs: readonly SectionFilterFieldDef<F>[],
  preferredField?: F,
): SectionFilterRule<F> {
  const def =
    (preferredField ? findSectionFilterField(fieldDefs, preferredField) : undefined) ??
    fieldDefs[0]!
  const operator = def.operators[0] ?? 'is'
  if (isBooleanFilterOperator(operator)) {
    return { field: def.field, operator }
  }
  if (def.kind === 'enum') {
    return { field: def.field, operator, value: def.options?.[0]?.value ?? '' }
  }
  return { field: def.field, operator, value: '' }
}

export function changeSectionFilterRuleField<F extends string>(
  rule: SectionFilterRule<F>,
  nextField: F,
  fieldDefs: readonly SectionFilterFieldDef<F>[],
): SectionFilterRule<F> {
  const def = findSectionFilterField(fieldDefs, nextField)
  if (!def) return rule
  const operator = def.operators.includes(rule.operator)
    ? rule.operator
    : (def.operators[0] ?? 'is')
  if (isBooleanFilterOperator(operator)) {
    return { field: def.field, operator }
  }
  if (def.kind === 'enum') {
    const existing = rule.value?.trim().toLowerCase()
    const matching = def.options?.find((option) => option.value.toLowerCase() === existing)
    return {
      field: def.field,
      operator,
      value: matching?.value ?? def.options?.[0]?.value ?? '',
    }
  }
  const previousDef = findSectionFilterField(fieldDefs, rule.field)
  return {
    field: def.field,
    operator,
    value: previousDef?.kind === 'text' ? (rule.value ?? '') : '',
  }
}

export function normalizeSectionFilter<F extends string>(
  filter: SectionFilter<F> | undefined,
  fieldDefs: readonly SectionFilterFieldDef<F>[],
): SectionFilter<F> | undefined {
  if (!filter || !Array.isArray(filter.rules) || filter.rules.length === 0) return undefined
  const mode: SectionFilterMode = sectionFilterModes.includes(filter.mode) ? filter.mode : 'all'
  const rules: SectionFilterRule<F>[] = []
  for (const rawRule of filter.rules) {
    if (rules.length >= SECTION_FILTER_MAX_RULES) break
    const def = findSectionFilterField(fieldDefs, rawRule.field)
    if (!def) continue
    if (!def.operators.includes(rawRule.operator)) continue
    if (isBooleanFilterOperator(rawRule.operator)) {
      rules.push({ field: def.field, operator: rawRule.operator })
      continue
    }
    const trimmed = (rawRule.value ?? '').trim().slice(0, SECTION_FILTER_MAX_VALUE_LENGTH)
    if (!trimmed) continue
    if (def.kind === 'enum' && def.options) {
      const option = def.options.find(
        (entry) => entry.value.toLowerCase() === trimmed.toLowerCase(),
      )
      if (!option) continue
      rules.push({ field: def.field, operator: rawRule.operator, value: option.value })
      continue
    }
    rules.push({ field: def.field, operator: rawRule.operator, value: trimmed })
  }
  return rules.length > 0 ? { mode, rules } : undefined
}

export function cloneSectionFilter<F extends string>(
  filter: SectionFilter<F> | undefined,
): SectionFilter<F> | undefined {
  if (!filter || filter.rules.length === 0) return undefined
  return {
    mode: filter.mode,
    rules: filter.rules.map((rule) =>
      rule.value !== undefined
        ? { field: rule.field, operator: rule.operator, value: rule.value }
        : { field: rule.field, operator: rule.operator },
    ),
  }
}

export function sameSectionFilter<F extends string>(
  left: SectionFilter<F> | undefined,
  right: SectionFilter<F> | undefined,
): boolean {
  const leftEmpty = !left || left.rules.length === 0
  const rightEmpty = !right || right.rules.length === 0
  if (leftEmpty && rightEmpty) return true
  if (leftEmpty !== rightEmpty || !left || !right) return false
  if (left.mode !== right.mode || left.rules.length !== right.rules.length) return false
  return left.rules.every((rule, index) => {
    const other = right.rules[index]
    return (
      !!other &&
      rule.field === other.field &&
      rule.operator === other.operator &&
      (rule.value ?? '') === (other.value ?? '')
    )
  })
}

export function isSectionFilterDraftValid<F extends string>(
  filter: SectionFilter<F> | undefined,
  fieldDefs: readonly SectionFilterFieldDef<F>[],
): boolean {
  if (!filter || filter.rules.length === 0) return true
  return filter.rules.every((rule) => {
    const def = findSectionFilterField(fieldDefs, rule.field)
    if (!def || !def.operators.includes(rule.operator)) return false
    if (isBooleanFilterOperator(rule.operator)) return true
    const trimmed = (rule.value ?? '').trim()
    if (!trimmed) return false
    if (def.kind === 'enum' && def.options) {
      return def.options.some((option) => option.value.toLowerCase() === trimmed.toLowerCase())
    }
    return true
  })
}

function toStringCandidates(raw: SectionFilterItemValue): string[] {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return trimmed ? [trimmed] : []
  }
  if (Array.isArray(raw)) {
    const result: string[] = []
    for (const entry of raw) {
      if (typeof entry !== 'string') continue
      const trimmed = entry.trim()
      if (trimmed) result.push(trimmed)
    }
    return result
  }
  return []
}

function matchesSingleRule<F extends string>(
  rule: SectionFilterRule<F>,
  rawValue: SectionFilterItemValue,
): boolean {
  if (rule.operator === 'is-true') return rawValue === true
  if (rule.operator === 'is-false') return rawValue !== true
  const needle = (rule.value ?? '').trim()
  if (!needle) return true
  const lowerNeedle = needle.toLowerCase()
  const candidates = toStringCandidates(rawValue)
  switch (rule.operator) {
    case 'is':
      return candidates.some((candidate) => candidate.toLowerCase() === lowerNeedle)
    case 'is-not':
      return !candidates.some((candidate) => candidate.toLowerCase() === lowerNeedle)
    case 'contains':
      return candidates.some((candidate) => candidate.toLowerCase().includes(lowerNeedle))
    case 'not-contains':
      return !candidates.some((candidate) => candidate.toLowerCase().includes(lowerNeedle))
    case 'matches':
      return candidates.some((candidate) => matchGlob(needle, candidate))
    case 'not-matches':
      return !candidates.some((candidate) => matchGlob(needle, candidate))
  }
}

export function matchesSectionFilter<F extends string>(
  filter: SectionFilter<F> | undefined,
  values: Partial<Record<F, SectionFilterItemValue>>,
): boolean {
  if (!filter || filter.rules.length === 0) return true
  const evaluate = (rule: SectionFilterRule<F>) => matchesSingleRule(rule, values[rule.field])
  return filter.mode === 'any' ? filter.rules.some(evaluate) : filter.rules.every(evaluate)
}

export function formatSectionFilterRule<F extends string>(
  rule: SectionFilterRule<F>,
  fieldDefs: readonly SectionFilterFieldDef<F>[],
  translate: (text: string) => string = (text) => text,
): string {
  const def = findSectionFilterField(fieldDefs, rule.field)
  const fieldLabel = def ? translate(def.label) : rule.field
  const operatorLabel = translate(sectionFilterOperatorLabels[rule.operator])
  if (isBooleanFilterOperator(rule.operator)) {
    return `${fieldLabel}: ${operatorLabel}`
  }
  const valueText =
    def?.kind === 'enum' && def.options
      ? translate(
          def.options.find((option) => option.value === rule.value)?.label ?? rule.value ?? '',
        )
      : (rule.value ?? '')
  return `${fieldLabel} ${operatorLabel} ${valueText}`.trim()
}

export function summarizeSectionFilter<F extends string>(
  filter: SectionFilter<F> | undefined,
  fieldDefs: readonly SectionFilterFieldDef<F>[],
  translate: (text: string) => string = (text) => text,
  maxVisible = 2,
): string {
  if (!filter || filter.rules.length === 0) return ''
  const visible = filter.rules
    .slice(0, maxVisible)
    .map((rule) => formatSectionFilterRule(rule, fieldDefs, translate))
  const joiner = filter.mode === 'any' ? ' | ' : ' · '
  const extra = filter.rules.length - visible.length
  return extra > 0 ? `${visible.join(joiner)} +${extra}` : visible.join(joiner)
}

export function collectFilterSuggestions(
  values: Iterable<string | null | undefined>,
  limit = 24,
): string[] {
  const seen = new Map<string, string>()
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (!seen.has(key)) seen.set(key, trimmed)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b)).slice(0, limit)
}

export function collectFieldFilterSuggestions<F extends string, T>(
  items: readonly T[],
  extractors: Partial<Record<F, (item: T) => string | readonly string[] | null | undefined>>,
  limit = 24,
): SectionFilterSuggestions<F> {
  const result: Partial<Record<F, string[]>> = {}
  for (const field of Object.keys(extractors) as F[]) {
    const extract = extractors[field]
    if (!extract) continue
    const values: string[] = []
    for (const item of items) {
      const raw = extract(item)
      if (typeof raw === 'string') values.push(raw)
      else if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (typeof entry === 'string') values.push(entry)
        }
      }
    }
    const collected = collectFilterSuggestions(values, limit)
    if (collected.length > 0) result[field] = collected
  }
  return result
}
