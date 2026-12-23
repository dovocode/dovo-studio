import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCHEMA_PATH = 'packages/protocol/src/runtime/connection/runtime.ts'
export const PRODUCER_PATH = 'packages/runtime/src/http/support/runtime-snapshot.ts'
export const SYNC_PRODUCER_PATH = 'packages/runtime/src/http/support/runtime-sync.ts'

const EXTRA_CAPABILITY_FLAGS = new Set([
  'inProcessAgentToolsMcp',
  'retryUsesCurrentFiles',
  'stateReplicationVersion',
  'studioExtensionComponentVersion',
  'threadReplicationVersion',
])

const EXCLUDED_DIRS = new Set([
  '.expo',
  '.git',
  '.next',
  '.vite',
  'build',
  'dist',
  'dist-electron',
  'generated',
  'node_modules',
  'out',
  'storybook-static',
  'target',
])

const SELF_FILES = new Set([
  'scripts/ci/runtime-capabilities.mjs',
  'scripts/ci/runtime-capabilities.test.mjs',
])

/**
 * Known pre-existing mismatches in the live repository so `--check` fails on
 * any new mismatch without blocking on historical debt. Resolving an entry here
 * never fails the check and is reported as `resolvedBaseline`.
 */
export const KNOWN_MISMATCH_BASELINE = {
  'schema-missing-producer': [
    'agentSubthreadHierarchySupported',
    'mainThreadIntentSupported',
    'threadReplicationVersion',
    'userAgentThreadsSupported',
  ],
  'unconsumed-capability': [
    'acpForkAndModelCatalogSupported',
    'acpMidTurnSteerSupported',
    'acpRewindAndLifecycleSupported',
    'agentFeedbackSupported',
    'agentHibernationSupported',
    'apiKeyAccountsSupported',
    'attentionInboxSupported',
    'autoStopServersOnSettleSupported',
    'automationBuilderChatSupported',
    'botIntegrationWakeupsSupported',
    'botMentionHandoffSupported',
    'botMoveConversationSupported',
    'browserCertificatesSupported',
    'browserHistoryImportSupported',
    'browserRegionTilesSupported',
    'browserResponseForkSupported',
    'browserRewindSupported',
    'browserSmartClipsSupported',
    'browserTakeoverSupported',
    'browserThreadSpacesSupported',
    'carriedTurnRecoverySupported',
    'chunkedDictationSupported',
    'claimEvidenceSupported',
    'codeModeDiagnosticsSupported',
    'conversationForkSupported',
    'customHeadersHelperSupported',
    'customHttpQuotaSupported',
    'deferredToolSearchSupported',
    'dictationVocabularySupported',
    'dualModelOrchestratorSupported',
    'fleetCursorSupported',
    'gateScriptsSupported',
    'gatewayHeaderPlaceholdersSupported',
    'ghqCloneLayoutSupported',
    'guardianTranscriptAuditSupported',
    'guestShareSupported',
    'hostProfileAndAuditExportSupported',
    'hostResourcesSupported',
    'inChatPluginConnectSupported',
    'inPlaceAutomationUpdateSupported',
    'inPlaceSessionClearSupported',
    'inProcessAgentToolsMcp',
    'larkConnectorSupported',
    'liveSwarmExecutionSupported',
    'localMessagingConnectorsSupported',
    'localModelDiscoverySupported',
    'managedHooksSupported',
    'mcpActionReceiptsSupported',
    'mcpGatewaySupported',
    'mcpSchemaGuardSupported',
    'mcpSkillsDiscoverySupported',
    'messageCitationsSupported',
    'multiRepoMarketplaceSupported',
    'multiRepoWorkspacesSupported',
    'oomProtectSupported',
    'prReferencesSupported',
    'prStackAutoMergeSupported',
    'previewProxyHardeningSupported',
    'previewTunnelSupported',
    'providerAccountsSupported',
    'proxyBridgeSupported',
    'ptyReplayRingBufferSupported',
    'questionRichMetadataSupported',
    'redactedDiagnosticsExportSupported',
    'repoConfigSupported',
    'revisionProofSupported',
    'routineMoveTargetSupported',
    'scratchToProjectPromotionSupported',
    'secretScrubbingSupported',
    'sidecarsSupported',
    'sparseWorktreesSupported',
    'strictPluginSourcePolicySupported',
    'syncProgressSupported',
    'taskCheckpointsSupported',
    'telegramConnectorSupported',
    'terminalAccountFailoverSupported',
    'terminalTurnIdsSupported',
    'threadGroupsSupported',
    'threadTagsSupported',
    'warmCacheCompactionSupported',
    'webFetchPolicyAndLayoutSupported',
    'wireIdTableSupported',
    'workflowQuestionPolishSupported',
    'workflowResumeAndWaitStateSupported',
  ],
}

