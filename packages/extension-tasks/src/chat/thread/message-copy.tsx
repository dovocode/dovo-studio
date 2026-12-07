import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useToast } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect } from 'react'
import { Check, Copy } from 'lucide-react'
import { MessageAction } from '@dovo/studio-ui'

export function MessageCopy({ text }: { text: string }) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const [copied, setCopied] = useApplicationState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <MessageAction
      label={copied ? uiText('Copied message') : uiText('Copy message')}
      className="size-6 text-muted-foreground hover:text-foreground"
      onClick={() => {
        void copyTextToClipboard(text)
          .then(() => {
            setCopied(true)
          })
          .catch((cause: unknown) =>
            toast.notify({
              title: uiText('Could not copy message'),
              description: cause instanceof Error ? cause.message : String(cause),
              tone: 'error',
            }),
          )
      }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </MessageAction>
  )
}
