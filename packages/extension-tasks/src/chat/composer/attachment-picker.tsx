import { useRef } from 'react'
import { Paperclip, Plus } from 'lucide-react'
import { IconButton } from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

export function AttachmentPicker({
  disabled,
  upload,
  prominent = false,
}: {
  disabled: boolean
  upload: (files: File[]) => Promise<void>
  prominent?: boolean
}) {
  const uiText = useInterfaceText()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <IconButton
        type="button"
        label={uiText('Attach files')}
        className={prominent ? 'composer-attach' : 'size-7'}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {prominent ? <Plus className="size-5" /> : <Paperclip className="size-3.5" />}
      </IconButton>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Choose attachments"
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          void upload(files)
        }}
      />
    </>
  )
}