export function isCapabilityFlagName(name, schemaExpr = '') {
  return (
    name.endsWith('Supported') ||
    EXTRA_CAPABILITY_FLAGS.has(name) ||
    /Schema\.Literal\(true\)/.test(schemaExpr)
  )
}

function lineNumberAt(source, index) {
  let line = 1
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

/** Extract a `{ ... }` slice starting at `openBraceIndex`, skipping comments and strings. */
export function extractBalancedBlock(source, openBraceIndex) {
  if (openBraceIndex < 0 || source[openBraceIndex] !== '{') return null
  let depth = 0
  let state = 'code'
  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i]
    const next = source[i + 1]
    if (state === 'line-comment') {
      if (ch === '\n') state = 'code'
      continue
    }
    if (state === 'block-comment') {
      if (ch === '*' && next === '/') {
        state = 'code'
        i++
      }
      continue
    }
    if (state === 'single' || state === 'double' || state === 'template') {
      if (ch === '\\') {
        i++
        continue
      }
      if (
        (state === 'single' && ch === "'") ||
        (state === 'double' && ch === '"') ||
        (state === 'template' && ch === '`')
      ) {
        state = 'code'
      }
      continue
    }
    if (ch === '/' && next === '/') {
      state = 'line-comment'
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      state = 'block-comment'
      i++
      continue
    }
    if (ch === "'") {
      state = 'single'
      continue
    }
    if (ch === '"') {
      state = 'double'
      continue
    }
    if (ch === '`') {
      state = 'template'
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return {
          body: source.slice(openBraceIndex + 1, i),
          start: openBraceIndex + 1,
          end: i,
        }
      }
    }
  }
  return null
}

/** Split top-level comma-separated entries inside an object literal body. */
function parseTopLevelEntries(body, baseOffset, fullSource) {
  const entries = []
  let depthBrace = 0
  let depthParen = 0
  let depthBracket = 0
  let state = 'code'
  let entryStart = 0

  const flush = (end) => {
    const raw = body.slice(entryStart, end)
    // Strip leading whitespace and comments to locate the entry token and its line.
    const leadingMatch = raw.match(/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/)
    const leadLen = leadingMatch ? leadingMatch[0].length : 0
    const trimmed = raw.slice(leadLen).trim()
    if (trimmed) {
      entries.push({
        text: trimmed,
        line: lineNumberAt(fullSource, baseOffset + entryStart + leadLen),
      })
    }
  }

  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    const next = body[i + 1]
    if (state === 'line-comment') {
      if (ch === '\n') state = 'code'
      continue
    }
    if (state === 'block-comment') {
      if (ch === '*' && next === '/') {
        state = 'code'
        i++
      }
      continue
    }
    if (state === 'single' || state === 'double' || state === 'template') {
      if (ch === '\\') {
        i++
        continue
      }
      if (
        (state === 'single' && ch === "'") ||
        (state === 'double' && ch === '"') ||
        (state === 'template' && ch === '`')
      ) {
        state = 'code'
      }
      continue
    }
    if (ch === '/' && next === '/') {
      state = 'line-comment'
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      state = 'block-comment'
      i++
      continue
    }
    if (ch === "'") {
      state = 'single'
      continue
    }
    if (ch === '"') {
      state = 'double'
      continue
    }
    if (ch === '`') {
      state = 'template'
      continue
    }
    if (ch === '{') depthBrace++
    else if (ch === '}') depthBrace--
    else if (ch === '(') depthParen++
    else if (ch === ')') depthParen--
    else if (ch === '[') depthBracket++
    else if (ch === ']') depthBracket--
    else if (ch === ',' && depthBrace === 0 && depthParen === 0 && depthBracket === 0) {
      flush(i)
      entryStart = i + 1
    }
  }
  flush(body.length)
  return entries
}

