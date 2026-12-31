/**
 * Safe declarative MDX-lite UI block parser for inline agent messages.
 *
 * Strictly zero JavaScript execution: parses only an explicit allowlist of
 * Dovo UI components with static literal attributes and nested declarative
 * children or plain Markdown text. Any script, event handler, arbitrary JS
 * expression, import/export, or unknown tag causes parsing to fail cleanly so
 * fenced `mdx` blocks fall back to syntax-highlighted code and inline prose
 * stays literal Markdown.
 */

import { diffArtifactRevisions } from '../artifact-diff.js'

export type MdxUiTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export type MdxUiCalloutVariant = 'info' | 'success' | 'warning' | 'danger' | 'note'
export type MdxUiStepStatus = 'done' | 'active' | 'pending' | 'error'
export type MdxUiTimelineStatus = 'done' | 'active' | 'warning' | 'error' | 'pending'
export type MdxUiFindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export type MdxUiChecklistStatus = 'pass' | 'fail' | 'skip' | 'pending'
export type MdxUiLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type MdxUiHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
export type MdxUiGap = 'sm' | 'md' | 'lg'
export type MdxUiStatusDotKind = 'online' | 'active' | 'idle' | 'warning' | 'error' | 'offline'
export type MdxUiTestStatus = 'pass' | 'fail' | 'skip'
export type MdxUiChangeType = 'added' | 'changed' | 'fixed' | 'removed' | 'security'
export type MdxUiMilestoneStatus = 'done' | 'active' | 'planned' | 'blocked'
export type MdxUiPipelineStageStatus = 'pass' | 'fail' | 'running' | 'pending' | 'skipped'
export type MdxUiServiceHealth = 'operational' | 'degraded' | 'outage' | 'maintenance'
export type MdxUiAlertRuleStatus = 'active' | 'firing' | 'silenced' | 'ok'
export type MdxUiDepKind = 'prod' | 'dev' | 'peer' | 'optional'
export type MdxUiDepStatus = 'ok' | 'outdated' | 'vulnerable'
export type MdxUiTraceSpanStatus = 'ok' | 'error' | 'slow'
export type MdxUiMigrationStatus = 'pending' | 'applied' | 'rolled-back' | 'failed'
export type MdxUiDecisionStatus = 'proposed' | 'accepted' | 'deprecated' | 'superseded'
export type MdxUiReleaseItemKind = 'feature' | 'fix' | 'breaking' | 'perf' | 'security'
export type MdxUiIssueState = 'open' | 'in-progress' | 'closed' | 'merged'
export type MdxUiPrState = 'open' | 'merged' | 'closed' | 'draft'
export type MdxUiApiParamLocation = 'query' | 'path' | 'header' | 'body' | 'cookie'
export type MdxUiIdeaStage = 'spark' | 'exploring' | 'recommended' | 'validated' | 'parked'
export type MdxUiImpactLevel = 'high' | 'medium' | 'low'
export type MdxUiEffortSize = 'xs' | 's' | 'm' | 'l' | 'xl'
export type MdxUiFeasibilityVerdict = 'feasible' | 'conditional' | 'risky' | 'blocked'
export type MdxUiAssumptionStatus = 'unvalidated' | 'validating' | 'validated' | 'invalidated'
export type MdxUiHypothesisStatus = 'draft' | 'proposed' | 'testing' | 'proven' | 'disproven'
export type MdxUiQuestionStatus = 'open' | 'answered' | 'deferred'
export type MdxUiPriorityQuadrant = 'quick-wins' | 'big-bets' | 'fill-ins' | 'defer'
export type MdxUiWireframeDevice = 'desktop' | 'mobile' | 'modal' | 'panel'
export type MdxUiWireRegionArea =
  | 'header'
  | 'sidebar'
  | 'main'
  | 'aside'
  | 'footer'
  | 'banner'
  | 'actions'
export type MdxUiSliceStatus = 'now' | 'next' | 'later' | 'optional'
export type MdxUiDepLinkKind = 'requires' | 'blocks' | 'unlocks' | 'external'
export type MdxUiDepLinkStatus = 'ready' | 'pending' | 'blocked' | 'unknown'
export type MdxUiRolloutPhaseStatus = 'ready' | 'active' | 'planned'
export type MdxUiApprovalStatus = 'pending' | 'approved' | 'changes-requested' | 'on-hold'
export type MdxUiFormFieldKind = 'text' | 'select' | 'toggle'

export type MdxUiNode =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'callout'
      readonly variant: MdxUiCalloutVariant
      readonly title?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'card'
      readonly title?: string
      readonly subtitle?: string
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'metric'
      readonly label: string
      readonly value: string
      readonly delta?: string
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'badge'
      readonly label: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'progress'
      readonly label?: string
      readonly value: number
      readonly max: number
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'grid'
      readonly cols: 1 | 2 | 3 | 4
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'stack'
      readonly gap: MdxUiGap
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'row'
      readonly gap: MdxUiGap
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'tabs'
      readonly tabs: readonly MdxUiTab[]
    }
  | {
      readonly kind: 'details'
      readonly summary: string
      readonly open: boolean
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'steps'
      readonly steps: readonly MdxUiStep[]
    }
  | {
      readonly kind: 'key-value'
      readonly items: readonly MdxUiKeyValueItem[]
    }
  | {
      readonly kind: 'bar-chart'
      readonly title?: string
      readonly unit?: string
      readonly bars: readonly MdxUiBar[]
    }
  | {
      readonly kind: 'mermaid'
      readonly title?: string
      readonly caption?: string
      readonly chart: string
    }
  | {
      readonly kind: 'diff'
      readonly title?: string
      readonly lang?: string
      readonly added: number
      readonly removed: number
      readonly lines: readonly MdxUiDiffLine[]
      readonly raw: string
    }
  | {
      readonly kind: 'code-block'
      readonly title?: string
      readonly lang?: string
      readonly showLineNumbers: boolean
      readonly code: string
    }
  | {
      readonly kind: 'terminal'
      readonly title?: string
      readonly command?: string
      readonly exitCode?: number
      readonly output: string
    }
  | {
      readonly kind: 'timeline'
      readonly title?: string
      readonly events: readonly MdxUiTimelineEvent[]
    }
  | {
      readonly kind: 'file-tree'
      readonly title?: string
      readonly entries: readonly MdxUiFileTreeEntry[]
    }
  | {
      readonly kind: 'compare'
      readonly title?: string
      readonly options: readonly MdxUiCompareOption[]
    }
  | {
      readonly kind: 'table'
      readonly title?: string
      readonly headers: readonly string[]
      readonly rows: readonly (readonly string[])[]
    }
  | {
      readonly kind: 'finding'
      readonly severity: MdxUiFindingSeverity
      readonly title: string
      readonly file?: string
      readonly line?: number
      readonly endLine?: number
      readonly rule?: string
      readonly fix?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'review-list'
      readonly title?: string
      readonly findings: readonly MdxUiFindingNode[]
    }
  | {
      readonly kind: 'checklist'
      readonly title?: string
      readonly items: readonly MdxUiChecklistItem[]
    }
  | {
      readonly kind: 'http'
      readonly method: MdxUiHttpMethod
      readonly path: string
      readonly status?: number
      readonly duration?: string
      readonly title?: string
      readonly request?: string
      readonly response?: string
    }
  | {
      readonly kind: 'log'
      readonly title?: string
      readonly entries: readonly MdxUiLogEntry[]
    }
  | {
      readonly kind: 'sparkline'
      readonly label?: string
      readonly value?: string
      readonly delta?: string
      readonly unit?: string
      readonly tone: MdxUiTone
      readonly values: readonly number[]
    }
  | {
      readonly kind: 'donut-chart'
      readonly title?: string
      readonly centerLabel?: string
      readonly centerValue?: string
      readonly unit?: string
      readonly slices: readonly MdxUiDonutSlice[]
    }
  | {
      readonly kind: 'command'
      readonly title?: string
      readonly cwd?: string
      readonly shell?: string
      readonly variants: readonly MdxUiCommandVariant[]
    }
  | {
      readonly kind: 'file-ref'
      readonly path: string
      readonly line?: number
      readonly endLine?: number
      readonly label?: string
    }
  | {
      readonly kind: 'kbd'
      readonly keys: readonly string[]
      readonly label?: string
    }
  | {
      readonly kind: 'status-dot'
      readonly status: MdxUiStatusDotKind
      readonly label?: string
      readonly pulse: boolean
    }
  | {
      readonly kind: 'tag-list'
      readonly title?: string
      readonly tags: readonly MdxUiTagItem[]
    }
  | {
      readonly kind: 'rating'
      readonly value: number
      readonly max: number
      readonly label?: string
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'avatar'
      readonly name: string
      readonly role?: string
      readonly initials: string
      readonly src?: string
      readonly status?: MdxUiStatusDotKind
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'link-card'
      readonly title: string
      readonly href: string
      readonly description?: string
      readonly domain?: string
      readonly badge?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'banner'
      readonly title: string
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'accordion'
      readonly title?: string
      readonly items: readonly MdxUiAccordionItem[]
    }
  | {
      readonly kind: 'quote'
      readonly author?: string
      readonly source?: string
      readonly href?: string
      readonly tone: MdxUiTone
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'divider'
      readonly label?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'pros-cons'
      readonly title?: string
      readonly pros: readonly string[]
      readonly cons: readonly string[]
      readonly proNodes?: readonly (readonly MdxUiNode[])[]
      readonly conNodes?: readonly (readonly MdxUiNode[])[]
    }
  | {
      readonly kind: 'definition-list'
      readonly title?: string
      readonly items: readonly MdxUiDefinitionItem[]
    }
  | {
      readonly kind: 'test-results'
      readonly title?: string
      readonly passed: number
      readonly failed: number
      readonly skipped: number
      readonly duration?: string
      readonly cases: readonly MdxUiTestCase[]
    }
  | {
      readonly kind: 'env-vars'
      readonly title?: string
      readonly items: readonly MdxUiEnvVarItem[]
    }
  | {
      readonly kind: 'schema'
      readonly title?: string
      readonly kindLabel?: string
      readonly fields: readonly MdxUiSchemaField[]
    }
  | {
      readonly kind: 'changelog'
      readonly title?: string
      readonly date?: string
      readonly changes: readonly MdxUiChangeEntry[]
    }
  | {
      readonly kind: 'git-commit'
      readonly hash: string
      readonly message: string
      readonly author?: string
      readonly date?: string
      readonly branch?: string
      readonly files?: number
      readonly additions?: number
      readonly deletions?: number
    }
  | {
      readonly kind: 'gauge'
      readonly label: string
      readonly value: number
      readonly min: number
      readonly max: number
      readonly unit?: string
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'heatmap'
      readonly title?: string
      readonly columns: readonly string[]
      readonly rows: readonly MdxUiHeatRow[]
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'roadmap'
      readonly title?: string
      readonly milestones: readonly MdxUiMilestone[]
    }
  | {
      readonly kind: 'pill'
      readonly label: string
      readonly value?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'copy-text'
      readonly value: string
      readonly label?: string
      readonly masked: boolean
      readonly monospace: boolean
    }
  | {
      readonly kind: 'timestamp'
      readonly value: string
      readonly label?: string
      readonly relative?: string
      readonly timezone?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'breadcrumb'
      readonly items: readonly MdxUiCrumb[]
    }
  | {
      readonly kind: 'color-swatch'
      readonly hex: string
      readonly name?: string
      readonly token?: string
      readonly usage?: string
      readonly contrast?: string
    }
  | {
      readonly kind: 'pipeline'
      readonly title?: string
      readonly status?: MdxUiPipelineStageStatus
      readonly duration?: string
      readonly stages: readonly MdxUiPipelineStage[]
    }
  | {
      readonly kind: 'service-status'
      readonly title?: string
      readonly services: readonly MdxUiServiceItem[]
    }
  | {
      readonly kind: 'alert-rule'
      readonly name: string
      readonly severity: MdxUiFindingSeverity
      readonly condition: string
      readonly threshold?: string
      readonly window?: string
      readonly status: MdxUiAlertRuleStatus
      readonly runbookHref?: string
    }
  | {
      readonly kind: 'dependency-list'
      readonly title?: string
      readonly items: readonly MdxUiDependencyItem[]
    }
  | {
      readonly kind: 'permission-matrix'
      readonly title?: string
      readonly columns: readonly string[]
      readonly rows: readonly MdxUiPermissionRow[]
    }
  | {
      readonly kind: 'benchmark'
      readonly title?: string
      readonly unit?: string
      readonly lowerIsBetter: boolean
      readonly rows: readonly MdxUiBenchmarkRow[]
    }
  | {
      readonly kind: 'trace'
      readonly title?: string
      readonly totalMs: number
      readonly spans: readonly MdxUiTraceSpan[]
    }
  | {
      readonly kind: 'sql-query'
      readonly title?: string
      readonly dialect?: string
      readonly duration?: string
      readonly rows?: number
      readonly query: string
      readonly plan?: string
    }
  | {
      readonly kind: 'vulnerability'
      readonly id: string
      readonly title: string
      readonly severity: MdxUiFindingSeverity
      readonly cvss?: number
      readonly pkg?: string
      readonly fixedIn?: string
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'migration'
      readonly title?: string
      readonly steps: readonly MdxUiMigrationStep[]
    }
  | {
      readonly kind: 'stat-row'
      readonly title?: string
      readonly items: readonly MdxUiStatRowItem[]
    }
  | {
      readonly kind: 'stacked-bar'
      readonly title?: string
      readonly unit?: string
      readonly segments: readonly MdxUiStackedSegment[]
    }
  | {
      readonly kind: 'funnel'
      readonly title?: string
      readonly unit?: string
      readonly steps: readonly MdxUiFunnelStep[]
    }
  | {
      readonly kind: 'scorecard'
      readonly title?: string
      readonly grade?: string
      readonly rows: readonly MdxUiScoreRow[]
    }
  | {
      readonly kind: 'matrix'
      readonly title?: string
      readonly rows: readonly string[]
      readonly cols: readonly string[]
      readonly cells: readonly MdxUiMatrixCell[]
    }
  | {
      readonly kind: 'kanban'
      readonly title?: string
      readonly columns: readonly MdxUiKanbanColumn[]
    }
  | {
      readonly kind: 'decision-record'
      readonly id?: string
      readonly title: string
      readonly status: MdxUiDecisionStatus
      readonly date?: string
      readonly owner?: string
      readonly context?: string
      readonly decision?: string
      readonly consequences?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'release-notes'
      readonly version: string
      readonly date?: string
      readonly channel?: string
      readonly items: readonly MdxUiReleaseItem[]
    }
  | {
      readonly kind: 'issue-card'
      readonly key: string
      readonly title: string
      readonly state: MdxUiIssueState
      readonly priority?: string
      readonly assignee?: string
      readonly labels: readonly string[]
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'pull-request'
      readonly number: string
      readonly title: string
      readonly state: MdxUiPrState
      readonly author?: string
      readonly sourceBranch?: string
      readonly targetBranch?: string
      readonly additions?: number
      readonly deletions?: number
      readonly checks?: string
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'empty-state'
      readonly title: string
      readonly description?: string
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly actionLabel?: string
      readonly href?: string
      readonly children?: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'feature-grid'
      readonly title?: string
      readonly cols: 2 | 3
      readonly items: readonly MdxUiFeatureItem[]
    }
  | {
      readonly kind: 'pricing-table'
      readonly title?: string
      readonly plans: readonly MdxUiPricingPlan[]
    }
  | {
      readonly kind: 'api-param-list'
      readonly title?: string
      readonly params: readonly MdxUiApiParam[]
    }
  | {
      readonly kind: 'keyboard-shortcuts'
      readonly title?: string
      readonly shortcuts: readonly MdxUiShortcutItem[]
    }
  | {
      readonly kind: 'slot'
      readonly name: string
      readonly pointer?: string
      readonly fallback?: string
      readonly liveRevision?: number
      readonly resolvedText?: string
      readonly resolvedChildren?: readonly MdxUiNode[]
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'signal-action'
      readonly signal: string
      readonly event: string
      readonly label: string
      readonly tone: MdxUiTone
      readonly payload?: unknown
      readonly confirm: boolean
    }
  | {
      readonly kind: 'idea-card'
      readonly title: string
      readonly summary?: string
      readonly stage: MdxUiIdeaStage
      readonly impact?: MdxUiImpactLevel
      readonly effort?: MdxUiEffortSize
      readonly confidence?: MdxUiImpactLevel
      readonly audience?: string
      readonly nextStep?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'feasibility'
      readonly title?: string
      readonly verdict: MdxUiFeasibilityVerdict
      readonly effort?: MdxUiEffortSize
      readonly summary?: string
      readonly items: readonly MdxUiFeasibilityItem[]
    }
  | {
      readonly kind: 'scope-fence'
      readonly title?: string
      readonly inScope: readonly string[]
      readonly outOfScope: readonly string[]
      readonly later: readonly string[]
    }
  | {
      readonly kind: 'assumption-list'
      readonly title?: string
      readonly items: readonly MdxUiAssumptionItem[]
    }
  | {
      readonly kind: 'hypothesis'
      readonly title?: string
      readonly status: MdxUiHypothesisStatus
      readonly belief?: string
      readonly change?: string
      readonly outcome?: string
      readonly metric?: string
      readonly confidence?: MdxUiImpactLevel
      readonly effort?: MdxUiEffortSize
      readonly killCriteria?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'open-questions'
      readonly title?: string
      readonly items: readonly MdxUiOpenQuestion[]
    }
  | {
      readonly kind: 'tradeoff-matrix'
      readonly title?: string
      readonly options: readonly string[]
      readonly recommended?: string
      readonly rows: readonly MdxUiTradeoffRow[]
    }
  | {
      readonly kind: 'user-journey'
      readonly title?: string
      readonly persona?: string
      readonly stages: readonly MdxUiJourneyStage[]
    }
  | {
      readonly kind: 'priority-map'
      readonly title?: string
      readonly items: readonly MdxUiPriorityItem[]
    }
  | {
      readonly kind: 'concept-shift'
      readonly title?: string
      readonly beforeLabel: string
      readonly afterLabel: string
      readonly items: readonly MdxUiShiftItem[]
    }
  | {
      readonly kind: 'wireframe'
      readonly title?: string
      readonly device: MdxUiWireframeDevice
      readonly caption?: string
      readonly regions: readonly MdxUiWireRegion[]
    }
  | {
      readonly kind: 'problem-frame'
      readonly title: string
      readonly who?: string
      readonly problem?: string
      readonly rootCause?: string
      readonly costOfInaction?: string
      readonly evidence?: string
      readonly urgency: MdxUiImpactLevel
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'persona'
      readonly name: string
      readonly role?: string
      readonly goal?: string
      readonly pain?: string
      readonly context?: string
      readonly quote?: string
      readonly needs: readonly string[]
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'scenario'
      readonly title: string
      readonly actor?: string
      readonly given?: string
      readonly when?: string
      readonly then?: string
      readonly edgeCase?: string
      readonly outcome?: string
      readonly tone: MdxUiTone
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'decision-tree'
      readonly title?: string
      readonly root: string
      readonly branches: readonly MdxUiDecisionBranch[]
    }
  | {
      readonly kind: 'non-goals'
      readonly title?: string
      readonly items: readonly MdxUiNonGoalItem[]
    }
  | {
      readonly kind: 'risk-register'
      readonly title?: string
      readonly items: readonly MdxUiRiskItem[]
    }
  | {
      readonly kind: 'tracer-bullet'
      readonly title: string
      readonly goal?: string
      readonly effort?: MdxUiEffortSize
      readonly proves?: string
      readonly cuts: readonly string[]
      readonly layers: readonly string[]
      readonly demo?: string
      readonly exitCriteria?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'slice-plan'
      readonly title?: string
      readonly slices: readonly MdxUiSlicePlanItem[]
    }
  | {
      readonly kind: 'system-flow'
      readonly title?: string
      readonly hops: readonly MdxUiSystemFlowHop[]
    }
  | {
      readonly kind: 'blast-radius'
      readonly title?: string
      readonly risk: MdxUiImpactLevel
      readonly rollback?: string
      readonly surfaces: readonly MdxUiAffectedSurface[]
    }
  | {
      readonly kind: 'dependency-map'
      readonly title?: string
      readonly links: readonly MdxUiDepLink[]
    }
  | {
      readonly kind: 'success-criteria'
      readonly title?: string
      readonly items: readonly MdxUiSuccessCriterion[]
    }
  | {
      readonly kind: 'rollout-plan'
      readonly title?: string
      readonly flag?: string
      readonly rollback?: string
      readonly phases: readonly MdxUiRolloutPhase[]
    }
  | {
      readonly kind: 'effort-breakdown'
      readonly title?: string
      readonly total?: string
      readonly confidence?: MdxUiImpactLevel
      readonly tasks: readonly MdxUiEffortTask[]
    }
  | {
      readonly kind: 'state-flow'
      readonly title?: string
      readonly initial?: string
      readonly states: readonly MdxUiStateFlowNode[]
    }
  | MdxUiDynamicNode

