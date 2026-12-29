export type ModelMatchRelation = 'exact' | 'alias' | 'verified-fallback' | 'not-reported'

export type ChildModelComparisonInput = {
  readonly requestedProvider?: string
  readonly requestedModel?: string
  readonly requestedEffort?: string
  readonly reportedModel?: string
  readonly reportedEffort?: string
  readonly computerName?: string
}

export type ChildModelComparison = {
  readonly requestedRoute: string
  readonly requestedEffort: string
  readonly reportedModel: string
  readonly reportedEffort: string
  readonly computerName: string
  readonly relation: ModelMatchRelation
  readonly relationLabel: string
  readonly detailLine: string
}

const NOT_REPORTED = 'Not reported'

function cleanModelToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z0-9._-]+\//, '')
    .replace(/@[a-z0-9._-]+$/, '')
}

function modelFamilyKey(raw: string): string {
  const token = cleanModelToken(raw)
  if (/opus/.test(token)) return 'claude-opus'
  if (/sonnet/.test(token)) return 'claude-sonnet'
  if (/haiku/.test(token)) return 'claude-haiku'
  if (/gemini/.test(token)) {
    if (/flash/.test(token)) return 'gemini-flash'
    if (/neon/.test(token)) return 'gemini-neon'
    if (/pro/.test(token)) return 'gemini-pro'
    return 'gemini'
  }
  if (/gpt-5|codex/.test(token)) return 'openai-gpt5'
  if (/o3|o4/.test(token)) return 'openai-reasoning'
  return token
    .replace(/-(?:20\d{6}|latest|preview|exp|00\d|\d{4}-\d{2}-\d{2})$/g, '')
    .replace(/[._-]+/g, '-')
}

function isAliasMatch(requested: string, reported: string): boolean {
  const reqToken = cleanModelToken(requested)
  const repToken = cleanModelToken(reported)
  if (!reqToken || !repToken) return false
  if (reqToken === repToken) return false

  const reqFamily = modelFamilyKey(reqToken)
  const repFamily = modelFamilyKey(repToken)
  if (reqFamily === repFamily) return true

  // Broad requested family shorthand like "gemini" matches versioned concrete Gemini models,
  // whereas an explicit tier like "gemini-pro" reported as "gemini-flash" is a verified fallback.
  if (reqFamily === 'gemini' && repFamily.startsWith('gemini')) return true
  if (repToken.startsWith(`${reqToken}-`) || repToken.startsWith(`${reqToken}.`)) return true
  return false
}

/**
 * Compares the requested route/effort against the reported model/effort for a child thread (#10).
 * Always keeps requested values, shows "Not reported" for missing metadata, never infers reported effort,
 * and distinguishes aliases from a verified fallback.
 */
export function compareChildModelMetadata(input: ChildModelComparisonInput): ChildModelComparison {
  const requestedModel = input.requestedModel?.trim() || ''
  const requestedProvider = input.requestedProvider?.trim() || ''
  const requestedRoute = requestedModel
    ? requestedProvider &&
      !requestedModel.toLowerCase().startsWith(`${requestedProvider.toLowerCase()}/`)
      ? `${requestedProvider}/${requestedModel}`
      : requestedModel
    : requestedProvider || NOT_REPORTED

  const requestedEffort = input.requestedEffort?.trim() || NOT_REPORTED
  const reportedModelRaw = input.reportedModel?.trim() || ''
  const reportedEffortRaw = input.reportedEffort?.trim() || ''
  const computerName = input.computerName?.trim() || NOT_REPORTED

  const reportedModel = reportedModelRaw || NOT_REPORTED
  // Never infer actual effort from requestedEffort when metadata is missing.
  const reportedEffort = reportedEffortRaw || NOT_REPORTED

  let relation: ModelMatchRelation = 'not-reported'
  let relationLabel = NOT_REPORTED

  if (reportedModelRaw) {
    if (!requestedModel) {
      relation = 'exact'
      relationLabel = 'Reported'
    } else if (cleanModelToken(requestedModel) === cleanModelToken(reportedModelRaw)) {
      relation = 'exact'
      relationLabel = 'Matched'
    } else if (isAliasMatch(requestedModel, reportedModelRaw)) {
      relation = 'alias'
      relationLabel = 'Alias'
    } else {
      relation = 'verified-fallback'
      relationLabel = 'Verified fallback'
    }
  }

  const detailLine = [
    `Requested: ${requestedRoute} (${requestedEffort})`,
    `Reported: ${reportedModel} (${reportedEffort})${relation === 'alias' || relation === 'verified-fallback' ? ` · ${relationLabel}` : ''}`,
    `Computer: ${computerName}`,
  ].join(' · ')

  return {
    requestedRoute,
    requestedEffort,
    reportedModel,
    reportedEffort,
    computerName,
    relation,
    relationLabel,
    detailLine,
  }
}