export function parseSchemaCapabilities(source) {
  const anchor = source.match(/export\s+const\s+snapshotSchema\s*=\s*mutableStruct\s*\(\s*\{/)
  if (!anchor || anchor.index === undefined) {
    throw new Error(`Could not locate snapshotSchema in ${SCHEMA_PATH}`)
  }
  const openBrace = anchor.index + anchor[0].length - 1
  const block = extractBalancedBlock(source, openBrace)
  if (!block) throw new Error(`Unbalanced snapshotSchema object in ${SCHEMA_PATH}`)

  const allFields = new Set()
  const capabilities = new Map()
  const duplicates = []

  for (const entry of parseTopLevelEntries(block.body, block.start, source)) {
    const match = entry.text.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]+)$/)
    if (!match) continue
    const name = match[1]
    const type = match[2].replace(/\s+/g, ' ').trim()
    if (allFields.has(name)) {
      if (isCapabilityFlagName(name, type)) duplicates.push({ name, line: entry.line })
      continue
    }
    allFields.add(name)
    if (!isCapabilityFlagName(name, type)) continue
    capabilities.set(name, {
      file: SCHEMA_PATH,
      line: entry.line,
      type,
      optional: /^Schema\.optional\s*\(/.test(type),
    })
  }

  return { allFields, capabilities, duplicates }
}

function findSnapshotLiteral(source) {
  const fnMatch = source.match(/export\s+function\s+runtimeSnapshot\b/)
  const searchFrom = fnMatch?.index ?? 0
  const assignMatch = source.slice(searchFrom).match(/\bconst\s+snapshot\b[\s\S]*?=\s*\{/)
  if (!assignMatch || assignMatch.index === undefined) {
    throw new Error(`Could not locate snapshot literal in ${PRODUCER_PATH}`)
  }
  const openBrace = searchFrom + assignMatch.index + assignMatch[0].length - 1
  const block = extractBalancedBlock(source, openBrace)
  if (!block) throw new Error(`Unbalanced snapshot literal in ${PRODUCER_PATH}`)
  return block
}

export function parseProducerCapabilities(source, syncSource = '') {
  const block = findSnapshotLiteral(source)
  const fields = new Map()
  const duplicates = []

  const record = (name, location) => {
    const existing = fields.get(name)
    if (existing) {
      if (location.file === PRODUCER_PATH && existing.some((item) => item.file === PRODUCER_PATH)) {
        duplicates.push({ name, line: location.line })
      }
      existing.push(location)
      return
    }
    fields.set(name, [location])
  }

  for (const entry of parseTopLevelEntries(block.body, block.start, source)) {
    if (entry.text.startsWith('...')) {
      // Capture conditional spreads such as `...(cond ? { flagSupported: true as const } : {})`.
      for (const spreadMatch of entry.text.matchAll(
        /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([^}]+))?\}/g,
      )) {
        const name = spreadMatch[1]
        const expression = (spreadMatch[2] ?? name).replace(/\s+/g, ' ').trim()
        record(name, {
          file: PRODUCER_PATH,
          line: entry.line,
          expression,
          conditional: true,
        })
      }
      continue
    }
    const prop = entry.text.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*([\s\S]+))?$/)
    if (!prop) continue
    const name = prop[1]
    const expression = (prop[2] ?? name).replace(/\s+/g, ' ').trim()
    record(name, {
      file: PRODUCER_PATH,
      line: entry.line,
      expression,
      conditional: false,
    })
  }

  // Secondary non-owner snapshot overrides in runtime-sync.ts (e.g. internetSetupSupported).
  if (syncSource) {
    const overrideMatch = syncSource.match(/\{\s*\.\.\.common\s*,/)
    if (overrideMatch && overrideMatch.index !== undefined) {
      const syncBlock = extractBalancedBlock(syncSource, overrideMatch.index)
      if (syncBlock) {
        for (const entry of parseTopLevelEntries(syncBlock.body, syncBlock.start, syncSource)) {
          if (entry.text.startsWith('...')) continue
          const prop = entry.text.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*([\s\S]+))?$/)
          if (!prop) continue
          const name = prop[1]
          const expression = (prop[2] ?? name).replace(/\s+/g, ' ').trim()
          if (isCapabilityFlagName(name)) {
            record(name, {
              file: SYNC_PRODUCER_PATH,
              line: entry.line,
              expression,
              conditional: true,
            })
          }
        }
      }
    }
  }

  return { fields, duplicates }
}