export type MdxUiDynamicNode =
  | {
      readonly kind: 'poll'
      readonly question: string
      readonly multi: boolean
      readonly signal?: string
      readonly event?: string
      readonly options: readonly MdxUiPollOption[]
    }
  | {
      readonly kind: 'ranker'
      readonly title?: string
      readonly items: readonly string[]
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'option-picker'
      readonly title?: string
      readonly options: readonly string[]
      readonly descriptions: readonly string[]
      readonly selected?: string
      readonly multi: boolean
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'pros-cons-voter'
      readonly title?: string
      readonly pros: readonly string[]
      readonly cons: readonly string[]
    }
  | {
      readonly kind: 'confidence-slider'
      readonly label: string
      readonly value: number
      readonly lowLabel: string
      readonly midLabel: string
      readonly highLabel: string
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'impact-estimator'
      readonly title?: string
      readonly reach: number
      readonly impact: number
      readonly confidence: number
      readonly effort: number
    }
  | {
      readonly kind: 'scope-toggle'
      readonly title?: string
      readonly items: readonly string[]
      readonly defaultIncluded: readonly string[]
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'effort-sizer'
      readonly title?: string
      readonly tasks: readonly string[]
      readonly defaultSizes: readonly string[]
    }
  | {
      readonly kind: 'risk-slider'
      readonly label: string
      readonly min: number
      readonly max: number
      readonly value: number
      readonly step: number
      readonly unit?: string
      readonly safeMax: number
      readonly warnMax: number
    }
  | {
      readonly kind: 'budget-allocator'
      readonly title?: string
      readonly total: number
      readonly unit: string
      readonly categories: readonly string[]
      readonly values: readonly number[]
    }
  | {
      readonly kind: 'what-if'
      readonly title?: string
      readonly label: string
      readonly baseValue: number
      readonly min: number
      readonly max: number
      readonly step: number
      readonly unit?: string
      readonly multiplier: number
      readonly resultLabel: string
      readonly resultUnit?: string
    }
  | {
      readonly kind: 'cost-calculator'
      readonly title?: string
      readonly unitLabel: string
      readonly unitPrice: number
      readonly quantity: number
      readonly min: number
      readonly max: number
      readonly step: number
      readonly currency: string
      readonly period: string
      readonly fixedCost: number
    }
  | {
      readonly kind: 'latency-budget'
      readonly title?: string
      readonly budgetMs: number
      readonly stages: readonly MdxUiBudgetStage[]
    }
  | {
      readonly kind: 'capacity-planner'
      readonly title?: string
      readonly rps: number
      readonly perNodeRps: number
      readonly nodes: number
      readonly maxNodes: number
      readonly unit: string
    }
  | {
      readonly kind: 'rollout-dial'
      readonly title?: string
      readonly percent: number
      readonly totalUsers: number
      readonly flag?: string
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'ab-test-calc'
      readonly title?: string
      readonly metric: string
      readonly controlRate: number
      readonly variantRate: number
      readonly visitors: number
    }
  | {
      readonly kind: 'sla-calculator'
      readonly title?: string
      readonly target: number
    }
  | {
      readonly kind: 'unit-converter'
      readonly title?: string
      readonly value: number
      readonly fromUnit: string
      readonly options: readonly MdxUiConvertOption[]
    }
  | {
      readonly kind: 'filterable-list'
      readonly title?: string
      readonly placeholder?: string
      readonly items: readonly MdxUiFilterItem[]
    }
  | {
      readonly kind: 'sortable-table'
      readonly title?: string
      readonly searchable: boolean
      readonly headers: readonly string[]
      readonly rows: readonly (readonly string[])[]
    }
  | {
      readonly kind: 'searchable-glossary'
      readonly title?: string
      readonly entries: readonly MdxUiGlossaryEntry[]
    }
  | {
      readonly kind: 'expandable-json'
      readonly title?: string
      readonly collapsed: boolean
      readonly raw: string
    }
  | {
      readonly kind: 'diff-toggle'
      readonly title?: string
      readonly beforeLabel: string
      readonly afterLabel: string
      readonly before: string
      readonly after: string
    }
  | {
      readonly kind: 'variant-switch'
      readonly title?: string
      readonly variants: readonly MdxUiVariantItem[]
    }
  | {
      readonly kind: 'inspect-drawer'
      readonly title?: string
      readonly items: readonly MdxUiInspectItem[]
    }
  | {
      readonly kind: 'comparison-slider'
      readonly title?: string
      readonly leftLabel: string
      readonly rightLabel: string
      readonly leftText: string
      readonly rightText: string
      readonly initial: number
    }
  | {
      readonly kind: 'interactive-checklist'
      readonly title?: string
      readonly signal?: string
      readonly event?: string
      readonly items: readonly MdxUiCheckTask[]
    }
  | {
      readonly kind: 'guided-tour'
      readonly title?: string
      readonly stops: readonly MdxUiTourStop[]
    }
  | {
      readonly kind: 'decision-wizard'
      readonly title?: string
      readonly steps: readonly MdxUiWizardStep[]
    }
  | {
      readonly kind: 'quiz-card'
      readonly question: string
      readonly options: readonly string[]
      readonly answerIndex: number
      readonly explanation?: string
    }
  | {
      readonly kind: 'spoiler'
      readonly label: string
      readonly revealLabel: string
      readonly hideLabel: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'flashcard'
      readonly front: string
      readonly back: string
      readonly badge?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'state-simulator'
      readonly title?: string
      readonly initial: string
      readonly states: readonly MdxUiSimState[]
    }
  | {
      readonly kind: 'playbook-runner'
      readonly title?: string
      readonly steps: readonly MdxUiPlaybookStep[]
    }
  | {
      readonly kind: 'live-counter'
      readonly label: string
      readonly value: number
      readonly step: number
      readonly min?: number
      readonly max?: number
      readonly unit?: string
      readonly tone: MdxUiTone
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'stopwatch'
      readonly label: string
      readonly autoStart: boolean
    }
  | {
      readonly kind: 'countdown'
      readonly label: string
      readonly seconds: number
      readonly autoStart: boolean
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'live-toggle'
      readonly label: string
      readonly checked: boolean
      readonly activeLabel: string
      readonly inactiveLabel: string
      readonly description?: string
      readonly tone: MdxUiTone
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'live-select'
      readonly label: string
      readonly options: readonly string[]
      readonly value: string
      readonly tone: MdxUiTone
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'live-range'
      readonly label: string
      readonly min: number
      readonly max: number
      readonly step: number
      readonly value: number
      readonly unit?: string
      readonly tone: MdxUiTone
      readonly signal?: string
      readonly event?: string
    }
  | {
      readonly kind: 'live-feed'
      readonly title?: string
      readonly maxItems: number
      readonly signal?: string
      readonly entries: readonly MdxUiFeedEvent[]
    }
  | {
      readonly kind: 'approval-gate'
      readonly title: string
      readonly summary?: string
      readonly status: MdxUiApprovalStatus
      readonly signal?: string
      readonly approveEvent: string
      readonly rejectEvent: string
      readonly confirm: boolean
      readonly children?: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'quick-form'
      readonly title?: string
      readonly submitLabel: string
      readonly signal?: string
      readonly event?: string
      readonly fields: readonly MdxUiFormField[]
    }

export type MdxUiFindingNode = Extract<MdxUiNode, { readonly kind: 'finding' }>

export interface MdxUiChecklistItem {
  readonly label: string
  readonly status: MdxUiChecklistStatus
  readonly note?: string
  readonly children?: readonly MdxUiNode[]
}

export interface MdxUiLogEntry {
  readonly level: MdxUiLogLevel
  readonly time?: string
  readonly source?: string
  readonly message: string
}

export interface MdxUiDonutSlice {
  readonly label: string
  readonly value: number
  readonly tone: MdxUiTone
}

export interface MdxUiCommandVariant {
  readonly label?: string
  readonly command: string
}

export interface MdxUiDiffLine {
  readonly kind: 'add' | 'remove' | 'context' | 'hunk'
  readonly text: string
  readonly oldLine?: number
  readonly newLine?: number
}

export interface MdxUiTimelineEvent {
  readonly time?: string
  readonly title: string
  readonly status: MdxUiTimelineStatus
  readonly children: readonly MdxUiNode[]
}

export type MdxUiFileTreeEntry =
  | {
      readonly kind: 'file'
      readonly name: string
      readonly badge?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'folder'
      readonly name: string
      readonly open: boolean
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly children: readonly MdxUiFileTreeEntry[]
    }

