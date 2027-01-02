import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from './schema.js'
import {
  changeSectionFilterRuleField,
  cloneSectionFilter,
  collectFieldFilterSuggestions,
  collectFilterSuggestions,
  defaultSectionFilterRule,
  extractUrlHostname,
  isSectionFilterDraftValid,
  makeSectionFilterSchema,
  matchGlob,
  matchesSectionFilter,
  normalizeSectionFilter,
  sameSectionFilter,
  sectionFilterBooleanOperators,
  sectionFilterEnumOperators,
  sectionFilterTextOperators,
  summarizeSectionFilter,
  type SectionFilter,
  type SectionFilterFieldDef,
} from './section-filters.js'

const sampleFields = ['project', 'label', 'role', 'unread'] as const
type SampleField = (typeof sampleFields)[number]

const sampleFieldDefs: readonly SectionFilterFieldDef<SampleField>[] = [
  { field: 'project', label: 'Project', kind: 'text', operators: sectionFilterTextOperators },
  { field: 'label', label: 'Label', kind: 'text', operators: sectionFilterTextOperators },
  {
    field: 'role',
    label: 'Role',
    kind: 'enum',
    operators: sectionFilterEnumOperators,
    options: [
      { value: 'director', label: 'Director' },
      { value: 'managed', label: 'Managed' },
    ],
  },
  { field: 'unread', label: 'Unread', kind: 'boolean', operators: sectionFilterBooleanOperators },
]

