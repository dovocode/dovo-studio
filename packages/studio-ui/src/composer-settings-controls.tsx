import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  claudeAutoRestrictionText,
  isFastServiceTier,
  selectPermissionPreset,
  permissionPolicyLabel,
} from '@dovo/protocol'
import { useState, type ComponentProps, type ReactNode } from 'react'
import {
  Check,
  LockKeyhole,
  LockKeyholeOpen,
  Pencil,
  Sparkles,
  Eye,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import { decode, selectableAccessModes, supportsAccess, taskHarnessSchema } from '@dovo/protocol'
import { useSelectedWorkspaceExact } from './workspace-selector'
import {
  approvalPolicySchema,
  sandboxModeSchema,
  effectivePermissionPolicy,
  permissionPolicyCapabilities,
  permissionPolicyIssue,
  permissionPolicyWithinCeiling,
  resolveTaskAgent,
  permissionPolicySummary,
} from '@dovo/protocol'
import {
  approvalPolicyNames,
  sandboxModeNames,
  permissionPolicyUpdateMessage,
} from './permission-policy-fields'
import { Button } from './components/ui/button'
import { cn } from './lib/utils'
import * as DropdownMenu from './components/ui/dropdown-menu'
import { ComposerModelPicker } from './composer-model-picker'
import { useHarnessCatalog } from './harness-catalog'
import { useHarnessAvailability } from './use-harness-availability'
import {
  ComposerEffortColumn,
  ComposerPickerDaybreak,
  ComposerPickerSpeed,
} from './composer-model-options'
const accessIcon = {
  ask: LockKeyhole,
  'workspace-write': Pencil,
  auto: Sparkles,
  'full-access': LockKeyholeOpen,
  'read-only': Eye,
}
export type ComposerControlSlots = { model: ReactNode; access: ReactNode }

export function ComposerSettingsControls({
  value,
  disabled,
  onChange,
  modelSelectionDifficulty,
  onSelectDifficulty,
  modelOnly = false,
  directAccess = false,
  taskId,
  accessAgentId,
  renderControls,
  ...pickerProps
}: ComponentProps<typeof ComposerModelPicker> & {
  modelOnly?: boolean
  directAccess?: boolean
  taskId?: string
  accessAgentId?: string
  renderControls?: (controls: ComposerControlSlots) => ReactNode
  modelSelectionDifficulty?: string
  onSelectDifficulty?: (reasoning: string) => Promise<boolean>
}) {
  const uiText = useInterfaceText()

  const policySupported = useSelectedWorkspaceExact(
    (store) => store.snapshot?.permissionPolicySupported === true,
  )
  const parentTask = useSelectedWorkspaceExact((store) => {
    const parentId = store.workspace.tasks.find((task) => task.id === taskId)?.delegation
      ?.parentTaskId
    return parentId ? store.workspace.tasks.find((task) => task.id === parentId) : undefined
  })
  const checkoutId = useSelectedWorkspaceExact(
    (store) => store.workspace.tasks.find((task) => task.id === taskId)?.delegation?.checkoutId,
  )
  const workspaceAgents = useSelectedWorkspaceExact((store) => store.workspace.agents)
  const parentAgent = parentTask && resolveTaskAgent(parentTask, workspaceAgents)
  const readOnlyCheckout =
    !!checkoutId &&
    parentTask?.linkedCheckouts?.find((link) => link.id === checkoutId)?.access === 'read-only'
  const aboveParent = (next: typeof value) =>
    !!parentAgent && !permissionPolicyWithinCeiling(parentAgent, next, readOnlyCheckout)
  const aboveParentText = uiText(
    readOnlyCheckout
      ? 'Above the linked checkout access (Read only)'
      : 'Above the parent thread access ({access})',
    { access: parentAgent && uiText(permissionPolicyLabel(parentAgent)) },
  )
  const capabilities = permissionPolicyCapabilities(value.provider)
  const policy = effectivePermissionPolicy(value)
  const policyIssue = permissionPolicyIssue(value)
  const [open, setOpen] = useState(false)
  const { claudeAutoLimits } = useHarnessAvailability(
    pickerProps.repositoryId,
    open && !modelOnly && value.provider === 'claude',
    pickerProps.agents,
    false,
    pickerProps.sandboxed,
    { taskId },
  )
  const agentId = accessAgentId ?? pickerProps.selectedAgent?.id
  const autoLimit =
    value.provider === 'claude'
      ? claudeAutoLimits.get(agentId ? `agent:${agentId}` : 'harness:claude')
      : undefined
  const { catalog, liveCatalog, loading, error: catalogError } = useHarnessCatalog(value, !disabled)
  const options = loading || catalogError ? null : liveCatalog
  const selected =
    catalog?.models.find((model) => model.id === value.model) ??
    (!value.model ? catalog?.models.find((model) => model.isDefault) : undefined)
  const automatic = pickerProps.modelSelection === 'auto' || pickerProps.modelSelection === 'smart'
  const AccessIcon = accessIcon[value.permission]
  const locked = disabled
  const itemClass =
    'relative flex cursor-default select-none items-center rounded-[var(--radius-inner)] py-1.5 ps-3 pe-8 text-[length:var(--type-label-control-size)] text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] focus:bg-control-active/65 data-[checked]:bg-surface-selection data-[disabled]:pointer-events-none data-[disabled]:text-ink-disabled'
  const availableAccessModes = selectableAccessModes(
    value.permission,
    value.provider,
    value.acpInstallationId,
  ).filter((mode) => supportsAccess(value.provider, mode.id) || mode.id === value.permission)
  const access = !modelOnly && (
    <>
      <DropdownMenu.Root open={open} onOpenChange={setOpen}>
        <DropdownMenu.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            className={cn(
              'h-7 min-w-0 gap-1.5 rounded-full border border-transparent bg-transparent px-2 text-xs font-normal transition-colors',
              directAccess && 'max-w-44',
              policyIssue
                ? 'text-destructive hover:bg-destructive/10'
                : value.permission === 'full-access'
                  ? 'text-ink-secondary hover:bg-status-warning/10 hover:text-status-warning'
                  : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
            )}
            disabled={locked}
            aria-label={uiText('Configure thread permissions')}
            data-permission-trigger=""
            title={`${permissionPolicyLabel(value)} · ${permissionPolicySummary(value)}`}
          >
            <AccessIcon
              className={cn(
                'size-3.5 shrink-0',
                !policyIssue && value.permission === 'full-access'
                  ? 'text-status-warning opacity-90'
                  : 'opacity-85',
              )}
            />
            <span className="min-w-0 flex-1 truncate text-left">
              {permissionPolicyLabel(value)}
            </span>
            {!directAccess && <ChevronDown className="size-3 shrink-0 opacity-70" />}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="studio-menu-surface z-[var(--z-popover)] max-h-[var(--available-height)] w-80 max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
        >
          <DropdownMenu.Label className="px-3 py-1.5 text-xs font-medium text-ink-secondary">
            {uiText('Access mode')}
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            aria-label={uiText('Harness access')}
            value={permissionPolicyLabel(value) === 'Custom' ? 'custom' : value.permission}
            onValueChange={(permission) =>
              void onChange(
                selectPermissionPreset(
                  value,
                  decode(taskHarnessSchema.fields.permission, permission),
                ),
              )
            }
          >
            {availableAccessModes.map((mode) => {
              const ModeIcon = accessIcon[mode.id]
              const modeAboveParent = aboveParent(selectPermissionPreset(value, mode.id))
              return (
                <DropdownMenu.RadioItem
                  key={mode.id}
                  value={mode.id}
                  data-value={mode.id}
                  disabled={
                    !supportsAccess(value.provider, mode.id) ||
                    (mode.id === 'auto' && !!autoLimit) ||
                    modeAboveParent
                  }
                  className={cn(itemClass, 'gap-2.5')}
                >
                  <ModeIcon
                    className={cn(
                      'size-4 shrink-0',
                      mode.id === 'full-access' ? 'text-status-warning' : 'text-ink-secondary',
                    )}
                  />
                  <span className="min-w-0">
                    <span className="block">{mode.name}</span>
                    <span className="mt-0.5 block text-xs text-ink-secondary">
                      {modeAboveParent
                        ? aboveParentText
                        : mode.id === 'auto' && autoLimit
                          ? uiText(claudeAutoRestrictionText[autoLimit])
                          : mode.description}
                    </span>
                  </span>
                  <DropdownMenu.ItemIndicator className="absolute end-3">
                    <Check className="size-3.5" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              )
            })}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="mx-2 my-1.5 border-t border-border-hairline" />
          <DropdownMenu.Label className="px-3 py-1.5 text-xs font-medium text-ink-secondary">
            {uiText('Advanced')}
          </DropdownMenu.Label>
          <p className="px-3 py-1.5 text-xs text-ink-secondary">{permissionPolicySummary(value)}</p>
          {(value.approvalPolicy || value.sandboxMode) && (
            <DropdownMenu.Item
              className={itemClass}
              disabled={
                !policySupported || aboveParent(selectPermissionPreset(value, value.permission))
              }
              onSelect={() => void onChange(selectPermissionPreset(value, value.permission))}
            >
              {uiText('Reset to access mode')}
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger
              aria-label={uiText('Approval policy')}
              disabled={!policySupported}
              className={itemClass}
            >
              {uiText('Approval policy')}
              <span className="ms-auto ps-3 text-xs text-muted-foreground">
                {value.approvalPolicy
                  ? approvalPolicyNames[value.approvalPolicy]
                  : uiText('Inherit')}
              </span>
              <ChevronRight className="absolute end-2 size-3 rtl:rotate-180" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent
              sideOffset={8}
              collisionPadding={12}
              className="studio-menu-surface z-[var(--z-popover)] max-h-[var(--available-height)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
            >
              <DropdownMenu.RadioGroup
                aria-label={uiText('Approval policy')}
                value={value.approvalPolicy ?? ''}
                onValueChange={(approvalPolicy) =>
                  void onChange({
                    ...value,
                    approvalPolicy: approvalPolicy
                      ? decode(approvalPolicySchema, approvalPolicy)
                      : undefined,
                  })
                }
              >
                <DropdownMenu.RadioItem
                  value=""
                  disabled={aboveParent({ ...value, approvalPolicy: undefined })}
                  className={itemClass}
                >
                  Inherit from access mode
                  <DropdownMenu.ItemIndicator className="absolute end-3">
                    <Check size={14} />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
                {approvalPolicySchema.literals.map((id) => (
                  <DropdownMenu.RadioItem
                    key={id}
                    value={id}
                    disabled={
                      !capabilities.approvalPolicies.includes(id) ||
                      aboveParent({ ...value, approvalPolicy: id })
                    }
                    className={itemClass}
                  >
                    {approvalPolicyNames[id]}
                    {!capabilities.approvalPolicies.includes(id)
                      ? ' · Not supported'
                      : aboveParent({ ...value, approvalPolicy: id })
                        ? ' · Above parent access'
                        : ''}
                    <DropdownMenu.ItemIndicator className="absolute end-3">
                      <Check size={14} />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {capabilities.approvalDescription}
              </p>
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger
              aria-label={uiText('Sandbox')}
              disabled={!policySupported}
              className={itemClass}
            >
              {uiText('Sandbox')}
              <span className="ms-auto ps-3 text-xs text-muted-foreground">
                {value.sandboxMode ? sandboxModeNames[value.sandboxMode] : uiText('Inherit')}
              </span>
              <ChevronRight className="absolute end-2 size-3 rtl:rotate-180" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent
              sideOffset={8}
              collisionPadding={12}
              className="studio-menu-surface z-[var(--z-popover)] max-h-[var(--available-height)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
            >
              <DropdownMenu.RadioGroup
                aria-label={uiText('Sandbox')}
                value={value.sandboxMode ?? ''}
                onValueChange={(sandboxMode) =>
                  void onChange({
                    ...value,
                    sandboxMode: sandboxMode ? decode(sandboxModeSchema, sandboxMode) : undefined,
                  })
                }
              >
                <DropdownMenu.RadioItem
                  value=""
                  disabled={aboveParent({ ...value, sandboxMode: undefined })}
                  className={itemClass}
                >
                  Inherit from access mode
                  <DropdownMenu.ItemIndicator className="absolute end-3">
                    <Check size={14} />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
                {sandboxModeSchema.literals.map((id) => (
                  <DropdownMenu.RadioItem
                    key={id}
                    value={id}
                    disabled={
                      !capabilities.sandboxModes.includes(id) ||
                      aboveParent({ ...value, sandboxMode: id })
                    }
                    className={itemClass}
                  >
                    {sandboxModeNames[id]}
                    {!capabilities.sandboxModes.includes(id)
                      ? ' · Not supported'
                      : aboveParent({ ...value, sandboxMode: id })
                        ? ' · Above parent access'
                        : ''}
                    <DropdownMenu.ItemIndicator className="absolute end-3">
                      <Check size={14} />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {capabilities.sandboxDescription}
              </p>
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
          {!policySupported && (
            <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
              {permissionPolicyUpdateMessage}
            </p>
          )}
          {policyIssue && (
            <p role="alert" className="px-3 py-2 text-xs text-destructive">
              {policyIssue}. Clear the override to inherit.
            </p>
          )}
          {policySupported && policy.readOnly && (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {uiText('Read-only access takes precedence over approval and sandbox overrides.')}
            </p>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </>
  )
  const model = (
    <div role="group" aria-label="Model and reasoning" className="inline-flex min-w-0 max-w-full">
      <ComposerModelPicker
        {...pickerProps}
        modelsOnly={modelOnly}
        value={value}
        disabled={disabled}
        onChange={onChange}
        settings={
          <ComposerEffortColumn
            value={value}
            catalog={options}
            automatic={automatic}
            modes={!modelOnly}
            difficulty={modelSelectionDifficulty}
            onSelectDifficulty={onSelectDifficulty}
            onChange={onChange}
            disabled={disabled}
            loading={loading}
            error={catalogError}
          />
        }
        footer={
          !modelOnly && (
            <>
              {!automatic && (
                <ComposerPickerSpeed
                  value={value}
                  catalog={options}
                  onChange={onChange}
                  disabled={disabled}
                />
              )}
              {!directAccess && (
                <div className="-mr-1.5 ml-auto flex min-w-0 items-center">{access}</div>
              )}
              {!automatic && (
                <ComposerPickerDaybreak
                  value={value}
                  catalog={options}
                  onChange={onChange}
                  disabled={disabled}
                />
              )}
            </>
          )
        }
        effortLabel={
          automatic
            ? modelSelectionDifficulty || 'auto'
            : value.reasoning || selected?.defaultReasoning || ''
        }
        fast={!automatic && isFastServiceTier(value.serviceTier)}
      />
    </div>
  )
  return renderControls ? (
    renderControls({ model, access: directAccess ? access : null })
  ) : directAccess ? (
    <>
      {model}
      {access}
    </>
  ) : (
    model
  )
}
