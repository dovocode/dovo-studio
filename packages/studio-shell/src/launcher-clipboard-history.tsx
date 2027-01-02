import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ReactNode, type Ref } from 'react'
import {
  AlignLeft,
  BookmarkPlus,
  Braces,
  Check,
  CheckSquare,
  Cloud,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Globe,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { Badge, Button, Checkbox, ChoicePicker, Input, Textarea } from '@dovo/studio-ui'
import type { PaletteRequest, PaletteState } from '@dovo/protocol'
import {
  formatClipLabel,
  formatClipSize,
  formatRelativeTime,
  maskSecretClip,
  readClipboardPrivacyPrefs,
  writeClipboardPrivacyPrefs,
  type ClipAnalysis,
  type ClipboardPrivacyPrefs,
  type ClipKind,
} from './launcher-clipboard-helpers'
import {
  QUICK_CLIP_TRANSFORMS,
  applyQuickClipTransform,
  formatClipRemainingTtl,
  type QuickClipTransformId,
} from './launcher-refinements'
import { launcherUtilities } from './launcher-utilities'

export const CLIPBOARD_HISTORY_FILTERS = [
  'All',
  'Pinned',
  'Links',
  'Code',
  'Colors',
  'Shared',
] as const
export type ClipboardHistoryFilter = (typeof CLIPBOARD_HISTORY_FILTERS)[number]

export type ClipboardRowMeta = {
  source: string
  created: number
  shared: boolean
  expires?: number
  analysis: ClipAnalysis
}

export function ClipboardTypeGlyph({
  analysis,
  selected,
}: {
  analysis: ClipAnalysis
  selected?: boolean
}) {
  return (
    <span
      className={
        'flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border transition-colors ' +
        (selected
          ? 'border-border-default bg-surface-l3 text-ink-primary'
          : 'border-border-hairline bg-surface-l2/80 text-ink-secondary')
      }
      aria-hidden="true"
    >
      {analysis.color ? (
        <span
          className="size-3.5 rounded-[3px] border border-border-default shadow-xs"
          style={{ backgroundColor: analysis.color }}
        />
      ) : analysis.kind === 'json' ? (
        <Braces size={12.5} className="text-status-info" />
      ) : analysis.kind === 'url' ? (
        <Globe size={12.5} className="text-status-info" />
      ) : analysis.kind === 'code' ? (
        <Code2 size={12.5} className="text-ink-accent" />
      ) : (
        <AlignLeft size={12.5} className="text-ink-secondary" />
      )}
    </span>
  )
}

function ClipKindBadgeIcon({ kind, color }: { kind: ClipKind; color?: string }) {
  if (color) {
    return (
      <span
        className="size-2.5 shrink-0 rounded-[2px] border border-border-default"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
    )
  }
  if (kind === 'json') return <Braces size={11} className="text-status-info" aria-hidden="true" />
  if (kind === 'url') return <Globe size={11} className="text-status-info" aria-hidden="true" />
  if (kind === 'code') return <Code2 size={11} className="text-ink-accent" aria-hidden="true" />
  return <AlignLeft size={11} className="text-ink-secondary" aria-hidden="true" />
}

export function ClipboardSyncToggle({
  active,
  open,
  onToggle,
}: {
  active: boolean
  open: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={active ? 'Encrypted clipboard sync is on' : 'Sync copies across paired devices'}
      title={active ? 'Automatic encrypted sync · On' : 'Sync copies across paired devices'}
      className={
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border px-2 text-micro font-medium transition-colors duration-[var(--motion-instant)] ' +
        (open
          ? 'border-border-default bg-surface-l3 text-ink-primary'
          : active
            ? 'border-status-success-border/60 bg-status-success-soft/50 text-ink-primary hover:bg-status-success-soft'
            : 'border-border-hairline bg-surface-l2/60 text-ink-secondary hover:border-border-default hover:bg-control-hover hover:text-ink-primary')
      }
      onClick={onToggle}
    >
      <RefreshCw
        size={11.5}
        className={active ? 'text-status-success' : 'text-ink-tertiary'}
        aria-hidden="true"
      />
      <span>{active ? 'Sync on' : 'Sync'}</span>
    </button>
  )
}

export function ClipboardSyncPanel({
  state,
  submit,
  onClose,
}: {
  state: PaletteState
  submit: (request: PaletteRequest) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const [selection, choose] = useState('')
  const selected = state.machines.find((m) => m.id === selection) ?? state.machines[0]
  const machine = selected?.id ?? ''
  const supportsAuto = selected?.autoSync === true
  const [phrase, setPhrase] = useState('')
  const [manual, setManual] = useState(false)

  return (
    <section
      aria-label="Clipboard sync settings"
      className="border-b border-border-hairline bg-surface-l1/85 px-3.5 py-2.5 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium text-ink-primary">
            {state.syncId
              ? 'Automatic encrypted sync · On'
              : state.settings.selectiveSync
                ? 'Share selected copies across computers'
                : 'Sync copies across paired devices'}
          </p>
          <p className="text-micro leading-snug text-ink-tertiary">
            {supportsAuto
              ? 'Paired devices share an encrypted sync key automatically through your computer.'
              : 'Use the same paired runtime and separate passphrase on each desktop.'}{' '}
            {state.settings.selectiveSync
              ? 'Select local copies to share them.'
              : 'New copies sync automatically.'}
          </p>
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Close sync panel"
          className="size-6 shrink-0 text-ink-tertiary hover:text-ink-primary"
          onClick={onClose}
        >
          <X size={13} />
        </Button>
      </div>
      <div className="mt-2">
        {state.syncId ? (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-micro"
            onClick={() => submit({ action: 'sync', machine: '', passphrase: '' })}
          >
            Stop sync
          </Button>
        ) : state.machines.length ? (
          <div className="flex flex-wrap items-center gap-2">
            {state.machines.length > 1 && (
              <div className="min-w-36 shrink-0">
                <ChoicePicker
                  value={machine}
                  aria-label={uiText('Sync computer')}
                  onValueChange={choose}
                >
                  {state.machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </ChoicePicker>
              </div>
            )}
            {supportsAuto && !manual ? (
              <>
                <Button
                  size="sm"
                  className="h-7 px-2.5 text-micro"
                  onClick={() => submit({ action: 'sync', machine, passphrase: '' })}
                >
                  Turn on automatic sync
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-micro text-ink-tertiary"
                  onClick={() => setManual(true)}
                >
                  Use custom passphrase
                </Button>
              </>
            ) : (
              <>
                <Input
                  aria-label="Sync passphrase"
                  type="password"
                  autoComplete="new-password"
                  placeholder="16+ character passphrase"
                  className="h-7 min-w-44 flex-1 text-xs"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                />
                <Button
                  size="sm"
                  className="h-7 px-2.5 text-micro"
                  disabled={phrase.trim().length < 16}
                  onClick={() => {
                    submit({ action: 'sync', machine, passphrase: phrase })
                    setPhrase('')
                  }}
                >
                  Unlock
                </Button>
                {supportsAuto && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-micro text-ink-tertiary"
                    onClick={() => setManual(false)}
                  >
                    Use automatic sync
                  </Button>
                )}
              </>
            )}
          </div>
        ) : (
          <p className="text-micro text-ink-tertiary">
            Connect an updated Dovo computer to enable sync.
          </p>
        )}
      </div>
    </section>
  )
}

export function ClipboardFilterBar({
  filter,
  counts,
  selectMode,
  selectedCount,
  onFilterChange,
  onToggleSelectMode,
}: {
  filter: ClipboardHistoryFilter
  counts: Record<ClipboardHistoryFilter, number>
  selectMode: boolean
  selectedCount: number
  onFilterChange: (next: ClipboardHistoryFilter) => void
  onToggleSelectMode: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l1/60 px-3 py-1.5">
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {CLIPBOARD_HISTORY_FILTERS.map((item) => {
          const active = filter === item
          return (
            <button
              key={item}
              type="button"
              aria-pressed={active}
              className={
                'inline-flex h-6 shrink-0 items-center gap-1 rounded-[var(--radius-pill)] border px-2 text-micro tabular-nums transition-colors duration-[var(--motion-instant)] ' +
                (active
                  ? 'border-ink-accent/35 bg-surface-selection font-medium text-ink-primary'
                  : 'border-transparent text-ink-secondary hover:bg-control-hover hover:text-ink-primary')
              }
              onClick={() => onFilterChange(item)}
            >
              <span>{item}</span>
              <span
                className={
                  'font-mono text-micro ' + (active ? 'text-ink-primary/80' : 'text-ink-tertiary')
                }
              >
                {counts[item]}
              </span>
            </button>
          )
        })}
      </div>
      <button
        type="button"
        aria-pressed={selectMode}
        className={
          'inline-flex h-6 shrink-0 items-center gap-1 rounded-[var(--radius-control)] border px-2 text-micro font-medium transition-colors duration-[var(--motion-instant)] ' +
          (selectMode
            ? 'border-ink-accent/35 bg-surface-selection text-ink-primary'
            : 'border-border-hairline bg-surface-l2/50 text-ink-secondary hover:border-border-default hover:bg-control-hover hover:text-ink-primary')
        }
        onClick={onToggleSelectMode}
      >
        <CheckSquare size={11.5} aria-hidden="true" />
        <span>
          {selectMode
            ? selectedCount > 0
              ? `Done (${selectedCount})`
              : uiText('Done')
            : uiText('Select')}
        </span>
      </button>
    </div>
  )
}

export function ClipboardBatchBar({
  selectedCount,
  canShare,
  confirmingShare,
  onCopyCombined,
  onDiffTwo,
  onSendToNotes,
  onTransform,
  onShare,
  onClear,
}: {
  selectedCount: number
  canShare: boolean
  confirmingShare: boolean
  onCopyCombined: () => void
  onDiffTwo: () => void
  onSendToNotes: () => void
  onTransform: () => void
  onShare: () => void
  onClear: () => void
}) {
  const uiText = useInterfaceText()

  if (selectedCount === 0) {
    return (
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/35 px-3.5 py-1.5 text-micro text-ink-secondary">
        <span>Choose copies to combine, diff, transform, or share.</span>
        <button
          type="button"
          className="text-ink-tertiary transition-colors hover:text-ink-primary"
          onClick={onClear}
        >
          {uiText('Cancel')}
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-l2/45 px-3 py-1.5">
      <Button size="sm" variant="outline" className="h-6 px-2 text-micro" onClick={onCopyCombined}>
        <Copy size={11.5} /> Copy {selectedCount} combined
      </Button>
      {selectedCount === 2 && (
        <Button size="sm" variant="outline" className="h-6 px-2 text-micro" onClick={onDiffTwo}>
          Diff 2 copies
        </Button>
      )}
      <Button size="sm" variant="outline" className="h-6 px-2 text-micro" onClick={onSendToNotes}>
        Send to Notes
      </Button>
      <Button size="sm" variant="outline" className="h-6 px-2 text-micro" onClick={onTransform}>
        Transform {selectedCount}
      </Button>
      {canShare && (
        <Button size="sm" variant="outline" className="h-6 px-2 text-micro" onClick={onShare}>
          {confirmingShare ? 'Confirm share' : 'Share selected'}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto h-6 px-2 text-micro text-ink-tertiary"
        onClick={onClear}
      >
        {uiText('Clear')}
      </Button>
    </div>
  )
}

export function ClipboardHistoryRow({
  titleNode,
  detail,
  meta,
  pinned,
  selected,
  selectMode,
  checked,
  buttonRef,
  onSelect,
  onActivate,
  onToggleCheck,
}: {
  titleNode: ReactNode
  detail: string
  meta: ClipboardRowMeta
  pinned: boolean
  selected: boolean
  selectMode: boolean
  checked: boolean
  buttonRef: Ref<HTMLButtonElement>
  onSelect: () => void
  onActivate: () => void
  onToggleCheck: (next: boolean) => void
}) {
  const isMonoTitle =
    meta.analysis.kind === 'json' || meta.analysis.kind === 'code' || meta.analysis.kind === 'color'
  const isSecret = Boolean(meta.analysis.secret)
  const maskSecrets = isSecret && readClipboardPrivacyPrefs().maskSecrets

  return (
    <>
      {selectMode && (
        <div className="flex shrink-0 items-center pl-0.5">
          <Checkbox
            aria-label="Select copy"
            checked={checked}
            onCheckedChange={(v) => onToggleCheck(Boolean(v))}
          />
        </div>
      )}
      <button
        type="button"
        ref={buttonRef}
        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left outline-none"
        onMouseMove={onSelect}
        onClick={() => {
          if (selectMode) {
            onSelect()
            onToggleCheck(!checked)
          } else {
            onActivate()
          }
        }}
        onFocus={onSelect}
      >
        <ClipboardTypeGlyph analysis={meta.analysis} selected={selected} />
        <span className="min-w-0 flex-1">
          <span
            className={
              'block truncate leading-[17px] text-ink-primary ' +
              (isMonoTitle || maskSecrets
                ? 'font-mono text-xs font-medium'
                : 'text-control font-medium tracking-[-0.01em]')
            }
          >
            {maskSecrets
              ? `${meta.analysis.secret!.maskedPreview} (${meta.analysis.secret!.provider})`
              : titleNode}
          </span>
          <span className="block truncate text-micro leading-[14px] text-ink-tertiary">
            {detail}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 pr-0.5 text-ink-tertiary">
          {isSecret && (
            <ShieldAlert size={11} className="text-status-warning" aria-label="Secret detected" />
          )}
          <span
            className={
              'rounded px-1 py-px text-micro font-medium ' +
              (meta.shared
                ? 'bg-status-info/15 text-status-info'
                : 'bg-surface-l2 text-ink-tertiary')
            }
          >
            {meta.shared ? 'Synced' : 'Local'}
          </span>
          {pinned && <Pin size={11} className="text-ink-accent" aria-label="Pinned copy" />}
        </span>
      </button>
    </>
  )
}

export function ClipboardInspectorPane({
  rawText,
  meta,
  pinned,
  prettyJson,
  editingText,
  canSaveSnippet,
  savedSnippet,
  mac,
  onTogglePrettyJson,
  onCopyText,
  onStartEdit,
  onChangeEdit,
  onSaveEdit,
  onCancelEdit,
  onAskAi,
  onStartThread,
  onTransform,
  onTogglePin,
  onSaveSnippet,
  onForget,
}: {
  rawText: string
  meta: ClipboardRowMeta
  pinned: boolean
  prettyJson: boolean
  editingText: string | undefined
  canSaveSnippet: boolean
  savedSnippet: boolean
  mac: boolean
  onTogglePrettyJson: () => void
  onCopyText: (value: string) => void
  onStartEdit: () => void
  onChangeEdit: (value: string) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
  onAskAi: () => void
  onStartThread: () => void
  onTransform: () => void
  onTogglePin: () => void
  onSaveSnippet: () => void
  onForget: () => void
}) {
  const uiText = useInterfaceText()

  const { analysis } = meta
  const isEditing = editingText !== undefined
  const [privacy, setPrivacy] = useState<ClipboardPrivacyPrefs>(readClipboardPrivacyPrefs)
  const [revealedSecret, setRevealedSecret] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [excludedAppDraft, setExcludedAppDraft] = useState('')
  const [transformError, setTransformError] = useState('')
  const [transformedLabel, setTransformedLabel] = useState('')
  const isMaskedSecret = Boolean(analysis.secret && privacy.maskSecrets && !revealedSecret)
  const displayRaw = isMaskedSecret ? maskSecretClip(rawText) : rawText
  const displayCode =
    !isMaskedSecret && prettyJson && analysis.prettyJson ? analysis.prettyJson : displayRaw
  const isCodeLike = analysis.kind === 'json' || analysis.kind === 'code'
  const ttlBadge = formatClipRemainingTtl({
    created: meta.created,
    shared: meta.shared,
    expires: meta.expires,
    autoExpireMinutes: privacy.autoExpireMinutes,
    pinned,
  })
  const runQuickTransform = (kind: QuickClipTransformId, label: string) => {
    const result = applyQuickClipTransform(rawText, kind)
    if (!result.ok) {
      setTransformError(`${label}: ${result.error}`)
      return
    }
    setTransformError('')
    setTransformedLabel(label)
    onCopyText(result.value)
  }
  const updatePrivacy = (next: ClipboardPrivacyPrefs) => {
    setPrivacy(next)
    writeClipboardPrivacyPrefs(next)
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Badge
            variant="secondary"
            className="inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-micro font-medium"
          >
            <ClipKindBadgeIcon kind={analysis.kind} color={analysis.color} />
            <span>{formatClipLabel(analysis.kind)}</span>
          </Badge>
          {analysis.secret && (
            <Badge
              variant="outline"
              className="inline-flex shrink-0 items-center gap-1 border-status-warning/50 px-1.5 py-0.5 text-micro text-status-warning"
            >
              <ShieldAlert size={10} aria-hidden="true" />
              <span>{analysis.secret.provider}</span>
            </Badge>
          )}
          {pinned && (
            <span className="inline-flex items-center gap-0.5 text-micro font-medium text-ink-accent">
              <Pin size={10} aria-hidden="true" /> {uiText('Pinned')}
            </span>
          )}
          <Badge
            variant="outline"
            className={
              'inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-micro font-normal ' +
              (meta.shared ? 'border-status-info/40 text-status-info' : 'text-ink-tertiary')
            }
          >
            {meta.shared && <Cloud size={10} aria-hidden="true" />}
            <span>{meta.shared ? 'Synced' : 'Local only'}</span>
          </Badge>
          {ttlBadge && (
            <Badge
              variant="secondary"
              className="shrink-0 px-1.5 py-0.5 font-mono text-micro font-normal tabular-nums text-ink-secondary"
            >
              {ttlBadge}
            </Badge>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {analysis.secret && !isEditing && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-micro"
              aria-pressed={revealedSecret}
              onClick={() => setRevealedSecret((v) => !v)}
            >
              {revealedSecret ? <EyeOff size={11} /> : <Eye size={11} />}
              {revealedSecret ? 'Mask' : 'Reveal'}
            </Button>
          )}
          <Button
            size="sm"
            variant={privacyOpen ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
            aria-expanded={privacyOpen}
            onClick={() => setPrivacyOpen((v) => !v)}
          >
            {uiText('Privacy')}
          </Button>
          {analysis.prettyJson && !isEditing && !isMaskedSecret && (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
                onClick={onTogglePrettyJson}
              >
                {prettyJson ? 'Raw' : 'Pretty'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 gap-1 px-2 text-micro"
                onClick={() => onCopyText(analysis.prettyJson!)}
              >
                <Copy size={11} /> Copy pretty
              </Button>
            </>
          )}
          {analysis.kind === 'url' && !isEditing && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-micro"
              onClick={() => onCopyText(rawText)}
            >
              <Copy size={11} /> Copy URL
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3.5">
        {privacyOpen && (
          <div className="mb-3 space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l1/80 p-2.5 text-micro">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="font-medium text-ink-primary">Auto-mask detected secrets</span>
              <Checkbox
                checked={privacy.maskSecrets}
                onCheckedChange={(checked) =>
                  updatePrivacy({ ...privacy, maskSecrets: Boolean(checked) })
                }
              />
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-secondary">Auto-expire unpinned clips</span>
              <div className="flex items-center gap-1">
                {([null, 15, 60, 1440] as const).map((mins) => (
                  <Button
                    key={String(mins)}
                    size="sm"
                    variant={privacy.autoExpireMinutes === mins ? 'secondary' : 'ghost'}
                    className="h-5 px-1.5 text-micro"
                    onClick={() => updatePrivacy({ ...privacy, autoExpireMinutes: mins })}
                  >
                    {mins === null ? 'Off' : mins === 15 ? '15m' : mins === 60 ? '1h' : '24h'}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <span className="block text-ink-secondary">Excluded password-manager apps</span>
              <div className="flex flex-wrap gap-1">
                {privacy.excludedApps.map((app) => (
                  <span
                    key={app}
                    className="inline-flex items-center gap-1 rounded bg-surface-l2 px-1.5 py-0.5 text-micro text-ink-primary"
                  >
                    {app}
                    <button
                      type="button"
                      aria-label={`Remove ${app}`}
                      onClick={() =>
                        updatePrivacy({
                          ...privacy,
                          excludedApps: privacy.excludedApps.filter((item) => item !== app),
                        })
                      }
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
              <form
                className="flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault()
                  const trimmedApp = excludedAppDraft.trim()
                  if (!trimmedApp || privacy.excludedApps.includes(trimmedApp)) return
                  updatePrivacy({
                    ...privacy,
                    excludedApps: [...privacy.excludedApps, trimmedApp],
                  })
                  setExcludedAppDraft('')
                }}
              >
                <Input
                  aria-label="Add excluded app"
                  placeholder="Add app name…"
                  value={excludedAppDraft}
                  onChange={(e) => setExcludedAppDraft(e.target.value)}
                  className="h-6 flex-1 text-micro"
                />
                <Button type="submit" size="sm" variant="outline" className="h-6 px-2 text-micro">
                  {uiText('Add')}
                </Button>
              </form>
            </div>
          </div>
        )}
        {isEditing ? (
          <div className="flex h-full flex-col gap-2">
            <Textarea
              autoFocus
              aria-label="Edit copy before copying"
              className="min-h-40 flex-1 resize-none font-mono text-xs leading-relaxed"
              value={editingText}
              onChange={(e) => onChangeEdit(e.target.value)}
            />
            <div className="flex items-center gap-1.5">
              <Button size="sm" className="h-6 gap-1 px-2.5 text-micro" onClick={onSaveEdit}>
                <Copy size={11.5} /> Copy edited
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro"
                onClick={onCancelEdit}
              >
                {uiText('Cancel')}
              </Button>
            </div>
          </div>
        ) : analysis.color ? (
          (() => {
            const colorUtils = launcherUtilities(analysis.color)
            const formatItems = colorUtils.filter((u) => !u.id.includes('contrast')).slice(0, 4)
            const contrastItem = colorUtils.find((u) => u.id.includes('contrast'))
            return (
              <div className="space-y-3">
                <div className="overflow-hidden rounded-[var(--radius-card)] border border-border-default bg-surface-l0">
                  <div
                    className="h-24 w-full border-b border-border-hairline"
                    style={{ backgroundColor: analysis.color }}
                  />
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="font-mono text-xs font-semibold text-ink-primary">
                      {analysis.color}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 px-2 text-micro"
                      onClick={() => onCopyText(analysis.color!)}
                    >
                      <Copy size={11} /> {uiText('Copy')}
                    </Button>
                  </div>
                </div>
                {formatItems.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-ink-tertiary">Formats</p>
                    <div className="grid grid-cols-1 gap-1">
                      {formatItems.map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          className="flex items-center justify-between gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l0/70 px-2.5 py-1.5 text-left transition-colors hover:border-border-default hover:bg-control-hover"
                          onClick={() => onCopyText(fmt.value)}
                        >
                          <span className="truncate font-mono text-micro text-ink-primary">
                            {fmt.value}
                          </span>
                          <Copy
                            size={11}
                            className="shrink-0 text-ink-tertiary"
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {contrastItem && (
                  <p className="text-micro leading-snug text-ink-tertiary">
                    <span className="font-medium text-ink-secondary">Contrast:</span>{' '}
                    {contrastItem.value}
                  </p>
                )}
              </div>
            )
          })()
        ) : isCodeLike ? (
          <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l0/85 p-3">
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-[1.6] text-ink-primary">
              {displayCode}
            </pre>
          </div>
        ) : analysis.kind === 'url' ? (
          <div className="space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l0/75 p-3">
            <p className="break-all font-mono text-xs leading-relaxed text-ink-primary">
              {displayRaw}
            </p>
            {analysis.hostname && (
              <p className="flex items-center gap-1.5 text-micro text-ink-tertiary">
                <Globe size={11} aria-hidden="true" />
                <span className="truncate">{analysis.hostname}</span>
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l0/65 p-3">
            <p className="whitespace-pre-wrap break-words text-control leading-relaxed text-ink-primary">
              {displayRaw}
            </p>
          </div>
        )}
      </div>

      {!isEditing && !isMaskedSecret && (
        <div
          aria-label="Quick text transforms"
          className="space-y-1 border-t border-border-hairline bg-surface-l1/40 px-3 py-1.5"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-micro font-medium text-ink-tertiary">Copy as:</span>
            {QUICK_CLIP_TRANSFORMS.map((transform) => (
              <Button
                key={transform.id}
                type="button"
                size="sm"
                variant="ghost"
                className="h-5 px-1.5 text-micro text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
                onClick={() => runQuickTransform(transform.id, transform.label)}
              >
                {transform.label}
              </Button>
            ))}
          </div>
          {transformError && (
            <p role="alert" className="text-micro text-destructive">
              {transformError}
            </p>
          )}
          {transformedLabel && !transformError && (
            <p role="status" className="text-micro text-status-success">
              Copied ({transformedLabel})
            </p>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-1 border-t border-border-hairline bg-surface-l1/60 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-0.5">
          {!isEditing && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
              onClick={onStartEdit}
            >
              <Pencil size={11.5} />
              <span>{uiText('Edit')}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label="Ask about this copy"
            title={`Ask Quick AI (${mac ? '⌘↵' : 'Ctrl+↵'})`}
            className="h-6 gap-1 px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
            onClick={onAskAi}
          >
            <Sparkles size={11.5} />
            <span>Ask AI</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
            onClick={onStartThread}
          >
            <MessageSquarePlus size={11.5} />
            <span>{uiText('Thread')}</span>
          </Button>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 border-l border-border-hairline pl-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Transform copy"
            title="Transform copy"
            className="size-6 text-ink-secondary hover:text-ink-primary"
            onClick={onTransform}
          >
            <Wand2 size={12.5} />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={pinned ? 'Unpin copy' : 'Pin copy'}
            title={pinned ? 'Unpin copy' : 'Pin copy'}
            className={
              'size-6 ' +
              (pinned
                ? 'text-ink-accent hover:text-ink-accent'
                : 'text-ink-secondary hover:text-ink-primary')
            }
            onClick={onTogglePin}
          >
            {pinned ? <PinOff size={12.5} /> : <Pin size={12.5} />}
          </Button>
          {canSaveSnippet && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Save as snippet"
              title={savedSnippet ? 'Saved to Snippets' : 'Save as snippet'}
              className={
                'size-6 ' +
                (savedSnippet
                  ? 'text-status-success hover:text-status-success'
                  : 'text-ink-secondary hover:text-ink-primary')
              }
              onClick={onSaveSnippet}
            >
              {savedSnippet ? <Check size={12.5} /> : <BookmarkPlus size={12.5} />}
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Forget copy"
            title="Delete from history"
            className="size-6 text-ink-secondary hover:text-status-danger"
            onClick={onForget}
          >
            <Trash2 size={12.5} />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-border-hairline bg-surface-l2/35 px-3.5 py-2 text-micro">
        <span className="text-ink-tertiary">{uiText('Source')}</span>
        <span className="truncate text-right font-medium text-ink-primary">{meta.source}</span>
        <span className="text-ink-tertiary">{uiText('Type')}</span>
        <span className="truncate text-right font-medium text-ink-primary">
          {analysis.hostname ? `URL · ${analysis.hostname}` : formatClipLabel(analysis.kind)}
        </span>
        <span className="text-ink-tertiary">{uiText('Size')}</span>
        <span className="truncate text-right font-medium tabular-nums text-ink-primary">
          {formatClipSize(analysis)}
        </span>
        <span className="text-ink-tertiary">{uiText('Copied')}</span>
        <span
          className="truncate text-right font-medium text-ink-primary"
          title={new Date(meta.created).toLocaleString()}
        >
          {formatRelativeTime(meta.created)} · {meta.shared ? 'Shared' : 'Local'}
        </span>
      </div>
    </>
  )
}