function walkSourceFiles(root) {
  const files = []
  for (const top of ['packages', 'apps', 'scripts']) {
    const base = join(root, top)
    if (!existsSync(base)) continue
    const visit = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (EXCLUDED_DIRS.has(entry.name)) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          visit(full)
          continue
        }
        if (!/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) continue
        const rel = relative(root, full).replaceAll('\\', '/')
        if (
          SELF_FILES.has(rel) ||
          rel.startsWith('apps/mobile/assets/') ||
          rel.includes('/generated/')
        ) {
          continue
        }
        files.push({ full, rel })
      }
    }
    visit(base)
  }
  return files.sort((a, b) => a.rel.localeCompare(b.rel))
}

function classifyTestKind(rel) {
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(rel)) return 'unit'
  if (/\.browser\.mjs$|^scripts\/check-.*-browser\.mjs$|^scripts\/browser\//.test(rel)) {
    return 'browser'
  }
  if (/-native\.mjs$/.test(rel)) return 'native'
  if (/^(?:scripts|apps\/[^/]+\/scripts)\/check-/.test(rel)) return 'check'
  if (
    /\.stories\.[cm]?[jt]sx?$|(?:^|\/)[^/]*fixture\.[cm]?[jt]sx?$|^apps\/design-system\/|^apps\/mobile\/src\/catalog\//.test(
      rel,
    )
  ) {
    return 'fixture'
  }
  return null
}