export interface MdxUiCompareOption {
  readonly title: string
  readonly subtitle?: string
  readonly badge?: string
  readonly tone: MdxUiTone
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiTab {
  readonly label: string
  readonly badge?: string
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiStep {
  readonly title: string
  readonly status: MdxUiStepStatus
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiKeyValueItem {
  readonly label: string
  readonly value: string
  readonly children?: readonly MdxUiNode[]
}

export interface MdxUiBar {
  readonly label: string
  readonly value: number
  readonly caption?: string
  readonly tone: MdxUiTone
}

export interface MdxUiTagItem {
  readonly label: string
  readonly tone: MdxUiTone
}

export interface MdxUiAccordionItem {
  readonly title: string
  readonly badge?: string
  readonly open: boolean
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiDefinitionItem {
  readonly term: string
  readonly badge?: string
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiTestCase {
  readonly name: string
  readonly status: MdxUiTestStatus
  readonly duration?: string
  readonly error?: string
}

export interface MdxUiEnvVarItem {
  readonly name: string
  readonly value?: string
  readonly required: boolean
  readonly secret: boolean
  readonly description?: string
}

export interface MdxUiSchemaField {
  readonly name: string
  readonly type: string
  readonly required: boolean
  readonly defaultValue?: string
  readonly description?: string
}

export interface MdxUiChangeEntry {
  readonly type: MdxUiChangeType
  readonly scope?: string
  readonly text: string
  readonly children?: readonly MdxUiNode[]
}

export interface MdxUiHeatRow {
  readonly label: string
  readonly values: readonly number[]
}

export interface MdxUiMilestone {
  readonly title: string
  readonly date?: string
  readonly status: MdxUiMilestoneStatus
  readonly progress?: number
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiCrumb {
  readonly label: string
  readonly href?: string
}

export interface MdxUiPipelineStage {
  readonly name: string
  readonly status: MdxUiPipelineStageStatus
  readonly duration?: string
  readonly detail?: string
}

export interface MdxUiServiceItem {
  readonly name: string
  readonly status: MdxUiServiceHealth
  readonly latency?: string
  readonly uptime?: string
  readonly region?: string
}

export interface MdxUiDependencyItem {
  readonly name: string
  readonly version: string
  readonly latest?: string
  readonly license?: string
  readonly kind: MdxUiDepKind
  readonly status: MdxUiDepStatus
}

export interface MdxUiPermissionRow {
  readonly role: string
  readonly permissions: readonly string[]
}

export interface MdxUiBenchmarkRow {
  readonly name: string
  readonly value: number
  readonly baseline?: number
  readonly unit?: string
  readonly tone: MdxUiTone
}

export interface MdxUiTraceSpan {
  readonly name: string
  readonly startMs: number
  readonly durationMs: number
  readonly service?: string
  readonly status: MdxUiTraceSpanStatus
  readonly depth: number
}

export interface MdxUiMigrationStep {
  readonly order?: string
  readonly title: string
  readonly reversible: boolean
  readonly status: MdxUiMigrationStatus
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiStatRowItem {
  readonly label: string
  readonly value: string
  readonly delta?: string
  readonly tone: MdxUiTone
}

export interface MdxUiStackedSegment {
  readonly label: string
  readonly value: number
  readonly tone: MdxUiTone
}

export interface MdxUiFunnelStep {
  readonly label: string
  readonly value: number
  readonly note?: string
  readonly tone: MdxUiTone
}

export interface MdxUiScoreRow {
  readonly label: string
  readonly score: number
  readonly max: number
  readonly weight?: string
  readonly tone: MdxUiTone
}

export interface MdxUiMatrixCell {
  readonly row: number
  readonly col: number
  readonly label: string
  readonly tone: MdxUiTone
}

export interface MdxUiKanbanCard {
  readonly title: string
  readonly tag?: string
  readonly assignee?: string
  readonly priority?: string
  readonly tone: MdxUiTone
  readonly children?: readonly MdxUiNode[]
}

export interface MdxUiKanbanColumn {
  readonly title: string
  readonly tone: MdxUiTone
  readonly cards: readonly MdxUiKanbanCard[]
}

export interface MdxUiReleaseItem {
  readonly kind: MdxUiReleaseItemKind
  readonly title: string
  readonly pr?: string
  readonly detail?: string
  readonly children?: readonly MdxUiNode[]
}

export interface MdxUiFeatureItem {
  readonly title: string
  readonly badge?: string
  readonly tone: MdxUiTone
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiPricingPlan {
  readonly name: string
  readonly price: string
  readonly period?: string
  readonly badge?: string
  readonly highlighted: boolean
  readonly features: readonly string[]
}

export interface MdxUiApiParam {
  readonly name: string
  readonly type: string
  readonly location?: MdxUiApiParamLocation
  readonly required: boolean
  readonly defaultValue?: string
  readonly description?: string
}

export interface MdxUiShortcutItem {
  readonly keys: readonly string[]
  readonly action: string
  readonly scope?: string
}

export interface MdxUiFeasibilityItem {
  readonly dimension: string
  readonly verdict: MdxUiFeasibilityVerdict
  readonly effort?: MdxUiEffortSize
  readonly detail?: string
  readonly mitigation?: string
}

export interface MdxUiAssumptionItem {
  readonly statement: string
  readonly status: MdxUiAssumptionStatus
  readonly risk: MdxUiImpactLevel
  readonly test?: string
  readonly owner?: string
}

export interface MdxUiOpenQuestion {
  readonly question: string
  readonly blocking: boolean
  readonly status: MdxUiQuestionStatus
  readonly owner?: string
  readonly defaultOption?: string
  readonly options: readonly string[]
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiTradeoffRow {
  readonly criterion: string
  readonly weight?: string
  readonly values: readonly string[]
  readonly winner?: string
}

export interface MdxUiJourneyStage {
  readonly stage: string
  readonly actor?: string
  readonly touchpoint?: string
  readonly pain?: string
  readonly opportunity?: string
  readonly outcome?: string
  readonly tone: MdxUiTone
}

export interface MdxUiPriorityItem {
  readonly title: string
  readonly quadrant: MdxUiPriorityQuadrant
  readonly tag?: string
  readonly note?: string
  readonly recommended: boolean
}

export interface MdxUiShiftItem {
  readonly area?: string
  readonly before: string
  readonly after: string
  readonly impact?: string
}

export interface MdxUiWireRegion {
  readonly label: string
  readonly area: MdxUiWireRegionArea
  readonly badge?: string
  readonly note?: string
  readonly tone: MdxUiTone
  readonly items: readonly string[]
}

export interface MdxUiDecisionBranch {
  readonly condition: string
  readonly outcome: string
  readonly action?: string
  readonly recommended: boolean
  readonly tone: MdxUiTone
}

export interface MdxUiNonGoalItem {
  readonly item: string
  readonly reason?: string
  readonly revisitWhen?: string
}

export interface MdxUiRiskItem {
  readonly risk: string
  readonly likelihood: MdxUiImpactLevel
  readonly impact: MdxUiImpactLevel
  readonly mitigation?: string
  readonly fallback?: string
  readonly owner?: string
}

export interface MdxUiSlicePlanItem {
  readonly slice: string
  readonly title: string
  readonly value?: string
  readonly effort?: MdxUiEffortSize
  readonly verification?: string
  readonly status: MdxUiSliceStatus
}

export interface MdxUiSystemFlowHop {
  readonly from: string
  readonly to: string
  readonly label?: string
  readonly protocol?: string
  readonly data?: string
  readonly note?: string
  readonly tone: MdxUiTone
}

export interface MdxUiAffectedSurface {
  readonly surface: string
  readonly change?: string
  readonly impact: MdxUiImpactLevel
  readonly compat?: string
}

export interface MdxUiDepLink {
  readonly item: string
  readonly kind: MdxUiDepLinkKind
  readonly status: MdxUiDepLinkStatus
  readonly owner?: string
  readonly note?: string
}

export interface MdxUiSuccessCriterion {
  readonly metric: string
  readonly baseline?: string
  readonly target: string
  readonly method?: string
  readonly mustHave: boolean
}

export interface MdxUiRolloutPhase {
  readonly phase: string
  readonly audience?: string
  readonly gate?: string
  readonly duration?: string
  readonly status: MdxUiRolloutPhaseStatus
}

export interface MdxUiEffortTask {
  readonly area: string
  readonly size?: MdxUiEffortSize
  readonly estimate?: string
  readonly owner?: string
  readonly note?: string
}

export interface MdxUiStateFlowNode {
  readonly state: string
  readonly description?: string
  readonly transitions: readonly string[]
  readonly terminal: boolean
  readonly tone: MdxUiTone
}

export interface MdxUiPollOption {
  readonly label: string
  readonly votes: number
  readonly note?: string
}

export interface MdxUiBudgetStage {
  readonly name: string
  readonly ms: number
  readonly tone: MdxUiTone
}

export interface MdxUiConvertOption {
  readonly label: string
  readonly factor: number
  readonly unit: string
}

export interface MdxUiFilterItem {
  readonly label: string
  readonly tag?: string
  readonly detail?: string
  readonly tone: MdxUiTone
}

export interface MdxUiGlossaryEntry {
  readonly term: string
  readonly definition: string
  readonly tag?: string
}

export interface MdxUiVariantItem {
  readonly label: string
  readonly badge?: string
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiInspectItem {
  readonly label: string
  readonly badge?: string
  readonly tone: MdxUiTone
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiCheckTask {
  readonly label: string
  readonly checked: boolean
  readonly note?: string
}

export interface MdxUiTourStop {
  readonly title: string
  readonly badge?: string
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiWizardStep {
  readonly prompt: string
  readonly yesLabel: string
  readonly noLabel: string
  readonly yesResult?: string
  readonly noResult?: string
}

export interface MdxUiSimState {
  readonly state: string
  readonly description?: string
  readonly next: readonly string[]
  readonly tone: MdxUiTone
}

export interface MdxUiPlaybookStep {
  readonly title: string
  readonly command?: string
  readonly check?: string
  readonly note?: string
}

export interface MdxUiFeedEvent {
  readonly time?: string
  readonly label: string
  readonly detail?: string
  readonly tone: MdxUiTone
}

export interface MdxUiFormField {
  readonly name: string
  readonly label: string
  readonly kind: MdxUiFormFieldKind
  readonly placeholder?: string
  readonly defaultValue?: string
  readonly options: readonly string[]
}

export interface MdxUiBlock {
  readonly nodes: readonly MdxUiNode[]
}

export type MdxUiMarkdownSegment =
  | { readonly kind: 'markdown'; readonly text: string; readonly offset: number }
  | {
      readonly kind: 'mdx-ui'
      readonly block: MdxUiBlock
      readonly source: string
      readonly offset: number
    }

const MDX_UI_LANGUAGES = new Set(['mdx', 'mdx-ui', 'dovo-ui'])
const MAX_SOURCE_BYTES = 128_000
const MAX_DEPTH = 16
const MAX_NODES = 600

const TOP_LEVEL_TAGS = new Set([
  'Callout',
  'Card',
  'Metric',
  'Badge',
  'Progress',
  'Grid',
  'Stack',
  'Row',
  'Tabs',
  'Details',
  'Steps',
  'KeyValue',
  'BarChart',
  'Mermaid',
  'Diff',
  'CodeBlock',
  'Terminal',
  'Timeline',
  'FileTree',
  'Compare',
  'Table',
  'ReviewList',
  'Finding',
  'Checklist',
  'Http',
  'Endpoint',
  'Log',
  'Sparkline',
  'DonutChart',
  'Command',
  'FileRef',
  'Kbd',
  'StatusDot',
  'TagList',
  'Rating',
  'Avatar',
  'LinkCard',
  'Banner',
  'Accordion',
  'Quote',
  'Divider',
  'ProsCons',
  'DefinitionList',
  'TestResults',
  'EnvVars',
  'Schema',
  'Changelog',
  'GitCommit',
  'Gauge',
  'Heatmap',
  'Roadmap',
  'Pill',
  'CopyText',
  'Timestamp',
  'Breadcrumb',
  'ColorSwatch',
  'Pipeline',
  'ServiceStatus',
  'AlertRule',
  'DependencyList',
  'PermissionMatrix',
  'Benchmark',
  'Trace',
  'SqlQuery',
  'Vulnerability',
  'Migration',
  'StatRow',
  'StackedBar',
  'Funnel',
  'Scorecard',
  'Matrix',
  'Kanban',
  'DecisionRecord',
  'ReleaseNotes',
  'IssueCard',
  'PullRequest',
  'EmptyState',
  'FeatureGrid',
  'PricingTable',
  'ApiParamList',
  'KeyboardShortcuts',
  'Slot',
  'SignalAction',
  'IdeaCard',
  'Feasibility',
  'ScopeFence',
  'AssumptionList',
  'Hypothesis',
  'OpenQuestions',
  'TradeoffMatrix',
  'UserJourney',
  'PriorityMap',
  'ConceptShift',
  'Wireframe',
  'ProblemFrame',
  'Persona',
  'Scenario',
  'DecisionTree',
  'NonGoals',
  'RiskRegister',
  'TracerBullet',
  'SlicePlan',
  'SystemFlow',
  'BlastRadius',
  'DependencyMap',
  'SuccessCriteria',
  'RolloutPlan',
  'EffortBreakdown',
  'StateFlow',
  'Poll',
  'Ranker',
  'OptionPicker',
  'ProsConsVoter',
  'ConfidenceSlider',
  'ImpactEstimator',
  'ScopeToggle',
  'EffortSizer',
  'RiskSlider',
  'BudgetAllocator',
  'WhatIf',
  'CostCalculator',
  'LatencyBudget',
  'CapacityPlanner',
  'RolloutDial',
  'ABTestCalc',
  'SLACalculator',
  'UnitConverter',
  'FilterableList',
  'SortableTable',
  'SearchableGlossary',
  'ExpandableJson',
  'DiffToggle',
  'VariantSwitch',
  'InspectDrawer',
  'ComparisonSlider',
  'InteractiveChecklist',
  'GuidedTour',
  'DecisionWizard',
  'QuizCard',
  'Spoiler',
  'Flashcard',
  'StateSimulator',
  'PlaybookRunner',
  'LiveCounter',
  'Stopwatch',
  'Countdown',
  'LiveToggle',
  'LiveSelect',
  'LiveRange',
  'LiveFeed',
  'ApprovalGate',
  'QuickForm',
])

const ALL_ALLOWED_TAGS = new Set([
  ...TOP_LEVEL_TAGS,
  'Tab',
  'Step',
  'Item',
  'Bar',
  'Event',
  'Folder',
  'File',
  'Option',
  'TableRow',
  'CheckItem',
  'Request',
  'Response',
  'LogLine',
  'Slice',
  'Tag',
  'AccordionItem',
  'Pro',
  'Con',
  'Def',
  'TestCase',
  'Env',
  'Field',
  'Change',
  'HeatRow',
  'Milestone',
  'Crumb',
  'Stage',
  'Service',
  'Dep',
  'PermRow',
  'BenchRow',
  'Span',
  'MigStep',
  'StatItem',
  'Segment',
  'FunnelStep',
  'ScoreRow',
  'MatrixCell',
  'KanbanColumn',
  'KanbanCard',
  'ReleaseItem',
  'Feature',
  'Plan',
  'Param',
  'Shortcut',
  'FeasibilityItem',
  'InScope',
  'OutOfScope',
  'Later',
  'Assumption',
  'Question',
  'TradeoffRow',
  'JourneyStage',
  'PriorityItem',
  'ShiftItem',
  'WireRegion',
  'Region',
  'Branch',
  'NonGoal',
  'RiskItem',
  'SliceItem',
  'FlowHop',
  'AffectedSurface',
  'DepLink',
  'Criterion',
  'RolloutPhase',
  'EffortTask',
  'StateNode',
  'PollOption',
  'BudgetStage',
  'ConvertOption',
  'FilterItem',
  'GlossaryEntry',
  'Variant',
  'InspectItem',
  'CheckTask',
  'TourStop',
  'WizardStep',
  'SimState',
  'PlaybookStep',
  'FeedEvent',
  'FormField',
])

const RAW_TEXT_TAGS = new Set([
  'Mermaid',
  'Diff',
  'CodeBlock',
  'Terminal',
  'Request',
  'Response',
  'SqlQuery',
  'ExpandableJson',
])

const TOP_LEVEL_TAG_HINT =
  /<(?:Callout|Card|Metric|Badge|Progress|Grid|Stack|Row|Tabs|Details|Steps|KeyValue|BarChart|Mermaid|Diff|CodeBlock|Terminal|Timeline|FileTree|Compare|Table|ReviewList|Finding|Checklist|Http|Endpoint|Log|Sparkline|DonutChart|Command|FileRef|Kbd|StatusDot|TagList|Rating|Avatar|LinkCard|Banner|Accordion|Quote|Divider|ProsCons|DefinitionList|TestResults|EnvVars|Schema|Changelog|GitCommit|Gauge|Heatmap|Roadmap|Pill|CopyText|Timestamp|Breadcrumb|ColorSwatch|Pipeline|ServiceStatus|AlertRule|DependencyList|PermissionMatrix|Benchmark|Trace|SqlQuery|Vulnerability|Migration|StatRow|StackedBar|Funnel|Scorecard|Matrix|Kanban|DecisionRecord|ReleaseNotes|IssueCard|PullRequest|EmptyState|FeatureGrid|PricingTable|ApiParamList|KeyboardShortcuts|Slot|SignalAction|IdeaCard|Feasibility|ScopeFence|AssumptionList|Hypothesis|OpenQuestions|TradeoffMatrix|UserJourney|PriorityMap|ConceptShift|Wireframe|ProblemFrame|Persona|Scenario|DecisionTree|NonGoals|RiskRegister|TracerBullet|SlicePlan|SystemFlow|BlastRadius|DependencyMap|SuccessCriteria|RolloutPlan|EffortBreakdown|StateFlow|Poll|Ranker|OptionPicker|ProsConsVoter|ConfidenceSlider|ImpactEstimator|ScopeToggle|EffortSizer|RiskSlider|BudgetAllocator|WhatIf|CostCalculator|LatencyBudget|CapacityPlanner|RolloutDial|ABTestCalc|SLACalculator|UnitConverter|FilterableList|SortableTable|SearchableGlossary|ExpandableJson|DiffToggle|VariantSwitch|InspectDrawer|ComparisonSlider|InteractiveChecklist|GuidedTour|DecisionWizard|QuizCard|Spoiler|Flashcard|StateSimulator|PlaybookRunner|LiveCounter|Stopwatch|Countdown|LiveToggle|LiveSelect|LiveRange|LiveFeed|ApprovalGate|QuickForm)(?=[\s/>])/

const STATUS_DOT_KINDS = new Set<MdxUiStatusDotKind>([
  'online',
  'active',
  'idle',
  'warning',
  'error',
  'offline',
])
const TEST_STATUSES = new Set<MdxUiTestStatus>(['pass', 'fail', 'skip'])
const CHANGE_TYPES = new Set<MdxUiChangeType>(['added', 'changed', 'fixed', 'removed', 'security'])
const MILESTONE_STATUSES = new Set<MdxUiMilestoneStatus>(['done', 'active', 'planned', 'blocked'])
const PIPELINE_STAGE_STATUSES = new Set<MdxUiPipelineStageStatus>([
  'pass',
  'fail',
  'running',
  'pending',
  'skipped',
])
const SERVICE_HEALTHS = new Set<MdxUiServiceHealth>([
  'operational',
  'degraded',
  'outage',
  'maintenance',
])
const ALERT_RULE_STATUSES = new Set<MdxUiAlertRuleStatus>(['active', 'firing', 'silenced', 'ok'])
const DEP_KINDS = new Set<MdxUiDepKind>(['prod', 'dev', 'peer', 'optional'])
const DEP_STATUSES = new Set<MdxUiDepStatus>(['ok', 'outdated', 'vulnerable'])
const TRACE_SPAN_STATUSES = new Set<MdxUiTraceSpanStatus>(['ok', 'error', 'slow'])
const MIGRATION_STATUSES = new Set<MdxUiMigrationStatus>([
  'pending',
  'applied',
  'rolled-back',
  'failed',
])
const DECISION_STATUSES = new Set<MdxUiDecisionStatus>([
  'proposed',
  'accepted',
  'deprecated',
  'superseded',
])
const RELEASE_ITEM_KINDS = new Set<MdxUiReleaseItemKind>([
  'feature',
  'fix',
  'breaking',
  'perf',
  'security',
])
const ISSUE_STATES = new Set<MdxUiIssueState>(['open', 'in-progress', 'closed', 'merged'])
const PR_STATES = new Set<MdxUiPrState>(['open', 'merged', 'closed', 'draft'])
const API_PARAM_LOCATIONS = new Set<MdxUiApiParamLocation>([
  'query',
  'path',
  'header',
  'body',
  'cookie',
])
const IDEA_STAGES = new Set<MdxUiIdeaStage>([
  'spark',
  'exploring',
  'recommended',
  'validated',
  'parked',
])
const IMPACT_LEVELS = new Set<MdxUiImpactLevel>(['high', 'medium', 'low'])
const EFFORT_SIZES = new Set<MdxUiEffortSize>(['xs', 's', 'm', 'l', 'xl'])
const FEASIBILITY_VERDICTS = new Set<MdxUiFeasibilityVerdict>([
  'feasible',
  'conditional',
  'risky',
  'blocked',
])
const ASSUMPTION_STATUSES = new Set<MdxUiAssumptionStatus>([
  'unvalidated',
  'validating',
  'validated',
  'invalidated',
])
const HYPOTHESIS_STATUSES = new Set<MdxUiHypothesisStatus>([
  'draft',
  'proposed',
  'testing',
  'proven',
  'disproven',
])
const QUESTION_STATUSES = new Set<MdxUiQuestionStatus>(['open', 'answered', 'deferred'])
const PRIORITY_QUADRANTS = new Set<MdxUiPriorityQuadrant>([
  'quick-wins',
  'big-bets',
  'fill-ins',
  'defer',
])
const WIREFRAME_DEVICES = new Set<MdxUiWireframeDevice>(['desktop', 'mobile', 'modal', 'panel'])
const WIRE_REGION_AREAS = new Set<MdxUiWireRegionArea>([
  'header',
  'sidebar',
  'main',
  'aside',
  'footer',
  'banner',
  'actions',
])
const SLICE_STATUSES = new Set<MdxUiSliceStatus>(['now', 'next', 'later', 'optional'])
const DEP_LINK_KINDS = new Set<MdxUiDepLinkKind>(['requires', 'blocks', 'unlocks', 'external'])
const DEP_LINK_STATUSES = new Set<MdxUiDepLinkStatus>(['ready', 'pending', 'blocked', 'unknown'])
const ROLLOUT_PHASE_STATUSES = new Set<MdxUiRolloutPhaseStatus>(['ready', 'active', 'planned'])
const APPROVAL_STATUSES = new Set<MdxUiApprovalStatus>([
  'pending',
  'approved',
  'changes-requested',
  'on-hold',
])
const FORM_FIELD_KINDS = new Set<MdxUiFormFieldKind>(['text', 'select', 'toggle'])
const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

const TONES = new Set<MdxUiTone>(['neutral', 'info', 'success', 'warning', 'danger'])
const CALLOUT_VARIANTS = new Set<MdxUiCalloutVariant>([
  'info',
  'success',
  'warning',
  'danger',
  'note',
])
const STEP_STATUSES = new Set<MdxUiStepStatus>(['done', 'active', 'pending', 'error'])
const TIMELINE_STATUSES = new Set<MdxUiTimelineStatus>([
  'done',
  'active',
  'warning',
  'error',
  'pending',
])
const FINDING_SEVERITIES = new Set<MdxUiFindingSeverity>([
  'critical',
  'high',
  'medium',
  'low',
  'info',
])
const CHECKLIST_STATUSES = new Set<MdxUiChecklistStatus>(['pass', 'fail', 'skip', 'pending'])
const LOG_LEVELS = new Set<MdxUiLogLevel>(['debug', 'info', 'warn', 'error'])
const HTTP_METHODS = new Set<MdxUiHttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
])
const GAPS = new Set<MdxUiGap>(['sm', 'md', 'lg'])

export function isMdxUiBlockLanguage(language?: string): boolean {
  return MDX_UI_LANGUAGES.has((language ?? '').trim().toLowerCase())
}

type StaticRecord = Readonly<Record<string, LiteralValue>>
type LiteralValue = string | number | boolean | readonly (string | number | StaticRecord)[]

interface RawElement {
  readonly kind: 'element'
  readonly tag: string
  readonly attrs: Readonly<Record<string, LiteralValue>>
  readonly children: readonly RawNode[]
}

type RawNode = RawElement | { readonly kind: 'text'; readonly text: string }

function decodeEntities(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|#39|apos);/g, (entity) => {
    switch (entity) {
      case '&amp;':
        return '&'
      case '&lt;':
        return '<'
      case '&gt;':
        return '>'
      case '&quot;':
        return '"'
      case '&#39;':
      case '&apos;':
        return "'"
      default:
        return entity
    }
  })
}

function unescapeQuoted(raw: string): string {
  return raw.replace(/\\(["'\\nrt])/g, (_full, ch: string) => {
    switch (ch) {
      case 'n':
        return '\n'
      case 'r':
        return '\r'
      case 't':
        return '\t'
      default:
        return ch
    }
  })
}

function dedent(raw: string): string {
  const trimmed = raw.replace(/^\r?\n+/, '').replace(/\r?\n[ \t]*$/, '')
  if (!trimmed) return ''
  const lines = trimmed.split(/\r?\n/)
  let minIndent = Infinity
  for (const line of lines) {
    if (!line.trim()) continue
    const match = /^[ \t]*/.exec(line)
    if (match) minIndent = Math.min(minIndent, match[0].length)
  }
  if (!Number.isFinite(minIndent) || minIndent === 0) return trimmed.trim()
  return lines
    .map((line) => line.slice(minIndent))
    .join('\n')
    .trim()
}

function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString()
  } catch {
    return undefined
  }
  return undefined
}

class Parser {
  private pos = 0
  private nodeCount = 0

  constructor(private readonly input: string) {}

  get offset(): number {
    return this.pos
  }

  private skipWhitespace(): void {
    while (this.pos < this.input.length && /\s/.test(this.input[this.pos]!)) {
      this.pos++
    }
  }

  private skipCommentsAndWhitespace(): boolean {
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input.startsWith('{/*', this.pos)) {
        const end = this.input.indexOf('*/}', this.pos + 3)
        if (end < 0) return false
        this.pos = end + 3
        continue
      }
      break
    }
    return true
  }

  parseSingleElement(depth = 0): RawElement | null {
    if (depth > MAX_DEPTH) return null
    if (++this.nodeCount > MAX_NODES) return null
    if (this.input[this.pos] !== '<') return null
    const tagMatch = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>])/.exec(this.input.slice(this.pos))
    if (!tagMatch) return null
    const tag = tagMatch[1]!
    if (!ALL_ALLOWED_TAGS.has(tag)) return null
    this.pos += 1 + tag.length

    const attrs: Record<string, LiteralValue> = {}
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input.startsWith('/>', this.pos)) {
        this.pos += 2
        return { kind: 'element', tag, attrs, children: [] }
      }
      if (this.input[this.pos] === '>') {
        this.pos += 1
        break
      }
      const attrMatch = /^([a-zA-Z][a-zA-Z0-9_-]*)/.exec(this.input.slice(this.pos))
      if (!attrMatch) return null
      const attrName = attrMatch[1]!
      const lowerAttr = attrName.toLowerCase()
      if (
        lowerAttr.startsWith('on') ||
        lowerAttr === 'style' ||
        lowerAttr === 'dangerouslysetinnerhtml' ||
        lowerAttr === 'ref' ||
        lowerAttr === '__proto__' ||
        lowerAttr === 'constructor' ||
        lowerAttr === 'prototype'
      ) {
        return null
      }
      this.pos += attrName.length
      this.skipWhitespace()
      if (this.input[this.pos] !== '=') {
        attrs[attrName] = true
        continue
      }
      this.pos += 1
      this.skipWhitespace()
      const value = this.parseAttributeValue()
      if (value === undefined) return null
      attrs[attrName] = value
    }

    // Raw verbatim body tags (CodeBlock, Diff, Mermaid, Terminal) may contain literal
    // `<` / `>` (TypeScript generics, JSX, Mermaid arrows, diff hunks) without child tags.
    if (RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`)
      const match = closeRe.exec(this.input.slice(this.pos))
      if (!match) return null
      const body = dedent(this.input.slice(this.pos, this.pos + match.index))
      this.pos += match.index + match[0].length
      return {
        kind: 'element',
        tag,
        attrs,
        children: body ? [{ kind: 'text', text: body }] : [],
      }
    }

    // Parse children until matching </Tag>
    const children: RawNode[] = []
    let textBuffer = ''
    const bodyStart = this.pos
    const flushText = () => {
      const cleaned = dedent(textBuffer)
      textBuffer = ''
      if (cleaned) children.push({ kind: 'text', text: cleaned })
    }

    while (this.pos < this.input.length) {
      const atLineStart = this.pos === bodyStart || this.input[this.pos - 1] === '\n'
      if (atLineStart) {
        const fence = this.tryConsumeMarkdownFence()
        if (fence === null) return null
        if (fence !== undefined) {
          textBuffer += fence
          continue
        }
      }
      if (this.input[this.pos] === '`') {
        textBuffer += this.consumeInlineCodeSpan()
        continue
      }
      if (this.input.startsWith('</', this.pos)) {
        const closeMatch = /^<\/([A-Z][A-Za-z0-9]*)\s*>/.exec(this.input.slice(this.pos))
        if (!closeMatch || closeMatch[1] !== tag) return null
        flushText()
        this.pos += closeMatch[0].length
        return { kind: 'element', tag, attrs, children }
      }
      if (this.input.startsWith('{/*', this.pos)) {
        const end = this.input.indexOf('*/}', this.pos + 3)
        if (end < 0) return null
        this.pos = end + 3
        continue
      }
      if (this.input[this.pos] === '<') {
        const autolink = this.tryConsumeAutolink()
        if (autolink !== undefined) {
          textBuffer += autolink
          continue
        }
        const nextTag = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>])/.exec(this.input.slice(this.pos))
        if (nextTag) {
          if (!ALL_ALLOWED_TAGS.has(nextTag[1]!)) return null
          flushText()
          const child = this.parseSingleElement(depth + 1)
          if (!child) return null
          children.push(child)
          continue
        }
        // Reject raw HTML tags like <script>, <iframe>, <img onerror=...>
        if (/^<[a-zA-Z!]/.test(this.input.slice(this.pos))) return null
      }
      textBuffer += this.input[this.pos]!
      this.pos++
    }
    // Unclosed tag
    return null
  }

  /**
   * Consumes a Markdown fenced code block starting at the current line start.
   * Returns `undefined` when not at a fence, `null` when an unclosed fence reaches EOF,
   * or the verbatim fenced block string when closed cleanly.
   */
  private tryConsumeMarkdownFence(): string | null | undefined {
    const rest = this.input.slice(this.pos)
    const openMatch = /^([ \t]{0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$))/.exec(rest)
    if (!openMatch) return undefined
    const marker = openMatch[2]!
    const fenceChar = marker[0]!
    const fenceLen = marker.length
    const start = this.pos
    let scan = this.pos + openMatch[1]!.length
    while (scan < this.input.length) {
      const nl = this.input.indexOf('\n', scan)
      const lineEnd = nl < 0 ? this.input.length : nl + 1
      const line = this.input.slice(scan, nl < 0 ? this.input.length : nl)
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*\\r?$`)
      scan = lineEnd
      if (closeRe.test(line)) {
        this.pos = scan
        return this.input.slice(start, scan)
      }
    }
    return null
  }

  /**
   * Consumes an inline backtick code span (CommonMark matching backtick count),
   * keeping `<T>`, `<div>`, or `<Tag>` inside code spans literal.
   */
  private consumeInlineCodeSpan(): string {
    const start = this.pos
    let ticks = 0
    while (this.pos + ticks < this.input.length && this.input[this.pos + ticks] === '`') {
      ticks++
    }
    let scan = this.pos + ticks
    while (scan < this.input.length) {
      if (
        this.input[scan] === '\n' &&
        (this.input[scan + 1] === '\n' ||
          (this.input[scan + 1] === '\r' && this.input[scan + 2] === '\n'))
      ) {
        break
      }
      if (this.input[scan] === '`') {
        let closeTicks = 0
        while (scan + closeTicks < this.input.length && this.input[scan + closeTicks] === '`') {
          closeTicks++
        }
        if (closeTicks === ticks) {
          this.pos = scan + closeTicks
          return this.input.slice(start, this.pos)
        }
        scan += closeTicks
        continue
      }
      scan++
    }
    this.pos = start + ticks
    return this.input.slice(start, this.pos)
  }

  /** Consumes safe Markdown autolinks such as `<https://dovo.dev>` or `<mailto:a@b.com>`. */
  private tryConsumeAutolink(): string | undefined {
    const match = /^<(?:https?:\/\/|mailto:)[^\s<>]+>/i.exec(this.input.slice(this.pos))
    if (!match) return undefined
    this.pos += match[0].length
    return match[0]
  }

  private parseAttributeValue(): LiteralValue | undefined {
    const ch = this.input[this.pos]
    if (ch === '"' || ch === "'") {
      return this.parseQuotedString(ch, true)
    }
    if (ch === '{') {
      this.pos += 1
      this.skipWhitespace()
      let val: LiteralValue | undefined
      const inner = this.input[this.pos]
      if (inner === '"' || inner === "'") {
        val = this.parseQuotedString(inner, false)
      } else if (inner === '[') {
        val = this.parseStaticArray()
      } else if (this.input.startsWith('true', this.pos)) {
        this.pos += 4
        val = true
      } else if (this.input.startsWith('false', this.pos)) {
        this.pos += 5
        val = false
      } else {
        const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(this.input.slice(this.pos))
        if (numMatch) {
          const parsed = Number(numMatch[0])
          if (Number.isFinite(parsed)) {
            this.pos += numMatch[0].length
            val = parsed
          }
        }
      }
      if (val === undefined) return undefined
      this.skipWhitespace()
      if (this.input[this.pos] !== '}') return undefined
      this.pos += 1
      return val
    }
    return undefined
  }

  private parseStaticValue(depth: number): LiteralValue | undefined {
    const ch = this.input[this.pos]
    if (ch === '"' || ch === "'") {
      return this.parseQuotedString(ch, false)
    }
    if (ch === '[') {
      return this.parseStaticArray(depth)
    }
    if (this.input.startsWith('true', this.pos)) {
      this.pos += 4
      return true
    }
    if (this.input.startsWith('false', this.pos)) {
      this.pos += 5
      return false
    }
    const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(this.input.slice(this.pos))
    if (numMatch) {
      const parsed = Number(numMatch[0])
      if (Number.isFinite(parsed)) {
        this.pos += numMatch[0].length
        return parsed
      }
    }
    return undefined
  }

  private parseStaticRecord(depth: number): StaticRecord | undefined {
    if (depth > 2 || this.input[this.pos] !== '{') return undefined
    this.pos += 1
    const record: Record<string, LiteralValue> = {}
    let count = 0
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input[this.pos] === '}') {
        this.pos += 1
        return record
      }
      if (++count > 32) return undefined
      const ch = this.input[this.pos]
      let key: string | undefined
      if (ch === '"' || ch === "'") {
        key = this.parseQuotedString(ch, false)
      } else {
        const keyMatch = /^([a-zA-Z_][a-zA-Z0-9_-]*)/.exec(this.input.slice(this.pos))
        if (keyMatch) {
          key = keyMatch[1]
          this.pos += key!.length
        }
      }
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return undefined
      }
      this.skipWhitespace()
      if (this.input[this.pos] !== ':') return undefined
      this.pos += 1
      this.skipWhitespace()
      const val = this.parseStaticValue(depth + 1)
      if (val === undefined) return undefined
      record[key] = val
      this.skipWhitespace()
      if (this.input[this.pos] === ',') {
        this.pos += 1
        continue
      }
      if (this.input[this.pos] === '}') {
        this.pos += 1
        return record
      }
      return undefined
    }
    return undefined
  }

  private parseStaticArray(depth = 0): readonly (string | number | StaticRecord)[] | undefined {
    if (depth > 2 || this.input[this.pos] !== '[') return undefined
    this.pos += 1
    const items: (string | number | StaticRecord)[] = []
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input[this.pos] === ']') {
        this.pos += 1
        return items
      }
      if (items.length >= 200) return undefined
      const ch = this.input[this.pos]
      let item: string | number | StaticRecord | undefined
      if (ch === '"' || ch === "'") {
        item = this.parseQuotedString(ch, false)
      } else if (ch === '{') {
        item = this.parseStaticRecord(depth + 1)
      } else {
        const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(this.input.slice(this.pos))
        if (numMatch) {
          const parsed = Number(numMatch[0])
          if (Number.isFinite(parsed)) {
            this.pos += numMatch[0].length
            item = parsed
          }
        }
      }
      if (item === undefined) return undefined
      items.push(item)
      this.skipWhitespace()
      if (this.input[this.pos] === ',') {
        this.pos += 1
        continue
      }
      if (this.input[this.pos] === ']') {
        this.pos += 1
        return items
      }
      return undefined
    }
    return undefined
  }

  private parseQuotedString(quote: '"' | "'", decodeHtml: boolean): string | undefined {
    this.pos += 1
    let raw = ''
    while (this.pos < this.input.length) {
      const ch = this.input[this.pos]!
      if (ch === '\\' && this.pos + 1 < this.input.length) {
        raw += ch + this.input[this.pos + 1]!
        this.pos += 2
        continue
      }
      if (ch === quote) {
        this.pos += 1
        const unescaped = unescapeQuoted(raw)
        return decodeHtml ? decodeEntities(unescaped) : unescaped
      }
      raw += ch
      this.pos += 1
    }
    return undefined
  }

  parseDocument(allowMixedMarkdown = false): RawNode[] | null {
    const nodes: RawNode[] = []
    if (!allowMixedMarkdown) {
      while (this.pos < this.input.length) {
        if (!this.skipCommentsAndWhitespace()) return null
        if (this.pos >= this.input.length) break
        if (this.input[this.pos] !== '<') return null
        const el = this.parseSingleElement(0)
        if (!el) return null
        nodes.push(el)
      }
      return nodes
    }

    let textBuffer = ''
    const flushText = () => {
      const cleaned = dedent(textBuffer)
      textBuffer = ''
      if (cleaned) nodes.push({ kind: 'text', text: cleaned })
    }

    while (this.pos < this.input.length) {
      const atLineStart = this.pos === 0 || this.input[this.pos - 1] === '\n'
      if (atLineStart) {
        const rest = this.input.slice(this.pos)
        // Reject JS module syntax so MDX code examples with import/export stay code blocks.
        if (/^[ \t]*(?:import|export)\s/.test(rest)) return null
        const fence = this.tryConsumeMarkdownFence()
        if (fence === null) return null
        if (fence !== undefined) {
          textBuffer += fence
          continue
        }
      }
      if (this.input[this.pos] === '`') {
        textBuffer += this.consumeInlineCodeSpan()
        continue
      }
      if (this.input.startsWith('{/*', this.pos)) {
        const end = this.input.indexOf('*/}', this.pos + 3)
        if (end < 0) return null
        this.pos = end + 3
        continue
      }
      if (this.input[this.pos] === '<') {
        const autolink = this.tryConsumeAutolink()
        if (autolink !== undefined) {
          textBuffer += autolink
          continue
        }
        const nextTag = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>])/.exec(this.input.slice(this.pos))
        if (nextTag) {
          if (!TOP_LEVEL_TAGS.has(nextTag[1]!)) return null
          flushText()
          const el = this.parseSingleElement(0)
          if (!el) return null
          nodes.push(el)
          continue
        }
        if (/^<\/?[a-zA-Z!]/.test(this.input.slice(this.pos))) return null
      }
      textBuffer += this.input[this.pos]!
      this.pos++
    }
    flushText()
    return nodes
  }
}

function asString(value: LiteralValue | undefined): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number') return String(value)
  return undefined
}

