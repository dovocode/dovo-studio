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
  permissionPolicySummary,
} from '@dovo/protocol'
import {
  approvalPolicyNames,
  sandboxModeNames,
  permissionPolicyUpdateMessage,
} from './permission-policy-fields'
import { Button } from './components/ui/button'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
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
  const capabilities = permissionPolicyCapabilities(value.provider)
  const policy = effectivePermissionPolicy(value)
  const policyIssue = permissionPolicyIssue(value)
  const [open, setOpen] = useState(false)
  const [hoveredAccess, setHoveredAccess] = useState<string | null>(null)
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
  const { catalog, loading, error: catalogError } = useHarnessCatalog(value, !disabled)
  const selected =
    catalog?.models.find((model) => model.id === value.model) ??
    (!value.model ? catalog?.models.find((model) => model.isDefault) : undefined)
  const automatic = pickerProps.modelSelection === 'auto' || pickerProps.modelSelection === 'smart'
  const AccessIcon = accessIcon[value.permission]
  const locked = disabled
  const itemClass =
    'relative flex cursor-default select-none items-center rounded-[var(--radius-inner)] py-1.5 pl-3 pr-8 text-[length:var(--type-label-control-size)] text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] focus:bg-control-active/65 data-[state=checked]:bg-surface-selection data-[disabled]:pointer-events-none data-[disabled]:text-ink-disabled'
  const availableAccessModes = selectableAccessModes(
    value.permission,
    value.provider,
    value.acpInstallationId,
  ).filter((mode) => supportsAccess(value.provider, mode.id) || mode.id === value.permission)
  const previewAccessMode =
    availableAccessModes.find((mode) => mode.id === hoveredAccess) ??
    availableAccessModes.find((mode) => mode.id === value.permission) ??
    availableAccessModes[0]
  const accessShortLabel = (modeId: string, name: string) => {
    switch (modeId) {
      case 'ask':
        return uiText('Ask')
      case 'workspace-write':
        return uiText('Workspace')
      case 'auto':
        return uiText('Auto')
      case 'full-access':
        return uiText('Full')
      case 'read-only':
        return uiText('Read')
      default:
        return name
    }
  }
  const access = !modelOnly && (
    <>
      <DropdownMenu.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setHoveredAccess(null)
        }}
      >
        <DropdownMenu.Trigger asChild>
          <Button
            type="button"
            variant={directAccess ? 'ghost' : 'outline'}
            className={
              directAccess
                ? `h-7 min-w-0 max-w-44 gap-1.5 rounded-[var(--radius-control)] px-2 text-xs font-normal transition-colors ${
                    policyIssue
                      ? 'text-destructive hover:bg-destructive/10'
                      : value.permission === 'full-access'
                        ? 'text-status-warning-fg hover:bg-control-hover/70'
                        : 'text-ink-secondary hover:bg-control-hover/70 hover:text-ink-primary'
                  }`
                : 'h-8 w-52 min-w-0 max-w-[65%] gap-2 text-[length:var(--type-label-control-size)] font-normal'
            }
            disabled={locked}
            aria-label="Configure thread permissions"
            title={`Agent access: ${permissionPolicyLabel(value)}`}
          >
            <AccessIcon
              className={
                directAccess
                  ? 'size-3.5 shrink-0 opacity-85'
                  : 'size-3.5 shrink-0 text-ink-secondary'
              }
            />
            <span className="min-w-0 flex-1 truncate text-left">
              {permissionPolicyLabel(value)}
            </span>
            {!directAccess && <ChevronDown className="size-4 shrink-0 text-ink-secondary" />}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            side="top"
            align={directAccess ? 'end' : 'start'}
            sideOffset={8}
            collisionPadding={12}
            className="studio-menu-surface z-[var(--z-popover)] max-h-[var(--radix-dropdown-menu-content-available-height)] w-80 max-w-[calc(100vw-24px)] overflow-y-auto rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
          >
            {directAccess ? (
              <div className="px-1.5 pb-1 pt-1">
                <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                  <DropdownMenu.Label className="text-[0.6875rem] font-medium uppercase tracking-wider text-ink-tertiary">
                    {uiText('Access mode')}
                  </DropdownMenu.Label>
                  <span className="text-[0.6875rem] text-ink-secondary">
                    {permissionPolicyLabel(value)}
                  </span>
                </div>
                <DropdownMenu.RadioGroup
                  aria-label="Harness access"
                  value={permissionPolicyLabel(value) === 'Custom' ? 'custom' : value.permission}
                  onValueChange={(permission) =>
                    void onChange(
                      selectPermissionPreset(
                        value,
                        decode(taskHarnessSchema.fields.permission, permission),
                      ),
                    )
                  }
                  className="grid auto-cols-fr grid-flow-col gap-1 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l1/75 p-1"
                >
                  {availableAccessModes.map((mode) => {
                    const ModeIcon = accessIcon[mode.id]
                    const modeDisabled =
                      !supportsAccess(value.provider, mode.id) ||
                      (mode.id === 'auto' && !!autoLimit)
                    return (
                      <DropdownMenu.RadioItem
                        key={mode.id}
                        value={mode.id}
                        data-value={mode.id}
                        aria-label={mode.name}
                        disabled={modeDisabled}
                        onMouseEnter={() => setHoveredAccess(mode.id)}
                        onMouseLeave={() => setHoveredAccess(null)}
                        onFocus={() => setHoveredAccess(mode.id)}
                        className="flex cursor-default select-none flex-col items-center justify-center gap-1 rounded-[var(--radius-inner)] px-1.5 py-2 text-[0.6875rem] font-medium text-ink-secondary outline-none transition-colors hover:bg-control-hover/70 hover:text-ink-primary focus:bg-control-hover/80 focus:text-ink-primary data-[state=checked]:bg-surface-l3 data-[state=checked]:text-ink-primary data-[state=checked]:shadow-xs data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                      >
                        <ModeIcon className="size-3.5 shrink-0" />
                        <span className="truncate">{accessShortLabel(mode.id, mode.name)}</span>
                      </DropdownMenu.RadioItem>
                    )
                  })}
                </DropdownMenu.RadioGroup>
                {previewAccessMode && (
                  <div
                    aria-live="polite"
                    className="mt-2 min-h-[3.25rem] rounded-[var(--radius-inner)] border border-border-hairline/70 bg-surface-l1/45 px-2.5 py-2"
                  >
                    <p className="text-xs font-medium text-ink-primary">{previewAccessMode.name}</p>
                    <p className="mt-0.5 text-[0.6875rem] leading-snug text-ink-secondary">
                      {previewAccessMode.id === 'auto' && autoLimit
                        ? uiText(claudeAutoRestrictionText[autoLimit])
                        : previewAccessMode.description}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <>
                <DropdownMenu.Label className="px-3 py-1.5 text-xs font-medium text-ink-secondary">
                  Access mode
                </DropdownMenu.Label>
                <DropdownMenu.RadioGroup
                  aria-label="Harness access"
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
                    return (
                      <DropdownMenu.RadioItem
                        key={mode.id}
                        value={mode.id}
                        data-value={mode.id}
                        disabled={
                          !supportsAccess(value.provider, mode.id) ||
                          (mode.id === 'auto' && !!autoLimit)
                        }
                        className={itemClass}
                      >
                        <span>
                          <span className="flex items-center gap-2">
                            <ModeIcon className="size-3.5 text-muted-foreground" />
                            {mode.name}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {mode.id === 'auto' && autoLimit
                              ? uiText(claudeAutoRestrictionText[autoLimit])
                              : mode.description}
                          </span>
                        </span>
                        <DropdownMenu.ItemIndicator className="absolute right-3">
                          <Check className="size-3.5" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    )
                  })}
                </DropdownMenu.RadioGroup>
              </>
            )}
            <DropdownMenu.Separator className="mx-2 my-1.5 border-t border-border-hairline" />
            <DropdownMenu.Label className="px-3 py-1.5 text-xs font-medium text-ink-secondary">
              {uiText('Advanced')}
            </DropdownMenu.Label>
            <p className="px-3 py-1.5 text-xs text-ink-secondary">
              {permissionPolicySummary(value)}
            </p>
            {(value.approvalPolicy || value.sandboxMode) && (
              <DropdownMenu.Item
                className={itemClass}
                disabled={!policySupported}
                onSelect={() => void onChange(selectPermissionPreset(value, value.permission))}
              >
                Reset to access mode
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger
                aria-label="Approval policy"
                disabled={!policySupported}
                className={itemClass}
              >
                Approval policy
                <span className="ml-auto pl-3 text-xs text-muted-foreground">
                  {value.approvalPolicy ? approvalPolicyNames[value.approvalPolicy] : 'Inherit'}
                </span>
                <ChevronRight className="absolute right-2 size-3" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent
                  sideOffset={8}
                  collisionPadding={12}
                  className="studio-menu-surface z-[var(--z-popover)] w-80 rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
                >
                  <DropdownMenu.RadioGroup
                    aria-label="Approval policy"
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
                    <DropdownMenu.RadioItem value="" className={itemClass}>
                      Inherit from access mode
                      <DropdownMenu.ItemIndicator className="absolute right-3">
                        <Check size={14} />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                    {approvalPolicySchema.literals.map((id) => (
                      <DropdownMenu.RadioItem
                        key={id}
                        value={id}
                        disabled={!capabilities.approvalPolicies.includes(id)}
                        className={itemClass}
                      >
                        {approvalPolicyNames[id]}
                        {capabilities.approvalPolicies.includes(id) ? '' : ' · Not supported'}
                        <DropdownMenu.ItemIndicator className="absolute right-3">
                          <Check size={14} />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {capabilities.approvalDescription}
                  </p>
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger
                aria-label="Sandbox"
                disabled={!policySupported}
                className={itemClass}
              >
                Sandbox
                <span className="ml-auto pl-3 text-xs text-muted-foreground">
                  {value.sandboxMode ? sandboxModeNames[value.sandboxMode] : 'Inherit'}
                </span>
                <ChevronRight className="absolute right-2 size-3" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent
                  sideOffset={8}
                  collisionPadding={12}
                  className="studio-menu-surface z-[var(--z-popover)] w-80 rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
                >
                  <DropdownMenu.RadioGroup
                    aria-label="Sandbox"
                    value={value.sandboxMode ?? ''}
                    onValueChange={(sandboxMode) =>
                      void onChange({
                        ...value,
                        sandboxMode: sandboxMode
                          ? decode(sandboxModeSchema, sandboxMode)
                          : undefined,
                      })
                    }
                  >
                    <DropdownMenu.RadioItem value="" className={itemClass}>
                      Inherit from access mode
                      <DropdownMenu.ItemIndicator className="absolute right-3">
                        <Check size={14} />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                    {sandboxModeSchema.literals.map((id) => (
                      <DropdownMenu.RadioItem
                        key={id}
                        value={id}
                        disabled={!capabilities.sandboxModes.includes(id)}
                        className={itemClass}
                      >
                        {sandboxModeNames[id]}
                        {capabilities.sandboxModes.includes(id) ? '' : ' · Not supported'}
                        <DropdownMenu.ItemIndicator className="absolute right-3">
                          <Check size={14} />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {capabilities.sandboxDescription}
                  </p>
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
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
                Read-only access takes precedence over approval and sandbox overrides.
              </p>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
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
            catalog={catalog}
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
                <ComposerPickerDaybreak
                  value={value}
                  catalog={catalog}
                  onChange={onChange}
                  disabled={disabled}
                />
              )}
              {!automatic && (
                <ComposerPickerSpeed
                  value={value}
                  catalog={catalog}
                  onChange={onChange}
                  disabled={disabled}
                />
              )}
              {!directAccess && (
                <div className="flex min-h-8 items-center justify-between gap-3">
                  <span className="text-xs text-ink-secondary">Access</span>
                  {access}
                </div>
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
