import { Bot, Camera, Mic, ScreenShare, Volume2, VolumeX } from 'lucide-react'
import { cn, IconButton } from '@dovo/studio-ui'
import type { BrowserTabState } from '@dovo/protocol'

const livePulse = 'motion-safe:animate-pulse'

/** Show only current media signals in browser and unified sidebars. */
export function BrowserTabActivity({
  state,
  title,
  pinned = false,
  onMute,
}: {
  state?: BrowserTabState
  title: string
  pinned?: boolean
  onMute?: () => void
}) {
  const iconSize = pinned ? 'size-2' : 'size-3'
  const agentBadge = state?.agent ? (
    <span
      role="img"
      data-browser-activity="agent"
      aria-label={`An agent is connected to ${title}`}
      title="An agent is connected to this tab"
      className="shrink-0 text-primary"
    >
      <Bot className={cn(iconSize, livePulse)} />
    </span>
  ) : null
  const activityShown = !!(
    state?.camera ||
    state?.microphone ||
    state?.screenSharing ||
    state?.audible ||
    state?.muted ||
    state?.agent
  )
  return (
    <>
      {' '}
      {activityShown && (
        <div
          aria-label={activityShown ? 'Tab activity' : undefined}
          aria-hidden={!activityShown || undefined}
          className={cn(
            'studio-browser-tab-activity flex min-w-0 shrink-0 flex-wrap items-center text-status-success',
            !pinned && 'relative gap-1',
          )}
        >
          {state && (
            <>
              {(state.audible || state.muted) &&
                (onMute ? (
                  <IconButton
                    type="button"
                    data-browser-activity="audio"
                    label={`${state.muted ? 'Unmute' : 'Mute'} tab ${title}`}
                    aria-pressed={state.muted}
                    className={cn('shrink-0', !pinned && 'size-5')}
                    onClick={onMute}
                  >
                    {state.muted ? (
                      <VolumeX className={iconSize} />
                    ) : (
                      <Volume2 className={cn(iconSize, livePulse)} />
                    )}
                  </IconButton>
                ) : (
                  <span
                    role="img"
                    data-browser-activity="audio"
                    aria-label={`${state.muted ? 'Audio muted' : 'Audio playing'} in ${title}`}
                  >
                    {state.muted ? (
                      <VolumeX className={iconSize} />
                    ) : (
                      <Volume2 className={cn(iconSize, livePulse)} />
                    )}
                  </span>
                ))}
              {state.microphone && (
                <span
                  data-browser-activity="microphone"
                  role="img"
                  aria-label={`Microphone on in ${title}`}
                  title="Microphone on"
                >
                  <Mic className={cn(iconSize, livePulse)} />
                </span>
              )}
              {state.screenSharing && (
                <span
                  data-browser-activity="screen"
                  role="img"
                  aria-label={`Screen sharing in ${title}`}
                  title="Screen sharing"
                >
                  <ScreenShare className={cn(iconSize, livePulse)} />
                </span>
              )}
              {state.camera && (
                <span
                  data-browser-activity="camera"
                  role="img"
                  aria-label={`Camera on in ${title}`}
                  title="Camera on"
                >
                  <Camera className={cn(iconSize, livePulse)} />
                </span>
              )}
              {agentBadge}
            </>
          )}
        </div>
      )}
      {!activityShown && agentBadge}
    </>
  )
}