describe('section-filters', () => {
  it('matches case-insensitive globs safely with * and ?', () => {
    expect(matchGlob('*.github.com', 'api.github.com')).toBe(true)
    expect(matchGlob('*.github.com', 'API.GITHUB.COM')).toBe(true)
    expect(matchGlob('*.github.com', 'github.com')).toBe(false)
    expect(matchGlob('feat/*', 'feat/custom-filters')).toBe(true)
    expect(matchGlob('v?.0', 'v2.0')).toBe(true)
    expect(matchGlob('v?.0', 'v20.0')).toBe(false)
    expect(matchGlob('***a***b***c***', 'xxa_y_b_z_c_w')).toBe(true)
  })

  it('extracts hostnames from URLs safely', () => {
    expect(extractUrlHostname('https://API.GitHub.com/orgs/dovo/pulls')).toBe('api.github.com')
    expect(extractUrlHostname('http://localhost:3000/dashboard')).toBe('localhost')
    expect(extractUrlHostname('not a url')).toBeUndefined()
    expect(extractUrlHostname('')).toBeUndefined()
  })

  it('evaluates text, array, enum, boolean, negation, and all/any combinators', () => {
    const filterAll: SectionFilter<SampleField> = {
      mode: 'all',
      rules: [
        { field: 'project', operator: 'matches', value: 'dovo-*' },
        { field: 'label', operator: 'is-not', value: 'wip' },
        { field: 'role', operator: 'is', value: 'director' },
        { field: 'unread', operator: 'is-true' },
      ],
    }
    expect(
      matchesSectionFilter(filterAll, {
        project: 'dovo-studio',
        label: ['bug', 'urgent'],
        role: 'director',
        unread: true,
      }),
    ).toBe(true)
    expect(
      matchesSectionFilter(filterAll, {
        project: 'dovo-studio',
        label: ['wip', 'urgent'],
        role: 'director',
        unread: true,
      }),
    ).toBe(false)
    expect(
      matchesSectionFilter(filterAll, {
        project: 'dovo-studio',
        label: [],
        role: 'director',
        unread: true,
      }),
    ).toBe(true)
    expect(
      matchesSectionFilter(filterAll, {
        project: 'dovo-studio',
        label: [],
        role: 'director',
        unread: false,
      }),
    ).toBe(false)

    const filterAny: SectionFilter<SampleField> = {
      mode: 'any',
      rules: [
        { field: 'label', operator: 'contains', value: 'sec' },
        { field: 'project', operator: 'is', value: 'infra' },
      ],
    }
    expect(matchesSectionFilter(filterAny, { project: 'web', label: ['security'] })).toBe(true)
    expect(matchesSectionFilter(filterAny, { project: 'infra', label: [] })).toBe(true)
    expect(matchesSectionFilter(filterAny, { project: 'web', label: ['docs'] })).toBe(false)
  })

  it('normalizes invalid rules, omits empty filters, and preserves equality', () => {
    expect(normalizeSectionFilter({ mode: 'all', rules: [] }, sampleFieldDefs)).toBeUndefined()
    const normalized = normalizeSectionFilter(
      {
        mode: 'any',
        rules: [
          { field: 'project', operator: 'is', value: '  Dovo Studio  ' },
          { field: 'project', operator: 'is', value: '   ' },
          { field: 'role', operator: 'is', value: 'DIRECTOR' },
          { field: 'role', operator: 'contains', value: 'dir' },
          { field: 'unread', operator: 'is-true', value: 'ignored' },
        ],
      },
      sampleFieldDefs,
    )
    expect(normalized).toEqual({
      mode: 'any',
      rules: [
        { field: 'project', operator: 'is', value: 'Dovo Studio' },
        { field: 'role', operator: 'is', value: 'director' },
        { field: 'unread', operator: 'is-true' },
      ],
    })
    expect(sameSectionFilter(normalized, cloneSectionFilter(normalized))).toBe(true)
    expect(sameSectionFilter(undefined, { mode: 'all', rules: [] })).toBe(true)
  })

  it('validates schema, draft validity, field switching, summaries, and suggestions', () => {
    const schema = makeSectionFilterSchema(sampleFields)
    expect(
      decodeResult(schema, {
        mode: 'all',
        rules: [{ field: 'project', operator: 'contains', value: 'dovo' }],
      }).success,
    ).toBe(true)
    expect(
      decodeResult(schema, {
        mode: 'all',
        rules: [{ field: 'unknown', operator: 'is', value: 'x' }],
      }).success,
    ).toBe(false)

    const initial = defaultSectionFilterRule(sampleFieldDefs, 'project')
    expect(initial).toEqual({ field: 'project', operator: 'is', value: '' })
    expect(isSectionFilterDraftValid({ mode: 'all', rules: [initial] }, sampleFieldDefs)).toBe(
      false,
    )

    const switchedToEnum = changeSectionFilterRuleField(initial, 'role', sampleFieldDefs)
    expect(switchedToEnum).toEqual({ field: 'role', operator: 'is', value: 'director' })
    expect(
      isSectionFilterDraftValid({ mode: 'all', rules: [switchedToEnum] }, sampleFieldDefs),
    ).toBe(true)

    const switchedToBool = changeSectionFilterRuleField(switchedToEnum, 'unread', sampleFieldDefs)
    expect(switchedToBool).toEqual({ field: 'unread', operator: 'is-true' })

    expect(
      summarizeSectionFilter(
        {
          mode: 'all',
          rules: [
            { field: 'project', operator: 'is', value: 'Dovo' },
            { field: 'unread', operator: 'is-true' },
            { field: 'role', operator: 'is-not', value: 'managed' },
          ],
        },
        sampleFieldDefs,
      ),
    ).toBe('Project is Dovo · Unread: Yes +1')

    expect(collectFilterSuggestions(['Beta', 'alpha', 'ALPHA', '', null, 'Gamma'])).toEqual([
      'alpha',
      'Beta',
      'Gamma',
    ])

    expect(
      collectFieldFilterSuggestions(
        [
          { project: 'Dovo', labels: ['Urgent', 'bug'], branch: undefined },
          { project: 'dovo', labels: ['bug', 'Release'], branch: '' },
        ],
        {
          project: (row) => row.project,
          label: (row) => row.labels,
          branch: (row) => row.branch,
        },
      ),
    ).toEqual({
      project: ['Dovo'],
      label: ['bug', 'Release', 'Urgent'],
    })
  })
})
