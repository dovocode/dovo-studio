import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Eye, EyeOff, KeyRound, Lock, Trash2, Type } from 'lucide-react'
import { Button, Input, cn } from '@dovo/studio-ui'
import { duplicateSecretNames, maskSecretValue, type PastedSecret } from './pasted-secrets'

export function PastedSecretsBar({
  secrets,
  supported,
  busy,
  error,
  onRename,
  onRemove,
  onPasteAsText,
  onSecureAll,
}: {
  secrets: readonly PastedSecret[]
  supported: boolean
  busy: boolean
  error: string
  onRename: (id: string, name: string) => void
  onRemove: (id: string) => void
  onPasteAsText: (secret: PastedSecret) => void
  onSecureAll: () => void
}) {
  const uiText = useInterfaceText()

  const [activeId, setActiveId] = useState<string | null>(null)
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(new Set())

  if (!secrets.length) return null

  const duplicates = duplicateSecretNames(secrets)
  const invalidName = secrets.some(
    (item) => !/^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/.test(item.name.trim()),
  )
  const active = secrets.find((item) => item.id === activeId) ?? null
  const canSecure = supported && !busy && duplicates.size === 0 && !invalidName

  return (
    <div
      role="region"
      aria-label="Pasted secrets review"
      className="rounded-xl border border-status-warning/35 bg-status-warning/8 px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <KeyRound size={13} className="text-status-warning" aria-hidden="true" />
          {secrets.length === 1
            ? '1 pasted secret held out of chat'
            : `${secrets.length} pasted secrets held out of chat`}
        </span>
        <div className="flex flex-1 flex-wrap items-center gap-1.5">
          {secrets.map((secret) => {
            const isDup = duplicates.has(secret.name.trim().toLowerCase())
            const selected = active?.id === secret.id
            return (
              <button
                key={secret.id}
                type="button"
                aria-expanded={selected}
                onClick={() => setActiveId(selected ? null : secret.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-micro transition-colors',
                  isDup
                    ? 'border-destructive/60 bg-destructive/10 text-destructive'
                    : selected
                      ? 'border-primary bg-primary/12 text-foreground'
                      : 'border-border-default bg-background/80 text-foreground hover:bg-muted',
                )}
              >
                <span>{secret.name || 'Unnamed'}</span>
                <span className="text-micro text-muted-foreground">{secret.provider}</span>
              </button>
            )
          })}
        </div>
        <Button
          type="button"
          size="sm"
          variant="default"
          className="h-6 px-2.5 text-micro"
          disabled={!canSecure}
          title={
            !supported
              ? 'Update this runtime to save secrets to private files'
              : duplicates.size > 0
                ? 'Rename duplicate secrets before securing'
                : invalidName
                  ? 'Use letters, numbers, underscores, dots, or hyphens'
                  : 'Save secrets to private runtime files and insert file references in the draft'
          }
          onClick={onSecureAll}
        >
          <Lock size={11} className="mr-1" aria-hidden="true" />
          {busy ? 'Securing…' : 'Secure all'}
        </Button>
      </div>
      {duplicates.size > 0 && (
        <p role="alert" className="mt-1.5 text-micro text-destructive">
          Duplicate secret names detected. Click a chip to rename or remove duplicates before
          securing.
        </p>
      )}
      {!supported && (
        <p className="mt-1.5 text-micro text-muted-foreground">
          This runtime does not support private secret files yet. Click a chip to paste as plain
          text or remove.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-micro text-destructive">
          {error}
        </p>
      )}
      {active && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border-hairline pt-2">
          <Input
            aria-label="Secret name"
            value={active.name}
            onChange={(event) => onRename(active.id, event.target.value)}
            className="h-7 w-48 font-mono text-xs"
            placeholder="SECRET_NAME"
          />
          <code className="max-w-56 truncate rounded bg-muted/60 px-2 py-1 font-mono text-micro text-foreground">
            {revealedIds.has(active.id) ? active.value : maskSecretValue(active.value)}
          </code>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-micro"
            onClick={() =>
              setRevealedIds((current) => {
                const next = new Set(current)
                if (next.has(active.id)) next.delete(active.id)
                else next.add(active.id)
                return next
              })
            }
          >
            {revealedIds.has(active.id) ? (
              <>
                <EyeOff size={12} className="mr-1" aria-hidden="true" />
                {uiText('Hide')}
              </>
            ) : (
              <>
                <Eye size={12} className="mr-1" aria-hidden="true" />
                Reveal
              </>
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-micro"
            onClick={() => {
              onPasteAsText(active)
              setActiveId(null)
            }}
          >
            <Type size={12} className="mr-1" aria-hidden="true" />
            Paste as text
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-micro text-destructive hover:text-destructive"
            onClick={() => {
              onRemove(active.id)
              setActiveId(null)
            }}
          >
            <Trash2 size={12} className="mr-1" aria-hidden="true" />
            {uiText('Remove')}
          </Button>
        </div>
      )}
    </div>
  )
}
