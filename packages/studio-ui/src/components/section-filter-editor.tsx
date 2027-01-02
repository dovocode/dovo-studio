import { useId, useState } from 'react'
import { ChevronDown, ChevronRight, Filter, Plus, X } from 'lucide-react'
import {
  SECTION_FILTER_MAX_RULES,
  SECTION_FILTER_MAX_VALUE_LENGTH,
  changeSectionFilterRuleField,
  defaultSectionFilterRule,
  findSectionFilterField,
  isBooleanFilterOperator,
  isWildcardFilterOperator,
  sectionFilterModeLabels,
  sectionFilterModes,
  sectionFilterOperatorLabels,
  type SectionFilter,
  type SectionFilterFieldDef,
  type SectionFilterMode,
  type SectionFilterOperator,
  type SectionFilterRule,
  type SectionFilterSuggestions,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

export type SectionFilterEditorProps<F extends string> = {
  fields: readonly SectionFilterFieldDef<F>[]
  value: SectionFilter<F> | undefined
  onChange: (next: SectionFilter<F> | undefined) => void
  suggestions?: SectionFilterSuggestions<F>
  idPrefix?: string
}

export function SectionFilterEditor<F extends string>({
  fields,
  value,
  onChange,
  suggestions,
  idPrefix,
}: SectionFilterEditorProps<F>) {
  const uiText = useInterfaceText()
  const baseId = useId()
  const prefix = idPrefix ?? baseId
  const rules = value?.rules ?? []
  const mode: SectionFilterMode = value?.mode ?? 'all'
  const [expanded, setExpanded] = useState(() => rules.length > 0)

  const commitRules = (nextRules: SectionFilterRule<F>[], nextMode: SectionFilterMode = mode) => {
    if (nextRules.length === 0) {
      onChange(undefined)
      return
    }
    onChange({ mode: nextMode, rules: nextRules })
  }

  const addRule = () => {
    const rule = defaultSectionFilterRule(fields)
    if (!rule || rules.length >= SECTION_FILTER_MAX_RULES) return
    setExpanded(true)
    commitRules([...rules, rule])
  }

  const updateRule = (index: number, nextRule: SectionFilterRule<F>) => {
    commitRules(rules.map((entry, idx) => (idx === index ? nextRule : entry)))
  }

  const removeRule = (index: number) => {
    commitRules(rules.filter((_, idx) => idx !== index))
  }

  const hasMissingValues = rules.some((rule) => {
    if (isBooleanFilterOperator(rule.operator)) return false
    return !rule.value?.trim().length
  })

  return (
    <div className="rounded-md border border-border-hairline bg-surface-l1/40">
      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
        <button
          type="button"
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-ink-secondary hover:text-ink-primary"
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <Filter className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{uiText('Advanced filters')}</span>
          {rules.length > 0 && (
            <span className="rounded-full bg-control-active px-1.5 py-0.5 text-micro font-medium text-ink-primary">
              {rules.length}
            </span>
          )}
        </button>
        {!expanded && rules.length === 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-xs"
            onClick={addRule}
          >
            <Plus className="size-3" aria-hidden="true" />
            {uiText('Add filter')}
          </Button>
        )}
      </div>

      {expanded && (
        <div className="space-y-2 border-t border-border-hairline px-2.5 py-2.5">
          {rules.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-ink-secondary">{uiText('Match')}</span>
              <div className="flex items-center gap-1" role="group" aria-label={uiText('Match')}>
                {sectionFilterModes.map((candidate) => (
                  <Button
                    key={candidate}
                    type="button"
                    size="sm"
                    variant={mode === candidate ? 'secondary' : 'outline'}
                    aria-pressed={mode === candidate}
                    className="h-6 px-2 text-xs"
                    onClick={() => commitRules(rules, candidate)}
                  >
                    {uiText(sectionFilterModeLabels[candidate])}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {rules.length === 0 ? (
            <p className="text-xs text-ink-tertiary">
              {uiText('Combine rules on properties, patterns, or flags to narrow this section.')}
            </p>
          ) : (
            <div className="space-y-2">
              {rules.map((rule, index) => {
                const def = findSectionFilterField(fields, rule.field) ?? fields[0]
                if (!def) return null
                const isBool = isBooleanFilterOperator(rule.operator)
                const fieldSuggestions = suggestions?.[rule.field] ?? []
                const datalistId =
                  !isBool && def.kind === 'text' && fieldSuggestions.length > 0
                    ? `${prefix}-suggest-${index}`
                    : undefined
                const quickSuggestions =
                  !isBool && def.kind === 'text'
                    ? fieldSuggestions
                        .filter(
                          (item) => item.toLowerCase() !== (rule.value?.trim().toLowerCase() ?? ''),
                        )
                        .slice(0, 5)
                    : []
                const placeholder = isWildcardFilterOperator(rule.operator)
                  ? uiText('Use * or ? wildcards')
                  : def.placeholder
                    ? uiText(def.placeholder)
                    : uiText('Enter a value')

                return (
                  <div
                    key={`${rule.field}-${index}`}
                    data-filter-rule={index}
                    className="space-y-1.5 rounded-md border border-border-hairline bg-surface-inset/40 p-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <Select
                        value={rule.field}
                        onValueChange={(nextField) =>
                          updateRule(
                            index,
                            changeSectionFilterRuleField(rule, nextField as F, fields),
                          )
                        }
                      >
                        <SelectTrigger
                          aria-label={uiText('Filter field')}
                          className="h-7 min-w-0 flex-1 text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {fields.map((option) => (
                            <SelectItem key={option.field} value={option.field}>
                              {uiText(option.label)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Select
                        value={rule.operator}
                        onValueChange={(nextOp) => {
                          const operator = nextOp as SectionFilterOperator
                          updateRule(index, {
                            field: rule.field,
                            operator,
                            ...(isBooleanFilterOperator(operator)
                              ? {}
                              : { value: rule.value ?? '' }),
                          })
                        }}
                      >
                        <SelectTrigger
                          aria-label={uiText('Filter operator')}
                          className="h-7 min-w-0 flex-1 text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {def.operators.map((op) => (
                            <SelectItem key={op} value={op}>
                              {uiText(sectionFilterOperatorLabels[op])}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7 shrink-0"
                        aria-label={uiText('Remove filter')}
                        onClick={() => removeRule(index)}
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>

                    {!isBool && def.kind === 'enum' && def.options && (
                      <Select
                        value={rule.value ?? def.options[0]?.value ?? ''}
                        onValueChange={(nextValue) =>
                          updateRule(index, { ...rule, value: nextValue })
                        }
                      >
                        <SelectTrigger aria-label={uiText('Filter value')} className="h-7 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {def.options.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {uiText(opt.label)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    {!isBool && def.kind === 'text' && (
                      <div className="space-y-1">
                        <Input
                          aria-label={uiText('Filter value')}
                          list={datalistId}
                          maxLength={SECTION_FILTER_MAX_VALUE_LENGTH}
                          placeholder={placeholder}
                          className="h-7 text-xs"
                          value={rule.value ?? ''}
                          onChange={(event) =>
                            updateRule(index, { ...rule, value: event.target.value })
                          }
                        />
                        {datalistId && (
                          <datalist id={datalistId}>
                            {fieldSuggestions.map((item) => (
                              <option key={item} value={item} />
                            ))}
                          </datalist>
                        )}
                        {quickSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {quickSuggestions.map((item) => (
                              <button
                                key={item}
                                type="button"
                                className="max-w-[14rem] truncate rounded border border-border-hairline bg-surface-l2/70 px-1.5 py-0.5 text-micro text-ink-secondary hover:bg-control-active hover:text-ink-primary"
                                onClick={() => updateRule(index, { ...rule, value: item })}
                              >
                                {item}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {hasMissingValues && (
            <p className="text-xs text-destructive">
              {uiText('Fill in every filter value to save.')}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              disabled={rules.length >= SECTION_FILTER_MAX_RULES}
              onClick={addRule}
            >
              <Plus className="size-3" aria-hidden="true" />
              {uiText('Add filter')}
            </Button>
            {rules.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs text-ink-secondary"
                onClick={() => onChange(undefined)}
              >
                {uiText('Clear filters')}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