function asNumber(value: LiteralValue | undefined): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.trim())
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function asBoolean(value: LiteralValue | undefined, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

function asTone(value: LiteralValue | undefined, fallback: MdxUiTone = 'neutral'): MdxUiTone {
  const s = asString(value)?.toLowerCase()
  return s && TONES.has(s as MdxUiTone) ? (s as MdxUiTone) : fallback
}

function plainTextOf(children: readonly RawNode[]): string {
  const parts: string[] = []
  for (const child of children) {
    if (child.kind === 'text') parts.push(child.text)
    else parts.push(plainTextOf(child.children))
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function convertChildren(children: readonly RawNode[]): MdxUiNode[] | null {
  const result: MdxUiNode[] = []
  for (const child of children) {
    if (child.kind === 'text') {
      if (child.text) result.push(child)
    } else {
      const converted = convertElement(child)
      if (!converted) return null
      result.push(converted)
    }
  }
  return result
}

function asStringArray(value: LiteralValue | undefined): string[] | undefined {
  if (Array.isArray(value)) {
    const strings: string[] = []
    for (const item of value) {
      if (typeof item !== 'string' && typeof item !== 'number') return undefined
      const trimmed = String(item).trim()
      if (trimmed) strings.push(trimmed)
    }
    return strings
  }
  const s = asString(value)
  return s ? splitDelimitedCells(s) : undefined
}

function asNumberList(value: LiteralValue | undefined): number[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'number' ? item : Number(String(item).trim())))
      .filter((n) => Number.isFinite(n))
  }
  const s = asString(value)
  if (!s) return []
  return s
    .split(/[\s,|]+/)
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n))
}