function deriveSurface(rel) {
  const match = rel.match(/^(packages|apps)\/([^/]+)\//)
  return match ? `${match[1]}/${match[2]}` : 'scripts'
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function classifyConsumerFallback(lines, lineIdx, flag) {
  const start = Math.max(0, lineIdx - 3)
  const end = Math.min(lines.length, lineIdx + 15)
  const windowText = lines.slice(start, end).join('\n')
  const flagEsc = escapeRegExp(flag)

  // Track a local binding such as `const supported = snapshot?.fooSupported`.
  const bindMatch = windowText.match(
    new RegExp(
      `\\b(?:const|let|var)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=[^;\\n]{0,180}\\b${flagEsc}\\b`,
    ),
  )
  const boundVar = bindMatch ? escapeRegExp(bindMatch[1]) : null
  const refPattern = boundVar ? `(?:${flagEsc}|${boundVar})` : flagEsc

  const kinds = []

  if (
    /\b(?:Update (?:this |the )?(?:computer|Dovo|runtime|destination)|older runtime|requires a newer|not supported|unsupported)\b/i.test(
      windowText,
    )
  ) {
    kinds.push('update-message')
  }
  if (
    new RegExp(`!\\s*(?:[\\w.?\\]]+\\.)?${refPattern}\\b`).test(windowText) ||
    new RegExp(`\\b${refPattern}\\s*(?:!==?\\s*true|===?\\s*(?:false|undefined))`).test(windowText)
  ) {
    kinds.push('guard-branch')
  }
  if (/\b404\b|\b405\b|\bfallback\b|\bfall back\b/i.test(windowText)) {
    kinds.push('runtime-fallback')
  }
  if (
    new RegExp(
      `\\b${refPattern}\\b(?:\\s+|[^;\\n]*)(?:&&|\\?\\?|\\|\\||\\?(?!\\.)|===?\\s*true)`,
    ).test(windowText) ||
    new RegExp(
      `(?:&&|\\|\\||\\?(?!\\.)|\\bBoolean\\(|!!)\\s*[^;\\n]{0,80}\\b${refPattern}\\b`,
    ).test(windowText) ||
    new RegExp(`\\?(?!\\.)[^;{}]{0,80}:\\s*[^\\n;]{0,60}\\b${refPattern}\\b`).test(windowText) ||
    new RegExp(`\\bif\\s*\\([^)\\n]{0,120}\\b${refPattern}\\b`).test(windowText) ||
    new RegExp(`\\b(?:filter|some|every)\\s*\\([^;{}]{0,120}\\b${refPattern}\\b`).test(
      windowText,
    ) ||
    new RegExp(
      `\\b(?:[A-Za-z0-9_]*(?:[Dd]isabled|[Ss]upported|[Ee]nabled|[Vv]isible)|can[A-Z]\\w*)\\s*[=:]\\s*\\{?[^\\n};]{0,120}\\b${refPattern}\\b`,
    ).test(windowText) ||
    new RegExp(`[A-Za-z_][A-Za-z0-9_]*\\([^)]*\\b${flagEsc}\\b`).test(lines[lineIdx])
  ) {
    kinds.push('conditional-gate')
  }
  return kinds
}

function testCoversFallback(source, flag) {
  return new RegExp(
    `\\b${flag}\\s*:\\s*(?:false|undefined)|delete\\s+[^\\n]*\\b${flag}\\b|older runtime|fallback|without\\s+[^\\n]*\\b${flag}\\b|toBeUndefined\\(\\)`,
    'i',
  ).test(source)
}

export function collectCapabilityInventory(root) {
  const schemaSource = readFileSync(join(root, SCHEMA_PATH), 'utf8')
  const producerSource = readFileSync(join(root, PRODUCER_PATH), 'utf8')
  const syncPath = join(root, SYNC_PRODUCER_PATH)
  const syncSource = existsSync(syncPath) ? readFileSync(syncPath, 'utf8') : ''

  const schema = parseSchemaCapabilities(schemaSource)
  const producer = parseProducerCapabilities(producerSource, syncSource)

  const capabilityNames = new Set(schema.capabilities.keys())
  for (const name of producer.fields.keys()) {
    if (isCapabilityFlagName(name)) capabilityNames.add(name)
  }

  const consumerMap = new Map()
  const testMap = new Map()
  const unknownConsumerFlags = new Map()

  const extraNonSupported = [...capabilityNames]
    .filter((name) => !name.endsWith('Supported'))
    .map(escapeRegExp)
  const combinedFlagRe = new RegExp(
    `\\b(?:${extraNonSupported.length > 0 ? `${extraNonSupported.join('|')}|` : ''}[A-Za-z_][A-Za-z0-9_]*Supported)\\b`,
    'g',
  )

  const files = walkSourceFiles(root)
  const snapshotAccessRe =
    /\b(?:snapshot|snap|runtimeSnapshot|serverSnapshot|cachedSnapshot|nextSnapshot|prevSnapshot)\??\.([A-Za-z_][A-Za-z0-9_]*Supported)\b/g

  for (const { full, rel } of files) {
    if (rel === SCHEMA_PATH || rel === PRODUCER_PATH || rel === SYNC_PRODUCER_PATH) continue
    const source = readFileSync(full, 'utf8')
    const testKind = classifyTestKind(rel)

    if (!testKind) {
      for (const match of source.matchAll(snapshotAccessRe)) {
        const flag = match[1]
        if (schema.allFields.has(flag)) continue
        capabilityNames.add(flag)
        const line = lineNumberAt(source, match.index ?? 0)
        const list = unknownConsumerFlags.get(flag) ?? []
        list.push({ file: rel, line })
        unknownConsumerFlags.set(flag, list)
      }
    }

    const matchedInFile = new Set()
    for (const match of source.matchAll(combinedFlagRe)) {
      const candidate = match[0]
      if (capabilityNames.has(candidate)) matchedInFile.add(candidate)
    }
    if (matchedInFile.size === 0) continue

    const fileLines = source.split('\n')
    for (const flag of matchedInFile) {
      const wordRe = new RegExp(`\\b${escapeRegExp(flag)}\\b`)
      const matchedLines = []
      for (let i = 0; i < fileLines.length; i++) {
        if (wordRe.test(fileLines[i])) matchedLines.push(i + 1)
      }
      if (matchedLines.length === 0) continue

      if (testKind) {
        const list = testMap.get(flag) ?? []
        list.push({
          file: rel,
          lines: matchedLines,
          kind: testKind,
          testsFallback: testCoversFallback(source, flag),
        })
        testMap.set(flag, list)
      } else {
        const evidence = []
        const seenKind = new Set()
        for (const lineNum of matchedLines) {
          const kinds = classifyConsumerFallback(fileLines, lineNum - 1, flag)
          for (const kind of kinds) {
            if (!seenKind.has(`${lineNum}:${kind}`)) {
              seenKind.add(`${lineNum}:${kind}`)
              evidence.push({
                line: lineNum,
                kind,
                excerpt: fileLines[lineNum - 1].trim().slice(0, 140),
              })
            }
          }
        }
        const list = consumerMap.get(flag) ?? []
        list.push({
          file: rel,
          surface: deriveSurface(rel),
          lines: matchedLines,
          fallbackEvidence: evidence,
        })
        consumerMap.set(flag, list)
      }
    }
  }

  const schemaDupSet = new Set(schema.duplicates.map((d) => d.name))
  const producerDupSet = new Set(producer.duplicates.map((d) => d.name))

  const capabilities = [...capabilityNames]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const schemaInfo = schema.capabilities.get(name) ?? null
      const producerLocations = producer.fields.get(name) ?? []
      const consumers = consumerMap.get(name) ?? []
      const tests = testMap.get(name) ?? []
      const fallbackKinds = new Set()
      let consumersWithFallback = 0
      for (const consumer of consumers) {
        if (consumer.fallbackEvidence.length > 0) consumersWithFallback++
        for (const item of consumer.fallbackEvidence) fallbackKinds.add(item.kind)
      }
      const testFallbackFiles = tests.filter((t) => t.testsFallback).map((t) => t.file)

      const mismatches = []
      if (schemaDupSet.has(name)) {
        mismatches.push({
          kind: 'duplicate-schema-flag',
          detail: `Declared more than once in ${SCHEMA_PATH}`,
        })
      }
      if (producerDupSet.has(name)) {
        mismatches.push({
          kind: 'duplicate-producer-flag',
          detail: `Emitted more than once in ${PRODUCER_PATH}`,
        })
      }
      if (schemaInfo && !schemaInfo.optional) {
        mismatches.push({
          kind: 'schema-non-optional',
          detail: `${SCHEMA_PATH}:${schemaInfo.line} must wrap capability in Schema.optional(...)`,
        })
      }
      if (producerLocations.length > 0 && !schemaInfo) {
        const first = producerLocations[0]
        mismatches.push({
          kind: 'producer-missing-schema',
          detail: `Emitted at ${first.file}:${first.line} without declaration in ${SCHEMA_PATH}`,
        })
      }
      if (schemaInfo && producerLocations.length === 0) {
        mismatches.push({
          kind: 'schema-missing-producer',
          detail: `Declared at ${SCHEMA_PATH}:${schemaInfo.line} but not emitted in ${PRODUCER_PATH}`,
        })
      }
      if (unknownConsumerFlags.has(name)) {
        const first = unknownConsumerFlags.get(name)[0]
        mismatches.push({
          kind: 'consumer-missing-schema',
          detail: `Read at ${first.file}:${first.line} without declaration in ${SCHEMA_PATH}`,
        })
      }
      if (schemaInfo && producerLocations.length > 0 && consumers.length === 0) {
        mismatches.push({
          kind: 'unconsumed-capability',
          detail: `Declared and emitted, but referenced by 0 non-test consumers`,
        })
      }
      if (consumers.length > 0 && consumersWithFallback === 0) {
        mismatches.push({
          kind: 'consumer-missing-fallback',
          detail: `Consumed in ${consumers[0].file} without detectable older-runtime fallback/guard`,
        })
      }

      return {
        name,
        schema: schemaInfo
          ? { defined: true, ...schemaInfo }
          : { defined: false, file: SCHEMA_PATH, line: null, type: null, optional: false },
        producer: {
          emitted: producerLocations.length > 0,
          locations: producerLocations,
        },
        consumers,
        fallbackEvidence: {
          hasFallback: fallbackKinds.size > 0 || testFallbackFiles.length > 0,
          kinds: [...fallbackKinds].sort((a, b) => a.localeCompare(b)),
          consumersWithFallback,
          testFallbackFiles,
        },
        tests,
        mismatches,
      }
    })

  const mismatchesByKind = {}
  for (const cap of capabilities) {
    for (const m of cap.mismatches) {
      mismatchesByKind[m.kind] = (mismatchesByKind[m.kind] ?? 0) + 1
    }
  }

  return {
    root: resolve(root),
    files: {
      schema: SCHEMA_PATH,
      producer: PRODUCER_PATH,
      syncProducer: SYNC_PRODUCER_PATH,
    },
    summary: {
      total: capabilities.length,
      schemaDefined: capabilities.filter((c) => c.schema.defined).length,
      producerEmitted: capabilities.filter((c) => c.producer.emitted).length,
      consumed: capabilities.filter((c) => c.consumers.length > 0).length,
      unconsumed: capabilities.filter((c) => c.consumers.length === 0).length,
      withFallbackEvidence: capabilities.filter((c) => c.fallbackEvidence.hasFallback).length,
      tested: capabilities.filter((c) => c.tests.length > 0).length,
      untested: capabilities.filter((c) => c.tests.length === 0).length,
      withTestFallback: capabilities.filter((c) => c.fallbackEvidence.testFallbackFiles.length > 0)
        .length,
      mismatchesByKind,
    },
    capabilities,
  }
}

