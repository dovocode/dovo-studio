import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { IconButton } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const COPIED_FEEDBACK_MS = 1500

export function BrowserCopyUrlButton({
  url,
  onError,
}: {
  url: string
  onError: (message: string) => void
}) {
  const [copiedUrl, setCopiedUrl] = useState<string>()
  useEffect(() => {
    if (copiedUrl === undefined) return
    const timer = setTimeout(() => setCopiedUrl(undefined), COPIED_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copiedUrl])
  const copied = copiedUrl === url
  return (
    <IconButton
      type="button"
      label={copied ? 'URL copied' : 'Copy URL'}
      data-copied={copied || undefined}
      className="size-6 rounded-full bg-surface-l3"
      onClick={() =>
        void copyTextToClipboard(url).then(
          () => setCopiedUrl(url),
          (cause: unknown) => onError(`Could not copy the URL: ${String(cause)}`),
        )
      }
    >
      {copied ? <Check size={13} className="text-status-success" /> : <Copy size={13} />}
    </IconButton>
  )
}
