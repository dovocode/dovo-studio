import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createRuntimeClient, taskFileShareSchema } from '@dovo/protocol'
import { sameWorkspaceFields, useWorkspaceSelector } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { AudioLines, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { clipName, soundClips, type SoundClip } from './sound-clips'
import { selectConversationConnection } from './workspace-selection'

/** Nothing loads or plays until the user presses Play. */
function SoundClipPlayer({ taskId, clip }: { taskId: string; clip: SoundClip }) {
  const uiText = useInterfaceText()
  const { request, connected, connection } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const audio = useRef<HTMLAudioElement>(null)
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const name = clipName(clip.path)
  useEffect(() => {
    // The user pressed Play to get this address. The controls stay when the browser refuses.
    if (url) audio.current?.play().catch(() => undefined)
  }, [url])
  const play = async () => {
    if (!connection) return
    setLoading(true)
    setError('')
    try {
      const shared = await request(
        '/api/tasks/files/share',
        { taskId, path: clip.path },
        taskFileShareSchema,
      )
      setUrl(createRuntimeClient(connection).url(`${shared.url}?content=1`))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }
  return (
    <div
      role="group"
      aria-label={uiText('Sound clip {value0}', { value0: name })}
      className="my-2 flex min-w-0 flex-wrap items-center gap-2 text-xs"
    >
      <AudioLines aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate" title={clip.path}>
        {name}
      </span>
      {url ? (
        <audio
          ref={audio}
          controls
          preload="none"
          src={url}
          aria-label={name}
          className="h-9 w-72 max-w-full"
          onError={() => {
            // The address expires after a while. Play asks for a new one.
            setUrl('')
            setError(uiText('This clip can no longer be loaded. Press Play to try again.'))
          }}
        />
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={!connected || loading}
          onClick={() => void play()}
        >
          <Play aria-hidden />
          {loading ? uiText('Loading…') : uiText('Play')}
        </Button>
      )}
      {error && (
        <p role="alert" className="basis-full text-destructive">
          {error}
        </p>
      )}
      {!connected && !url && (
        <p className="basis-full text-muted-foreground">
          {uiText('Reconnect to play this sound clip.')}
        </p>
      )}
    </div>
  )
}

export function ToolSoundClips({
  tools,
}: {
  tools: readonly { id: string; scope: string; payload: string }[]
}) {
  return tools.flatMap((tool) =>
    soundClips(tool.payload).map((clip) => (
      <SoundClipPlayer key={`${tool.id}:${clip.path}`} taskId={tool.scope} clip={clip} />
    )),
  )
}
