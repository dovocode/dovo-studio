import { useEffect, useState } from 'react'
import { Check, ChevronDown, Copy, Link2, Sparkles } from 'lucide-react'
import { DropdownMenu, IconButton } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const COPIED_FEEDBACK_MS = 1500

const TRACKING_QUERY_KEYS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_eid',
  'mc_cid',
  'igshid',
  'si',
  'ref_src',
  'ref_url',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'oly_enc_id',
  'oly_anon_id',
  'yclid',
  'vero_id',
  'spm',
])

/**
 * Remove common marketing and analytics query parameters while preserving
 * HTTP/HTTPS protocol, port, path, hash, and functional query parameters.
 */
export function stripTrackingParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return rawUrl
    let changed = false
    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase()
      if (lower.startsWith('utm_') || TRACKING_QUERY_KEYS.has(lower)) {
        parsed.searchParams.delete(key)
        changed = true
      }
    }
    return changed ? parsed.toString() : rawUrl
  } catch {
    return rawUrl
  }
}

export function formatMarkdownLink(url: string, title?: string): string {
  const label = (title?.trim() || url).replace(/\[/g, '\\[').replace(/\]/g, '\\]')
  return `[${label}](${url})`
}

export function BrowserCopyUrlButton({
  url,
  title,
  onError,
}: {
  url: string
  title?: string
  onError: (message: string) => void
}) {
  const [copiedMode, setCopiedMode] = useState<'url' | 'clean' | 'markdown'>()
  const [copiedUrl, setCopiedUrl] = useState<string>()
  useEffect(() => {
    if (copiedUrl === undefined) return
    const timer = setTimeout(() => {
      setCopiedUrl(undefined)
      setCopiedMode(undefined)
    }, COPIED_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copiedUrl])

  const cleanUrl = stripTrackingParams(url)
  const hasTracking = cleanUrl !== url
  const copied = copiedUrl === url

  const copyValue = (text: string, mode: 'url' | 'clean' | 'markdown') => {
    void copyTextToClipboard(text).then(
      () => {
        setCopiedUrl(url)
        setCopiedMode(mode)
      },
      (cause: unknown) => onError(`Could not copy the URL: ${String(cause)}`),
    )
  }

  return (
    <div className="inline-flex items-center rounded-full bg-surface-l3">
      <IconButton
        type="button"
        label={
          copied
            ? copiedMode === 'clean'
              ? 'Clean URL copied'
              : copiedMode === 'markdown'
                ? 'Markdown link copied'
                : 'URL copied'
            : hasTracking
              ? 'Copy URL (Shift+Click for clean URL)'
              : 'Copy URL'
        }
        data-copied={copied || undefined}
        className="size-6 rounded-full bg-transparent"
        onClick={(event) => {
          if (event.shiftKey) copyValue(cleanUrl, 'clean')
          else copyValue(url, 'url')
        }}
      >
        {copied ? <Check size={13} className="text-status-success" /> : <Copy size={13} />}
      </IconButton>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <IconButton
            type="button"
            label="More copy URL options"
            className="h-6 w-4 rounded-r-full bg-transparent px-0 text-ink-tertiary hover:text-ink-primary"
          >
            <ChevronDown size={11} aria-hidden="true" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" sideOffset={6} className="min-w-48">
          <DropdownMenu.Item onSelect={() => copyValue(url, 'url')}>
            <Copy size={13} aria-hidden="true" />
            Copy URL
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => copyValue(cleanUrl, 'clean')}>
            <Sparkles size={13} aria-hidden="true" />
            <span className="flex-1">Copy clean URL</span>
            {hasTracking && (
              <span className="rounded bg-primary/10 px-1 py-0.5 text-micro text-primary">
                Cleaned
              </span>
            )}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={() => copyValue(formatMarkdownLink(cleanUrl, title), 'markdown')}
          >
            <Link2 size={13} aria-hidden="true" />
            Copy as Markdown link
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  )
}
