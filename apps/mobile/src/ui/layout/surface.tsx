import { SolidSurface, type SurfaceProps } from './solid-surface'

export function Surface({ glass: _glass, interactive: _interactive, ...props }: SurfaceProps) {
  return <SolidSurface {...props} />
}
