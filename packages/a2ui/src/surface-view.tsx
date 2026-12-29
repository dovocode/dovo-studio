import { Component, type ComponentProps, type ReactNode } from 'react'
import { A2uiSurface } from '@a2ui/react'
import type { MessageProcessor } from '@a2ui/web_core'

type Surface =
  MessageProcessor['model']['surfacesMap'] extends ReadonlyMap<string, infer Value> ? Value : never

export const SurfaceView = ({ surface }: { surface: Surface }) => (
  <A2uiSurface surface={surface as unknown as ComponentProps<typeof A2uiSurface>['surface']} />
)

export class SurfaceErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: string; lastResetKey: string }
> {
  constructor(props: { resetKey: string; children: ReactNode }) {
    super(props)
    this.state = { error: '', lastResetKey: props.resetKey }
  }
  static getDerivedStateFromError(cause: unknown) {
    return { error: cause instanceof Error ? cause.message : String(cause) }
  }
  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { error: string; lastResetKey: string },
  ) {
    if (state.error && props.resetKey !== state.lastResetKey) {
      return { error: '', lastResetKey: props.resetKey }
    }
    return null
  }
  override render() {
    if (this.state.error) {
      return <p role="alert">Could not render interactive surface: {this.state.error}</p>
    }
    return this.props.children
  }
}
