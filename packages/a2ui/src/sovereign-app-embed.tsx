/// <reference path="./css-raw.d.ts" />
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MicroTool, type MicroToolAction, type MicroToolPin, type UiText } from './micro-tool-view'
import { sandboxedPage, type MicroToolSource } from './micro-tool'
import styles from './style.css?raw'

/** Show one local app inside Studio. HTML gets a sandbox, and A2UI uses the Dovo components. */
export function SovereignAppEmbed({
  app,
  uiText,
  pin,
  onAction,
}: {
  app: MicroToolSource
  uiText: UiText
  pin?: MicroToolPin
  onAction?: (action: MicroToolAction) => Promise<string>
}) {
  if (app.uiEntryKind === 'html')
    return (
      <iframe
        title={app.name}
        srcDoc={sandboxedPage(app.uiSource)}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="block h-full min-h-80 w-full border-0 bg-transparent"
      />
    )
  return (
    <ShadowSurface>
      <MicroTool source={app.uiSource} uiText={uiText} pin={pin} onAction={onAction} />
    </ShadowSurface>
  )
}

/** The A2UI styles use bare element names. A shadow root keeps them away from Studio, and still
 * inherits the theme variables. */
const shadowStyles = styles.replaceAll(':root', ':host')

function ShadowSurface({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<ShadowRoot>()
  useLayoutEffect(() => {
    const element = host.current
    if (element) setRoot(element.shadowRoot ?? element.attachShadow({ mode: 'open' }))
  }, [])
  return (
    <div ref={host} className="min-w-0 text-foreground">
      {root &&
        createPortal(
          <>
            <style>{shadowStyles}</style>
            <main onKeyDown={keepTyping}>{children}</main>
          </>,
          root,
        )}
    </div>
  )
}

/** Outside a shadow root the target is the host, so Studio would treat typing as a shortcut. */
function keepTyping(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.target instanceof Element && event.target.matches('input,textarea,select'))
    event.stopPropagation()
}