export function findMismatchRegressions(inventory, baseline = KNOWN_MISMATCH_BASELINE) {
  const baselineSets = new Map(
    Object.entries(baseline).map(([kind, names]) => [kind, new Set(names)]),
  )
  const newMismatches = []
  const knownMismatches = []
  const seenCurrent = new Set()

  for (const cap of inventory.capabilities) {
    for (const mismatch of cap.mismatches) {
      const key = `${mismatch.kind}:${cap.name}`
      seenCurrent.add(key)
      const record = { kind: mismatch.kind, capability: cap.name, detail: mismatch.detail }
      if (baselineSets.get(mismatch.kind)?.has(cap.name)) knownMismatches.push(record)
      else newMismatches.push(record)
    }
  }

  const resolvedBaseline = []
  for (const [kind, names] of baselineSets) {
    for (const capability of [...names].sort((a, b) => a.localeCompare(b))) {
      if (!seenCurrent.has(`${kind}:${capability}`)) {
        resolvedBaseline.push({ kind, capability })
      }
    }
  }

  return {
    ok: newMismatches.length === 0,
    newMismatches,
    knownMismatches,
    resolvedBaseline,
  }
}

export function formatInventory(inventory, regression, options = {}) {
  const { format = 'text', onlyMismatches = false, capability = null } = options
  let items = inventory.capabilities
  if (capability) items = items.filter((c) => c.name === capability)
  if (onlyMismatches) items = items.filter((c) => c.mismatches.length > 0)

  if (format === 'json') {
    return `${JSON.stringify({ ...inventory, capabilities: items, regression }, null, 2)}\n`
  }

  const { summary } = inventory
  if (format === 'markdown') {
    const lines = [
      '# Runtime Capability Inventory',
      '',
      `- Total capabilities: **${summary.total}** (schema: ${summary.schemaDefined}, producer: ${summary.producerEmitted})`,
      `- Consumers: **${summary.consumed}** consumed, **${summary.unconsumed}** unconsumed`,
      `- Fallback evidence: **${summary.withFallbackEvidence}** capabilities (${summary.withTestFallback} with test fallback coverage)`,
      `- Tests: **${summary.tested}** referenced in tests, **${summary.untested}** untested`,
      `- Regression check: **${regression.ok ? 'PASS' : 'FAIL'}** (${regression.newMismatches.length} new mismatches, ${regression.knownMismatches.length} baselined)`,
      '',
      '| Capability | Schema | Producer | Consumers | Fallback | Tests | Mismatches |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    ]
    for (const cap of items) {
      const schemaCell = cap.schema.defined
        ? `L${cap.schema.line}${cap.schema.optional ? '' : ' (required!)'}`
        : 'missing'
      const producerCell = cap.producer.emitted
        ? cap.producer.locations
            .map((l) => `${l.file === PRODUCER_PATH ? 'L' : 'sync:L'}${l.line}`)
            .join(', ')
        : 'missing'
      const consumerCell =
        cap.consumers.length > 0
          ? `${cap.consumers.length} (${[...new Set(cap.consumers.map((c) => c.surface))].join(', ')})`
          : '0'
      const fallbackCell =
        cap.fallbackEvidence.kinds.length > 0
          ? cap.fallbackEvidence.kinds.join(', ')
          : cap.fallbackEvidence.testFallbackFiles.length > 0
            ? 'test-only'
            : 'none'
      const testCell = `${cap.tests.length}${cap.fallbackEvidence.testFallbackFiles.length > 0 ? ` (${cap.fallbackEvidence.testFallbackFiles.length} fallback)` : ''}`
      const mismatchCell = cap.mismatches.map((m) => m.kind).join(', ') || 'ok'
      lines.push(
        `| \`${cap.name}\` | ${schemaCell} | ${producerCell} | ${consumerCell} | ${fallbackCell} | ${testCell} | ${mismatchCell} |`,
      )
    }
    return `${lines.join('\n')}\n`
  }

  const lines = [
    `Runtime Capabilities: ${summary.total} total | schema ${summary.schemaDefined} | producer ${summary.producerEmitted} | consumed ${summary.consumed} | unconsumed ${summary.unconsumed} | fallback ${summary.withFallbackEvidence} | tested ${summary.tested} (${summary.withTestFallback} fallback tests)`,
    `Regression check: ${regression.ok ? 'PASS' : 'FAIL'} (${regression.newMismatches.length} new mismatches, ${regression.knownMismatches.length} baselined, ${regression.resolvedBaseline.length} baseline resolved)`,
  ]

  if (regression.newMismatches.length > 0) {
    lines.push('', 'New mismatches:')
    for (const item of regression.newMismatches) {
      lines.push(`  - [${item.kind}] ${item.capability}: ${item.detail}`)
    }
  }

  if (items.length > 0) {
    lines.push('')
    for (const cap of items) {
      const schemaTag = cap.schema.defined
        ? `schema:${cap.schema.line}${cap.schema.optional ? '' : '!req'}`
        : 'schema:missing'
      const prodTag = cap.producer.emitted
        ? `producer:${cap.producer.locations.map((l) => l.line).join(',')}`
        : 'producer:missing'
      const fbTag = cap.fallbackEvidence.kinds.join('+') || 'none'
      const mismatchTag = cap.mismatches.length
        ? ` mismatches=[${cap.mismatches.map((m) => m.kind).join(',')}]`
        : ''
      lines.push(
        `${cap.name}  ${schemaTag}  ${prodTag}  consumers=${cap.consumers.length}  fallback=${fbTag}  tests=${cap.tests.length}${mismatchTag}`,
      )
      if (capability) {
        if (cap.consumers.length > 0) {
          lines.push('  consumers:')
          for (const c of cap.consumers) {
            const fb = c.fallbackEvidence.map((e) => `${e.kind}@L${e.line}`).join(', ') || 'none'
            lines.push(`    - ${c.file}:${c.lines.join(',')} [${c.surface}] fallback: ${fb}`)
          }
        }
        if (cap.tests.length > 0) {
          lines.push('  tests:')
          for (const t of cap.tests) {
            lines.push(
              `    - ${t.file}:${t.lines.join(',')} [${t.kind}${t.testsFallback ? ', fallback' : ''}]`,
            )
          }
        }
      }
    }
  }

  return `${lines.join('\n')}\n`
}

export function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  let check = false
  let format = 'text'
  let onlyMismatches = false
  let capability = null
  let root = resolve(fileURLToPath(new URL('../../', import.meta.url)))

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--check') check = true
    else if (arg === '--only-mismatches') onlyMismatches = true
    else if (arg === '--format') format = argv[++i] ?? ''
    else if (arg.startsWith('--format=')) format = arg.slice('--format='.length)
    else if (arg === '--capability') capability = argv[++i] ?? null
    else if (arg.startsWith('--capability=')) capability = arg.slice('--capability='.length)
    else if (arg === '--root') root = resolve(argv[++i] ?? '')
    else if (arg.startsWith('--root=')) root = resolve(arg.slice('--root='.length))
    else if (arg === '--help' || arg === '-h') {
      io.stdout.write(
        [
          'Usage: node scripts/ci/runtime-capabilities.mjs [options]',
          '  --check              Exit non-zero if any new mismatches are found',
          '  --format <fmt>       Output format: text (default), json, markdown',
          '  --only-mismatches    List only capabilities with mismatches',
          '  --capability <name>  Inspect a single capability with full file references',
          '  --root <dir>         Repository root (defaults to this checkout)',
        ].join('\n') + '\n',
      )
      return 0
    } else {
      io.stderr.write(`Unknown argument: ${arg}\n`)
      return 2
    }
  }

  if (!['text', 'json', 'markdown'].includes(format)) {
    io.stderr.write(`Unsupported --format "${format}". Expected text, json, or markdown.\n`)
    return 2
  }

  const inventory = collectCapabilityInventory(root)
  const regression = findMismatchRegressions(inventory)
  io.stdout.write(formatInventory(inventory, regression, { format, onlyMismatches, capability }))
  return check && !regression.ok ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runCli(process.argv.slice(2))
}