function parseRawLogLines(raw: string): MdxUiLogEntry[] {
  const entries: MdxUiLogEntry[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match =
      /^(?:(\d{2}:\d{2}:\d{2}(?:\.\d+)?|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\s+)?\[?(DEBUG|INFO|WARN(?:ING)?|ERR(?:OR)?)\]?(?:\s+\[?([a-zA-Z0-9._/-]+)\]?:?)?\s+(.*)$/i.exec(
        trimmed,
      )
    if (match) {
      const rawLevel = match[2]!.toLowerCase()
      const level: MdxUiLogLevel = rawLevel.startsWith('err')
        ? 'error'
        : rawLevel.startsWith('warn')
          ? 'warn'
          : rawLevel.startsWith('debug')
            ? 'debug'
            : 'info'
      entries.push({
        level,
        time: match[1] || undefined,
        source: match[3] || undefined,
        message: match[4] ?? trimmed,
      })
    } else {
      entries.push({ level: 'info', message: trimmed })
    }
  }
  return entries
}

function splitDelimitedCells(raw: string): string[] {
  const delimiter = raw.includes('|') ? '|' : ','
  return raw
    .split(delimiter)
    .map((cell) => cell.trim())
    .filter((cell, index, arr) => cell.length > 0 || (index > 0 && index < arr.length - 1))
}

function parseUnifiedDiffLines(source: string): {
  lines: MdxUiDiffLine[]
  added: number
  removed: number
} {
  const lines: MdxUiDiffLine[] = []
  let added = 0
  let removed = 0
  let oldLine: number | undefined
  let newLine: number | undefined

  for (const rawLine of source.split(/\r?\n/)) {
    if (lines.length >= 300) break
    if (rawLine.startsWith('@@')) {
      const match = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(rawLine)
      if (match) {
        oldLine = Number(match[1])
        newLine = Number(match[2])
      }
      lines.push({ kind: 'hunk', text: rawLine })
    } else if (rawLine.startsWith('+++ ') || rawLine.startsWith('--- ')) {
      lines.push({ kind: 'hunk', text: rawLine })
    } else if (rawLine.startsWith('+')) {
      added++
      lines.push({ kind: 'add', text: rawLine.slice(1), newLine })
      if (newLine !== undefined) newLine++
    } else if (rawLine.startsWith('-')) {
      removed++
      lines.push({ kind: 'remove', text: rawLine.slice(1), oldLine })
      if (oldLine !== undefined) oldLine++
    } else {
      const text = rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine
      lines.push({ kind: 'context', text, oldLine, newLine })
      if (oldLine !== undefined) oldLine++
      if (newLine !== undefined) newLine++
    }
  }
  return { lines, added, removed }
}

function convertFileTreeEntries(children: readonly RawNode[]): MdxUiFileTreeEntry[] | null {
  const entries: MdxUiFileTreeEntry[] = []
  for (const child of children) {
    if (child.kind === 'text') continue
    if (child.tag === 'File') {
      const name =
        asString(child.attrs.name ?? child.attrs.path) ?? (plainTextOf(child.children) || undefined)
      if (!name) return null
      entries.push({
        kind: 'file',
        name,
        badge: asString(child.attrs.badge ?? child.attrs.status),
        tone: asTone(child.attrs.tone),
      })
    } else if (child.tag === 'Folder') {
      const name = asString(child.attrs.name ?? child.attrs.path)
      if (!name) return null
      const nested = convertFileTreeEntries(child.children)
      if (!nested) return null
      entries.push({
        kind: 'folder',
        name,
        open: asBoolean(child.attrs.open, true),
        badge: asString(child.attrs.badge ?? child.attrs.status),
        tone: asTone(child.attrs.tone),
        children: nested,
      })
    } else {
      return null
    }
  }
  return entries
}

function convertElement(el: RawElement): MdxUiNode | null {
  switch (el.tag) {
    case 'Callout': {
      const rawVariant = asString(el.attrs.variant ?? el.attrs.tone)?.toLowerCase()
      const variant: MdxUiCalloutVariant =
        rawVariant && CALLOUT_VARIANTS.has(rawVariant as MdxUiCalloutVariant)
          ? (rawVariant as MdxUiCalloutVariant)
          : 'info'
      const children = convertChildren(el.children)
      if (!children) return null
      const title = asString(el.attrs.title)
      if (!title && children.length === 0) return null
      return { kind: 'callout', variant, title, children }
    }
    case 'Card': {
      const children = convertChildren(el.children)
      if (!children) return null
      const title = asString(el.attrs.title)
      const subtitle = asString(el.attrs.subtitle)
      const badge = asString(el.attrs.badge)
      const href = el.attrs.href !== undefined ? safeHttpUrl(el.attrs.href) : undefined
      if (el.attrs.href !== undefined && !href) return null
      if (!title && !subtitle && children.length === 0) return null
      return {
        kind: 'card',
        title,
        subtitle,
        badge,
        tone: asTone(el.attrs.tone),
        href,
        children,
      }
    }
    case 'Metric': {
      const label = asString(el.attrs.label)
      const value = asString(el.attrs.value) ?? (plainTextOf(el.children) || undefined)
      if (!label || !value) return null
      return {
        kind: 'metric',
        label,
        value,
        delta: asString(el.attrs.delta),
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone),
      }
    }
    case 'Badge': {
      const label = asString(el.attrs.label) ?? (plainTextOf(el.children) || undefined)
      if (!label) return null
      return { kind: 'badge', label, tone: asTone(el.attrs.tone) }
    }
    case 'Progress': {
      const value = asNumber(el.attrs.value)
      const max = asNumber(el.attrs.max) ?? 100
      if (value === undefined || max <= 0) return null
      return {
        kind: 'progress',
        label: asString(el.attrs.label),
        value: Math.max(0, Math.min(max, value)),
        max,
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'Grid': {
      const colsNum = Math.round(asNumber(el.attrs.cols) ?? 2)
      const cols = Math.max(1, Math.min(4, colsNum)) as 1 | 2 | 3 | 4
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      return { kind: 'grid', cols, children }
    }
    case 'Stack':
    case 'Row': {
      const rawGap = asString(el.attrs.gap)?.toLowerCase()
      const gap: MdxUiGap = rawGap && GAPS.has(rawGap as MdxUiGap) ? (rawGap as MdxUiGap) : 'md'
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      return { kind: el.tag === 'Stack' ? 'stack' : 'row', gap, children }
    }
    case 'Tabs': {
      const tabs: MdxUiTab[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Tab') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        if (!label) return null
        const tabChildren = convertChildren(child.children)
        if (!tabChildren) return null
        tabs.push({ label, badge: asString(child.attrs.badge), children: tabChildren })
      }
      if (tabs.length === 0) return null
      return { kind: 'tabs', tabs }
    }
    case 'Details': {
      const summary = asString(el.attrs.summary ?? el.attrs.title)
      if (!summary) return null
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'details',
        summary,
        open: asBoolean(el.attrs.open, false),
        children,
      }
    }
    case 'Steps': {
      const steps: MdxUiStep[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Step') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiStepStatus =
          rawStatus && STEP_STATUSES.has(rawStatus as MdxUiStepStatus)
            ? (rawStatus as MdxUiStepStatus)
            : 'done'
        const stepChildren = convertChildren(child.children)
        if (!stepChildren) return null
        steps.push({ title, status, children: stepChildren })
      }
      if (steps.length === 0) return null
      return { kind: 'steps', steps }
    }
    case 'KeyValue': {
      const items: MdxUiKeyValueItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.key)
        const valueAttr = asString(child.attrs.value)
        const itemChildren = convertChildren(child.children)
        if (!itemChildren) return null
        const value = valueAttr ?? (plainTextOf(child.children) || '')
        if (!label || (!value && itemChildren.length === 0)) return null
        items.push({
          label,
          value,
          ...(itemChildren.length > 0 && !valueAttr ? { children: itemChildren } : {}),
        })
      }
      if (items.length === 0) return null
      return { kind: 'key-value', items }
    }
    case 'BarChart': {
      const bars: MdxUiBar[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Bar') return null
        const label = asString(child.attrs.label)
        const value = asNumber(child.attrs.value)
        if (!label || value === undefined || value < 0) return null
        bars.push({
          label,
          value,
          caption: asString(child.attrs.caption),
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (bars.length === 0) return null
      return {
        kind: 'bar-chart',
        title: asString(el.attrs.title),
        unit: asString(el.attrs.unit),
        bars,
      }
    }
    case 'Mermaid': {
      const chart =
        asString(el.attrs.chart) ??
        el.children
          .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
          .map((child) => child.text)
          .join('\n')
          .trim()
      if (!chart) return null
      return {
        kind: 'mermaid',
        title: asString(el.attrs.title),
        caption: asString(el.attrs.caption),
        chart,
      }
    }
    case 'CodeBlock': {
      const code =
        asString(el.attrs.code) ??
        el.children
          .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
          .map((child) => child.text)
          .join('\n')
      if (!code) return null
      return {
        kind: 'code-block',
        title: asString(el.attrs.title ?? el.attrs.filename),
        lang: asString(el.attrs.lang ?? el.attrs.language),
        showLineNumbers: asBoolean(el.attrs.showLineNumbers ?? el.attrs.lineNumbers, false),
        code,
      }
    }
    case 'Terminal': {
      const output =
        asString(el.attrs.output) ??
        el.children
          .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
          .map((child) => child.text)
          .join('\n')
      const command = asString(el.attrs.command ?? el.attrs.cmd)
      const exitCode = asNumber(el.attrs.exitCode ?? el.attrs.status)
      if (!output && !command) return null
      return {
        kind: 'terminal',
        title: asString(el.attrs.title),
        command,
        exitCode: exitCode !== undefined ? Math.trunc(exitCode) : undefined,
        output,
      }
    }
    case 'Diff': {
      const before = typeof el.attrs.before === 'string' ? el.attrs.before : undefined
      const after = typeof el.attrs.after === 'string' ? el.attrs.after : undefined
      const rawBody = el.children
        .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
        .map((child) => child.text)
        .join('\n')
      if (before !== undefined && after !== undefined) {
        const computed = diffArtifactRevisions(before, after, 300)
        const lines: MdxUiDiffLine[] = computed.lines.map((line) => ({
          kind: line.kind,
          text: line.line,
          oldLine: line.oldLine,
          newLine: line.newLine,
        }))
        const raw = lines
          .map((line) =>
            line.kind === 'add'
              ? `+${line.text}`
              : line.kind === 'remove'
                ? `-${line.text}`
                : ` ${line.text}`,
          )
          .join('\n')
        return {
          kind: 'diff',
          title: asString(el.attrs.title ?? el.attrs.filename),
          lang: asString(el.attrs.lang ?? el.attrs.language),
          added: computed.added,
          removed: computed.removed,
          lines,
          raw,
        }
      }
      if (!rawBody) return null
      const parsed = parseUnifiedDiffLines(rawBody)
      if (parsed.lines.length === 0) return null
      return {
        kind: 'diff',
        title: asString(el.attrs.title ?? el.attrs.filename),
        lang: asString(el.attrs.lang ?? el.attrs.language),
        added: parsed.added,
        removed: parsed.removed,
        lines: parsed.lines,
        raw: rawBody,
      }
    }
    case 'Timeline': {
      const events: MdxUiTimelineEvent[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Event') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiTimelineStatus =
          rawStatus && TIMELINE_STATUSES.has(rawStatus as MdxUiTimelineStatus)
            ? (rawStatus as MdxUiTimelineStatus)
            : 'done'
        const eventChildren = convertChildren(child.children)
        if (!eventChildren) return null
        events.push({
          time: asString(child.attrs.time ?? child.attrs.date),
          title,
          status,
          children: eventChildren,
        })
      }
      if (events.length === 0) return null
      return { kind: 'timeline', title: asString(el.attrs.title), events }
    }
    case 'FileTree': {
      const entries = convertFileTreeEntries(el.children)
      if (!entries || entries.length === 0) return null
      return { kind: 'file-tree', title: asString(el.attrs.title), entries }
    }
    case 'Compare': {
      const options: MdxUiCompareOption[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Option') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const optionChildren = convertChildren(child.children)
        if (!optionChildren) return null
        options.push({
          title,
          subtitle: asString(child.attrs.subtitle),
          badge: asString(child.attrs.badge),
          tone: asTone(child.attrs.tone),
          children: optionChildren,
        })
      }
      if (options.length === 0) return null
      return { kind: 'compare', title: asString(el.attrs.title), options }
    }
    case 'Table': {
      const headers = asStringArray(el.attrs.headers ?? el.attrs.columns) ?? []
      const rows: string[][] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TableRow') return null
        const cells =
          asStringArray(child.attrs.values ?? child.attrs.cells) ??
          splitDelimitedCells(plainTextOf(child.children))
        if (cells.length === 0) return null
        rows.push(cells)
      }
      if (headers.length === 0 && rows.length === 0) return null
      return { kind: 'table', title: asString(el.attrs.title), headers, rows }
    }
    case 'Finding': {
      const title = asString(el.attrs.title ?? el.attrs.label)
      if (!title) return null
      const rawSeverity = asString(el.attrs.severity ?? el.attrs.level)?.toLowerCase()
      const severity: MdxUiFindingSeverity =
        rawSeverity && FINDING_SEVERITIES.has(rawSeverity as MdxUiFindingSeverity)
          ? (rawSeverity as MdxUiFindingSeverity)
          : 'info'
      const line = asNumber(el.attrs.line)
      const endLine = asNumber(el.attrs.endLine)
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'finding',
        severity,
        title,
        file: asString(el.attrs.file ?? el.attrs.path),
        line: line !== undefined && line >= 1 ? Math.trunc(line) : undefined,
        endLine: endLine !== undefined && endLine >= 1 ? Math.trunc(endLine) : undefined,
        rule: asString(el.attrs.rule ?? el.attrs.category),
        fix: asString(el.attrs.fix),
        children,
      }
    }
    case 'ReviewList': {
      const findings: MdxUiFindingNode[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Finding') return null
        const converted = convertElement(child)
        if (!converted || converted.kind !== 'finding') return null
        findings.push(converted)
      }
      if (findings.length === 0) return null
      return { kind: 'review-list', title: asString(el.attrs.title), findings }
    }
    case 'Checklist': {
      const items: MdxUiChecklistItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'CheckItem' && child.tag !== 'Item') return null
        const labelAttr = asString(child.attrs.label ?? child.attrs.title)
        const itemChildren = convertChildren(child.children)
        if (!itemChildren) return null
        const label = labelAttr ?? plainTextOf(child.children)
        if (!label && itemChildren.length === 0) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        let status: MdxUiChecklistStatus = 'pending'
        if (rawStatus && CHECKLIST_STATUSES.has(rawStatus as MdxUiChecklistStatus)) {
          status = rawStatus as MdxUiChecklistStatus
        } else if (child.attrs.checked !== undefined) {
          status = asBoolean(child.attrs.checked) ? 'pass' : 'pending'
        }
        const note =
          asString(child.attrs.note) ??
          (labelAttr ? plainTextOf(child.children) || undefined : undefined)
        items.push({
          label,
          status,
          note,
          ...(itemChildren.length > 0 && (labelAttr || itemChildren.some((c) => c.kind !== 'text'))
            ? { children: itemChildren }
            : {}),
        })
      }
      if (items.length === 0) return null
      return { kind: 'checklist', title: asString(el.attrs.title), items }
    }
    case 'Http':
    case 'Endpoint': {
      const rawMethod = (asString(el.attrs.method) ?? 'GET').toUpperCase()
      const method: MdxUiHttpMethod = HTTP_METHODS.has(rawMethod as MdxUiHttpMethod)
        ? (rawMethod as MdxUiHttpMethod)
        : 'GET'
      const path = asString(el.attrs.path ?? el.attrs.url)
      if (!path) return null
      const status = asNumber(el.attrs.status)
      let request = asString(el.attrs.request)
      let response = asString(el.attrs.response)
      const fallbackTexts: string[] = []
      for (const child of el.children) {
        if (child.kind === 'text') {
          if (child.text) fallbackTexts.push(child.text)
          continue
        }
        if (child.tag === 'Request') {
          request = child.children
            .filter((c): c is { kind: 'text'; text: string } => c.kind === 'text')
            .map((c) => c.text)
            .join('\n')
        } else if (child.tag === 'Response') {
          response = child.children
            .filter((c): c is { kind: 'text'; text: string } => c.kind === 'text')
            .map((c) => c.text)
            .join('\n')
        } else {
          return null
        }
      }
      if (!response && fallbackTexts.length > 0) response = fallbackTexts.join('\n')
      return {
        kind: 'http',
        method,
        path,
        status: status !== undefined ? Math.trunc(status) : undefined,
        duration: asString(el.attrs.duration),
        title: asString(el.attrs.title),
        request: request || undefined,
        response: response || undefined,
      }
    }
    case 'Log': {
      const entries: MdxUiLogEntry[] = []
      for (const child of el.children) {
        if (child.kind === 'text') {
          entries.push(...parseRawLogLines(child.text))
          continue
        }
        if (child.tag !== 'LogLine') return null
        const rawLevel = asString(child.attrs.level)?.toLowerCase()
        const level: MdxUiLogLevel =
          rawLevel && LOG_LEVELS.has(rawLevel as MdxUiLogLevel)
            ? (rawLevel as MdxUiLogLevel)
            : 'info'
        const message = asString(child.attrs.message) ?? plainTextOf(child.children)
        if (!message) return null
        entries.push({
          level,
          time: asString(child.attrs.time ?? child.attrs.timestamp),
          source: asString(child.attrs.source ?? child.attrs.tag),
          message,
        })
      }
      if (entries.length === 0) return null
      return { kind: 'log', title: asString(el.attrs.title), entries }
    }
    case 'Sparkline': {
      const values = asNumberList(el.attrs.values ?? el.attrs.data)
      if (values.length < 2) return null
      return {
        kind: 'sparkline',
        label: asString(el.attrs.label ?? el.attrs.title),
        value: asString(el.attrs.value),
        delta: asString(el.attrs.delta),
        unit: asString(el.attrs.unit),
        tone: asTone(el.attrs.tone, 'info'),
        values,
      }
    }
    case 'DonutChart': {
      const slices: MdxUiDonutSlice[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Slice' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        const value = asNumber(child.attrs.value)
        if (!label || value === undefined || value < 0) return null
        slices.push({ label, value, tone: asTone(child.attrs.tone, 'info') })
      }
      if (slices.length === 0) return null
      return {
        kind: 'donut-chart',
        title: asString(el.attrs.title),
        centerLabel: asString(el.attrs.centerLabel),
        centerValue: asString(el.attrs.centerValue),
        unit: asString(el.attrs.unit),
        slices,
      }
    }
    case 'Command': {
      const variants: MdxUiCommandVariant[] = []
      const direct = asString(el.attrs.command ?? el.attrs.cmd)
      if (direct) variants.push({ label: asString(el.attrs.label), command: direct })
      for (const child of el.children) {
        if (child.kind === 'text') {
          if (child.text && variants.length === 0) variants.push({ command: child.text })
          continue
        }
        if (child.tag === 'Tab') {
          const label = asString(child.attrs.label ?? child.attrs.title)
          const command =
            asString(child.attrs.command ?? child.attrs.cmd) ?? plainTextOf(child.children)
          if (!label || !command) return null
          variants.push({ label, command })
        } else {
          return null
        }
      }
      if (variants.length === 0) return null
      return {
        kind: 'command',
        title: asString(el.attrs.title),
        cwd: asString(el.attrs.cwd),
        shell: asString(el.attrs.shell),
        variants,
      }
    }
    case 'FileRef': {
      const path = asString(el.attrs.path ?? el.attrs.file)
      if (!path || /[\r\n\0]/.test(path)) return null
      const line = asNumber(el.attrs.line)
      const endLine = asNumber(el.attrs.endLine)
      return {
        kind: 'file-ref',
        path,
        line: line !== undefined && line >= 1 ? Math.trunc(line) : undefined,
        endLine: endLine !== undefined && endLine >= 1 ? Math.trunc(endLine) : undefined,
        label: asString(el.attrs.label),
      }
    }
    case 'Kbd': {
      const fromArray = Array.isArray(el.attrs.keys)
        ? el.attrs.keys.map((item) => String(item).trim()).filter(Boolean)
        : undefined
      const rawText =
        asString(el.attrs.keys ?? el.attrs.shortcut ?? el.attrs.key) ??
        (plainTextOf(el.children) || undefined)
      const keys =
        fromArray && fromArray.length > 0
          ? fromArray
          : rawText
            ? rawText
                .split(/\s*\+\s*/)
                .map((part) => part.trim())
                .filter(Boolean)
            : []
      if (keys.length === 0) return null
      return { kind: 'kbd', keys, label: asString(el.attrs.label) }
    }
    case 'StatusDot': {
      const rawStatus = asString(el.attrs.status ?? el.attrs.state)?.toLowerCase()
      const status: MdxUiStatusDotKind =
        rawStatus && STATUS_DOT_KINDS.has(rawStatus as MdxUiStatusDotKind)
          ? (rawStatus as MdxUiStatusDotKind)
          : 'online'
      const label = asString(el.attrs.label) ?? (plainTextOf(el.children) || undefined)
      return {
        kind: 'status-dot',
        status,
        label,
        pulse: asBoolean(el.attrs.pulse, status === 'online' || status === 'active'),
      }
    }
    case 'TagList': {
      const tags: MdxUiTagItem[] = []
      const directItems = asStringArray(el.attrs.items ?? el.attrs.tags)
      const defaultTone = asTone(el.attrs.tone)
      if (directItems) {
        for (const label of directItems) tags.push({ label, tone: defaultTone })
      }
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Tag' && child.tag !== 'Badge' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label) ?? (plainTextOf(child.children) || undefined)
        if (!label) return null
        tags.push({ label, tone: asTone(child.attrs.tone, defaultTone) })
      }
      if (tags.length === 0) return null
      return { kind: 'tag-list', title: asString(el.attrs.title), tags }
    }
    case 'Rating': {
      const value = asNumber(el.attrs.value)
      const max = Math.max(1, Math.min(10, Math.round(asNumber(el.attrs.max) ?? 5)))
      if (value === undefined) return null
      return {
        kind: 'rating',
        value: Math.max(0, Math.min(max, value)),
        max,
        label: asString(el.attrs.label),
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone, 'warning'),
      }
    }
    case 'Avatar': {
      const name =
        asString(el.attrs.name ?? el.attrs.label) ?? (plainTextOf(el.children) || undefined)
      if (!name) return null
      const src = el.attrs.src !== undefined ? safeHttpUrl(el.attrs.src) : undefined
      if (el.attrs.src !== undefined && !src) return null
      const rawStatus = asString(el.attrs.status)?.toLowerCase()
      const status: MdxUiStatusDotKind | undefined =
        rawStatus && STATUS_DOT_KINDS.has(rawStatus as MdxUiStatusDotKind)
          ? (rawStatus as MdxUiStatusDotKind)
          : undefined
      const fallbackInitials = name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')
      return {
        kind: 'avatar',
        name,
        role: asString(el.attrs.role ?? el.attrs.subtitle),
        initials: (asString(el.attrs.initials) ?? fallbackInitials).slice(0, 3) || '?',
        src,
        status,
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'LinkCard': {
      const href = safeHttpUrl(el.attrs.href ?? el.attrs.url)
      if (!href) return null
      const title = asString(el.attrs.title ?? el.attrs.label)
      if (!title) return null
      let domain = asString(el.attrs.domain)
      if (!domain) {
        try {
          domain = new URL(href).hostname.replace(/^www\./, '')
        } catch {
          domain = undefined
        }
      }
      const description =
        asString(el.attrs.description ?? el.attrs.subtitle) ??
        (plainTextOf(el.children) || undefined)
      return {
        kind: 'link-card',
        title,
        href,
        description,
        domain,
        badge: asString(el.attrs.badge),
        tone: asTone(el.attrs.tone),
      }
    }
    case 'Banner': {
      const title = asString(el.attrs.title)
      const children = convertChildren(el.children)
      if (!children) return null
      const href = el.attrs.href !== undefined ? safeHttpUrl(el.attrs.href) : undefined
      if (el.attrs.href !== undefined && !href) return null
      if (!title && children.length === 0) return null
      return {
        kind: 'banner',
        title: title ?? 'Notice',
        badge: asString(el.attrs.badge),
        tone: asTone(el.attrs.tone ?? el.attrs.variant, 'info'),
        href,
        children,
      }
    }
    case 'Accordion': {
      const items: MdxUiAccordionItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'AccordionItem' && child.tag !== 'Item' && child.tag !== 'Details')
          return null
        const title = asString(child.attrs.title ?? child.attrs.summary ?? child.attrs.label)
        if (!title) return null
        const itemChildren = convertChildren(child.children)
        if (!itemChildren) return null
        items.push({
          title,
          badge: asString(child.attrs.badge),
          open: asBoolean(child.attrs.open, false),
          children: itemChildren,
        })
      }
      if (items.length === 0) return null
      return { kind: 'accordion', title: asString(el.attrs.title), items }
    }
    case 'Quote': {
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      const href = el.attrs.href !== undefined ? safeHttpUrl(el.attrs.href) : undefined
      if (el.attrs.href !== undefined && !href) return null
      return {
        kind: 'quote',
        author: asString(el.attrs.author ?? el.attrs.cite),
        source: asString(el.attrs.source),
        href,
        tone: asTone(el.attrs.tone),
        children,
      }
    }
    case 'Divider': {
      return {
        kind: 'divider',
        label: asString(el.attrs.label) ?? (plainTextOf(el.children) || undefined),
        tone: asTone(el.attrs.tone),
      }
    }
    case 'ProsCons': {
      const pros = [...(asStringArray(el.attrs.pros) ?? [])]
      const cons = [...(asStringArray(el.attrs.cons) ?? [])]
      const proNodes: (readonly MdxUiNode[])[] = pros.map((text) => [{ kind: 'text', text }])
      const conNodes: (readonly MdxUiNode[])[] = cons.map((text) => [{ kind: 'text', text }])
      let hasRichPro = false
      let hasRichCon = false
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag === 'Pro') {
          const attrText = asString(child.attrs.label ?? child.attrs.text)
          const itemChildren = convertChildren(child.children)
          if (!itemChildren) return null
          const text = attrText ?? plainTextOf(child.children)
          if (!text && itemChildren.length === 0) return null
          pros.push(text)
          const nodes =
            itemChildren.length > 0 && !attrText ? itemChildren : [{ kind: 'text' as const, text }]
          if (itemChildren.some((c) => c.kind !== 'text')) hasRichPro = true
          proNodes.push(nodes)
        } else if (child.tag === 'Con') {
          const attrText = asString(child.attrs.label ?? child.attrs.text)
          const itemChildren = convertChildren(child.children)
          if (!itemChildren) return null
          const text = attrText ?? plainTextOf(child.children)
          if (!text && itemChildren.length === 0) return null
          cons.push(text)
          const nodes =
            itemChildren.length > 0 && !attrText ? itemChildren : [{ kind: 'text' as const, text }]
          if (itemChildren.some((c) => c.kind !== 'text')) hasRichCon = true
          conNodes.push(nodes)
        } else {
          return null
        }
      }
      if (pros.length === 0 && cons.length === 0) return null
      return {
        kind: 'pros-cons',
        title: asString(el.attrs.title),
        pros,
        cons,
        ...(hasRichPro ? { proNodes } : {}),
        ...(hasRichCon ? { conNodes } : {}),
      }
    }
    case 'DefinitionList': {
      const items: MdxUiDefinitionItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Def' && child.tag !== 'Item') return null
        const term = asString(child.attrs.term ?? child.attrs.label ?? child.attrs.title)
        if (!term) return null
        const defChildren = convertChildren(child.children)
        if (!defChildren) return null
        const directValue = asString(child.attrs.description ?? child.attrs.value)
        const resolvedChildren =
          defChildren.length > 0
            ? defChildren
            : directValue
              ? [{ kind: 'text' as const, text: directValue }]
              : []
        if (resolvedChildren.length === 0) return null
        items.push({ term, badge: asString(child.attrs.badge), children: resolvedChildren })
      }
      if (items.length === 0) return null
      return { kind: 'definition-list', title: asString(el.attrs.title), items }
    }
    case 'TestResults': {
      const cases: MdxUiTestCase[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TestCase' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.label ?? child.attrs.title)
        if (!name) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiTestStatus =
          rawStatus && TEST_STATUSES.has(rawStatus as MdxUiTestStatus)
            ? (rawStatus as MdxUiTestStatus)
            : 'pass'
        cases.push({
          name,
          status,
          duration: asString(child.attrs.duration),
          error: asString(child.attrs.error) ?? (plainTextOf(child.children) || undefined),
        })
      }
      const passedAttr = asNumber(el.attrs.passed)
      const failedAttr = asNumber(el.attrs.failed)
      const skippedAttr = asNumber(el.attrs.skipped)
      const passed =
        passedAttr !== undefined
          ? Math.max(0, Math.trunc(passedAttr))
          : cases.filter((c) => c.status === 'pass').length
      const failed =
        failedAttr !== undefined
          ? Math.max(0, Math.trunc(failedAttr))
          : cases.filter((c) => c.status === 'fail').length
      const skipped =
        skippedAttr !== undefined
          ? Math.max(0, Math.trunc(skippedAttr))
          : cases.filter((c) => c.status === 'skip').length
      if (passed + failed + skipped === 0 && cases.length === 0) return null
      return {
        kind: 'test-results',
        title: asString(el.attrs.title),
        passed,
        failed,
        skipped,
        duration: asString(el.attrs.duration),
        cases,
      }
    }
    case 'EnvVars': {
      const items: MdxUiEnvVarItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Env' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.key)
        if (!name) return null
        const description =
          asString(child.attrs.description) ?? (plainTextOf(child.children) || undefined)
        items.push({
          name,
          value: asString(child.attrs.value ?? child.attrs.default),
          required: asBoolean(child.attrs.required, false),
          secret: asBoolean(child.attrs.secret, false),
          description,
        })
      }
      if (items.length === 0) return null
      return { kind: 'env-vars', title: asString(el.attrs.title), items }
    }
    case 'Schema': {
      const fields: MdxUiSchemaField[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Field' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.key)
        const type = asString(child.attrs.type)
        if (!name || !type) return null
        const description =
          asString(child.attrs.description) ?? (plainTextOf(child.children) || undefined)
        fields.push({
          name,
          type,
          required: asBoolean(child.attrs.required, false),
          defaultValue: asString(child.attrs.default ?? child.attrs.defaultValue),
          description,
        })
      }
      if (fields.length === 0) return null
      return {
        kind: 'schema',
        title: asString(el.attrs.title ?? el.attrs.name),
        kindLabel: asString(el.attrs.kind),
        fields,
      }
    }
    case 'Changelog': {
      const changes: MdxUiChangeEntry[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Change' && child.tag !== 'Item') return null
        const rawType = asString(child.attrs.type ?? child.attrs.kind)?.toLowerCase()
        const type: MdxUiChangeType =
          rawType && CHANGE_TYPES.has(rawType as MdxUiChangeType)
            ? (rawType as MdxUiChangeType)
            : 'changed'
        const textAttr = asString(child.attrs.text ?? child.attrs.title ?? child.attrs.label)
        const itemChildren = convertChildren(child.children)
        if (!itemChildren) return null
        const text = textAttr ?? plainTextOf(child.children)
        if (!text && itemChildren.length === 0) return null
        changes.push({
          type,
          scope: asString(child.attrs.scope),
          text,
          ...(itemChildren.length > 0 && !textAttr ? { children: itemChildren } : {}),
        })
      }
      if (changes.length === 0) return null
      return {
        kind: 'changelog',
        title: asString(el.attrs.title ?? el.attrs.version),
        date: asString(el.attrs.date),
        changes,
      }
    }
    case 'GitCommit': {
      const hash = asString(el.attrs.hash ?? el.attrs.sha)
      const message =
        asString(el.attrs.message ?? el.attrs.title) ?? (plainTextOf(el.children) || undefined)
      if (!hash || !message) return null
      const files = asNumber(el.attrs.files)
      const additions = asNumber(el.attrs.additions ?? el.attrs.added)
      const deletions = asNumber(el.attrs.deletions ?? el.attrs.removed)
      return {
        kind: 'git-commit',
        hash: hash.slice(0, 40),
        message,
        author: asString(el.attrs.author),
        date: asString(el.attrs.date),
        branch: asString(el.attrs.branch),
        files: files !== undefined ? Math.max(0, Math.trunc(files)) : undefined,
        additions: additions !== undefined ? Math.max(0, Math.trunc(additions)) : undefined,
        deletions: deletions !== undefined ? Math.max(0, Math.trunc(deletions)) : undefined,
      }
    }
    case 'Gauge': {
      const label = asString(el.attrs.label ?? el.attrs.title)
      const value = asNumber(el.attrs.value)
      const min = asNumber(el.attrs.min) ?? 0
      const max = asNumber(el.attrs.max) ?? 100
      if (!label || value === undefined || max <= min) return null
      return {
        kind: 'gauge',
        label,
        value: Math.max(min, Math.min(max, value)),
        min,
        max,
        unit: asString(el.attrs.unit),
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'Heatmap': {
      const columns = asStringArray(el.attrs.columns ?? el.attrs.cols) ?? []
      const rows: MdxUiHeatRow[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'HeatRow' && child.tag !== 'Row' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.title) ?? ''
        const values = asNumberList(child.attrs.values)
        if (values.length === 0) return null
        rows.push({ label, values })
      }
      if (rows.length === 0) return null
      return {
        kind: 'heatmap',
        title: asString(el.attrs.title),
        columns,
        rows,
        tone: asTone(el.attrs.tone, 'success'),
      }
    }
    case 'Roadmap': {
      const milestones: MdxUiMilestone[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Milestone' && child.tag !== 'Item') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiMilestoneStatus =
          rawStatus && MILESTONE_STATUSES.has(rawStatus as MdxUiMilestoneStatus)
            ? (rawStatus as MdxUiMilestoneStatus)
            : 'planned'
        const progress = asNumber(child.attrs.progress)
        const msChildren = convertChildren(child.children)
        if (!msChildren) return null
        milestones.push({
          title,
          date: asString(child.attrs.date),
          status,
          progress:
            progress !== undefined ? Math.max(0, Math.min(100, Math.round(progress))) : undefined,
          children: msChildren,
        })
      }
      if (milestones.length === 0) return null
      return { kind: 'roadmap', title: asString(el.attrs.title), milestones }
    }
    case 'Pill': {
      const label = asString(el.attrs.label) ?? plainTextOf(el.children)
      if (!label) return null
      return {
        kind: 'pill',
        label,
        value: asString(el.attrs.value),
        tone: asTone(el.attrs.tone, 'neutral'),
      }
    }
    case 'CopyText': {
      const value = asString(el.attrs.value ?? el.attrs.text) ?? plainTextOf(el.children)
      if (!value) return null
      return {
        kind: 'copy-text',
        value,
        label: asString(el.attrs.label),
        masked: asBoolean(el.attrs.masked ?? el.attrs.secret, false),
        monospace: asBoolean(el.attrs.monospace ?? el.attrs.mono, true),
      }
    }
    case 'Timestamp': {
      const value =
        asString(el.attrs.value ?? el.attrs.time ?? el.attrs.date) ?? plainTextOf(el.children)
      if (!value) return null
      return {
        kind: 'timestamp',
        value,
        label: asString(el.attrs.label),
        relative: asString(el.attrs.relative),
        timezone: asString(el.attrs.timezone ?? el.attrs.tz),
        tone: asTone(el.attrs.tone, 'neutral'),
      }
    }
    case 'Breadcrumb': {
      const items: MdxUiCrumb[] = []
      const attrItems = asStringArray(el.attrs.items)
      if (attrItems) {
        for (const label of attrItems) items.push({ label })
      }
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Crumb' && child.tag !== 'Item') return null
        const label =
          asString(child.attrs.label ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!label) return null
        const rawHref = asString(child.attrs.href)
        const href = rawHref !== undefined ? safeHttpUrl(rawHref) : undefined
        if (rawHref !== undefined && !href) return null
        items.push({ label, href })
      }
      if (items.length === 0) return null
      return { kind: 'breadcrumb', items }
    }
    case 'ColorSwatch': {
      const hex = (asString(el.attrs.hex ?? el.attrs.color ?? el.attrs.value) ?? '').trim()
      if (!hex || !SAFE_HEX_COLOR_RE.test(hex)) return null
      return {
        kind: 'color-swatch',
        hex,
        name: asString(el.attrs.name ?? el.attrs.label),
        token: asString(el.attrs.token),
        usage: asString(el.attrs.usage),
        contrast: asString(el.attrs.contrast),
      }
    }
    case 'Pipeline': {
      const stages: MdxUiPipelineStage[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Stage' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.label ?? child.attrs.title)
        if (!name) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiPipelineStageStatus =
          rawStatus && PIPELINE_STAGE_STATUSES.has(rawStatus as MdxUiPipelineStageStatus)
            ? (rawStatus as MdxUiPipelineStageStatus)
            : 'pending'
        stages.push({
          name,
          status,
          duration: asString(child.attrs.duration),
          detail: asString(child.attrs.detail) ?? (plainTextOf(child.children) || undefined),
        })
      }
      if (stages.length === 0) return null
      const rawOverall = asString(el.attrs.status)?.toLowerCase()
      const status =
        rawOverall && PIPELINE_STAGE_STATUSES.has(rawOverall as MdxUiPipelineStageStatus)
          ? (rawOverall as MdxUiPipelineStageStatus)
          : undefined
      return {
        kind: 'pipeline',
        title: asString(el.attrs.title),
        status,
        duration: asString(el.attrs.duration),
        stages,
      }
    }
    case 'ServiceStatus': {
      const services: MdxUiServiceItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Service' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.label ?? child.attrs.title)
        if (!name) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiServiceHealth =
          rawStatus && SERVICE_HEALTHS.has(rawStatus as MdxUiServiceHealth)
            ? (rawStatus as MdxUiServiceHealth)
            : 'operational'
        services.push({
          name,
          status,
          latency: asString(child.attrs.latency),
          uptime: asString(child.attrs.uptime),
          region: asString(child.attrs.region),
        })
      }
      if (services.length === 0) return null
      return { kind: 'service-status', title: asString(el.attrs.title), services }
    }
    case 'AlertRule': {
      const name = asString(el.attrs.name ?? el.attrs.title)
      const condition = asString(el.attrs.condition ?? el.attrs.expr) ?? plainTextOf(el.children)
      if (!name || !condition) return null
      const rawSev = asString(el.attrs.severity)?.toLowerCase()
      const severity: MdxUiFindingSeverity =
        rawSev && FINDING_SEVERITIES.has(rawSev as MdxUiFindingSeverity)
          ? (rawSev as MdxUiFindingSeverity)
          : 'medium'
      const rawStatus = asString(el.attrs.status)?.toLowerCase()
      const status: MdxUiAlertRuleStatus =
        rawStatus && ALERT_RULE_STATUSES.has(rawStatus as MdxUiAlertRuleStatus)
          ? (rawStatus as MdxUiAlertRuleStatus)
          : 'active'
      const rawHref = asString(el.attrs.runbookHref ?? el.attrs.href)
      const runbookHref = rawHref !== undefined ? safeHttpUrl(rawHref) : undefined
      if (rawHref !== undefined && !runbookHref) return null
      return {
        kind: 'alert-rule',
        name,
        severity,
        condition,
        threshold: asString(el.attrs.threshold),
        window: asString(el.attrs.window),
        status,
        runbookHref,
      }
    }
    case 'DependencyList': {
      const items: MdxUiDependencyItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Dep' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.package)
        const version = asString(child.attrs.version)
        if (!name || !version) return null
        const rawKind = asString(child.attrs.kind)?.toLowerCase()
        const kind: MdxUiDepKind =
          rawKind && DEP_KINDS.has(rawKind as MdxUiDepKind) ? (rawKind as MdxUiDepKind) : 'prod'
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiDepStatus =
          rawStatus && DEP_STATUSES.has(rawStatus as MdxUiDepStatus)
            ? (rawStatus as MdxUiDepStatus)
            : 'ok'
        items.push({
          name,
          version,
          latest: asString(child.attrs.latest),
          license: asString(child.attrs.license),
          kind,
          status,
        })
      }
      if (items.length === 0) return null
      return { kind: 'dependency-list', title: asString(el.attrs.title), items }
    }
    case 'PermissionMatrix': {
      const columns = asStringArray(el.attrs.columns ?? el.attrs.cols) ?? []
      const rows: MdxUiPermissionRow[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'PermRow' && child.tag !== 'Row' && child.tag !== 'Item') return null
        const role = asString(child.attrs.role ?? child.attrs.label ?? child.attrs.name)
        const permissions = asStringArray(child.attrs.permissions ?? child.attrs.values) ?? []
        if (!role || permissions.length === 0) return null
        rows.push({ role, permissions })
      }
      if (columns.length === 0 || rows.length === 0) return null
      return { kind: 'permission-matrix', title: asString(el.attrs.title), columns, rows }
    }
    case 'Benchmark': {
      const rows: MdxUiBenchmarkRow[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'BenchRow' && child.tag !== 'Row' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.label)
        const value = asNumber(child.attrs.value)
        if (!name || value === undefined) return null
        rows.push({
          name,
          value,
          baseline: asNumber(child.attrs.baseline),
          unit: asString(child.attrs.unit),
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (rows.length === 0) return null
      return {
        kind: 'benchmark',
        title: asString(el.attrs.title),
        unit: asString(el.attrs.unit),
        lowerIsBetter: asBoolean(el.attrs.lowerIsBetter, true),
        rows,
      }
    }
    case 'Trace': {
      const spans: MdxUiTraceSpan[] = []
      let maxEnd = 0
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Span' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.label)
        const startMs = asNumber(child.attrs.start ?? child.attrs.startMs) ?? 0
        const durationMs = asNumber(child.attrs.duration ?? child.attrs.durationMs)
        if (!name || durationMs === undefined || durationMs < 0 || startMs < 0) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiTraceSpanStatus =
          rawStatus && TRACE_SPAN_STATUSES.has(rawStatus as MdxUiTraceSpanStatus)
            ? (rawStatus as MdxUiTraceSpanStatus)
            : 'ok'
        const depth = Math.max(0, Math.min(8, Math.round(asNumber(child.attrs.depth) ?? 0)))
        maxEnd = Math.max(maxEnd, startMs + durationMs)
        spans.push({
          name,
          startMs,
          durationMs,
          service: asString(child.attrs.service),
          status,
          depth,
        })
      }
      if (spans.length === 0) return null
      const totalMs = Math.max(asNumber(el.attrs.totalMs ?? el.attrs.total) ?? maxEnd, maxEnd, 1)
      return { kind: 'trace', title: asString(el.attrs.title), totalMs, spans }
    }
    case 'SqlQuery': {
      const query = asString(el.attrs.query) ?? dedent(plainTextOf(el.children))
      if (!query) return null
      return {
        kind: 'sql-query',
        title: asString(el.attrs.title),
        dialect: asString(el.attrs.dialect ?? el.attrs.engine),
        duration: asString(el.attrs.duration),
        rows: asNumber(el.attrs.rows),
        query,
        plan: asString(el.attrs.plan),
      }
    }
    case 'Vulnerability': {
      const id = asString(el.attrs.id ?? el.attrs.cve)
      const title = asString(el.attrs.title)
      if (!id || !title) return null
      const rawSev = asString(el.attrs.severity)?.toLowerCase()
      const severity: MdxUiFindingSeverity =
        rawSev && FINDING_SEVERITIES.has(rawSev as MdxUiFindingSeverity)
          ? (rawSev as MdxUiFindingSeverity)
          : 'high'
      const rawHref = asString(el.attrs.href)
      const href = rawHref !== undefined ? safeHttpUrl(rawHref) : undefined
      if (rawHref !== undefined && !href) return null
      const children = convertChildren(el.children)
      if (!children) return null
      const cvss = asNumber(el.attrs.cvss)
      return {
        kind: 'vulnerability',
        id,
        title,
        severity,
        cvss: cvss !== undefined ? Math.max(0, Math.min(10, cvss)) : undefined,
        pkg: asString(el.attrs.package ?? el.attrs.pkg),
        fixedIn: asString(el.attrs.fixedIn),
        href,
        children,
      }
    }
    case 'Migration': {
      const steps: MdxUiMigrationStep[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'MigStep' && child.tag !== 'Step' && child.tag !== 'Item') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiMigrationStatus =
          rawStatus && MIGRATION_STATUSES.has(rawStatus as MdxUiMigrationStatus)
            ? (rawStatus as MdxUiMigrationStatus)
            : 'pending'
        const stepChildren = convertChildren(child.children)
        if (!stepChildren) return null
        steps.push({
          order: asString(child.attrs.order ?? child.attrs.id),
          title,
          reversible: asBoolean(child.attrs.reversible, true),
          status,
          children: stepChildren,
        })
      }
      if (steps.length === 0) return null
      return { kind: 'migration', title: asString(el.attrs.title), steps }
    }
    case 'StatRow': {
      const items: MdxUiStatRowItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'StatItem' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label)
        const value = asString(child.attrs.value) ?? plainTextOf(child.children)
        if (!label || !value) return null
        items.push({
          label,
          value,
          delta: asString(child.attrs.delta),
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (items.length === 0) return null
      return { kind: 'stat-row', title: asString(el.attrs.title), items }
    }
    case 'StackedBar': {
      const segments: MdxUiStackedSegment[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Segment' && child.tag !== 'Slice' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label)
        const value = asNumber(child.attrs.value)
        if (!label || value === undefined || value < 0) return null
        segments.push({ label, value, tone: asTone(child.attrs.tone, 'info') })
      }
      if (segments.length === 0) return null
      return {
        kind: 'stacked-bar',
        title: asString(el.attrs.title),
        unit: asString(el.attrs.unit),
        segments,
      }
    }
    case 'Funnel': {
      const steps: MdxUiFunnelStep[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'FunnelStep' && child.tag !== 'Step' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        const value = asNumber(child.attrs.value)
        if (!label || value === undefined || value < 0) return null
        steps.push({
          label,
          value,
          note: asString(child.attrs.note) ?? (plainTextOf(child.children) || undefined),
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (steps.length === 0) return null
      return {
        kind: 'funnel',
        title: asString(el.attrs.title),
        unit: asString(el.attrs.unit),
        steps,
      }
    }
    case 'Scorecard': {
      const rows: MdxUiScoreRow[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'ScoreRow' && child.tag !== 'Row' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.name)
        const score = asNumber(child.attrs.score ?? child.attrs.value)
        const max = asNumber(child.attrs.max) ?? 100
        if (!label || score === undefined || max <= 0) return null
        rows.push({
          label,
          score: Math.max(0, Math.min(max, score)),
          max,
          weight: asString(child.attrs.weight),
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (rows.length === 0) return null
      return {
        kind: 'scorecard',
        title: asString(el.attrs.title),
        grade: asString(el.attrs.grade),
        rows,
      }
    }
    case 'Matrix': {
      const rows = asStringArray(el.attrs.rows) ?? []
      const cols = asStringArray(el.attrs.cols ?? el.attrs.columns) ?? []
      const cells: MdxUiMatrixCell[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'MatrixCell' && child.tag !== 'Item') return null
        const row = asNumber(child.attrs.row)
        const col = asNumber(child.attrs.col)
        const label = asString(child.attrs.label) ?? plainTextOf(child.children)
        if (row === undefined || col === undefined || !label) return null
        cells.push({
          row: Math.round(row),
          col: Math.round(col),
          label,
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (rows.length === 0 || cols.length === 0 || cells.length === 0) return null
      return { kind: 'matrix', title: asString(el.attrs.title), rows, cols, cells }
    }
    case 'Kanban': {
      const columns: MdxUiKanbanColumn[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'KanbanColumn') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const cards: MdxUiKanbanCard[] = []
        for (const cardEl of child.children) {
          if (cardEl.kind === 'text') continue
          if (cardEl.tag !== 'KanbanCard' && cardEl.tag !== 'Item') return null
          const titleAttr = asString(cardEl.attrs.title ?? cardEl.attrs.label)
          const cardChildren = convertChildren(cardEl.children)
          if (!cardChildren) return null
          const cardTitle = titleAttr ?? plainTextOf(cardEl.children)
          if (!cardTitle && cardChildren.length === 0) return null
          cards.push({
            title: cardTitle,
            tag: asString(cardEl.attrs.tag ?? cardEl.attrs.badge),
            assignee: asString(cardEl.attrs.assignee),
            priority: asString(cardEl.attrs.priority),
            tone: asTone(cardEl.attrs.tone, 'neutral'),
            ...(cardChildren.length > 0 && titleAttr ? { children: cardChildren } : {}),
          })
        }
        columns.push({ title, tone: asTone(child.attrs.tone, 'neutral'), cards })
      }
      if (columns.length === 0) return null
      return { kind: 'kanban', title: asString(el.attrs.title), columns }
    }
    case 'DecisionRecord': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const rawStatus = asString(el.attrs.status)?.toLowerCase()
      const status: MdxUiDecisionStatus =
        rawStatus && DECISION_STATUSES.has(rawStatus as MdxUiDecisionStatus)
          ? (rawStatus as MdxUiDecisionStatus)
          : 'proposed'
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'decision-record',
        id: asString(el.attrs.id),
        title,
        status,
        date: asString(el.attrs.date),
        owner: asString(el.attrs.owner ?? el.attrs.author),
        context: asString(el.attrs.context),
        decision: asString(el.attrs.decision),
        consequences: asString(el.attrs.consequences),
        children,
      }
    }
    case 'ReleaseNotes': {
      const version = asString(el.attrs.version ?? el.attrs.title)
      if (!version) return null
      const items: MdxUiReleaseItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'ReleaseItem' && child.tag !== 'Item') return null
        const titleAttr = asString(child.attrs.title)
        const itemChildren = convertChildren(child.children)
        if (!itemChildren) return null
        const title = titleAttr ?? plainTextOf(child.children)
        if (!title) return null
        const rawKind = asString(child.attrs.kind ?? child.attrs.type)?.toLowerCase()
        const kind: MdxUiReleaseItemKind =
          rawKind && RELEASE_ITEM_KINDS.has(rawKind as MdxUiReleaseItemKind)
            ? (rawKind as MdxUiReleaseItemKind)
            : 'feature'
        const detailText = titleAttr ? plainTextOf(child.children) : ''
        items.push({
          kind,
          title,
          pr: asString(child.attrs.pr),
          detail: detailText || undefined,
          ...(itemChildren.length > 0 && titleAttr ? { children: itemChildren } : {}),
        })
      }
      if (items.length === 0) return null
      return {
        kind: 'release-notes',
        version,
        date: asString(el.attrs.date),
        channel: asString(el.attrs.channel),
        items,
      }
    }
    case 'IssueCard': {
      const key = asString(el.attrs.key ?? el.attrs.id)
      const title = asString(el.attrs.title)
      if (!key || !title) return null
      const rawState = asString(el.attrs.state ?? el.attrs.status)?.toLowerCase()
      const state: MdxUiIssueState =
        rawState && ISSUE_STATES.has(rawState as MdxUiIssueState)
          ? (rawState as MdxUiIssueState)
          : 'open'
      const rawHref = asString(el.attrs.href)
      const href = rawHref !== undefined ? safeHttpUrl(rawHref) : undefined
      if (rawHref !== undefined && !href) return null
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'issue-card',
        key,
        title,
        state,
        priority: asString(el.attrs.priority),
        assignee: asString(el.attrs.assignee),
        labels: asStringArray(el.attrs.labels) ?? [],
        href,
        children,
      }
    }
    case 'PullRequest': {
      const number = asString(el.attrs.number ?? el.attrs.id)
      const title = asString(el.attrs.title)
      if (!number || !title) return null
      const rawState = asString(el.attrs.state ?? el.attrs.status)?.toLowerCase()
      const state: MdxUiPrState =
        rawState && PR_STATES.has(rawState as MdxUiPrState) ? (rawState as MdxUiPrState) : 'open'
      const rawHref = asString(el.attrs.href)
      const href = rawHref !== undefined ? safeHttpUrl(rawHref) : undefined
      if (rawHref !== undefined && !href) return null
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'pull-request',
        number,
        title,
        state,
        author: asString(el.attrs.author),
        sourceBranch: asString(el.attrs.sourceBranch ?? el.attrs.head),
        targetBranch: asString(el.attrs.targetBranch ?? el.attrs.base),
        additions: asNumber(el.attrs.additions),
        deletions: asNumber(el.attrs.deletions),
        checks: asString(el.attrs.checks),
        href,
        children,
      }
    }
    case 'EmptyState': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const rawHref = asString(el.attrs.href)
      const href = rawHref !== undefined ? safeHttpUrl(rawHref) : undefined
      if (rawHref !== undefined && !href) return null
      const children = convertChildren(el.children)
      if (!children) return null
      const descriptionAttr = asString(el.attrs.description)
      return {
        kind: 'empty-state',
        title,
        description: descriptionAttr ?? (plainTextOf(el.children) || undefined),
        badge: asString(el.attrs.badge),
        tone: asTone(el.attrs.tone, 'neutral'),
        actionLabel: asString(el.attrs.actionLabel),
        href,
        ...(children.length > 0 && (descriptionAttr || children.some((c) => c.kind !== 'text'))
          ? { children }
          : {}),
      }
    }
    case 'FeatureGrid': {
      const rawCols = asNumber(el.attrs.cols)
      const cols: 2 | 3 = rawCols === 3 ? 3 : 2
      const items: MdxUiFeatureItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Feature' && child.tag !== 'Item') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const featChildren = convertChildren(child.children)
        if (!featChildren) return null
        items.push({
          title,
          badge: asString(child.attrs.badge),
          tone: asTone(child.attrs.tone, 'neutral'),
          children: featChildren,
        })
      }
      if (items.length === 0) return null
      return { kind: 'feature-grid', title: asString(el.attrs.title), cols, items }
    }
    case 'PricingTable': {
      const plans: MdxUiPricingPlan[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Plan' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.title)
        const price = asString(child.attrs.price)
        if (!name || !price) return null
        plans.push({
          name,
          price,
          period: asString(child.attrs.period),
          badge: asString(child.attrs.badge),
          highlighted: asBoolean(child.attrs.highlighted ?? child.attrs.featured, false),
          features: asStringArray(child.attrs.features) ?? [],
        })
      }
      if (plans.length === 0) return null
      return { kind: 'pricing-table', title: asString(el.attrs.title), plans }
    }
    case 'ApiParamList': {
      const params: MdxUiApiParam[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Param' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name)
        const type = asString(child.attrs.type)
        if (!name || !type) return null
        const rawLoc = asString(child.attrs.in ?? child.attrs.location)?.toLowerCase()
        const location =
          rawLoc && API_PARAM_LOCATIONS.has(rawLoc as MdxUiApiParamLocation)
            ? (rawLoc as MdxUiApiParamLocation)
            : undefined
        params.push({
          name,
          type,
          location,
          required: asBoolean(child.attrs.required, false),
          defaultValue: asString(child.attrs.defaultValue ?? child.attrs.default),
          description:
            asString(child.attrs.description) ?? (plainTextOf(child.children) || undefined),
        })
      }
      if (params.length === 0) return null
      return { kind: 'api-param-list', title: asString(el.attrs.title), params }
    }
    case 'KeyboardShortcuts': {
      const shortcuts: MdxUiShortcutItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Shortcut' && child.tag !== 'Item') return null
        const keys = asStringArray(child.attrs.keys) ?? []
        const action =
          asString(child.attrs.action ?? child.attrs.label) ?? plainTextOf(child.children)
        if (keys.length === 0 || !action) return null
        shortcuts.push({
          keys,
          action,
          scope: asString(child.attrs.scope),
        })
      }
      if (shortcuts.length === 0) return null
      return { kind: 'keyboard-shortcuts', title: asString(el.attrs.title), shortcuts }
    }
    case 'Slot': {
      const name = asString(el.attrs.name ?? el.attrs.signal)?.trim()
      if (!name || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(name)) return null
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'slot',
        name,
        pointer: asString(el.attrs.pointer),
        fallback: asString(el.attrs.fallback),
        children,
      }
    }
    case 'SignalAction': {
      const signal = asString(el.attrs.signal ?? el.attrs.target)?.trim()
      const event = asString(el.attrs.event ?? el.attrs.action)?.trim()
      const label = asString(el.attrs.label) ?? plainTextOf(el.children)
      if (
        !signal ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(signal) ||
        !event ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(event) ||
        !label
      ) {
        return null
      }
      let payload: unknown = el.attrs.payload
      if (typeof payload === 'string') {
        const trimmedPayload = payload.trim()
        if (
          (trimmedPayload.startsWith('{') && trimmedPayload.endsWith('}')) ||
          (trimmedPayload.startsWith('[') && trimmedPayload.endsWith(']'))
        ) {
          try {
            payload = JSON.parse(trimmedPayload)
          } catch {
            // Keep literal string payload when it is not valid JSON.
          }
        }
      }
      return {
        kind: 'signal-action',
        signal,
        event,
        label,
        tone: asTone(el.attrs.tone),
        ...(payload !== undefined ? { payload } : {}),
        confirm: asBoolean(el.attrs.confirm, false),
      }
    }
    case 'IdeaCard': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const rawStage = asString(el.attrs.stage ?? el.attrs.status)?.toLowerCase()
      const stage: MdxUiIdeaStage =
        rawStage && IDEA_STAGES.has(rawStage as MdxUiIdeaStage)
          ? (rawStage as MdxUiIdeaStage)
          : 'exploring'
      const rawImpact = asString(el.attrs.impact)?.toLowerCase()
      const impact =
        rawImpact && IMPACT_LEVELS.has(rawImpact as MdxUiImpactLevel)
          ? (rawImpact as MdxUiImpactLevel)
          : undefined
      const rawEffort = asString(el.attrs.effort)?.toLowerCase()
      const effort =
        rawEffort && EFFORT_SIZES.has(rawEffort as MdxUiEffortSize)
          ? (rawEffort as MdxUiEffortSize)
          : undefined
      const rawConfidence = asString(el.attrs.confidence)?.toLowerCase()
      const confidence =
        rawConfidence && IMPACT_LEVELS.has(rawConfidence as MdxUiImpactLevel)
          ? (rawConfidence as MdxUiImpactLevel)
          : undefined
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'idea-card',
        title,
        summary: asString(el.attrs.summary ?? el.attrs.thesis),
        stage,
        impact,
        effort,
        confidence,
        audience: asString(el.attrs.audience ?? el.attrs.for),
        nextStep: asString(el.attrs.nextStep ?? el.attrs.next),
        children,
      }
    }
    case 'Feasibility': {
      const items: MdxUiFeasibilityItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'FeasibilityItem' && child.tag !== 'Item') return null
        const dimension = asString(child.attrs.dimension ?? child.attrs.area ?? child.attrs.label)
        if (!dimension) return null
        const rawV = asString(child.attrs.verdict ?? child.attrs.status)?.toLowerCase()
        const verdict: MdxUiFeasibilityVerdict =
          rawV && FEASIBILITY_VERDICTS.has(rawV as MdxUiFeasibilityVerdict)
            ? (rawV as MdxUiFeasibilityVerdict)
            : 'feasible'
        const rawEff = asString(child.attrs.effort)?.toLowerCase()
        const effort =
          rawEff && EFFORT_SIZES.has(rawEff as MdxUiEffortSize)
            ? (rawEff as MdxUiEffortSize)
            : undefined
        items.push({
          dimension,
          verdict,
          effort,
          detail: asString(child.attrs.detail) ?? (plainTextOf(child.children) || undefined),
          mitigation: asString(child.attrs.mitigation ?? child.attrs.blocker),
        })
      }
      if (items.length === 0) return null
      const rawVerdict = asString(el.attrs.verdict ?? el.attrs.status)?.toLowerCase()
      const derivedVerdict: MdxUiFeasibilityVerdict = items.some((i) => i.verdict === 'blocked')
        ? 'blocked'
        : items.some((i) => i.verdict === 'risky')
          ? 'risky'
          : items.some((i) => i.verdict === 'conditional')
            ? 'conditional'
            : 'feasible'
      const verdict: MdxUiFeasibilityVerdict =
        rawVerdict && FEASIBILITY_VERDICTS.has(rawVerdict as MdxUiFeasibilityVerdict)
          ? (rawVerdict as MdxUiFeasibilityVerdict)
          : derivedVerdict
      const rawEffort = asString(el.attrs.effort)?.toLowerCase()
      const effort =
        rawEffort && EFFORT_SIZES.has(rawEffort as MdxUiEffortSize)
          ? (rawEffort as MdxUiEffortSize)
          : undefined
      return {
        kind: 'feasibility',
        title: asString(el.attrs.title),
        verdict,
        effort,
        summary: asString(el.attrs.summary),
        items,
      }
    }
    case 'ScopeFence': {
      const inScope: string[] = [...(asStringArray(el.attrs.inScope ?? el.attrs.in) ?? [])]
      const outOfScope: string[] = [...(asStringArray(el.attrs.outOfScope ?? el.attrs.out) ?? [])]
      const later: string[] = [...(asStringArray(el.attrs.later ?? el.attrs.stretch) ?? [])]
      for (const child of el.children) {
        if (child.kind === 'text') continue
        const text = asString(child.attrs.label ?? child.attrs.text) ?? plainTextOf(child.children)
        if (!text) return null
        if (child.tag === 'InScope') inScope.push(text)
        else if (child.tag === 'OutOfScope') outOfScope.push(text)
        else if (child.tag === 'Later') later.push(text)
        else return null
      }
      if (inScope.length === 0 && outOfScope.length === 0 && later.length === 0) return null
      return {
        kind: 'scope-fence',
        title: asString(el.attrs.title),
        inScope,
        outOfScope,
        later,
      }
    }
    case 'AssumptionList': {
      const items: MdxUiAssumptionItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Assumption' && child.tag !== 'Item') return null
        const statement =
          asString(child.attrs.statement ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!statement) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiAssumptionStatus =
          rawStatus && ASSUMPTION_STATUSES.has(rawStatus as MdxUiAssumptionStatus)
            ? (rawStatus as MdxUiAssumptionStatus)
            : 'unvalidated'
        const rawRisk = asString(child.attrs.risk ?? child.attrs.impact)?.toLowerCase()
        const risk: MdxUiImpactLevel =
          rawRisk && IMPACT_LEVELS.has(rawRisk as MdxUiImpactLevel)
            ? (rawRisk as MdxUiImpactLevel)
            : 'medium'
        items.push({
          statement,
          status,
          risk,
          test: asString(child.attrs.test ?? child.attrs.check ?? child.attrs.validation),
          owner: asString(child.attrs.owner),
        })
      }
      if (items.length === 0) return null
      return { kind: 'assumption-list', title: asString(el.attrs.title), items }
    }
    case 'Hypothesis': {
      const title = asString(el.attrs.title)
      const belief = asString(el.attrs.belief)
      const change = asString(el.attrs.change ?? el.attrs.if)
      const outcome = asString(el.attrs.outcome ?? el.attrs.then)
      const metric = asString(el.attrs.metric ?? el.attrs.measure)
      const children = convertChildren(el.children)
      if (!children) return null
      if (!title && !belief && !change && !outcome && children.length === 0) return null
      const rawStatus = asString(el.attrs.status)?.toLowerCase()
      const status: MdxUiHypothesisStatus =
        rawStatus && HYPOTHESIS_STATUSES.has(rawStatus as MdxUiHypothesisStatus)
          ? (rawStatus as MdxUiHypothesisStatus)
          : 'proposed'
      const rawConfidence = asString(el.attrs.confidence)?.toLowerCase()
      const confidence =
        rawConfidence && IMPACT_LEVELS.has(rawConfidence as MdxUiImpactLevel)
          ? (rawConfidence as MdxUiImpactLevel)
          : undefined
      const rawEffort = asString(el.attrs.effort)?.toLowerCase()
      const effort =
        rawEffort && EFFORT_SIZES.has(rawEffort as MdxUiEffortSize)
          ? (rawEffort as MdxUiEffortSize)
          : undefined
      return {
        kind: 'hypothesis',
        title,
        status,
        belief,
        change,
        outcome,
        metric,
        confidence,
        effort,
        killCriteria: asString(el.attrs.killCriteria ?? el.attrs.stopIf),
        children,
      }
    }
    case 'OpenQuestions': {
      const items: MdxUiOpenQuestion[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Question' && child.tag !== 'Item') return null
        const explicitQuestion = asString(child.attrs.question ?? child.attrs.title)
        const question = explicitQuestion ?? plainTextOf(child.children)
        if (!question) return null
        const qChildren = explicitQuestion ? convertChildren(child.children) : []
        if (!qChildren) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiQuestionStatus =
          rawStatus && QUESTION_STATUSES.has(rawStatus as MdxUiQuestionStatus)
            ? (rawStatus as MdxUiQuestionStatus)
            : 'open'
        items.push({
          question,
          blocking: asBoolean(child.attrs.blocking, false),
          status,
          owner: asString(child.attrs.owner),
          defaultOption: asString(child.attrs.defaultOption ?? child.attrs.default),
          options: asStringArray(child.attrs.options) ?? [],
          children: qChildren,
        })
      }
      if (items.length === 0) return null
      return { kind: 'open-questions', title: asString(el.attrs.title), items }
    }
    case 'TradeoffMatrix': {
      const options = asStringArray(el.attrs.options ?? el.attrs.columns) ?? []
      if (options.length === 0) return null
      const rows: MdxUiTradeoffRow[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TradeoffRow' && child.tag !== 'Row' && child.tag !== 'Item') return null
        const criterion = asString(child.attrs.criterion ?? child.attrs.label ?? child.attrs.name)
        const values = asStringArray(child.attrs.values ?? child.attrs.cells) ?? []
        if (!criterion || values.length === 0) return null
        rows.push({
          criterion,
          weight: asString(child.attrs.weight),
          values,
          winner: asString(child.attrs.winner),
        })
      }
      if (rows.length === 0 && Array.isArray(el.attrs.rows)) {
        for (const entry of el.attrs.rows) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
          const record = entry as StaticRecord
          const criterion = asString(record.criterion ?? record.label ?? record.name)
          const values = asStringArray(record.values ?? record.cells) ?? []
          if (!criterion || values.length === 0) return null
          rows.push({
            criterion,
            weight: asString(record.weight),
            values,
            winner: asString(record.winner),
          })
        }
      }
      if (rows.length === 0) return null
      return {
        kind: 'tradeoff-matrix',
        title: asString(el.attrs.title),
        options,
        recommended: asString(el.attrs.recommended),
        rows,
      }
    }
    case 'UserJourney': {
      const stages: MdxUiJourneyStage[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'JourneyStage' && child.tag !== 'Stage' && child.tag !== 'Item')
          return null
        const stage = asString(child.attrs.stage ?? child.attrs.title ?? child.attrs.label)
        if (!stage) return null
        const body = plainTextOf(child.children) || undefined
        stages.push({
          stage,
          actor: asString(child.attrs.actor),
          touchpoint: asString(child.attrs.touchpoint ?? child.attrs.surface),
          pain: asString(child.attrs.pain ?? child.attrs.friction),
          opportunity: asString(child.attrs.opportunity ?? child.attrs.idea),
          outcome: asString(child.attrs.outcome) ?? body,
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (stages.length === 0) return null
      return {
        kind: 'user-journey',
        title: asString(el.attrs.title),
        persona: asString(el.attrs.persona ?? el.attrs.actor),
        stages,
      }
    }
    case 'PriorityMap': {
      const items: MdxUiPriorityItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'PriorityItem' && child.tag !== 'Item') return null
        const title =
          asString(child.attrs.title ?? child.attrs.label) ?? plainTextOf(child.children)
        if (!title) return null
        const rawQuad = asString(child.attrs.quadrant ?? child.attrs.bucket)?.toLowerCase()
        let quadrant: MdxUiPriorityQuadrant = 'quick-wins'
        if (rawQuad && PRIORITY_QUADRANTS.has(rawQuad as MdxUiPriorityQuadrant)) {
          quadrant = rawQuad as MdxUiPriorityQuadrant
        } else {
          const impact = asString(child.attrs.impact)?.toLowerCase()
          const effort = asString(child.attrs.effort)?.toLowerCase()
          const highImpact = impact !== 'low'
          const highEffort = effort === 'high' || effort === 'l' || effort === 'xl'
          quadrant = highImpact
            ? highEffort
              ? 'big-bets'
              : 'quick-wins'
            : highEffort
              ? 'defer'
              : 'fill-ins'
        }
        const explicitNote = asString(child.attrs.note ?? child.attrs.detail)
        const note =
          explicitNote ??
          (asString(child.attrs.title) ? plainTextOf(child.children) || undefined : undefined)
        items.push({
          title,
          quadrant,
          tag: asString(child.attrs.tag ?? child.attrs.badge),
          note,
          recommended: asBoolean(child.attrs.recommended, false),
        })
      }
      if (items.length === 0) return null
      return { kind: 'priority-map', title: asString(el.attrs.title), items }
    }
    case 'ConceptShift': {
      const items: MdxUiShiftItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'ShiftItem' && child.tag !== 'Item') return null
        const before = asString(child.attrs.before ?? child.attrs.from ?? child.attrs.today)
        const after = asString(child.attrs.after ?? child.attrs.to ?? child.attrs.proposed)
        if (!before || !after) return null
        items.push({
          area: asString(child.attrs.area ?? child.attrs.label),
          before,
          after,
          impact:
            asString(child.attrs.impact ?? child.attrs.why) ??
            (plainTextOf(child.children) || undefined),
        })
      }
      if (items.length === 0) return null
      return {
        kind: 'concept-shift',
        title: asString(el.attrs.title),
        beforeLabel: asString(el.attrs.beforeLabel) ?? 'Today',
        afterLabel: asString(el.attrs.afterLabel) ?? 'Proposed',
        items,
      }
    }
    case 'Wireframe': {
      const rawDevice = asString(el.attrs.device ?? el.attrs.frame)?.toLowerCase()
      const device: MdxUiWireframeDevice =
        rawDevice && WIREFRAME_DEVICES.has(rawDevice as MdxUiWireframeDevice)
          ? (rawDevice as MdxUiWireframeDevice)
          : 'desktop'
      const regions: MdxUiWireRegion[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'WireRegion' && child.tag !== 'Region' && child.tag !== 'Item')
          return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        if (!label) return null
        const rawArea = asString(child.attrs.area ?? child.attrs.slot)?.toLowerCase()
        const area: MdxUiWireRegionArea =
          rawArea && WIRE_REGION_AREAS.has(rawArea as MdxUiWireRegionArea)
            ? (rawArea as MdxUiWireRegionArea)
            : 'main'
        regions.push({
          label,
          area,
          badge: asString(child.attrs.badge),
          note: asString(child.attrs.note) ?? (plainTextOf(child.children) || undefined),
          tone: asTone(child.attrs.tone, 'neutral'),
          items: asStringArray(child.attrs.items) ?? [],
        })
      }
      if (regions.length === 0) return null
      return {
        kind: 'wireframe',
        title: asString(el.attrs.title),
        device,
        caption: asString(el.attrs.caption),
        regions,
      }
    }
    case 'ProblemFrame': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const children = convertChildren(el.children)
      if (!children) return null
      const rawUrg = asString(el.attrs.urgency ?? el.attrs.priority)?.toLowerCase()
      const urgency: MdxUiImpactLevel =
        rawUrg && IMPACT_LEVELS.has(rawUrg as MdxUiImpactLevel)
          ? (rawUrg as MdxUiImpactLevel)
          : 'medium'
      return {
        kind: 'problem-frame',
        title,
        who: asString(el.attrs.who ?? el.attrs.audience),
        problem: asString(el.attrs.problem ?? el.attrs.symptom),
        rootCause: asString(el.attrs.rootCause ?? el.attrs.cause),
        costOfInaction: asString(el.attrs.costOfInaction ?? el.attrs.cost),
        evidence: asString(el.attrs.evidence),
        urgency,
        children,
      }
    }
    case 'Persona': {
      const name = asString(el.attrs.name ?? el.attrs.title)
      if (!name) return null
      return {
        kind: 'persona',
        name,
        role: asString(el.attrs.role),
        goal: asString(el.attrs.goal),
        pain: asString(el.attrs.pain ?? el.attrs.friction),
        context: asString(el.attrs.context) ?? (plainTextOf(el.children) || undefined),
        quote: asString(el.attrs.quote),
        needs: asStringArray(el.attrs.needs) ?? [],
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'Scenario': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'scenario',
        title,
        actor: asString(el.attrs.actor ?? el.attrs.persona),
        given: asString(el.attrs.given),
        when: asString(el.attrs.when),
        then: asString(el.attrs.then),
        edgeCase: asString(el.attrs.edgeCase ?? el.attrs.edge),
        outcome: asString(el.attrs.outcome),
        tone: asTone(el.attrs.tone, 'info'),
        children,
      }
    }
    case 'DecisionTree': {
      const root = asString(el.attrs.root ?? el.attrs.question ?? el.attrs.prompt)
      if (!root) return null
      const branches: MdxUiDecisionBranch[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Branch' && child.tag !== 'Option' && child.tag !== 'Item') return null
        const condition = asString(child.attrs.condition ?? child.attrs.if ?? child.attrs.when)
        const outcome =
          asString(child.attrs.outcome ?? child.attrs.then ?? child.attrs.choose) ??
          plainTextOf(child.children)
        if (!condition || !outcome) return null
        branches.push({
          condition,
          outcome,
          action: asString(child.attrs.action ?? child.attrs.next),
          recommended: asBoolean(child.attrs.recommended, false),
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (branches.length === 0) return null
      return {
        kind: 'decision-tree',
        title: asString(el.attrs.title),
        root,
        branches,
      }
    }
    case 'NonGoals': {
      const items: MdxUiNonGoalItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'NonGoal' && child.tag !== 'Item') return null
        const explicitItem = asString(child.attrs.item ?? child.attrs.title ?? child.attrs.label)
        const item = explicitItem ?? plainTextOf(child.children)
        if (!item) return null
        const reason =
          asString(child.attrs.reason ?? child.attrs.why) ??
          (explicitItem ? plainTextOf(child.children) || undefined : undefined)
        items.push({
          item,
          reason,
          revisitWhen: asString(child.attrs.revisitWhen ?? child.attrs.revisit),
        })
      }
      if (items.length === 0) return null
      return { kind: 'non-goals', title: asString(el.attrs.title), items }
    }
    case 'RiskRegister': {
      const items: MdxUiRiskItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'RiskItem' && child.tag !== 'Item') return null
        const risk = asString(child.attrs.risk ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!risk) return null
        const rawL = asString(child.attrs.likelihood ?? child.attrs.probability)?.toLowerCase()
        const likelihood: MdxUiImpactLevel =
          rawL && IMPACT_LEVELS.has(rawL as MdxUiImpactLevel)
            ? (rawL as MdxUiImpactLevel)
            : 'medium'
        const rawI = asString(child.attrs.impact ?? child.attrs.severity)?.toLowerCase()
        const impact: MdxUiImpactLevel =
          rawI && IMPACT_LEVELS.has(rawI as MdxUiImpactLevel)
            ? (rawI as MdxUiImpactLevel)
            : 'medium'
        items.push({
          risk,
          likelihood,
          impact,
          mitigation: asString(child.attrs.mitigation),
          fallback: asString(child.attrs.fallback ?? child.attrs.planB),
          owner: asString(child.attrs.owner),
        })
      }
      if (items.length === 0) return null
      return { kind: 'risk-register', title: asString(el.attrs.title), items }
    }
    case 'TracerBullet': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const children = convertChildren(el.children)
      if (!children) return null
      const rawEff = asString(el.attrs.effort)?.toLowerCase()
      const effort =
        rawEff && EFFORT_SIZES.has(rawEff as MdxUiEffortSize)
          ? (rawEff as MdxUiEffortSize)
          : undefined
      return {
        kind: 'tracer-bullet',
        title,
        goal: asString(el.attrs.goal ?? el.attrs.summary),
        effort,
        proves: asString(el.attrs.proves ?? el.attrs.validates),
        cuts: asStringArray(el.attrs.cuts ?? el.attrs.shortcuts) ?? [],
        layers: asStringArray(el.attrs.layers) ?? [],
        demo: asString(el.attrs.demo ?? el.attrs.check),
        exitCriteria: asString(el.attrs.exitCriteria ?? el.attrs.doneWhen),
        children,
      }
    }
    case 'SlicePlan': {
      const slices: MdxUiSlicePlanItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'SliceItem' && child.tag !== 'Item') return null
        const slice = asString(child.attrs.slice ?? child.attrs.id) ?? `v${slices.length + 1}`
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawEff = asString(child.attrs.effort)?.toLowerCase()
        const effort =
          rawEff && EFFORT_SIZES.has(rawEff as MdxUiEffortSize)
            ? (rawEff as MdxUiEffortSize)
            : undefined
        const rawSt = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiSliceStatus =
          rawSt && SLICE_STATUSES.has(rawSt as MdxUiSliceStatus)
            ? (rawSt as MdxUiSliceStatus)
            : 'next'
        slices.push({
          slice,
          title,
          value: asString(child.attrs.value) ?? (plainTextOf(child.children) || undefined),
          effort,
          verification: asString(child.attrs.verification ?? child.attrs.check),
          status,
        })
      }
      if (slices.length === 0) return null
      return { kind: 'slice-plan', title: asString(el.attrs.title), slices }
    }
    case 'SystemFlow': {
      const hops: MdxUiSystemFlowHop[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'FlowHop' && child.tag !== 'Item') return null
        const from = asString(child.attrs.from)
        const to = asString(child.attrs.to)
        if (!from || !to) return null
        hops.push({
          from,
          to,
          label: asString(child.attrs.label ?? child.attrs.action),
          protocol: asString(child.attrs.protocol ?? child.attrs.transport),
          data: asString(child.attrs.data ?? child.attrs.payload),
          note: asString(child.attrs.note) ?? (plainTextOf(child.children) || undefined),
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (hops.length === 0) return null
      return { kind: 'system-flow', title: asString(el.attrs.title), hops }
    }
    case 'BlastRadius': {
      const surfaces: MdxUiAffectedSurface[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'AffectedSurface' && child.tag !== 'Item') return null
        const surface = asString(child.attrs.surface ?? child.attrs.area ?? child.attrs.name)
        if (!surface) return null
        const rawImp = asString(child.attrs.impact ?? child.attrs.risk)?.toLowerCase()
        const impact: MdxUiImpactLevel =
          rawImp && IMPACT_LEVELS.has(rawImp as MdxUiImpactLevel)
            ? (rawImp as MdxUiImpactLevel)
            : 'medium'
        surfaces.push({
          surface,
          change: asString(child.attrs.change) ?? (plainTextOf(child.children) || undefined),
          impact,
          compat: asString(child.attrs.compat ?? child.attrs.compatibility),
        })
      }
      if (surfaces.length === 0) return null
      const rawRisk = asString(el.attrs.risk ?? el.attrs.impact)?.toLowerCase()
      const derivedRisk: MdxUiImpactLevel = surfaces.some((s) => s.impact === 'high')
        ? 'high'
        : surfaces.some((s) => s.impact === 'medium')
          ? 'medium'
          : 'low'
      const risk: MdxUiImpactLevel =
        rawRisk && IMPACT_LEVELS.has(rawRisk as MdxUiImpactLevel)
          ? (rawRisk as MdxUiImpactLevel)
          : derivedRisk
      return {
        kind: 'blast-radius',
        title: asString(el.attrs.title),
        risk,
        rollback: asString(el.attrs.rollback),
        surfaces,
      }
    }
    case 'DependencyMap': {
      const links: MdxUiDepLink[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'DepLink' && child.tag !== 'Item') return null
        const item = asString(child.attrs.item ?? child.attrs.name ?? child.attrs.title)
        if (!item) return null
        const rawKind = asString(child.attrs.kind ?? child.attrs.relation)?.toLowerCase()
        const kind: MdxUiDepLinkKind =
          rawKind && DEP_LINK_KINDS.has(rawKind as MdxUiDepLinkKind)
            ? (rawKind as MdxUiDepLinkKind)
            : 'requires'
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiDepLinkStatus =
          rawStatus && DEP_LINK_STATUSES.has(rawStatus as MdxUiDepLinkStatus)
            ? (rawStatus as MdxUiDepLinkStatus)
            : 'pending'
        links.push({
          item,
          kind,
          status,
          owner: asString(child.attrs.owner),
          note: asString(child.attrs.note) ?? (plainTextOf(child.children) || undefined),
        })
      }
      if (links.length === 0) return null
      return { kind: 'dependency-map', title: asString(el.attrs.title), links }
    }
    case 'SuccessCriteria': {
      const items: MdxUiSuccessCriterion[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Criterion' && child.tag !== 'Item') return null
        const metric = asString(child.attrs.metric ?? child.attrs.label ?? child.attrs.name)
        const target = asString(child.attrs.target) ?? plainTextOf(child.children)
        if (!metric || !target) return null
        items.push({
          metric,
          baseline: asString(child.attrs.baseline ?? child.attrs.current),
          target,
          method: asString(child.attrs.method ?? child.attrs.how),
          mustHave: asBoolean(child.attrs.mustHave ?? child.attrs.required, false),
        })
      }
      if (items.length === 0) return null
      return { kind: 'success-criteria', title: asString(el.attrs.title), items }
    }
    case 'RolloutPlan': {
      const phases: MdxUiRolloutPhase[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'RolloutPhase' && child.tag !== 'Phase' && child.tag !== 'Item')
          return null
        const phase = asString(child.attrs.phase ?? child.attrs.title ?? child.attrs.name)
        if (!phase) return null
        const rawSt = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiRolloutPhaseStatus =
          rawSt && ROLLOUT_PHASE_STATUSES.has(rawSt as MdxUiRolloutPhaseStatus)
            ? (rawSt as MdxUiRolloutPhaseStatus)
            : 'planned'
        phases.push({
          phase,
          audience: asString(child.attrs.audience ?? child.attrs.cohort),
          gate: asString(child.attrs.gate) ?? (plainTextOf(child.children) || undefined),
          duration: asString(child.attrs.duration),
          status,
        })
      }
      if (phases.length === 0) return null
      return {
        kind: 'rollout-plan',
        title: asString(el.attrs.title),
        flag: asString(el.attrs.flag),
        rollback: asString(el.attrs.rollback),
        phases,
      }
    }
    case 'EffortBreakdown': {
      const tasks: MdxUiEffortTask[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'EffortTask' && child.tag !== 'Item') return null
        const area = asString(child.attrs.area ?? child.attrs.label ?? child.attrs.title)
        if (!area) return null
        const rawSz = asString(child.attrs.size ?? child.attrs.effort)?.toLowerCase()
        const size =
          rawSz && EFFORT_SIZES.has(rawSz as MdxUiEffortSize)
            ? (rawSz as MdxUiEffortSize)
            : undefined
        tasks.push({
          area,
          size,
          estimate: asString(child.attrs.estimate ?? child.attrs.time),
          owner: asString(child.attrs.owner),
          note: asString(child.attrs.note) ?? (plainTextOf(child.children) || undefined),
        })
      }
      if (tasks.length === 0) return null
      const rawConf = asString(el.attrs.confidence)?.toLowerCase()
      const confidence =
        rawConf && IMPACT_LEVELS.has(rawConf as MdxUiImpactLevel)
          ? (rawConf as MdxUiImpactLevel)
          : undefined
      return {
        kind: 'effort-breakdown',
        title: asString(el.attrs.title),
        total: asString(el.attrs.total),
        confidence,
        tasks,
      }
    }
    case 'StateFlow': {
      const states: MdxUiStateFlowNode[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'StateNode' && child.tag !== 'Item') return null
        const state = asString(child.attrs.state ?? child.attrs.name ?? child.attrs.label)
        if (!state) return null
        states.push({
          state,
          description:
            asString(child.attrs.description ?? child.attrs.note) ??
            (plainTextOf(child.children) || undefined),
          transitions: asStringArray(child.attrs.transitions ?? child.attrs.to) ?? [],
          terminal: asBoolean(child.attrs.terminal, false),
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (states.length === 0) return null
      return {
        kind: 'state-flow',
        title: asString(el.attrs.title),
        initial: asString(el.attrs.initial),
        states,
      }
    }
    case 'Poll': {
      const question = asString(el.attrs.question ?? el.attrs.title ?? el.attrs.prompt)
      if (!question) return null
      const options: MdxUiPollOption[] = []
      const attrOpts = asStringArray(el.attrs.options)
      if (attrOpts && attrOpts.length > 0) {
        for (const label of attrOpts) options.push({ label, votes: 0 })
      }
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'PollOption' && child.tag !== 'Option' && child.tag !== 'Item')
          return null
        const label =
          asString(child.attrs.label ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!label) return null
        options.push({
          label,
          votes: Math.max(0, Math.round(asNumber(child.attrs.votes) ?? 0)),
          note: asString(child.attrs.note),
        })
      }
      if (options.length === 0) return null
      return {
        kind: 'poll',
        question,
        multi: asBoolean(el.attrs.multi, false),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
        options,
      }
    }
    case 'Ranker': {
      const items = asStringArray(el.attrs.items) ?? []
      if (items.length === 0) return null
      return {
        kind: 'ranker',
        title: asString(el.attrs.title),
        items,
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'OptionPicker': {
      const options = asStringArray(el.attrs.options) ?? []
      if (options.length === 0) return null
      return {
        kind: 'option-picker',
        title: asString(el.attrs.title),
        options,
        descriptions: asStringArray(el.attrs.descriptions) ?? [],
        selected: asString(el.attrs.selected ?? el.attrs.defaultValue),
        multi: asBoolean(el.attrs.multi, false),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'ProsConsVoter': {
      const pros = asStringArray(el.attrs.pros) ?? []
      const cons = asStringArray(el.attrs.cons) ?? []
      if (pros.length === 0 && cons.length === 0) return null
      return {
        kind: 'pros-cons-voter',
        title: asString(el.attrs.title),
        pros,
        cons,
      }
    }
    case 'ConfidenceSlider': {
      const label = asString(el.attrs.label ?? el.attrs.title) ?? 'Confidence'
      const rawVal = asNumber(el.attrs.value ?? el.attrs.defaultValue) ?? 65
      return {
        kind: 'confidence-slider',
        label,
        value: Math.max(0, Math.min(100, Math.round(rawVal))),
        lowLabel: asString(el.attrs.lowLabel) ?? 'Low',
        midLabel: asString(el.attrs.midLabel) ?? 'Moderate',
        highLabel: asString(el.attrs.highLabel) ?? 'High',
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'ImpactEstimator': {
      return {
        kind: 'impact-estimator',
        title: asString(el.attrs.title),
        reach: Math.max(1, asNumber(el.attrs.reach) ?? 500),
        impact: Math.max(0.25, Math.min(3, asNumber(el.attrs.impact) ?? 2)),
        confidence: Math.max(10, Math.min(100, asNumber(el.attrs.confidence) ?? 80)),
        effort: Math.max(0.5, asNumber(el.attrs.effort) ?? 2),
      }
    }
    case 'ScopeToggle': {
      const items = asStringArray(el.attrs.items) ?? []
      if (items.length === 0) return null
      const defaultIncluded = asStringArray(el.attrs.defaultIncluded ?? el.attrs.included) ?? items
      return {
        kind: 'scope-toggle',
        title: asString(el.attrs.title),
        items,
        defaultIncluded,
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'EffortSizer': {
      const tasks = asStringArray(el.attrs.tasks ?? el.attrs.items) ?? []
      if (tasks.length === 0) return null
      return {
        kind: 'effort-sizer',
        title: asString(el.attrs.title),
        tasks,
        defaultSizes: asStringArray(el.attrs.sizes ?? el.attrs.defaultSizes) ?? [],
      }
    }
    case 'RiskSlider': {
      const label = asString(el.attrs.label ?? el.attrs.title) ?? 'Risk threshold'
      const min = asNumber(el.attrs.min) ?? 0
      const max = asNumber(el.attrs.max) ?? 100
      if (max <= min) return null
      const value = Math.max(
        min,
        Math.min(max, asNumber(el.attrs.value) ?? Math.round((min + max) / 2)),
      )
      const safeMax = asNumber(el.attrs.safeMax) ?? Math.round(min + (max - min) * 0.4)
      const warnMax = asNumber(el.attrs.warnMax) ?? Math.round(min + (max - min) * 0.75)
      return {
        kind: 'risk-slider',
        label,
        min,
        max,
        value,
        step: Math.max(0.1, asNumber(el.attrs.step) ?? 1),
        unit: asString(el.attrs.unit),
        safeMax,
        warnMax,
      }
    }
    case 'BudgetAllocator': {
      const categories = asStringArray(el.attrs.categories ?? el.attrs.items) ?? []
      if (categories.length === 0) return null
      const total = Math.max(1, asNumber(el.attrs.total) ?? 100)
      const rawValues = asNumberList(el.attrs.values)
      const defaultShare = Math.floor(total / categories.length)
      const values = categories.map((_, idx) =>
        rawValues[idx] !== undefined ? Math.max(0, rawValues[idx]!) : defaultShare,
      )
      return {
        kind: 'budget-allocator',
        title: asString(el.attrs.title),
        total,
        unit: asString(el.attrs.unit) ?? '%',
        categories,
        values,
      }
    }
    case 'WhatIf': {
      const label = asString(el.attrs.label) ?? 'Input'
      const baseValue = asNumber(el.attrs.baseValue ?? el.attrs.value) ?? 10
      const min = asNumber(el.attrs.min) ?? 0
      const max = asNumber(el.attrs.max) ?? Math.max(baseValue * 3, min + 10)
      if (max <= min) return null
      return {
        kind: 'what-if',
        title: asString(el.attrs.title),
        label,
        baseValue: Math.max(min, Math.min(max, baseValue)),
        min,
        max,
        step: Math.max(0.1, asNumber(el.attrs.step) ?? 1),
        unit: asString(el.attrs.unit),
        multiplier: asNumber(el.attrs.multiplier) ?? 1,
        resultLabel: asString(el.attrs.resultLabel) ?? 'Projected result',
        resultUnit: asString(el.attrs.resultUnit),
      }
    }
    case 'CostCalculator': {
      const unitLabel = asString(el.attrs.unitLabel ?? el.attrs.unit) ?? 'seats'
      const unitPrice = Math.max(0, asNumber(el.attrs.unitPrice ?? el.attrs.price) ?? 10)
      const quantity = Math.max(0, asNumber(el.attrs.quantity ?? el.attrs.value) ?? 10)
      const min = Math.max(0, asNumber(el.attrs.min) ?? 0)
      const max = Math.max(min + 1, asNumber(el.attrs.max) ?? Math.max(quantity * 5, 100))
      return {
        kind: 'cost-calculator',
        title: asString(el.attrs.title),
        unitLabel,
        unitPrice,
        quantity: Math.max(min, Math.min(max, quantity)),
        min,
        max,
        step: Math.max(1, asNumber(el.attrs.step) ?? 1),
        currency: asString(el.attrs.currency) ?? '$',
        period: asString(el.attrs.period) ?? 'mo',
        fixedCost: Math.max(0, asNumber(el.attrs.fixedCost) ?? 0),
      }
    }
    case 'LatencyBudget': {
      const budgetMs = Math.max(1, asNumber(el.attrs.budgetMs ?? el.attrs.budget) ?? 200)
      const stages: MdxUiBudgetStage[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'BudgetStage' && child.tag !== 'Stage' && child.tag !== 'Item')
          return null
        const name = asString(child.attrs.name ?? child.attrs.label)
        const ms = asNumber(child.attrs.ms ?? child.attrs.value)
        if (!name || ms === undefined) return null
        stages.push({ name, ms: Math.max(0, ms), tone: asTone(child.attrs.tone, 'info') })
      }
      if (stages.length === 0) return null
      return { kind: 'latency-budget', title: asString(el.attrs.title), budgetMs, stages }
    }
    case 'CapacityPlanner': {
      const rps = Math.max(1, asNumber(el.attrs.rps ?? el.attrs.load) ?? 500)
      const perNodeRps = Math.max(1, asNumber(el.attrs.perNodeRps ?? el.attrs.capacity) ?? 250)
      const nodes = Math.max(1, Math.round(asNumber(el.attrs.nodes) ?? 3))
      const maxNodes = Math.max(nodes, Math.round(asNumber(el.attrs.maxNodes) ?? 20))
      return {
        kind: 'capacity-planner',
        title: asString(el.attrs.title),
        rps,
        perNodeRps,
        nodes,
        maxNodes,
        unit: asString(el.attrs.unit) ?? 'req/s',
      }
    }
    case 'RolloutDial': {
      const percent = Math.max(
        0,
        Math.min(100, Math.round(asNumber(el.attrs.percent ?? el.attrs.value) ?? 5)),
      )
      const totalUsers = Math.max(
        1,
        Math.round(asNumber(el.attrs.totalUsers ?? el.attrs.users) ?? 10000),
      )
      return {
        kind: 'rollout-dial',
        title: asString(el.attrs.title),
        percent,
        totalUsers,
        flag: asString(el.attrs.flag),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'ABTestCalc': {
      return {
        kind: 'ab-test-calc',
        title: asString(el.attrs.title),
        metric: asString(el.attrs.metric) ?? 'Conversion',
        controlRate: Math.max(
          0.1,
          Math.min(100, asNumber(el.attrs.controlRate ?? el.attrs.control) ?? 10),
        ),
        variantRate: Math.max(
          0.1,
          Math.min(100, asNumber(el.attrs.variantRate ?? el.attrs.variant) ?? 12),
        ),
        visitors: Math.max(100, Math.round(asNumber(el.attrs.visitors ?? el.attrs.sample) ?? 5000)),
      }
    }
    case 'SLACalculator': {
      const target = Math.max(
        90,
        Math.min(99.999, asNumber(el.attrs.target ?? el.attrs.value) ?? 99.9),
      )
      return {
        kind: 'sla-calculator',
        title: asString(el.attrs.title),
        target,
      }
    }
    case 'UnitConverter': {
      const value = asNumber(el.attrs.value) ?? 1
      const fromUnit = asString(el.attrs.fromUnit ?? el.attrs.unit) ?? 'units'
      const options: MdxUiConvertOption[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'ConvertOption' && child.tag !== 'Option' && child.tag !== 'Item')
          return null
        const label = asString(child.attrs.label ?? child.attrs.unit)
        const factor = asNumber(child.attrs.factor)
        const unit = asString(child.attrs.unit ?? child.attrs.label)
        if (!label || !unit || factor === undefined) return null
        options.push({ label, factor, unit })
      }
      if (options.length === 0) return null
      return { kind: 'unit-converter', title: asString(el.attrs.title), value, fromUnit, options }
    }
    case 'FilterableList': {
      const items: MdxUiFilterItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'FilterItem' && child.tag !== 'Item') return null
        const label =
          asString(child.attrs.label ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!label) return null
        items.push({
          label,
          tag: asString(child.attrs.tag ?? child.attrs.category),
          detail:
            asString(child.attrs.detail ?? child.attrs.note) ??
            (child.attrs.label || child.attrs.title
              ? plainTextOf(child.children) || undefined
              : undefined),
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (items.length === 0) return null
      return {
        kind: 'filterable-list',
        title: asString(el.attrs.title),
        placeholder: asString(el.attrs.placeholder),
        items,
      }
    }
    case 'SortableTable': {
      const headers = asStringArray(el.attrs.columns ?? el.attrs.headers) ?? []
      if (headers.length === 0) return null
      const rows: string[][] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TableRow') return null
        const cells = asStringArray(child.attrs.cells ?? child.attrs.values)
        if (!cells || cells.length === 0) return null
        rows.push(cells)
      }
      if (rows.length === 0) return null
      return {
        kind: 'sortable-table',
        title: asString(el.attrs.title),
        searchable: asBoolean(el.attrs.searchable, true),
        headers,
        rows,
      }
    }
    case 'SearchableGlossary': {
      const entries: MdxUiGlossaryEntry[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'GlossaryEntry' && child.tag !== 'Def' && child.tag !== 'Item')
          return null
        const term = asString(child.attrs.term ?? child.attrs.title ?? child.attrs.label)
        const definition =
          asString(child.attrs.definition ?? child.attrs.meaning) ?? plainTextOf(child.children)
        if (!term || !definition) return null
        entries.push({ term, definition, tag: asString(child.attrs.tag) })
      }
      if (entries.length === 0) return null
      return { kind: 'searchable-glossary', title: asString(el.attrs.title), entries }
    }
    case 'ExpandableJson': {
      const raw = asString(el.attrs.json ?? el.attrs.value) ?? dedent(plainTextOf(el.children))
      if (!raw) return null
      return {
        kind: 'expandable-json',
        title: asString(el.attrs.title),
        collapsed: asBoolean(el.attrs.collapsed, false),
        raw,
      }
    }
    case 'DiffToggle': {
      const before = asString(el.attrs.before)
      const after = asString(el.attrs.after)
      if (before === undefined || after === undefined) return null
      return {
        kind: 'diff-toggle',
        title: asString(el.attrs.title),
        beforeLabel: asString(el.attrs.beforeLabel) ?? 'Before',
        afterLabel: asString(el.attrs.afterLabel) ?? 'After',
        before,
        after,
      }
    }
    case 'VariantSwitch': {
      const variants: MdxUiVariantItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Variant' && child.tag !== 'Option' && child.tag !== 'Tab') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        if (!label) return null
        const children = convertChildren(child.children)
        if (!children) return null
        variants.push({ label, badge: asString(child.attrs.badge), children })
      }
      if (variants.length === 0) return null
      return { kind: 'variant-switch', title: asString(el.attrs.title), variants }
    }
    case 'InspectDrawer': {
      const items: MdxUiInspectItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'InspectItem' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        if (!label) return null
        const children = convertChildren(child.children)
        if (!children) return null
        items.push({
          label,
          badge: asString(child.attrs.badge),
          tone: asTone(child.attrs.tone, 'neutral'),
          children,
        })
      }
      if (items.length === 0) return null
      return { kind: 'inspect-drawer', title: asString(el.attrs.title), items }
    }
    case 'ComparisonSlider': {
      const leftText = asString(el.attrs.leftText ?? el.attrs.before)
      const rightText = asString(el.attrs.rightText ?? el.attrs.after)
      if (!leftText || !rightText) return null
      return {
        kind: 'comparison-slider',
        title: asString(el.attrs.title),
        leftLabel: asString(el.attrs.leftLabel ?? el.attrs.beforeLabel) ?? 'Option A',
        rightLabel: asString(el.attrs.rightLabel ?? el.attrs.afterLabel) ?? 'Option B',
        leftText,
        rightText,
        initial: Math.max(0, Math.min(100, Math.round(asNumber(el.attrs.initial) ?? 50))),
      }
    }
    case 'InteractiveChecklist': {
      const items: MdxUiCheckTask[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'CheckTask' && child.tag !== 'CheckItem' && child.tag !== 'Item')
          return null
        const label =
          asString(child.attrs.label ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!label) return null
        items.push({
          label,
          checked: asBoolean(child.attrs.checked ?? child.attrs.done, false),
          note: asString(child.attrs.note),
        })
      }
      if (items.length === 0) return null
      return {
        kind: 'interactive-checklist',
        title: asString(el.attrs.title),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
        items,
      }
    }
    case 'GuidedTour': {
      const stops: MdxUiTourStop[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TourStop' && child.tag !== 'Step' && child.tag !== 'Item') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const children = convertChildren(child.children)
        if (!children) return null
        stops.push({ title, badge: asString(child.attrs.badge), children })
      }
      if (stops.length === 0) return null
      return { kind: 'guided-tour', title: asString(el.attrs.title), stops }
    }
    case 'DecisionWizard': {
      const steps: MdxUiWizardStep[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'WizardStep' && child.tag !== 'Question' && child.tag !== 'Item')
          return null
        const prompt =
          asString(child.attrs.prompt ?? child.attrs.question) ?? plainTextOf(child.children)
        if (!prompt) return null
        steps.push({
          prompt,
          yesLabel: asString(child.attrs.yesLabel) ?? 'Yes',
          noLabel: asString(child.attrs.noLabel) ?? 'No',
          yesResult: asString(child.attrs.yesResult),
          noResult: asString(child.attrs.noResult),
        })
      }
      if (steps.length === 0) return null
      return { kind: 'decision-wizard', title: asString(el.attrs.title), steps }
    }
    case 'QuizCard': {
      const question = asString(el.attrs.question ?? el.attrs.title)
      const options = asStringArray(el.attrs.options) ?? []
      if (!question || options.length < 2) return null
      const rawAnswer = Math.round(asNumber(el.attrs.answerIndex ?? el.attrs.answer) ?? 0)
      return {
        kind: 'quiz-card',
        question,
        options,
        answerIndex: Math.max(0, Math.min(options.length - 1, rawAnswer)),
        explanation: asString(el.attrs.explanation) ?? (plainTextOf(el.children) || undefined),
      }
    }
    case 'Spoiler': {
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      return {
        kind: 'spoiler',
        label: asString(el.attrs.label ?? el.attrs.title) ?? 'Hidden details',
        revealLabel: asString(el.attrs.revealLabel) ?? 'Reveal',
        hideLabel: asString(el.attrs.hideLabel) ?? 'Hide',
        children,
      }
    }
    case 'Flashcard': {
      const front = asString(el.attrs.front ?? el.attrs.prompt)
      const back = asString(el.attrs.back ?? el.attrs.answer) ?? plainTextOf(el.children)
      if (!front || !back) return null
      return {
        kind: 'flashcard',
        front,
        back,
        badge: asString(el.attrs.badge),
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'StateSimulator': {
      const states: MdxUiSimState[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'SimState' && child.tag !== 'StateNode' && child.tag !== 'Item')
          return null
        const state = asString(child.attrs.state ?? child.attrs.name ?? child.attrs.label)
        if (!state) return null
        states.push({
          state,
          description:
            asString(child.attrs.description ?? child.attrs.note) ??
            (plainTextOf(child.children) || undefined),
          next: asStringArray(child.attrs.next ?? child.attrs.transitions) ?? [],
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (states.length === 0) return null
      return {
        kind: 'state-simulator',
        title: asString(el.attrs.title),
        initial: asString(el.attrs.initial) ?? states[0]!.state,
        states,
      }
    }
    case 'PlaybookRunner': {
      const steps: MdxUiPlaybookStep[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'PlaybookStep' && child.tag !== 'Step' && child.tag !== 'Item')
          return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        steps.push({
          title,
          command: asString(child.attrs.command),
          check: asString(child.attrs.check),
          note: asString(child.attrs.note) ?? (plainTextOf(child.children) || undefined),
        })
      }
      if (steps.length === 0) return null
      return { kind: 'playbook-runner', title: asString(el.attrs.title), steps }
    }
    case 'LiveCounter': {
      const label = asString(el.attrs.label ?? el.attrs.title) ?? 'Counter'
      return {
        kind: 'live-counter',
        label,
        value: asNumber(el.attrs.value) ?? 0,
        step: asNumber(el.attrs.step) ?? 1,
        min: asNumber(el.attrs.min),
        max: asNumber(el.attrs.max),
        unit: asString(el.attrs.unit),
        tone: asTone(el.attrs.tone, 'info'),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'Stopwatch': {
      return {
        kind: 'stopwatch',
        label: asString(el.attrs.label ?? el.attrs.title) ?? 'Stopwatch',
        autoStart: asBoolean(el.attrs.autoStart, false),
      }
    }
    case 'Countdown': {
      const seconds = Math.max(1, Math.round(asNumber(el.attrs.seconds ?? el.attrs.duration) ?? 60))
      return {
        kind: 'countdown',
        label: asString(el.attrs.label ?? el.attrs.title) ?? 'Countdown',
        seconds,
        autoStart: asBoolean(el.attrs.autoStart, false),
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'LiveToggle': {
      const label = asString(el.attrs.label ?? el.attrs.title)
      if (!label) return null
      return {
        kind: 'live-toggle',
        label,
        checked: asBoolean(el.attrs.checked ?? el.attrs.defaultChecked, false),
        activeLabel: asString(el.attrs.activeLabel ?? el.attrs.trueLabel) ?? 'On',
        inactiveLabel: asString(el.attrs.inactiveLabel ?? el.attrs.falseLabel) ?? 'Off',
        description: asString(el.attrs.description) ?? (plainTextOf(el.children) || undefined),
        tone: asTone(el.attrs.tone, 'success'),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'LiveSelect': {
      const label = asString(el.attrs.label ?? el.attrs.title) ?? 'Select'
      const options = asStringArray(el.attrs.options) ?? []
      if (options.length === 0) return null
      const initial = asString(el.attrs.value ?? el.attrs.defaultValue)
      return {
        kind: 'live-select',
        label,
        options,
        value: initial && options.includes(initial) ? initial : options[0]!,
        tone: asTone(el.attrs.tone, 'info'),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'LiveRange': {
      const label = asString(el.attrs.label ?? el.attrs.title) ?? 'Value'
      const min = asNumber(el.attrs.min) ?? 0
      const max = asNumber(el.attrs.max) ?? 100
      if (max <= min) return null
      const value = Math.max(min, Math.min(max, asNumber(el.attrs.value) ?? min))
      return {
        kind: 'live-range',
        label,
        min,
        max,
        step: Math.max(0.1, asNumber(el.attrs.step) ?? 1),
        value,
        unit: asString(el.attrs.unit),
        tone: asTone(el.attrs.tone, 'info'),
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
      }
    }
    case 'LiveFeed': {
      const entries: MdxUiFeedEvent[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'FeedEvent' && child.tag !== 'Event' && child.tag !== 'Item') return null
        const label =
          asString(child.attrs.label ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!label) return null
        entries.push({
          time: asString(child.attrs.time),
          label,
          detail:
            asString(child.attrs.detail ?? child.attrs.note) ??
            (child.attrs.label || child.attrs.title
              ? plainTextOf(child.children) || undefined
              : undefined),
          tone: asTone(child.attrs.tone, 'neutral'),
        })
      }
      if (entries.length === 0) return null
      return {
        kind: 'live-feed',
        title: asString(el.attrs.title),
        maxItems: Math.max(1, Math.round(asNumber(el.attrs.maxItems) ?? 20)),
        signal: asString(el.attrs.signal),
        entries,
      }
    }
    case 'ApprovalGate': {
      const title = asString(el.attrs.title)
      if (!title) return null
      const rawStatus = asString(el.attrs.status)?.toLowerCase()
      const status: MdxUiApprovalStatus =
        rawStatus && APPROVAL_STATUSES.has(rawStatus as MdxUiApprovalStatus)
          ? (rawStatus as MdxUiApprovalStatus)
          : 'pending'
      const children = convertChildren(el.children)
      if (!children) return null
      const summaryAttr = asString(el.attrs.summary)
      return {
        kind: 'approval-gate',
        title,
        summary: summaryAttr ?? (plainTextOf(el.children) || undefined),
        status,
        signal: asString(el.attrs.signal),
        approveEvent: asString(el.attrs.approveEvent) ?? 'approve',
        rejectEvent: asString(el.attrs.rejectEvent) ?? 'request-changes',
        confirm: asBoolean(el.attrs.confirm, false),
        ...(children.length > 0 && (summaryAttr || children.some((c) => c.kind !== 'text'))
          ? { children }
          : {}),
      }
    }
    case 'QuickForm': {
      const fields: MdxUiFormField[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'FormField' && child.tag !== 'Field' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name)
        const label = asString(child.attrs.label) ?? name
        if (!name || !label) return null
        const rawKind = asString(child.attrs.kind ?? child.attrs.type)?.toLowerCase()
        const kind: MdxUiFormFieldKind =
          rawKind && FORM_FIELD_KINDS.has(rawKind as MdxUiFormFieldKind)
            ? (rawKind as MdxUiFormFieldKind)
            : 'text'
        fields.push({
          name,
          label,
          kind,
          placeholder: asString(child.attrs.placeholder),
          defaultValue: asString(child.attrs.defaultValue ?? child.attrs.value),
          options: asStringArray(child.attrs.options) ?? [],
        })
      }
      if (fields.length === 0) return null
      return {
        kind: 'quick-form',
        title: asString(el.attrs.title),
        submitLabel: asString(el.attrs.submitLabel) ?? 'Submit',
        signal: asString(el.attrs.signal),
        event: asString(el.attrs.event),
        fields,
      }
    }
    default:
      return null
  }
}

/**
 * Parse a fenced `mdx` / `mdx-ui` / `dovo-ui` block into a safe declarative UI tree.
 * Returns `null` if the block uses imports, exports, JS expressions, or unknown tags so
 * ordinary MDX code examples render cleanly as syntax-highlighted code.
 */
export function parseMdxUiBlock(
  source: string,
  options?: { allowMixedMarkdown?: boolean },
): MdxUiBlock | null {
  if (!source || source.length > MAX_SOURCE_BYTES) return null
  const trimmed = source.trim()
  const allowMixedMarkdown = Boolean(options?.allowMixedMarkdown)
  if (!allowMixedMarkdown && !trimmed.startsWith('<') && !trimmed.startsWith('{/*')) return null
  const parser = new Parser(trimmed)
  const raw = parser.parseDocument(allowMixedMarkdown)
  if (!raw || raw.length === 0) return null
  const nodes: MdxUiNode[] = []
  let hasComponent = false
  for (const item of raw) {
    if (item.kind === 'text') {
      if (!allowMixedMarkdown) return null
      if (item.text) nodes.push(item)
      continue
    }
    if (!TOP_LEVEL_TAGS.has(item.tag)) return null
    const converted = convertElement(item)
    if (!converted) return null
    hasComponent = true
    nodes.push(converted)
  }
  return hasComponent && nodes.length > 0 ? { nodes } : null
}

/**
 * Split Markdown text containing standalone top-level declarative Dovo UI tags
 * (outside code fences) into alternating Markdown and MdxUi segments.
 * Incomplete or malformed tags stay literal Markdown so streaming never drops content.
 */
export function splitMdxUiMarkdown(text: string): MdxUiMarkdownSegment[] {
  if (!text || text.length > MAX_SOURCE_BYTES * 8 || !TOP_LEVEL_TAG_HINT.test(text)) {
    return [{ kind: 'markdown', text, offset: 0 }]
  }

  const segments: MdxUiMarkdownSegment[] = []
  let markdownStart = 0
  let cursor = 0
  let fenceChar: '`' | '~' | null = null
  let fenceLength = 0

  const pushMarkdown = (end: number) => {
    if (end > markdownStart) {
      segments.push({
        kind: 'markdown',
        text: text.slice(markdownStart, end),
        offset: markdownStart,
      })
    }
  }

  while (cursor < text.length) {
    const lineEndIdx = text.indexOf('\n', cursor)
    const nextLine = lineEndIdx < 0 ? text.length : lineEndIdx + 1
    const line = text.slice(cursor, lineEndIdx < 0 ? text.length : lineEndIdx)

    // Track fenced code blocks so JSX tags inside code blocks are never parsed.
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const ch = marker[0] as '`' | '~'
      if (!fenceChar) {
        fenceChar = ch
        fenceLength = marker.length
      } else if (
        fenceChar === ch &&
        marker.length >= fenceLength &&
        line.slice(fenceMatch[0].length).trim() === ''
      ) {
        fenceChar = null
        fenceLength = 0
      }
      cursor = nextLine
      continue
    }

    if (!fenceChar) {
      const backtickLead = /^ {0,3}(`{1,2})(?!`)[ \t]*(<[A-Z][A-Za-z0-9]*(?=[\s/>]|$))/.exec(line)
      if (backtickLead) {
        const ticks = backtickLead[1]!
        const tag = backtickLead[2]!.slice(1)
        if (TOP_LEVEL_TAGS.has(tag)) {
          const tagStart = cursor + line.indexOf(backtickLead[2]!)
          const slice = text.slice(tagStart)
          const parser = new Parser(slice)
          const raw = parser.parseSingleElement(0)
          if (raw) {
            const consumedEnd = tagStart + parser.offset
            const afterClose = text.slice(consumedEnd)
            const closeRe = new RegExp(`^[ \\t]*${ticks}(?!\`)[ \\t]*(?:\\r?\\n|$)`)
            const trailMatch = closeRe.exec(afterClose)
            if (trailMatch) {
              const converted = convertElement(raw)
              if (converted) {
                pushMarkdown(cursor)
                const rawSource = text.slice(tagStart, consumedEnd)
                segments.push({
                  kind: 'mdx-ui',
                  block: { nodes: [converted] },
                  source: rawSource,
                  offset: cursor,
                })
                cursor = consumedEnd + trailMatch[0].length
                markdownStart = cursor
                continue
              }
            }
          }
        }
      }
      let matched = false
      let col = 0
      while (col < line.length) {
        if (line[col] === '`') {
          let ticks = 1
          while (col + ticks < line.length && line[col + ticks] === '`') ticks++
          let scan = col + ticks
          let closed = -1
          while (scan < line.length) {
            if (line[scan] === '`') {
              let run = 1
              while (scan + run < line.length && line[scan + run] === '`') run++
              if (run === ticks) {
                closed = scan + run
                break
              }
              scan += run
              continue
            }
            scan++
          }
          col = closed >= 0 ? closed : col + ticks
          continue
        }
        if (line[col] === '<') {
          const tagMatch = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>]|$)/.exec(line.slice(col))
          if (tagMatch && TOP_LEVEL_TAGS.has(tagMatch[1]!)) {
            const startPos = cursor + col
            const isLineStart = line.slice(0, col).trim() === ''
            const slice = text.slice(startPos)
            const parser = new Parser(slice)
            const raw = parser.parseSingleElement(0)
            if (raw) {
              const consumedEnd = startPos + parser.offset
              const afterClose = text.slice(consumedEnd)
              const trailMatch = /^[ \t]*(?:\r?\n|$)/.exec(afterClose)
              const converted = convertElement(raw)
              if (converted) {
                pushMarkdown(isLineStart ? cursor : startPos)
                const rawSource = text.slice(startPos, consumedEnd)
                segments.push({
                  kind: 'mdx-ui',
                  block: { nodes: [converted] },
                  source: rawSource,
                  offset: startPos,
                })
                cursor = trailMatch ? consumedEnd + trailMatch[0].length : consumedEnd
                markdownStart = cursor
                matched = true
                break
              }
            }
          }
        }
        col++
      }
      if (matched) continue
    }

    cursor = nextLine
  }

  pushMarkdown(text.length)
  return segments.length > 0 ? segments : [{ kind: 'markdown', text, offset: 0 }]
}
